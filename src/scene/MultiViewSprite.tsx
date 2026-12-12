import { useEffect, useMemo, useRef } from 'react';
import { Billboard } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { DoubleSide, Vector3, type Group, type Mesh, type MeshBasicMaterial, type Texture } from 'three';
import manifest from '../../ASSET_MANIFEST.json';
import {
  dampAngle, indexSpriteAtlases, selectSpriteDir16, selectSpriteView,
  strideFrame, strideLandings, type SpriteAtlasAsset,
} from '../engine/locomotion';
import { releasePixelTexture, retainPixelTexture } from '../engine/textureLoader';
import { emitFootDust } from './footDust';
import { NO_RAYCAST } from './sceneUtils';

export type EntityVisualState =
  | 'idle' | 'walk'
  | 'eat' | 'happy' | 'scared' | 'sleep' | 'dig'
  | 'work' | 'water' | 'fertilize' | 'harvest' | 'fight' | 'rally' | 'patrol_safe' | 'rest' | 'cheer'
  | 'attack' | 'loot' | 'hit' | 'defeat';

export interface SpriteMotion {
  /** World heading: atan2(vx, vz), +Z = 0. Keep the entity parent unrotated. */
  yaw: number;
  moving: boolean;
  speed?: number;
  /** Cumulative actual ground distance. Teleports must not be added. */
  distance?: number;
  action?: boolean;
  /** Requested pose. A listed state atlas cell takes precedence over locomotion. */
  state?: EntityVisualState;
  /** Optional per-frame presentation overrides, e.g. pirate hit flash/death fade. */
  tint?: string;
  opacity?: number;
}

export interface SpriteFallback { idle: string; walk?: string; action?: string; padding?: number; canvasSize?: number }
export interface MultiViewSpriteProps {
  /** Animation folder id (e.g. sheep, rancher, pirate). Baby ids stay separate. */
  entityId: string;
  size: number;
  fallback: string | SpriteFallback;
  yaw?: number;
  moving?: boolean;
  speed?: number;
  distance?: number;
  /** Read a stable motion ref instead of updating React at display frequency. */
  getMotion?: () => SpriteMotion;
  strideLength?: number;
  opacity?: number;
  tint?: string;
  dust?: boolean;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}

const assets = new Map(manifest.assets.map(asset => [asset.path, asset as SpriteAtlasAsset]));
const atlases = indexSpriteAtlases(manifest.assets as SpriteAtlasAsset[]);

function listed(path: string | undefined) { return path ? assets.get(path) : undefined; }

function setAtlasUv(mesh: Mesh, key: string, columns: number, rows: number, column: number, row: number, cache: { current: string }) {
  if (cache.current === key) return;
  const uv = mesh.geometry.getAttribute('uv');
  const u = column / columns;
  const v = 1 - row / rows;
  uv.setXY(0, u, v); uv.setXY(1, u + 1 / columns, v);
  uv.setXY(2, u, v - 1 / rows); uv.setXY(3, u + 1 / columns, v - 1 / rows);
  uv.needsUpdate = true;
  cache.current = key;
}

function resetUv(mesh: Mesh, cache: { current: string }) {
  if (cache.current === 'standalone') return;
  const uv = mesh.geometry.getAttribute('uv');
  uv.setXY(0, 0, 1); uv.setXY(1, 1, 1); uv.setXY(2, 0, 0); uv.setXY(3, 1, 0);
  uv.needsUpdate = true;
  cache.current = 'standalone';
}

/**
 * Loads only this mounted entity's listed atlases, shares them across instances,
 * and releases its leases on unmount/entity change. One mesh/material is reused
 * while the map and UV rectangle change between locomotion and state atlases.
 */
