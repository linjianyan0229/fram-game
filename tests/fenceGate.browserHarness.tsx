import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useThree } from '@react-three/fiber';
import type { InstancedMesh, Mesh, MeshStandardMaterial } from 'three';
import { WoodenFenceSystem } from '../src/scene/WoodenFenceSystem';
import { useGameStore } from '../src/store/useGameStore';
import type { IslandState, WorkerState } from '../src/types/game';

function makeLayout(layout: 'horizontal' | 'vertical' | 'isolated'): IslandState['structures'] {
  const structures: IslandState['structures'] = {};
  for (let x = 1; x <= 6; x += 1) {
    if (x !== 3) {
      structures[`${x},1`] = { type: 'fence', placedAt: 0 };
      structures[`${x},4`] = { type: 'fence', placedAt: 0 };
    }
  }
  structures['1,2'] = { type: 'fence', placedAt: 0 };
  structures['6,2'] = { type: 'fence', placedAt: 0 };
  structures['1,3'] = { type: 'fence', placedAt: 0 };
  structures['6,3'] = { type: 'fence', placedAt: 0 };
  structures['3,1'] = { type: 'fence', placedAt: 0 };
  structures['3,2'] = { type: 'fence_gate', placedAt: 0 };
  if (layout === 'horizontal') {
    structures['2,2'] = { type: 'fence', placedAt: 0 };
    structures['4,2'] = { type: 'fence', placedAt: 0 };
  } else if (layout === 'vertical') {
    structures['3,3'] = { type: 'fence', placedAt: 0 };
  }
  if (layout === 'isolated') {
    delete structures['3,1'];
  }
  return structures;
}

useGameStore.setState(state => ({
  workers: [],
  islands: {
    ...state.islands,
    island_meadow: { ...state.islands.island_meadow, structures: makeLayout('horizontal') },
  },
}));

function SceneProbe() {
  const { scene, gl } = useThree();
  useEffect(() => {
    const api = {
      setWorkers: (workers: WorkerState[]) => useGameStore.setState({ workers }),
      setLayout: (layout: 'horizontal' | 'vertical' | 'isolated') => {
        const state = useGameStore.getState();
        useGameStore.setState({ islands: {
          ...state.islands,
          island_meadow: { ...state.islands.island_meadow, structures: makeLayout(layout) },
        } });
      },
      snapshot: () => {
        const frame = scene.getObjectByName('fence-gate-island_meadow-3,2');
        const leaf = scene.getObjectByName('gate-leaf-3,2');
        const fencePosts = scene.getObjectByName('fence-posts') as InstancedMesh | undefined;
        const frameMesh = frame?.children.find(child => (child as Mesh).isMesh) as Mesh | undefined;
        const frameMaterial = frameMesh?.material as MeshStandardMaterial | undefined;
        return {
          exists: Boolean(frame && leaf),
          open: frame?.userData.open === true,
          angle: Number(frame?.userData.angle ?? 0),
          leafAngle: leaf?.rotation.y ?? 0,
          rotation: frame?.rotation.y ?? 0,
          textureCount: gl.info.memory.textures,
          sharedWoodMaterial: Boolean(frameMaterial && fencePosts && frameMaterial === fencePosts.material),
          sharedWoodTexture: Boolean(frameMaterial?.map && fencePosts && frameMaterial.map === (fencePosts.material as MeshStandardMaterial).map),
        };
      },
    };
    (window as Window & { __fenceGate?: typeof api }).__fenceGate = api;
    (window as Window & { __fenceGateReady?: boolean }).__fenceGateReady = true;
    return () => {
      delete (window as Window & { __fenceGate?: typeof api }).__fenceGate;
      delete (window as Window & { __fenceGateReady?: boolean }).__fenceGateReady;
    };
  }, [gl, scene]);
  return null;
}

function Harness() {
  const island = useGameStore(state => state.islands.island_meadow);
  return <Canvas camera={{ position: [0, 8, 9], fov: 48 }}>
    <ambientLight intensity={1.8} />
    <directionalLight position={[4, 8, 3]} intensity={2} />
    <WoodenFenceSystem island={island} />
    <SceneProbe />
  </Canvas>;
}

createRoot(document.getElementById('root')!).render(<Harness />);
