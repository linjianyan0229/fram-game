import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Billboard } from '@react-three/drei';
import { StaticGeometry } from './StaticGeometry';
import { useGameStore } from '../store/useGameStore';
import { RENDER_QUALITY } from '../config/renderQuality';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { ASSETS } from '../config/assets';
import type { CoreBuilding } from '../config/gameConfig';
import type { StructureState } from '../types/game';
import { loadPixelTexture } from '../engine/textureLoader';
import { NO_RAYCAST } from './sceneUtils';

export type Building3DType = CoreBuilding | 'hay_trough' | 'deco_lighthouse_mini';
type Click = (event: ThreeEvent<MouseEvent>) => void;
type Vec3 = [number, number, number];
type BuildingProps = { level?: StructureState['level']; onClick?: Click };

// These three files are present in Batch 1 / Batch 3; never request pending Tier 2 art.
export const BUILDING_TEXTURE_PATHS = {
  wood: ASSETS.textures.wood,
  roof: '/assets/textures/tile_roof_shingles.png',
  stone: '/assets/textures/tile_stone_brick.png',
} as const;

function useBuildingTextures() {
  return {
    wood: loadPixelTexture(BUILDING_TEXTURE_PATHS.wood, [2, 2]),
    roof: loadPixelTexture(BUILDING_TEXTURE_PATHS.roof, [2, 1]),
    stone: loadPixelTexture(BUILDING_TEXTURE_PATHS.stone, [2, 3]),
  };
}

function Block({ name, at, size, map, color = '#ffffff', rotation }: { name: string; at: Vec3; size: Vec3; map?: THREE.Texture; color?: string; rotation?: Vec3 }) {
  return <mesh name={name} position={at} rotation={rotation} castShadow={/slope|walls|stone-back|chimney$|foundation|deck|stern-cabin|trough-(bottom|long-wall|end)/.test(name)} receiveShadow>
    <boxGeometry args={size} /><meshStandardMaterial map={map} color={color} roughness={0.92} />
  </mesh>;
}

function Timber({ name, from, to, radius = 0.055, map, color = '#ad7f4e' }: { name: string; from: Vec3; to: Vec3; radius?: number; map?: THREE.Texture; color?: string }) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const direction = b.clone().sub(a);
  const midpoint = a.add(b).multiplyScalar(.5), length = direction.length();
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  return <mesh name={name} position={midpoint} quaternion={quaternion} castShadow={/support|mast$/.test(name)} receiveShadow>
    <cylinderGeometry args={[radius * 0.85, radius, length, 6]} /><meshStandardMaterial map={map} color={color} roughness={1} />
  </mesh>;
}

function GableRoof({ name, width, depth, rise, y, roof, wood }: { name: string; width: number; depth: number; rise: number; y: number; roof: THREE.Texture; wood: THREE.Texture }) {
  const geometry = (() => {
    const triangle = new THREE.Shape();
    triangle.moveTo(-width / 2, 0); triangle.lineTo(width / 2, 0); triangle.lineTo(0, rise); triangle.closePath();
    return new THREE.ExtrudeGeometry(triangle, { depth: depth * 0.88, bevelEnabled: false }).translate(0, y, -depth * 0.44);
  })();
  const slope = Math.atan2(rise, width / 2);
  const length = Math.hypot(width / 2, rise) + 0.08;
  return <group name={name} userData={{ geometryKind: 'gable-roof', texturePath: BUILDING_TEXTURE_PATHS.roof }}>
    <mesh geometry={geometry} castShadow receiveShadow><meshStandardMaterial map={wood} color="#c29b69" roughness={1} /></mesh>
    {[-1, 1].map((side) => <Block key={side} name={`${name}-slope-${side}`} at={[side * width / 4, y + rise / 2 + 0.04, 0]} size={[length, 0.11, depth]} rotation={[0, 0, -side * slope]} map={roof} />)}
    <Block name={`${name}-ridge`} at={[0, y + rise + 0.06, 0]} size={[0.13, 0.12, depth + 0.06]} map={wood} color="#906448" />
  </group>;
}

function WarmWindow({ name, at, rotation = [0, 0, 0] }: { name: string; at: Vec3; rotation?: Vec3 }) {
  return <group name={name} position={at} rotation={rotation}>
    <Block name={`${name}-frame`} at={[0, 0, 0]} size={[0.38, 0.39, 0.055]} color="#68462c" />
    <mesh position={[0, 0, 0.031]}><boxGeometry args={[0.28, 0.29, 0.025]} /><meshStandardMaterial color="#ffdb83" emissive="#ffbd4a" emissiveIntensity={0.65} roughness={0.6} /></mesh>
    <Block name={`${name}-mullion`} at={[0, 0, 0.052]} size={[0.035, 0.3, 0.025]} color="#805936" />
  </group>;
}