export function MultiViewSprite({
  entityId, size, fallback, yaw = 0, moving = false, speed, distance, getMotion,
  strideLength = Math.max(0.35, size * 0.65), opacity = 1, tint = '#ffffff', dust = true, onClick,
}: MultiViewSpriteProps) {
  const anchor = useRef<Group>(null);
  const body = useRef<Mesh>(null);
  const material = useRef<MeshBasicMaterial>(null);
  const leasedTextures = useRef<Map<string, Texture>>(new Map());
  const motion = useRef({ yaw, travelled: 0, sourceDistance: undefined as number | undefined, initialized: false, actionBeat: -1, dirSector: null as number | null });
  const uvCache = useRef('');
  const vectors = useMemo(() => ({ world: new Vector3(), previous: new Vector3(), camera: new Vector3() }), []);
  const defaults = typeof fallback === 'string' ? { idle: fallback } : fallback;
  const entityAtlases = atlases.get(entityId) ?? (entityId === 'pirate_boss' ? atlases.get('pirate') : undefined);
  const directionAtlas = listed(entityAtlases?.direction16?.path) ? entityAtlases?.direction16 : undefined;
  const fourDirectionAtlas = listed(entityAtlases?.fourDirection?.path) ? entityAtlases?.fourDirection : undefined;
  const directionAtlasAsset = directionAtlas ?? fourDirectionAtlas;
  const stateAtlas = listed(entityAtlases?.states?.path) ? entityAtlases?.states : undefined;
  const texturePaths = useMemo(() => {
    const paths = new Set<string>();
    if (directionAtlasAsset) paths.add(directionAtlasAsset.path);
    if (stateAtlas) paths.add(stateAtlas.path);
    if (!directionAtlasAsset) {
      for (const path of [defaults.idle, defaults.walk, defaults.action]) if (path && listed(path)) paths.add(path);
    }
    return [...paths];
  }, [directionAtlasAsset, stateAtlas, defaults.idle, defaults.walk, defaults.action]);

  useEffect(() => {
    const acquired = new Map<string, Texture>();
    for (const path of texturePaths) acquired.set(path, retainPixelTexture(path));
    leasedTextures.current = acquired;
    return () => {
      if (leasedTextures.current === acquired) leasedTextures.current = new Map();
      for (const path of acquired.keys()) releasePixelTexture(path);
    };
  }, [texturePaths]);

  useFrame(({ camera, clock }, delta) => {
    if (!anchor.current || !body.current || !material.current) return;
    const dt = Math.min(Math.max(0, delta), 0.05);
    const sample: SpriteMotion = getMotion?.() ?? { yaw, moving, speed, distance };
    const anim = motion.current;
    anchor.current.getWorldPosition(vectors.world);
    camera.getWorldPosition(vectors.camera);
    let travel = 0;
    if (anim.initialized) {
      travel = sample.distance === undefined
        ? Math.hypot(vectors.world.x - vectors.previous.x, vectors.world.z - vectors.previous.z)
        : anim.sourceDistance === undefined ? 0 : Math.max(0, sample.distance - anim.sourceDistance);
      if (travel > Math.max(0.8, size * 1.5)) travel = 0;
      anim.yaw = dampAngle(anim.yaw, sample.yaw, dt);
    } else anim.yaw = sample.yaw;
    anim.sourceDistance = sample.distance;
    anim.initialized = true;
    vectors.previous.copy(vectors.world);
    const previousDistance = anim.travelled;
    anim.travelled += travel;
    const walking = sample.moving && travel > 1e-6;
    const cameraAzimuth = Math.atan2(vectors.camera.x - vectors.world.x, vectors.camera.z - vectors.world.z);
    const dir16 = selectSpriteDir16(anim.yaw, cameraAzimuth, anim.dirSector);
    anim.dirSector = dir16.sector;
    const legacyDir = selectSpriteView(anim.yaw, cameraAzimuth);
    const frame = walking ? strideFrame(anim.travelled, strideLength) : 0;
    const requestedState = sample.state && sample.state !== 'walk' && sample.state !== 'idle'
      ? sample.state
      : sample.action ? 'eat' : undefined;
    const stateIndex = requestedState ? stateAtlas?.states?.indexOf(requestedState) ?? -1 : -1;
    const usingStateAtlas = Boolean(stateAtlas && stateIndex >= 0);
    const usingFallbackAction = Boolean(!directionAtlasAsset && !stateAtlas && sample.action && listed(defaults.action));

    let selectedAsset = directionAtlasAsset ?? listed(defaults.idle);
    let selectedPath = selectedAsset?.path;
    let atlasColumns = directionAtlas ? 3 : fourDirectionAtlas ? 4 : 0;
    let atlasRows = directionAtlas ? 3 : fourDirectionAtlas ? 3 : 0;
    let atlasColumn = directionAtlas ? dir16.dirIndex % 3 : frame;
    let atlasRow = directionAtlas ? Math.floor(dir16.dirIndex / 3) : legacyDir.view === 'front' ? 0 : legacyDir.view === 'back' ? 1 : 2;

    if (usingStateAtlas && stateAtlas) {
      selectedAsset = stateAtlas;
      selectedPath = stateAtlas.path;
      atlasColumns = 4; atlasRows = 1; atlasColumn = stateIndex; atlasRow = 0;
    } else if (usingFallbackAction) {
      selectedAsset = listed(defaults.action);
      selectedPath = selectedAsset?.path;
      atlasColumns = 0; atlasRows = 0;
    } else if (!directionAtlasAsset) {
      const path = walking && defaults.walk ? defaults.walk : defaults.idle;
      selectedAsset = listed(path);
      selectedPath = selectedAsset?.path;
      atlasColumns = 0; atlasRows = 0;
    }

    const texture = selectedPath ? leasedTextures.current.get(selectedPath) : undefined;
    const view = directionAtlas ? dir16.dirIndex === 0 ? 'front' : dir16.dirIndex === 8 ? 'back' : 'side' : legacyDir.view;
    const flipX = directionAtlas ? dir16.flipX : fourDirectionAtlas && legacyDir.view !== 'side' ? 1 : legacyDir.flipX;
    const visualMode = directionAtlas ? '16dir' : fourDirectionAtlas ? '4x3' : 'fallback';
    const activeOpacity = Math.min(1, Math.max(0, sample.opacity ?? opacity));

    Object.assign(anchor.current.userData, {
      entityId, spriteMode: directionAtlas ? 'multiview' : fourDirectionAtlas ? 'multiview' : 'fallback',
      atlasType: visualMode, directions: directionAtlas ? 16 : fourDirectionAtlas ? 4 : 1,
      view, dirIndex: dir16.dirIndex, sector: dir16.sector, flipX,
      frame, walkFrame: frame, distance: anim.travelled, moving: walking,
      state: requestedState ?? (walking ? 'walk' : 'idle'),
      yaw: anim.yaw, targetYaw: sample.yaw, action: usingStateAtlas || Boolean(sample.action && !walking),
      assetPath: selectedPath ?? null, atlas: atlasColumns > 0, uvFrame: usingStateAtlas ? stateIndex : frame,
    });
    Object.assign(body.current.userData, anchor.current.userData);

    if (material.current.map !== texture) material.current.map = texture ?? null;
    material.current.color.set(sample.tint ?? tint);
    material.current.opacity = activeOpacity;
    material.current.depthWrite = activeOpacity >= 1;
    body.current.visible = Boolean(texture);
    if (texture && atlasColumns > 0) {
      setAtlasUv(body.current, `${selectedPath}:${atlasRow}:${atlasColumn}`, atlasColumns, atlasRows, atlasColumn, atlasRow, uvCache);
    } else resetUv(body.current, uvCache);

    const phase = anim.travelled / strideLength * Math.PI * 2;
    const breath = Math.sin(clock.elapsedTime * Math.PI * 2 * 0.45);
    const scaleX = walking ? 1 + Math.cos(phase * 2) * 0.012 : 1 - breath * 0.012;
    const scaleY = walking ? 1 - Math.cos(phase * 2) * 0.015 : 1 + breath * 0.018;
    const padding = selectedAsset?.bottomPaddingPx ?? defaults.padding ?? 8;
    const cellHeight = atlasRows > 0 ? selectedAsset!.height / atlasRows : selectedAsset?.height ?? defaults.canvasSize ?? 256;
    const nod = requestedState === 'eat' || sample.action ? entityId === 'chicken'
      ? Math.sin(clock.elapsedTime * 5.5) * (0.5 + 0.5 * Math.cos(clock.elapsedTime * 11))
      : Math.sin(clock.elapsedTime * 5.2) : 0;
    const bob = walking ? Math.abs(Math.sin(phase)) * size * 0.035 : 0;
    body.current.scale.set(size * scaleX * flipX, size * scaleY, 1);
    body.current.position.y = size * scaleY * (0.5 - padding / cellHeight) + bob - Math.max(0, nod) * size * 0.018;
    body.current.rotation.z = nod * 0.035 * flipX;

    const spawn = (leaf = false) => {
      if (dust && activeOpacity >= .5) emitFootDust(vectors.world, size, leaf ? entityId.includes('pig') ? '#a48761' : '#9bbd76' : '#c7b58b');
    };
    if (walking && strideLandings(previousDistance, anim.travelled, strideLength) > 0 && Math.random() < 0.35) spawn();
    const feeding = requestedState === 'eat';
    const beat = Math.floor(clock.elapsedTime * (entityId.includes('chicken') ? 3.5 : 1.6));
    if (feeding && anim.actionBeat !== beat && Math.random() < 0.2) spawn(true);
    anim.actionBeat = beat;
  });

  const initialPath = directionAtlasAsset?.path ?? listed(defaults.idle)?.path;
  return <group ref={anchor} name={'multiview-sprite-' + entityId} userData={{ entityId, spriteMode: directionAtlas ? 'multiview' : fourDirectionAtlas ? 'multiview' : 'fallback' }}>
    <Billboard follow lockX lockZ>
      <mesh ref={body} name={'sprite-body-' + entityId} onClick={onClick} raycast={onClick ? undefined : NO_RAYCAST}>
        <planeGeometry />
        <meshBasicMaterial ref={material} map={initialPath ? leasedTextures.current.get(initialPath) : undefined}
          color={tint} transparent opacity={opacity} alphaTest={0.5} side={DoubleSide} forceSinglePass
          depthWrite={opacity === 1} toneMapped={false} />
      </mesh>
    </Billboard>
  </group>;
}
