import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BackSide, Color, Object3D, Vector3 } from 'three';
import type { Group, InstancedMesh, Mesh, MeshBasicMaterial } from 'three';
import { islandWorldCenter, NO_RAYCAST, OCEAN_Y } from './sceneUtils';
import { useGameStore } from '../store/useGameStore';
import { RENDER_QUALITY } from '../config/renderQuality';

export const CLOUDS = Array.from({ length: 7 }, (_, i) => ({
  x: -29 + i * 10, y: 13 + (i % 3) * 2, z: -24 + (i % 4) * 10,
  scale: 0.8 + (i % 3) * 0.2, speed: 0.1 + i * 0.008,
}));
export function cloudPosition(index: number, time: number, target: Vector3) {
  const cloud = CLOUDS[index];
  return target.set(((cloud.x + time * cloud.speed + 65) % 130) - 65,
    cloud.y + Math.sin(time * 0.23 + index) * 0.16, cloud.z);
}
const PUFFS = [
  [-1.22, 0, 0, 1.28, 0.8, 1.02], [0, 0.44, 0, 1.5, 1.03, 1.13],
  [1.3, 0, 0.1, 1.2, 0.75, 0.93], [-0.3, -0.12, 0.7, 1.2, 0.67, 0.95],
  [0.5, 0.18, -0.55, 1.04, 0.81, 0.96],
];
const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  varying vec3 vDirection;
  void main() {
    vec3 dir = normalize(vDirection);
    float h = smoothstep(-0.06, 0.65, dir.y);
    vec3 color = mix(uHorizon, uTop, h);
    float sun = pow(max(dot(dir, normalize(vec3(10.0, 18.0, 8.0))), 0.0), 72.0);
    color += vec3(0.2, 0.14, 0.055) * sun;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function Seagulls() {
  const mesh = useRef<InstancedMesh>(null);
  const data = useMemo(() => {
    const birds = Array.from({ length: 4 }, () => {
      const root = new Object3D(); const left = new Object3D(), right = new Object3D();
      const pieces: Object3D[] = [];
      const part = (parent: Object3D, at: number[], scale: number[], color: string, rotation = 0) => {
        const object = new Object3D(); object.position.set(at[0], at[1], at[2]); object.scale.set(scale[0], scale[1], scale[2]); object.rotation.y = rotation;
        object.userData.color = color; parent.add(object); pieces.push(object);
      };
      part(root, [0, 0, 0], [.095, .08, .24], '#fffdf1');
      root.add(left, right);
      for (const [side, wing] of [[-1, left], [1, right]] as const) {
        part(wing, [side * .27, .02, -.015], [.32, .025, .115], '#f7fbf9', side * .2);
        part(wing, [side * .5, .02, -.045], [.11, .018, .07], '#9cacb1');
      }
      part(root, [0, .015, .25], [.036, .03, .09], '#e6bc58');
      return { root, left, right, pieces };
    });
    return { birds, color: new Color() };
  }, []);
  useLayoutEffect(() => {
    data.birds.forEach((bird, i) => bird.pieces.forEach((piece, j) => mesh.current?.setColorAt(i * 6 + j, data.color.set(piece.userData.color))));
    if (mesh.current?.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [data]);
  useFrame(({ clock }) => {
    if (!mesh.current) return;
    const t = clock.elapsedTime;
    data.birds.forEach((bird, i) => {
      const a = t * (.09 + i * .009) + i * 1.7;
      bird.root.position.set(-4 + Math.cos(a) * (11 + i * 1.8), 8.4 + i * .7 + Math.sin(a * 2.1) * .5, -8 + Math.sin(a) * (8 + i));
      bird.root.rotation.set(Math.sin(a) * .045, Math.atan2(-Math.sin(a) * (11 + i * 1.8), Math.cos(a) * (8 + i)), -Math.sin(a) * .12);
      bird.root.scale.setScalar(.72 + i * .055);
      const flap = Math.sin(t * (3.7 + i * .16) + i) * .38;
      bird.left.rotation.z = -.08 + flap; bird.right.rotation.z = .08 - flap;
      bird.root.updateMatrixWorld(true);
      bird.pieces.forEach((piece, j) => mesh.current!.setMatrixAt(i * 6 + j, piece.matrixWorld));
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} name="seagull-flock" args={[undefined, undefined, 24]} frustumCulled={false} raycast={NO_RAYCAST} userData={{ role: 'seagulls', count: 4, animation: 'orbit-and-wingbeat' }}>
    <icosahedronGeometry args={[1, 1]} /><meshLambertMaterial />
  </instancedMesh>;
}

function LeapingFish() {
  const root = useRef<Group>(null), fish = useRef<Group>(null), spray = useRef<InstancedMesh>(null);
  const ring = useRef<Mesh>(null), ringMaterial = useRef<MeshBasicMaterial>(null);
  const data = useMemo(() => ({ dummy: new Object3D(), cycle: -1, x: -8, z: 8 }), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime, cycle = Math.floor(t / 19), age = t % 19 - 11;
    if (!root.current || !fish.current || !spray.current || !ring.current || !ringMaterial.current) return;
    if (data.cycle !== cycle) {
      data.cycle = cycle;
      const islands = useGameStore.getState().islands;
      const unlocked = Object.values(islands).filter((island) => island.unlocked);
      const island = unlocked[cycle % Math.max(1, unlocked.length)];
      if (island) {
        const center = islandWorldCenter(island.id, island.gridSize);
        data.x = center[0] - island.gridSize / 2 - 3.3;
        data.z = center[2] + Math.sin(cycle * 2.4) * island.gridSize * 0.35;
      }
      root.current.position.set(data.x, OCEAN_Y, data.z);
    }
    root.current.visible = age >= 0 && age < 2.6;
    if (!root.current.visible) return;
    const jump = age / 1.1;
    fish.current.visible = jump < 1;
    fish.current.position.set((jump - 0.5) * 1.4, Math.sin(Math.min(jump, 1) * Math.PI) * 0.85, 0);
    fish.current.rotation.z = Math.atan2(Math.cos(jump * Math.PI) * 0.85 * Math.PI, 1.4);
    const splashAge = age < 0.55 ? age : age - 1.1;
    spray.current.visible = splashAge >= 0 && splashAge < 0.7;
    if (spray.current.visible) {
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2;
        data.dummy.position.set((age < 0.55 ? -0.7 : 0.7) + Math.cos(a) * splashAge * 0.65,
          Math.max(0, splashAge * (1.8 + (i % 3) * 0.15) - 2.8 * splashAge * splashAge), Math.sin(a) * splashAge * 0.65);
        data.dummy.scale.setScalar(Math.max(0.001, 0.035 * (1 - splashAge / 0.7)));
        data.dummy.updateMatrix(); spray.current.setMatrixAt(i, data.dummy.matrix);
      }
      spray.current.instanceMatrix.needsUpdate = true;
    }
    const ringAge = Math.max(0, age - 1.05);
    ring.current.visible = ringAge > 0;
    ring.current.position.x = 0.7; ring.current.scale.setScalar(0.12 + ringAge * 0.6);
    ringMaterial.current.opacity = Math.max(0, 0.5 * (1 - ringAge / 1.5));
  });
  return <group ref={root} visible={false} name="ocean-fish-leap" userData={{ role: 'fish-leap', intervalSeconds: 19, splashParticles: 8 }}>
    <group ref={fish} name="leaping-fish">
      <mesh scale={[0.19, 0.065, 0.075]} raycast={NO_RAYCAST}>
        <icosahedronGeometry args={[1, 1]} /><meshLambertMaterial color="#80bfc2" />
      </mesh>
      <mesh position={[-0.2, 0, 0]} rotation={[0, 0, -Math.PI / 2]} raycast={NO_RAYCAST}>
        <coneGeometry args={[0.075, 0.12, 3]} /><meshLambertMaterial color="#5a9cae" />
      </mesh>
    </group>
    <instancedMesh ref={spray} name="fish-splash-droplets" args={[undefined, undefined, 8]} frustumCulled={false} raycast={NO_RAYCAST}>
      <icosahedronGeometry args={[1, 0]} /><meshBasicMaterial color="#e5ffff" />
    </instancedMesh>
    <mesh ref={ring} name="fish-splash-ring" rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.07, 0]} raycast={NO_RAYCAST}>
      <ringGeometry args={[0.88, 1, 32]} /><meshBasicMaterial ref={ringMaterial} color="#edfffa" transparent depthWrite={false} />
    </mesh>
  </group>;
}

export const SkyAtmosphere = memo(function SkyAtmosphere() {
  const qualityTier = useGameStore((state) => state.qualityTier);
  const { shadowMapSize } = RENDER_QUALITY[qualityTier];
  const clouds = useRef<InstancedMesh>(null);
  const sky = useMemo(() => ({ uTop: { value: new Color('#a6dbef') }, uHorizon: { value: new Color('#c2e3e9') } }), []);
  const data = useMemo(() => ({ dummy: new Object3D(), center: new Vector3(), color: new Color() }), []);
  useLayoutEffect(() => {
    if (!clouds.current) return;
    CLOUDS.forEach((_, i) => PUFFS.forEach((puff, part) => {
      clouds.current!.setColorAt(i * PUFFS.length + part, data.color.set(puff[1] < 0 ? '#dce8ed' : '#fffdf2'));
    }));
    if (clouds.current.instanceColor) clouds.current.instanceColor.needsUpdate = true;
  }, [data]);
  useFrame(({ clock }) => {
    if (!clouds.current) return;
    CLOUDS.forEach((cloud, i) => {
      cloudPosition(i, clock.elapsedTime, data.center);
      PUFFS.forEach((puff, part) => {
        data.dummy.position.set(data.center.x + puff[0] * cloud.scale, data.center.y + puff[1] * cloud.scale, data.center.z + puff[2] * cloud.scale);
        data.dummy.scale.set(puff[3] * cloud.scale, puff[4] * cloud.scale, puff[5] * cloud.scale);
        data.dummy.updateMatrix(); clouds.current!.setMatrixAt(i * PUFFS.length + part, data.dummy.matrix);
      });
    });
    clouds.current.instanceMatrix.needsUpdate = true;
  });
  return <>
    <color attach="background" args={['#bde4ed']} />
    <fog attach="fog" args={['#c2e3e9', 48, 105]} />
    <group name="sky-atmosphere" userData={{ role: 'sky-atmosphere', cloudClusters: 7, gulls: 4, movingCloudShadows: false, qualityTier }}>
      <mesh name="sky-dome" raycast={NO_RAYCAST} renderOrder={-100}>
        <sphereGeometry name="sky-dome-geometry" args={[150, 24, 16]} />
        <shaderMaterial name="sky-gradient-material" side={BackSide} depthWrite={false} uniforms={sky} vertexShader={skyVertex} fragmentShader={skyFragment} />
      </mesh>
      <hemisphereLight name="sky-hemisphere" args={['#e6f5ff', '#7d9c53', 1.75]} />
      <directionalLight key={shadowMapSize} name="sun-key-light" position={[10, 18, 8]} color="#fff4d6" intensity={1.65} castShadow
        shadow-mapSize={[shadowMapSize, shadowMapSize]} shadow-camera-left={-34} shadow-camera-right={34}
        shadow-camera-top={34} shadow-camera-bottom={-34} shadow-camera-near={0.5} shadow-camera-far={85}
        shadow-normalBias={0.035} shadow-bias={-0.00015} shadow-radius={3} />
      <instancedMesh name="cloud-clusters" ref={clouds} args={[undefined, undefined, CLOUDS.length * PUFFS.length]}
        frustumCulled={false} raycast={NO_RAYCAST} userData={{ role: 'clouds', clusters: 7, puffsPerCluster: 5, rounded: true, cloudShadows: false }}>
        <icosahedronGeometry name="cloud-rounded-puff" args={[1, 2]} />
        <meshLambertMaterial name="cloud-soft-material" color="#fffdf7" />
      </instancedMesh>
      <Seagulls />
      <LeapingFish />
    </group>
  </>;
});