// Shared vertex alpha keeps the lantern and star visible even with dynamic lights off.
const glowPlane = new THREE.PlaneGeometry(1, 1, 12, 12);
const vertices = glowPlane.attributes.position;
const glowColors = new Float32Array(vertices.count * 4);
for (let i = 0; i < vertices.count; i++) {
  const r = 2 * Math.hypot(vertices.getX(i), vertices.getY(i));
  glowColors.set([1, 1, 1, Math.max(0, 1 - r) ** 2], 4 * i);
}
glowPlane.setAttribute('color', new THREE.BufferAttribute(glowColors, 4));
const glowMaterial = new THREE.MeshBasicMaterial({ color: '#ffc353', vertexColors: true, transparent: true,
  depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });

function WarmGlow({ name, size, offset = 0 }: { name: string; size: number; offset?: number }) {
  return <mesh name={name} geometry={glowPlane} material={glowMaterial} position={[0, 0, offset]}
    scale={size} dispose={null} raycast={NO_RAYCAST} />;
}

const star = new THREE.Shape(Array.from({ length: 10 }, (_, i) => {
  const angle = i * Math.PI / 5;
  const radius = i % 2 ? .1 : .21;
  return new THREE.Vector2(Math.sin(angle) * radius, Math.cos(angle) * radius);
}));
const badgeHeight: Record<CoreBuilding, number> = { barn_shed: 2.43, smithy: 2.51, watchtower: 3.06 };

function CoreModel({ type, level = 1, onClick, children }: BuildingProps & { type: CoreBuilding; children: ReactNode }) {
  const max = level === 3;
  return <group name={'building-' + type + '-3d'} scale={max ? 1.08 : level === 2 ? 1.04 : 1}
    userData={{ phase3: true, renderKind: 'compound-3d', buildingType: type, level }} onClick={onClick}>
    {children}
    {level > 1 && <Billboard position={[0, badgeHeight[type], 0]}>
      <group name={'upgrade-badge-' + type + '-lv' + level} userData={{ level, buildingType: type }}>
        {max && <WarmGlow name="upgrade-star-halo" size={1.65} />}
        <StaticGeometry cacheKey={max ? 'upgrade-gold' : 'upgrade-silver'} basic>
          <mesh position={[0, 0, .005]}><circleGeometry args={[.277, 6, Math.PI / 2]} /><meshBasicMaterial color="#673f29" /></mesh>
          <mesh position={[0, 0, .01]}><circleGeometry args={[.253, 6, Math.PI / 2]} /><meshBasicMaterial color={max ? '#ffce50' : '#deaa7e'} /></mesh>
          <mesh position={[0, 0, .015]}><circleGeometry args={[.21, 6, Math.PI / 2]} /><meshBasicMaterial color={max ? '#a55416' : '#265360'} /></mesh>
          {max ? <mesh position={[0, 0, .02]}><shapeGeometry args={[star]} /><meshBasicMaterial color="#fff5a1" /></mesh>
            : [-1, 1].flatMap(side => [-.065, .04].map(y => <mesh key={side + ',' + y} position={[side * .061, y, .02]} rotation={[0, 0, -side * .52]}>
              <planeGeometry args={[.16, .06]} /><meshBasicMaterial color="#e0f7ff" />
            </mesh>))}
          {max && [-1, 1].map(side => <mesh key={side} position={[side * .34, side * .085, .02]} scale={[.19, .32, 1]}>
            <shapeGeometry args={[star]} /><meshBasicMaterial color="#ffed93" />
          </mesh>)}
        </StaticGeometry>
      </group>
    </Billboard>}
  </group>;
}

