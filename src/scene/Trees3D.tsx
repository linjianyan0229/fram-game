import { StaticGeometry } from './StaticGeometry';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import manifest from '../../ASSET_MANIFEST.json';
import { ASSETS } from '../config/assets';
import { configurePixelTexture, loadPixelTexture } from '../engine/textureLoader';
import type { OrchardStage, OrchardTreeType } from '../types/game';
import { ContactShadow } from './PixelSprite';
import { NO_RAYCAST } from './sceneUtils';

export type Tree3DType = 'tree_oak' | 'tree_palm' | 'bush_flower' | OrchardTreeType;
export interface Tree3DProps {
  type: Tree3DType;
  stage?: OrchardStage;
  readyFruits?: number;
  goldenFruits?: number;
  windPhase?: number;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}

const FALLBACK_CANOPY_SOURCES = { oak: ASSETS.props.oak, palm: ASSETS.props.palm, flower: ASSETS.props.flower } as const;
const TIER2_CANOPY_PATHS = {
  oak: '/assets/sprites/foliage/canopy_oak.png',
  fruit: '/assets/sprites/foliage/canopy_fruit.png',
  palm: '/assets/sprites/foliage/canopy_palm.png',
} as const;
// Enable the pack only after all three PNGs have complete manifest entries.
// Vite HMR / the next refresh or build picks up registration without code edits.
const tier2CanopiesReady = Object.values(TIER2_CANOPY_PATHS).every((path) => manifest.assets.some((asset) =>
  asset.path === path && Number.isInteger(asset.width) && asset.width > 0 && Number.isInteger(asset.height) && asset.height > 0));
export const CANOPY_SOURCES = {
  oak: tier2CanopiesReady ? TIER2_CANOPY_PATHS.oak : FALLBACK_CANOPY_SOURCES.oak,
  fruit: tier2CanopiesReady ? TIER2_CANOPY_PATHS.fruit : FALLBACK_CANOPY_SOURCES.oak,
  palm: tier2CanopiesReady ? TIER2_CANOPY_PATHS.palm : FALLBACK_CANOPY_SOURCES.palm,
  flower: FALLBACK_CANOPY_SOURCES.flower,
} as const;
const nativeCanopyPaths = new Set<string>(tier2CanopiesReady ? Object.values(TIER2_CANOPY_PATHS) : []);
const canopyCache = new Map<string, THREE.Texture>();

function canopyTexture(path: string) {
  const cached = canopyCache.get(path);
  if (cached) return cached;
  if (nativeCanopyPaths.has(path)) {
    // Native canopy PNGs contain leaves only; preserve their full color/alpha.
    const texture = loadPixelTexture(path);
    texture.name = `phase3-native-canopy:${path}`;
    texture.userData = { ...texture.userData, sourcePath: path, extraction: 'native-canopy', tier2Fallback: false };
    canopyCache.set(path, texture);
    return texture;
  }
  // Start transparent rather than flashing the original trunk / painted fruit.
  const top = path === FALLBACK_CANOPY_SOURCES.flower ? 48 : 8;
  const bottom = path === FALLBACK_CANOPY_SOURCES.flower ? 238 : path === FALLBACK_CANOPY_SOURCES.palm ? 243 : 268;
  const canvas = document.createElement('canvas');
  canvas.width = path === FALLBACK_CANOPY_SOURCES.flower ? 256 : 384; canvas.height = bottom - top;
  const texture = configurePixelTexture(new THREE.CanvasTexture(canvas));
  texture.name = `phase3-extracted-canopy:${path}`;
  texture.userData = { sourcePath: path, extraction: 'green-leaves-only', tier2Fallback: true };
  canopyCache.set(path, texture);
  const image = new Image();
  image.onload = () => {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const r = pixels.data[i]; const g = pixels.data[i + 1]; const b = pixels.data[i + 2];
      if (g < r * 1.025 || g < b * 1.12) pixels.data[i + 3] = 0;
    }
    context.putImageData(pixels, 0, 0);
    texture.image = canvas; texture.needsUpdate = true; texture.userData.ready = true;
  };
  image.src = path;
  return texture;
}

function Branch({ name, from, to, radius, wood }: { name: string; from: [number, number, number]; to: [number, number, number]; radius: number; wood: THREE.Texture }) {
  const transform = (() => {
    const a = new THREE.Vector3(...from); const b = new THREE.Vector3(...to); const vector = b.clone().sub(a);
    return { position: a.add(b).multiplyScalar(0.5), quaternion: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector.clone().normalize()), length: vector.length() };
  })();
  return <mesh name={name} position={transform.position} quaternion={transform.quaternion} castShadow={/trunk/.test(name)} receiveShadow userData={{ geometryKind: 'tapered-wood', texturePath: ASSETS.textures.wood }}>
    <cylinderGeometry args={[radius * 0.62, radius, transform.length, 7]} /><meshStandardMaterial map={wood} color="#a98155" roughness={1} />
  </mesh>;
}

