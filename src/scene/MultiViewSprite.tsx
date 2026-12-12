import { useMemo, useRef } from 'react';
import { Billboard } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { DoubleSide, Vector3, type Group, type Mesh, type MeshBasicMaterial, type Texture } from 'three';
import manifest from '../../ASSET_MANIFEST.json';
import { dampAngle, indexMultiViewFrames, selectSpriteView, strideFrame, strideLandings } from '../engine/locomotion';
import { loadPixelTexture } from '../engine/textureLoader';
import { emitFootDust } from './footDust';
import { NO_RAYCAST } from './sceneUtils';

export interface SpriteMotion {
  /** World heading: atan2(vx, vz), +Z = 0. Keep the entity parent unrotated. */
  yaw: number;
  moving: boolean;
  speed?: number;
  /** Cumulative actual ground distance. Teleports must not be added. */
  distance?: number;
  action?: boolean;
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

const assets = new Map(manifest.assets.map(asset => [asset.path, asset]));
const animations = indexMultiViewFrames(manifest.assets);

/** Manifest changes are picked up by Vite HMR or the next refresh/build. No 404 polling. */
export function MultiViewSprite({
  entityId, size, fallback, yaw = 0, moving = false, speed, distance, getMotion,
  strideLength = Math.max(0.35, size * 0.65), opacity = 1, tint = '#ffffff', dust = true, onClick,
}: MultiViewSpriteProps) {
  const anchor = useRef<Group>(null);
  const body = useRef<Mesh>(null);
  const actionBody = useRef<Mesh>(null);
  const material = useRef<MeshBasicMaterial>(null);
  const motion = useRef({ yaw, travelled: 0, sourceDistance: undefined as number | undefined, initialized: false, actionBeat: -1 });
  const vectors = useMemo(() => ({ world: new Vector3(), previous: new Vector3(), camera: new Vector3(), local: new Vector3() }), []);
  const pack = animations.get(entityId) ?? (entityId === 'pirate_boss' ? animations.get('pirate') : undefined);
  const defaults = typeof fallback === 'string' ? { idle: fallback } : fallback;
  const atlasPath = '/assets/sprites/anim/' + entityId + '/atlas_4x3.png';
  const atlas = assets.has(atlasPath);
  const textures = useMemo(() => {
    const paths = atlas ? new Set([atlasPath]) : new Set([defaults.idle, defaults.walk, defaults.action]);
    if (pack && !atlas) for (const frames of Object.values(pack)) for (const frame of frames) paths.add(frame.path);
    const loaded = new Map<string, Texture>();
    for (const path of paths) if (path && assets.has(path)) loaded.set(path, loadPixelTexture(path));
    return loaded;
  }, [atlas, atlasPath, pack, defaults.idle, defaults.walk, defaults.action]);
  const actionTexture = useMemo(() => atlas && defaults.action ? loadPixelTexture(defaults.action) : undefined, [atlas, defaults.action]);
  const initialTexture = textures.get(atlas ? atlasPath : defaults.idle);
  const uvFrame = useRef('');

  useFrame(({ camera, clock }, delta) => {
    if (!anchor.current || !body.current || !material.current) return;
    const dt = Math.min(Math.max(0, delta), 0.05);
    const sample: SpriteMotion = getMotion?.() ?? { yaw, moving, speed, distance };
    const state = motion.current;
    anchor.current.getWorldPosition(vectors.world);
    camera.getWorldPosition(vectors.camera);
    let travel = 0;
    if (state.initialized) {
      travel = sample.distance === undefined
        ? Math.hypot(vectors.world.x - vectors.previous.x, vectors.world.z - vectors.previous.z)
        : state.sourceDistance === undefined ? 0 : Math.max(0, sample.distance - state.sourceDistance);
      if (travel > Math.max(0.8, size * 1.5)) travel = 0;
      state.yaw = dampAngle(state.yaw, sample.yaw, dt);
    } else state.yaw = sample.yaw;
    state.sourceDistance = sample.distance;
    state.initialized = true;
    vectors.previous.copy(vectors.world);
    const previousDistance = state.travelled;
    state.travelled += travel;
    const walking = travel > 1e-6;
    const cameraAzimuth = Math.atan2(vectors.camera.x - vectors.world.x, vectors.camera.z - vectors.world.z);
    const { view, flipX } = selectSpriteView(state.yaw, cameraAzimuth);
    const frame = walking ? strideFrame(state.travelled, strideLength) : 0;
    const action = Boolean(sample.action && !walking);
    const feeding = action && ['sheep', 'cow', 'chicken', 'pig', 'alpaca', 'deer'].includes(entityId);
    const fallbackPath = action && defaults.action ? defaults.action
      : walking && defaults.walk && (frame === 1 || frame === 3) ? defaults.walk : defaults.idle;
    const asset = !action && pack ? pack[view][frame] : assets.get(fallbackPath) ?? assets.get(defaults.idle);
    const texture = textures.get(atlas ? atlasPath : asset?.path ?? defaults.idle);
    const appliedFlip = pack && (atlas || !action) && view !== 'side' ? 1 : flipX;
    Object.assign(anchor.current.userData, { entityId, spriteMode: pack ? 'multiview' : 'fallback',
      view, flipX: appliedFlip, frame, walkFrame: frame, distance: state.travelled, moving: walking,
      yaw: state.yaw, targetYaw: sample.yaw, action, assetPath: atlas ? atlasPath : asset?.path ?? null, atlas, uvFrame: frame });
    Object.assign(body.current.userData, anchor.current.userData);
    body.current.visible = Boolean(texture) && !(action && actionTexture);
    if (actionBody.current) actionBody.current.visible = Boolean(action && actionTexture);
    if (texture && material.current.map !== texture) {
      material.current.map = texture;
    }
    if (atlas) {
      const row = view === 'front' ? 0 : view === 'back' ? 1 : 2;
      const key = row + ':' + frame;
      if (key !== uvFrame.current) {
        const uv = body.current.geometry.getAttribute('uv');
        const u = frame / 4, v = 1 - row / 3;
        uv.setXY(0, u, v); uv.setXY(1, u + .25, v);
        uv.setXY(2, u, v - 1 / 3); uv.setXY(3, u + .25, v - 1 / 3);
        uv.needsUpdate = true; uvFrame.current = key;
      }
    }
    const phase = state.travelled / strideLength * Math.PI * 2;
    const breath = Math.sin(clock.elapsedTime * Math.PI * 2 * 0.45);
    const scaleX = walking ? 1 + Math.cos(phase * 2) * 0.012 : 1 - breath * 0.012;
    const scaleY = walking ? 1 - Math.cos(phase * 2) * 0.015 : 1 + breath * 0.018;
    const padding = asset?.bottomPaddingPx ?? defaults.padding ?? 8;
    const canvasSize = asset?.height ?? defaults.canvasSize ?? 256;
    const nod = action ? entityId === 'chicken'
      ? Math.sin(clock.elapsedTime * 5.5) * (0.5 + 0.5 * Math.cos(clock.elapsedTime * 11))
      : Math.sin(clock.elapsedTime * 5.2) : 0;
    const bob = walking ? Math.abs(Math.sin(phase)) * size * 0.035 : 0;
    body.current.scale.set(size * scaleX * appliedFlip, size * scaleY, 1);
    body.current.position.y = size * scaleY * (0.5 - padding / canvasSize) + bob - Math.max(0, nod) * size * 0.018;
    body.current.rotation.z = nod * 0.035 * flipX;
    if (actionBody.current && action && actionTexture) {
      actionBody.current.scale.copy(body.current.scale); actionBody.current.scale.x = size * scaleX * flipX;
      actionBody.current.position.copy(body.current.position); actionBody.current.rotation.copy(body.current.rotation);
    }

    const spawn = (leaf = false) => {
      if (dust && opacity >= .5) emitFootDust(vectors.world, size, leaf ? entityId.includes('pig') ? '#a48761' : '#9bbd76' : '#c7b58b');
    };
    if (walking && strideLandings(previousDistance, state.travelled, strideLength) > 0 && Math.random() < 0.35) spawn();
    const beat = Math.floor(clock.elapsedTime * (entityId.includes('chicken') ? 3.5 : 1.6));
    if (feeding && state.actionBeat !== beat && Math.random() < 0.2) spawn(true);
    state.actionBeat = beat;

  });

  return <group ref={anchor} name={'multiview-sprite-' + entityId} userData={{ entityId, spriteMode: pack ? 'multiview' : 'fallback' }}>
    <Billboard follow lockX lockZ>
      <mesh ref={body} name={'sprite-body-' + entityId} onClick={onClick} raycast={onClick ? undefined : NO_RAYCAST}>
        <planeGeometry />
        {/* A flat sprite needs one double-sided pass; two transparent passes invalidate its material every frame. */}
        <meshBasicMaterial ref={material} map={initialTexture} color={tint} transparent opacity={opacity} alphaTest={0.5}
          side={DoubleSide} forceSinglePass depthWrite={opacity === 1} toneMapped={false} />
      </mesh>
      {actionTexture && <mesh ref={actionBody} visible={false} onClick={onClick} raycast={onClick ? undefined : NO_RAYCAST}>
        <planeGeometry /><meshBasicMaterial map={actionTexture} color={tint} transparent opacity={opacity} alphaTest={.5} side={DoubleSide} forceSinglePass depthWrite={opacity === 1} toneMapped={false} />
      </mesh>}
    </Billboard>

  </group>;
}