export const Barn3D = memo(function Barn3D(props: BuildingProps) {
  const { wood, roof, stone } = useBuildingTextures();
  return <CoreModel type="barn_shed" {...props}>
    <StaticGeometry cacheKey="barn">
    <Block name="barn-foundation" at={[0, 0.07, 0]} size={[1.65, 0.14, 1.4]} map={stone} />
    <Block name="barn-timber-walls" at={[0, 0.72, 0]} size={[1.5, 1.2, 1.24]} map={wood} color="#bd8a61" />
    {[-1, 1].flatMap((x) => [-1, 1].map((z) => <Block key={`${x},${z}`} name={`barn-post-${x}-${z}`} at={[x * 0.72, 0.75, z * 0.61]} size={[0.11, 1.27, 0.11]} map={wood} color="#705037" />))}
    <GableRoof name="barn-roof" width={1.85} depth={1.62} rise={0.58} y={1.3} roof={roof} wood={wood} />
    {[-1, 1].map((side) => <Block key={side} name={`barn-door-${side}`} at={[side * 0.22, 0.55, 0.647]} size={[0.42, 0.92, 0.065]} map={wood} color="#805038" />)}
    <Timber name="barn-door-brace-left" from={[-0.42, 0.13, 0.69]} to={[0.42, 0.97, 0.69]} radius={0.026} color="#eed3a1" />
    <Timber name="barn-door-brace-right" from={[0.42, 0.13, 0.695]} to={[-0.42, 0.97, 0.695]} radius={0.026} color="#eed3a1" />
    <WarmWindow name="barn-window-left" at={[-0.77, 0.92, 0]} rotation={[0, -Math.PI / 2, 0]} />
    <WarmWindow name="barn-window-right" at={[0.77, 0.92, 0]} rotation={[0, Math.PI / 2, 0]} />
    <WarmWindow name="barn-window-back" at={[0, 0.91, -0.64]} rotation={[0, Math.PI, 0]} />
    </StaticGeometry>
  </CoreModel>;
});

function ForgeFire() {
  const flames = useRef<THREE.Group>(null);
  const light = useRef<THREE.PointLight>(null);
  const lights = useGameStore(state => RENDER_QUALITY[state.qualityTier].dynamicLights);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (flames.current) {
      flames.current.scale.set(1 + Math.sin(t * 11) * 0.07, 0.9 + Math.sin(t * 15) * 0.16, 1);
      flames.current.userData.animationTime = t;
    }
    if (light.current) light.current.intensity = 1.2 + Math.sin(t * 13) * 0.24 + Math.sin(t * 21) * 0.1;
  });
  return <group name="smithy-forge" position={[-0.38, 0.3, 0.46]}>
    <Block name="smithy-firebox" at={[0, 0.15, 0]} size={[0.57, 0.43, 0.32]} color="#302b29" />
    <group ref={flames} name="smithy-forge-fire" position={[0, 0.04, 0.18]} userData={{ animation: 'forge-flicker', phase3: true }}>
      <StaticGeometry cacheKey="forge-flames" basic>{[-1, 0, 1].map((i) => <mesh key={i} name={`smithy-flame-${i}`} position={[i * 0.14, 0.16, 0]} raycast={NO_RAYCAST}>
        <coneGeometry args={[0.11, i === 0 ? 0.42 : 0.29, 5]} /><meshBasicMaterial color={i === 0 ? '#ffe58d' : '#ff8d35'} toneMapped={false} />
      </mesh>)}</StaticGeometry>
    </group>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -.27, .2]} raycast={NO_RAYCAST}><circleGeometry args={[.65, 20]} /><meshBasicMaterial color="#ff9b48" transparent opacity={.12} depthWrite={false} /></mesh>
    {lights && <pointLight ref={light} name="smithy-forge-light" position={[0, 0.25, 0.4]} color="#ff9b48" intensity={1.2} distance={3} decay={2} userData={{ animation: 'forge-flicker' }} />}
  </group>;
}