const FRUIT_COLORS: Partial<Record<Tree3DType, string>> = { apple_tree: '#e95338', orange_tree: '#ffa834', coconut_tree: '#d7ac55', golden_peach_tree: '#ffd271' };

export const Tree3D = memo(function Tree3D({ type, stage = 'fruiting', readyFruits = type === 'tree_palm' ? 3 : 0, goldenFruits = 0, windPhase = 0, onClick }: Tree3DProps) {
  const palm = type === 'tree_palm' || type === 'coconut_tree';
  const bush = type === 'bush_flower';
  const seedling = stage === 'seedling';
  const growing = stage === 'growing';
  const height = bush ? 0.82 : seedling ? 0.8 : growing ? 1.5 : palm ? 2.55 : type === 'tree_oak' ? 2.4 : 2.2;
  const canopyWidth = height * (palm ? 0.86 : bush ? 1.35 : 0.85);
  const canopyHeight = height * (palm ? 0.43 : 0.61);
  const canopyGeometry = useMemo(() => {
    const planes = [0, 1].flatMap(layer => [0, 1, 2].map(plane => {
      const geometry = new THREE.PlaneGeometry(canopyWidth, canopyHeight, 8, 6);
      const matrix = new THREE.Matrix4().compose(new THREE.Vector3(0, canopyHeight * (.27 + layer * .22), 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(layer ? .12 : -.06, plane * Math.PI / 3 + layer * Math.PI / 6, 0)),
        new THREE.Vector3(layer ? .78 : 1, layer ? .78 : 1, 1));
      return geometry.applyMatrix4(matrix);
    }));
    const merged = mergeGeometries(planes)!; planes.forEach(p => p.dispose()); return merged;
  }, [canopyWidth, canopyHeight]);
  useEffect(() => () => canopyGeometry.dispose(), [canopyGeometry]);
  const trunkHeight = height * (palm ? 0.8 : 0.66);
  const source = palm ? CANOPY_SOURCES.palm : bush ? CANOPY_SOURCES.flower : type === 'tree_oak' ? CANOPY_SOURCES.oak : CANOPY_SOURCES.fruit;
  const tier2Fallback = !nativeCanopyPaths.has(source);
  const texture = useMemo(() => canopyTexture(source), [source]);
  const wood = useMemo(() => loadPixelTexture(ASSETS.textures.wood, [1, 2]), []);
  const crown = useRef<THREE.Group>(null);
  const time = useMemo(() => ({ value: 0 }), []);
  const material = useMemo(() => {
    const leaves = new THREE.MeshStandardMaterial({ map: texture, side: THREE.DoubleSide, alphaTest: 0.5, roughness: 1, color: type === 'golden_peach_tree' ? '#e2eda8' : type === 'orange_tree' ? '#d2e5a8' : '#ffffff' });
    leaves.name = `tree-leaves-wind:${type}`;
    leaves.userData = { animation: 'vertex-wind', sourcePath: source, uniform: 'uCanopyTime', tier2Fallback };
    leaves.onBeforeCompile = (shader) => {
      shader.uniforms.uCanopyTime = time;
      shader.uniforms.uCanopyPhase = { value: windPhase };
      shader.vertexShader = 'uniform float uCanopyTime;\nuniform float uCanopyPhase;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float canopyWeight = smoothstep(0.0, 1.0, uv.y);
        transformed.x += sin(uCanopyTime * 1.35 + position.y * 3.1 + uCanopyPhase) * 0.038 * canopyWeight;
        transformed.z += cos(uCanopyTime * 1.1 + position.x * 2.4 + uCanopyPhase) * 0.027 * canopyWeight;
      `);
    };
    leaves.customProgramCacheKey = () => 'phase3-canopy-wind-v1';
    return leaves;
  }, [texture, type, source, time, windPhase, tier2Fallback]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => {
    time.value = clock.elapsedTime;
    if (!crown.current) return;
    crown.current.rotation.z = Math.sin(clock.elapsedTime * 0.95 + windPhase) * 0.024;
    crown.current.rotation.x = Math.cos(clock.elapsedTime * 0.78 + windPhase) * 0.015;
    crown.current.userData.animationTime = clock.elapsedTime;
    crown.current.userData.windAngle = crown.current.rotation.z;
  });
  // readyGoldenFruits is a subset of readyFruits, not extra fruit.
  const fruits = stage === 'fruiting' ? Math.min(8, Math.max(0, Math.ceil(readyFruits))) : 0;
  const fruitColor = FRUIT_COLORS[type] ?? '#d5b65c';
  const radius = palm ? 0.14 : height * 0.058;
  return <group name={`tree-${type}-3d`} onClick={onClick} userData={{ phase3: true, renderKind: 'trunk-crossed-canopy-3d', treeType: type, stage, canopySource: source, tier2Fallback, readyFruits, goldenFruits }}>
    <ContactShadow radius={canopyWidth * 0.36} opacity={0.18} />
    <StaticGeometry cacheKey={'tree-trunk-' + type + '-' + stage}>
    {palm ? [0, 1, 2].map((i) => <Branch key={i} name={`tree-palm-trunk-${i}`} from={[Math.sin(i * 0.65) * height * 0.07, i * trunkHeight / 3, 0]} to={[Math.sin((i + 1) * 0.65) * height * 0.07, (i + 1) * trunkHeight / 3, 0]} radius={height * (0.055 - i * 0.008)} wood={wood} />) : <>
      <Branch name="tree-tapered-trunk" from={[0, 0, 0]} to={[0, trunkHeight, 0]} radius={height * (bush ? 0.08 : 0.067)} wood={wood} />
      {!seedling && [-1, 1].map((side) => <Branch key={side} name={`tree-branch-${side}`} from={[0, trunkHeight * 0.65, 0]} to={[side * canopyWidth * 0.29, trunkHeight * 1.1, side * 0.13]} radius={height * 0.033} wood={wood} />)}
      {!bush && !seedling && [0, 1, 2].map((i) => { const a = i * Math.PI * 2 / 3; return <Branch key={i} name={`tree-root-${i}`} from={[Math.cos(a) * 0.22, 0.025, Math.sin(a) * 0.22]} to={[0, 0.31, 0]} radius={height * 0.026} wood={wood} />; })}
    </>}
    </StaticGeometry>
    <group ref={crown} name="tree-wind-crown" position={[palm ? height * 0.06 : 0, height * (palm ? 0.64 : 0.48), 0]} userData={{ phase3: true, animation: 'canopy-wind', vertexShaderWind: true, uniform: 'uCanopyTime', windPhase }}>
      <mesh name="tree-crossed-canopy" geometry={canopyGeometry} material={material} receiveShadow raycast={onClick ? undefined : NO_RAYCAST} userData={{ geometryKind: 'crossed-canopy', sourcePath: source, animation: 'vertex-wind', planes: 6 }} />
      {Array.from({ length: fruits }, (_, i) => {
        const angle = i * 2.399963;
        const spread = palm ? 0.19 : canopyWidth * (0.28 + (i % 2) * 0.07);
        const golden = type === 'golden_peach_tree' || i < goldenFruits;
        return <group key={i} name={`tree-fruit-${i}`} position={[Math.cos(angle) * spread, canopyHeight * (palm ? 0.11 : 0.18 + (i % 3) * 0.16), Math.sin(angle) * spread]} userData={{ geometryKind: 'hanging-3d-fruit', treeType: type, golden }}>
          <mesh name={`tree-fruit-sphere-${i}`} receiveShadow scale={palm ? [0.88, 1.13, 0.88] : type === 'golden_peach_tree' ? [1.05, 0.94, 1] : [1, 1, 1]}>
            <sphereGeometry args={[radius, 10, 8]} /><meshStandardMaterial color={golden ? '#ffdb74' : fruitColor} emissive={golden ? '#ffb52e' : '#000000'} emissiveIntensity={golden ? 0.38 : 0} roughness={0.72} />
          </mesh>
          <mesh name={`tree-fruit-stem-${i}`} position={[0, radius * 1.13, 0]} rotation={[0, 0, 0.18]}><cylinderGeometry args={[0.012, 0.015, radius * 0.6, 5]} /><meshStandardMaterial color="#735331" roughness={1} /></mesh>
        </group>;
      })}
      {(stage === 'blooming' || bush) && Array.from({ length: bush ? 7 : 5 }, (_, i) => { const a = i * 2.4; return <mesh key={i} name={`tree-blossom-${i}`} position={[Math.cos(a) * canopyWidth * 0.31, canopyHeight * (0.2 + (i % 3) * 0.18), Math.sin(a) * canopyWidth * 0.31]}><icosahedronGeometry args={[height * 0.045, 0]} /><meshStandardMaterial color={i % 2 ? '#fff3d8' : '#f3b7c5'} roughness={1} /></mesh>; })}
    </group>
  </group>;
});

export function OrchardTree3D(props: Omit<Tree3DProps, 'type'> & { type: OrchardTreeType }) {
  return <Tree3D {...props} />;
}