export const Smithy3D = memo(function Smithy3D(props: BuildingProps) {
  const { wood, roof, stone } = useBuildingTextures();
  return <CoreModel type="smithy" {...props}>
    <StaticGeometry cacheKey="smithy">
    <Block name="smithy-foundation" at={[0, 0.08, 0]} size={[1.6, 0.16, 1.4]} map={stone} />
    <Block name="smithy-stone-back" at={[0, 0.68, -0.47]} size={[1.4, 1.12, 0.2]} map={stone} />
    <Block name="smithy-chimney" at={[-0.45, 1.16, -0.13]} size={[0.42, 2.02, 0.45]} map={stone} color="#c9bcad" />
    <Block name="smithy-chimney-cap" at={[-0.45, 2.19, -0.13]} size={[0.54, 0.13, 0.57]} map={stone} color="#817b76" />
    <Block name="smithy-chimney-opening" at={[-0.45, 2.261, -0.13]} size={[0.29, 0.012, 0.31]} color="#343034" />
    <GableRoof name="smithy-roof" width={1.65} depth={1.5} rise={0.37} y={1.24} roof={roof} wood={wood} />
    {[-1, 1].map((side) => <Block key={side} name={`smithy-porch-post-${side}`} at={[side * 0.68, 0.7, 0.58]} size={[0.095, 1.25, 0.095]} map={wood} />)}

    <Block name="smithy-anvil-stump" at={[0.43, 0.29, 0.35]} size={[0.32, 0.4, 0.35]} map={wood} color="#876447" />
    <Block name="smithy-anvil-foot" at={[0.43, 0.52, 0.35]} size={[0.37, 0.08, 0.28]} color="#485967" />
    <Block name="smithy-anvil-waist" at={[0.43, 0.62, 0.35]} size={[0.18, 0.15, 0.18]} color="#35434c" />
    <Block name="smithy-anvil-face" at={[0.43, 0.73, 0.35]} size={[0.5, 0.1, 0.25]} color="#82929c" />
    <mesh name="smithy-anvil-horn" position={[0.76, 0.73, 0.35]} rotation={[0, 0, -Math.PI / 2]}><coneGeometry args={[0.12, 0.24, 5]} /><meshStandardMaterial color="#82929c" roughness={0.6} metalness={0.4} /></mesh>
    <WarmWindow name="smithy-back-window" at={[0.35, 0.91, -0.58]} rotation={[0, Math.PI, 0]} />
    </StaticGeometry>
    <ForgeFire />
  </CoreModel>;
});

export const Watchtower3D = memo(function Watchtower3D(props: BuildingProps) {
  const { wood, roof, stone } = useBuildingTextures();
  return <CoreModel type="watchtower" {...props}>
    <StaticGeometry cacheKey="watchtower">
    {[-1, 1].flatMap((x) => [-1, 1].map((z) => <group key={`${x},${z}`}>
      <Block name={`watchtower-foot-${x}-${z}`} at={[x * 0.45, 0.07, z * 0.45]} size={[0.25, 0.14, 0.25]} map={stone} />
      <Timber name={`watchtower-support-${x}-${z}`} from={[x * 0.45, 0.12, z * 0.45]} to={[x * 0.34, 1.55, z * 0.34]} radius={0.07} map={wood} />
      <Timber name={`watchtower-upper-post-${x}-${z}`} from={[x * 0.45, 1.4, z * 0.45]} to={[x * 0.45, 2.2, z * 0.45]} radius={0.045} map={wood} />
    </group>))}
    <Timber name="watchtower-crossbrace-front" from={[-0.44, 0.2, 0.44]} to={[0.35, 1.35, 0.35]} radius={0.035} map={wood} />
    <Timber name="watchtower-crossbrace-back" from={[0.44, 0.2, -0.44]} to={[-0.35, 1.35, -0.35]} radius={0.035} map={wood} />
    <Block name="watchtower-deck" at={[0, 1.4, 0]} size={[1.2, 0.15, 1.2]} map={wood} />
    {[-1, 1].map((side) => <group key={side}>
      <Block name={`watchtower-rail-x-${side}`} at={[0, 1.75, side * 0.53]} size={[1.17, 0.08, 0.07]} map={wood} />
      <Block name={`watchtower-rail-z-${side}`} at={[side * 0.53, 1.75, 0]} size={[0.07, 0.08, 1.17]} map={wood} />
    </group>)}
    <GableRoof name="watchtower-roof" width={1.42} depth={1.42} rise={0.36} y={2.15} roof={roof} wood={wood} />
    <group name="watchtower-coconut-catapult" position={[0, 1.55, 0.1]} rotation={[0.25, 0, 0]}>
      <Block name="watchtower-catapult-base" at={[0, 0, 0]} size={[0.34, 0.14, 0.45]} map={wood} color="#725039" />
      <Timber name="watchtower-catapult-arm" from={[0, 0, -0.24]} to={[0, 0.4, 0.35]} radius={0.04} map={wood} />
      <mesh name="watchtower-loaded-coconut" position={[0, 0.4, 0.35]}><sphereGeometry args={[0.13, 8, 6]} /><meshStandardMaterial color="#b8914d" roughness={1} /></mesh>
    </group>
    {[-1, 1].map((side) => <Timber key={side} name={`watchtower-ladder-rail-${side}`} from={[side * 0.2, 0.05, -0.73]} to={[side * 0.2, 1.4, -0.53]} radius={0.027} map={wood} />)}
    {Array.from({ length: 7 }, (_, i) => <Block key={i} name={`watchtower-ladder-rung-${i}`} at={[0, 0.18 + i * 0.18, -0.71 + i * 0.027]} size={[0.43, 0.045, 0.05]} map={wood} />)}
    </StaticGeometry>
  </CoreModel>;
});

export const HayTrough3D = memo(function HayTrough3D({ onClick }: { onClick?: Click }) {
  const { wood } = useBuildingTextures();
  return <group name="building-hay_trough-3d" userData={{ phase3: true, renderKind: 'compound-3d', buildingType: 'hay_trough' }} onClick={onClick}>
    <StaticGeometry cacheKey="trough">
    <Block name="trough-bottom" at={[0, 0.2, 0]} size={[1.04, 0.09, 0.54]} map={wood} color="#9c7148" />
    {[-1, 1].map((side) => <group key={side}>
      <Block name={`trough-long-wall-${side}`} at={[0, 0.36, side * 0.28]} size={[1.15, 0.34, 0.07]} map={wood} rotation={[side * 0.12, 0, 0]} />
      <Block name={`trough-end-${side}`} at={[side * 0.54, 0.35, 0]} size={[0.07, 0.3, 0.56]} map={wood} />
      <Block name={`trough-leg-${side}`} at={[side * 0.35, 0.1, 0]} size={[0.1, 0.2, 0.47]} map={wood} color="#705039" />
    </group>)}
    <Block name="trough-hay-bed" at={[0, 0.4, 0]} size={[0.98, 0.13, 0.42]} color="#d7b85a" />
    {Array.from({ length: 9 }, (_, i) => <Block key={i} name={`trough-hay-blade-${i}`} at={[-0.44 + i * 0.11, 0.51 + (i % 3) * 0.02, (i % 2 ? 1 : -1) * 0.065]} size={[0.035, 0.09, 0.4]} rotation={[0, (i % 3 - 1) * 0.28, 0.12]} color={i % 2 ? '#f5d884' : '#bfa04b'} />)}
    </StaticGeometry>
  </group>;
});

function MiniLighthouse3D({ onClick }: { onClick?: Click }) {
  const { wood, stone } = useBuildingTextures();
  return <group name="building-deco_lighthouse_mini-3d" userData={{ buildingType: 'deco_lighthouse_mini', renderKind: 'compound-3d' }} onClick={onClick}>
    <StaticGeometry cacheKey="mini-lighthouse">
      <mesh position={[0, .09, 0]} castShadow><cylinderGeometry args={[.395, .435, .18, 12]} /><meshStandardMaterial map={stone} color="#ecd2a2" /></mesh>
      {['#fff8de', '#ca5138', '#fff8de', '#ca5138', '#fff8de'].map((color, i) => <mesh key={i} position={[0, .3 + .24 * i, 0]} castShadow>
        <cylinderGeometry args={[.332 - .028 * i, .36 - .028 * i, .24, 12]} /><meshStandardMaterial color={color} roughness={.96} />
      </mesh>)}
      <Block name="mini-door" at={[0, .36, .34]} size={[.21, .39, .065]} map={wood} color="#855534" />
      <Block name="mini-lintel" at={[0, .575, .34]} size={[.28, .05, .095]} map={wood} />
      {[0, Math.PI / 2, Math.PI, -Math.PI / 2].map(angle => <group key={angle} rotation={[0, angle, 0]}>
        <group position={[0, .79, .29]} scale={.44}><WarmWindow name="mini-window" at={[0, 0, 0]} /></group>
      </group>)}
      <mesh position={[0, 1.41, 0]} castShadow><cylinderGeometry args={[.41, .32, .115, 12]} /><meshStandardMaterial map={wood} color="#a06c49" /></mesh>
      <mesh position={[0, 1.63, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[.38, .021, 5, 12]} /><meshStandardMaterial color="#834c28" /></mesh>
      {Array.from({ length: 12 }, (_, i) => <group key={i} rotation={[0, i * Math.PI / 6, 0]}>
        <Block name="mini-railing" at={[0, 1.55, .38]} size={[.027, .17, .027]} color="#915f38" />
        {i % 2 === 0 && <Block name="mini-lantern-post" at={[0, 1.69, .215]} size={[.032, .45, .032]} color="#99562d" />}
      </group>)}
      <mesh position={[0, 1.69, 0]}><cylinderGeometry args={[.199, .199, .43, 12]} /><meshStandardMaterial color="#ffcb60" emissive="#ffbb3e" emissiveIntensity={1.6} /></mesh>
      <mesh position={[0, 1.91, 0]}><cylinderGeometry args={[.292, .292, .05, 12]} /><meshStandardMaterial color="#89422b" /></mesh>
      <mesh position={[0, 1.93, 0]} scale={[1, .72, 1]} castShadow><sphereGeometry args={[.283, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color="#d27642" metalness={.25} roughness={.52} /></mesh>
      <mesh position={[0, 2.165, 0]}><octahedronGeometry args={[.068]} /><meshStandardMaterial color="#ffc464" /></mesh>
    </StaticGeometry>
    <Billboard position={[0, 1.7, 0]}><WarmGlow name="mini-lighthouse-glow" size={2.12} offset={.24} /></Billboard>
  </group>;
}

export const Building3D = memo(function Building3D({ type, level, onClick }: BuildingProps & { type: Building3DType }) {
  switch (type) {
    case 'barn_shed': return <Barn3D level={level} onClick={onClick} />;
    case 'smithy': return <Smithy3D level={level} onClick={onClick} />;
    case 'watchtower': return <Watchtower3D level={level} onClick={onClick} />;
    case 'deco_lighthouse_mini': return <MiniLighthouse3D onClick={onClick} />;
    case 'hay_trough': return <HayTrough3D onClick={onClick} />;
  }
});

export const Lighthouse3D = memo(function Lighthouse3D({ onClick, healthRatio = 1 }: { onClick?: Click; healthRatio?: number }) {
  const lights = useGameStore(state => RENDER_QUALITY[state.qualityTier].dynamicLights);
  const { wood, roof, stone } = useBuildingTextures();
  const rotor = useRef<THREE.Group>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    if (!rotor.current) return;
    rotor.current.rotation.y = clock.elapsedTime * 0.45;
    rotor.current.userData.animationTime = clock.elapsedTime;
  });
  return <group name="building-lighthouse-3d" userData={{ phase3: true, renderKind: 'compound-3d', buildingType: 'lighthouse', healthRatio }} onClick={onClick}>
    <StaticGeometry cacheKey={healthRatio < .3 ? "lighthouse-damaged" : "lighthouse"}>
    <mesh name="lighthouse-stone-base" position={[0, 0.12, 0]} castShadow receiveShadow><cylinderGeometry args={[0.59, 0.69, 0.24, 10]} /><meshStandardMaterial map={stone} roughness={1} /></mesh>
    <mesh name="lighthouse-tapered-tower" position={[0, 1.12, 0]} castShadow receiveShadow><cylinderGeometry args={[0.34, 0.51, 1.82, 12]} /><meshStandardMaterial map={stone} color={healthRatio < 0.3 ? '#bcb3a6' : '#fff3d9'} roughness={1} /></mesh>
    {[0.85, 1.52].map((y, i) => <mesh key={i} name={`lighthouse-red-band-${i}`} position={[0, y, 0]} castShadow><cylinderGeometry args={[0.525 - (y - 0.13) * 0.0934, 0.525 - (y - 0.29) * 0.0934, 0.16, 12]} /><meshStandardMaterial color="#bd674c" map={stone} roughness={0.9} /></mesh>)}
    <Block name="lighthouse-door" at={[0, 0.51, 0.46]} size={[0.27, 0.57, 0.08]} map={wood} color="#795239" />
    <WarmWindow name="lighthouse-window" at={[0, 1.63, 0.367]} />
    <mesh name="lighthouse-balcony" position={[0, 2.08, 0]} castShadow><cylinderGeometry args={[0.58, 0.53, 0.13, 12]} /><meshStandardMaterial map={stone} color="#d2bd96" roughness={1} /></mesh>

    {Array.from({ length: 6 }, (_, i) => { const angle = i * Math.PI / 3; return <Block key={i} name={`lighthouse-lantern-post-${i}`} at={[Math.cos(angle) * 0.35, 2.37, Math.sin(angle) * 0.35]} size={[0.04, 0.52, 0.04]} map={wood} color="#765d42" />; })}
    <mesh name="lighthouse-roof" position={[0, 2.75, 0]} castShadow><coneGeometry args={[0.55, 0.35, 10]} /><meshStandardMaterial map={roof} color="#d6956b" roughness={1} /></mesh>


    </StaticGeometry>
    <mesh name="lighthouse-lantern-glass" position={[0, 2.37, 0]} raycast={NO_RAYCAST}><cylinderGeometry args={[0.35, 0.35, 0.49, 10, 1, true]} /><meshStandardMaterial color="#ffdf94" transparent opacity={0.23} depthWrite={false} roughness={0.25} side={THREE.DoubleSide} /></mesh>
    <mesh name="lighthouse-lantern-core" position={[0, 2.35, 0]} raycast={NO_RAYCAST}><sphereGeometry args={[0.16, 10, 8]} /><meshBasicMaterial color="#ffe5a1" toneMapped={false} /></mesh>
    {lights && <pointLight name="lighthouse-lantern-light" position={[0, 2.36, 0]} color="#ffdc8a" intensity={1.1} distance={3.5} />}
    <group ref={rotor} name="lighthouse-rotating-light" position={[0, 2.36, 0]} userData={{ animation: 'rotating-beacon', radiansPerSecond: 0.45 }}>
      <primitive object={target} name="lighthouse-beam-target" position={[5, -0.15, 0]} />
      {lights && <spotLight name="lighthouse-beacon-spot" target={target} color="#ffdb8b" intensity={7} distance={7} angle={0.2} penumbra={0.8} decay={1.5} />}
      <mesh name="lighthouse-beam" position={[2.1, 0, 0]} rotation={[0, 0, Math.PI / 2]} raycast={NO_RAYCAST} userData={{ animation: 'rotating-beacon', geometryKind: 'volumetric-cone' }}>
        <coneGeometry args={[0.65, 4.2, 24, 1, true]} /><meshBasicMaterial color="#ffdf99" transparent opacity={0.075} depthWrite={false} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
    </group>
  </group>;
});

const HULL_OUTLINE: ReadonlyArray<readonly [number, number]> = [[1.7, 0], [1.06, 0.49], [0.15, 0.66], [-0.9, 0.6], [-1.43, 0.35], [-1.43, -0.35], [-0.9, -0.6], [0.15, -0.66], [1.06, -0.49]];

function makeHullGeometry() {
  const positions: number[] = []; const uvs: number[] = []; const indices: number[] = [];
  const count = HULL_OUTLINE.length;
  for (let ring = 0; ring < 2; ring++) {
    for (let i = 0; i <= count; i++) {
      const [x, z] = HULL_OUTLINE[i % count];
      positions.push(x * (ring ? 1 : 0.67), ring ? 0.56 : -0.2, z * (ring ? 1 : 0.58));
      uvs.push(i / count * 3, ring);
    }
  }
  for (let i = 0; i < count; i++) {
    const top = i + count + 1;
    indices.push(i, top, i + 1, i + 1, top, top + 1);
    if (i > 0 && i < count - 1) indices.push(0, i + 1, i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function makeSailGeometry() {
  const geometry = new THREE.PlaneGeometry(1.85, 1.65, 12, 10);
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < positions.count; i++) {
    const u = uv.getX(i); const v = uv.getY(i);
    positions.setX(i, positions.getX(i) * (0.78 + 0.22 * v));
    positions.setZ(i, Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.3);
  }
  positions.needsUpdate = true; geometry.computeVertexNormals();
  return geometry;
}

export const SailingShip3D = memo(function SailingShip3D({ pirate = false, onClick }: { pirate?: boolean; onClick?: Click }) {
  const { wood, roof, stone } = useBuildingTextures();
  const hull = useMemo(makeHullGeometry, []);
  const sail = useMemo(makeSailGeometry, []);
  const deck = useMemo(() => new THREE.ShapeGeometry(new THREE.Shape(HULL_OUTLINE.map(([x, z]) => new THREE.Vector2(x, -z)))), []);
  useEffect(() => () => { hull.dispose(); deck.dispose(); sail.dispose(); }, [hull, deck, sail]);
  const emblem = useMemo(() => pirate ? loadPixelTexture(ASSETS.icons.skull_cross) : null, [pirate]);
  const cloth = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (!cloth.current) return;
    cloth.current.rotation.y = Math.sin(clock.elapsedTime * 1.1) * 0.035;
    cloth.current.userData.animationTime = clock.elapsedTime;
  });
  const prefix = pirate ? 'pirate' : 'merchant';
  return <group name={`${prefix}-ship-model-3d`} userData={{ phase3: true, renderKind: 'compound-3d', vesselType: prefix }} onClick={onClick}>
    <StaticGeometry cacheKey={prefix + "-ship"}>
    <mesh name={`${prefix}-ship-hull`} geometry={hull} castShadow receiveShadow userData={{ geometryKind: 'tapered-closed-hull', texturePath: BUILDING_TEXTURE_PATHS.wood }}>
      <meshStandardMaterial map={wood} color={pirate ? '#65544a' : '#bb8558'} roughness={0.85} side={THREE.DoubleSide} />
    </mesh>
    <mesh name={`${prefix}-ship-deck`} geometry={deck} position={[0, 0.57, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><meshStandardMaterial map={wood} color="#dec39a" roughness={1} side={THREE.DoubleSide} /></mesh>
    {HULL_OUTLINE.map(([x, z], i) => { const next = HULL_OUTLINE[(i + 1) % HULL_OUTLINE.length]; return <Timber key={i} name={`${prefix}-gunwale-${i}`} from={[x, 0.65, z]} to={[next[0], 0.65, next[1]]} radius={0.045} map={wood} color={pirate ? '#413c3b' : '#785137'} />; })}
    <Block name={`${prefix}-stern-cabin`} at={[-0.9, 0.88, 0]} size={[0.72, 0.61, 0.83]} map={wood} color={pirate ? '#726257' : '#d5ad77'} />
    <group position={[-0.9, 0, 0]}><GableRoof name={`${prefix}-cabin-roof`} width={0.86} depth={1.0} rise={0.22} y={1.18} roof={roof} wood={wood} /></group>
    <WarmWindow name={`${prefix}-cabin-window`} at={[-0.88, 0.94, 0.43]} />
    <Timber name={`${prefix}-mast`} from={[-0.05, 0.58, 0]} to={[-0.05, 3.22, 0]} radius={0.058} map={wood} color="#997047" />
    <Timber name={`${prefix}-yardarm`} from={[-1.02, 2.94, 0]} to={[0.93, 2.94, 0]} radius={0.035} map={wood} />


    {[-1, 1].map((side) => <Timber key={side} name={`${prefix}-rigging-${side}`} from={[-0.05, 3.12, 0]} to={[side * 1.3, 0.65, side * 0.34]} radius={0.012} color="#d2bc8a" />)}
    <Block name={`${prefix}-cargo-crate`} at={[0.89, 0.78, 0.07]} size={[0.4, 0.4, 0.42]} map={wood} color="#be935c" />
    <Block name={`${prefix}-cargo-ballast`} at={[0.47, 0.66, -0.36]} size={[0.23, 0.16, 0.24]} map={stone} color="#aba9a1" />
    <mesh name={`${prefix}-mast-pennant`} position={[0.18, 3.13, 0]}><planeGeometry args={[0.48, 0.22, 2, 1]} /><meshStandardMaterial color={pirate ? '#b8514b' : '#cc7958'} roughness={1} side={THREE.DoubleSide} /></mesh>
    </StaticGeometry>
    <mesh ref={cloth} name={`${prefix}-ship-bowed-sail`} geometry={sail} position={[-0.05, 2.08, 0.055]} castShadow receiveShadow userData={{ geometryKind: 'curved-sail', animation: 'sail-billow' }}>
      <meshStandardMaterial color={pirate ? '#42454f' : '#fff4d1'} roughness={1} side={THREE.DoubleSide} />
    </mesh>
    {emblem && [-1, 1].map((side) => <mesh key={side} name={`pirate-sail-emblem-${side}`} position={[-0.05, 2.1, side === 1 ? 0.37 : 0.045]} rotation={[0, side === 1 ? 0 : Math.PI, 0]} raycast={NO_RAYCAST}>
      <planeGeometry args={[0.58, 0.58]} /><meshBasicMaterial map={emblem} transparent alphaTest={0.5} toneMapped={false} />
    </mesh>)}
  </group>;
});

export function ShipWake3D({ name = 'ship-wake', width = 1, length = 1 }: { name?: string; width?: number; length?: number }) {
  const wake = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!wake.current) return;
    wake.current.children.forEach((child, i) => {
      const phase = (clock.elapsedTime * 0.28 + i / 2) % 1;
      child.scale.set(length * (1.55 + phase * 0.5), width * (0.58 + phase * 0.25), 1);
      ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.2;
    });
  });
  return <group ref={wake} name={name} userData={{ phase3: true, animation: 'hull-ripples' }}>
    {[0, 1].map((i) => <mesh key={i} name={`${name}-${i}`} rotation={[-Math.PI / 2, 0, 0]} raycast={NO_RAYCAST}>
      <ringGeometry args={[0.94, 1, 48]} /><meshBasicMaterial color="#d5fff4" transparent opacity={0.1} depthWrite={false} />
    </mesh>)}
  </group>;
}
