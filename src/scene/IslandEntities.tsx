import { CircleGeometry, PlaneGeometry, MeshBasicMaterial } from 'three';
import { manureAmount } from '../engine/manure';
import { useMemo } from 'react';
import { Billboard } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { ORCHARD_CONFIG } from '../config/gameConfig';
import { ASSETS } from '../config/assets';
import { loadPixelTexture } from '../engine/textureLoader';
import { useGameStore } from '../store/useGameStore';
import type { IslandState, OrchardPlotState } from '../types/game';
import { VoxelSprite } from './VoxelSprite';
import { gridToLocal, NO_RAYCAST } from './sceneUtils';
import { Lighthouse3D } from './Buildings3D';
import { OrchardTree3D } from './Trees3D';

export function OrchardEntity({ plot, island, active }: { plot: OrchardPlotState; island: IslandState; active: boolean }) {
  const selected = useGameStore((state) => state.selectedOrchardKey === plot.key);
  const [gx, gz] = plot.key.split(',').map(Number);
  const [x, , z] = gridToLocal(gx + 0.5, gz + 0.5, island.gridSize, island.id);
  const fruit = ORCHARD_CONFIG[plot.treeType].fruit;
  const fruitTexture = useMemo(() => loadPixelTexture(ASSETS.icons[fruit]), [fruit]);
  const select = (event: ThreeEvent<MouseEvent>) => {
    const mode = useGameStore.getState().toolMode; if(mode !== 'interact' && mode !== 'harvest') return;
    event.stopPropagation();
    if (!active) { useGameStore.getState().setActiveIsland(island.id); return; }
    const store = useGameStore.getState();
    if (store.toolMode === 'harvest' && plot.readyFruits > 0) store.harvestOrchard(plot.key);
    useGameStore.setState({ selectedOrchardKey: plot.key, selectedAnimalId: null, selectedStructure: null });
    store.openPhase2Panel('orchard');
  };
  const harvest = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (active && plot.readyFruits > 0) useGameStore.getState().harvestOrchard(plot.key);
  };
  return (
    <group position={[x, 0.72, z]} name={`orchard-${island.id}-${plot.key}`} userData={{ islandId: island.id, orchardKey: plot.key, phase3: true }}>
      {selected && <mesh name="orchard-selection-ring" position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={NO_RAYCAST}>
        <ringGeometry args={[0.63, 0.72, 24]} /><meshBasicMaterial color="#ffd76c" transparent opacity={0.8} depthWrite={false} />
      </mesh>}
      <OrchardTree3D type={plot.treeType} stage={plot.stage} readyFruits={plot.readyFruits} goldenFruits={plot.readyGoldenFruits ?? 0} windPhase={gx * 0.73 + gz * 0.41} onClick={select} />
      {plot.readyFruits > 0 && <Billboard position={[0.8, 1.75, 0]}>
        <group name="orchard-harvest-badge" onClick={harvest}>
          <mesh><circleGeometry args={[0.22, 20]} /><meshBasicMaterial color="#fff8e7" /></mesh>
          <mesh position={[0, 0, 0.02]}><planeGeometry args={[0.24, 0.24]} /><meshBasicMaterial map={fruitTexture} transparent alphaTest={0.15} toneMapped={false} /></mesh>
        </group>
      </Billboard>}
      {plot.wateredUntil > Date.now() && <mesh position={[-0.48, 0.06, 0.35]} raycast={NO_RAYCAST}>
        <sphereGeometry args={[0.08, 8, 8]} /><meshBasicMaterial color="#74d8ed" />
      </mesh>}
    </group>
  );
}

export { PirateEntity } from './PirateEntity';

export function IslandHearth({ island, active }: { island: IslandState; active: boolean }) {
  const hp = useGameStore((state) => state.survival.hearthHp);
  const maxHp = useGameStore((state) => state.survival.hearthMaxHp);
  const [x, , z] = gridToLocal(3.5, 0.25, island.gridSize, island.id);
  const open = (event: ThreeEvent<MouseEvent>) => {
    if(useGameStore.getState().toolMode !== 'interact')return;
    event.stopPropagation();
    const store = useGameStore.getState();
    if (!active) store.setActiveIsland(island.id);
    else store.openPhase2Panel('pirates');
  };
  return (
    <group position={[x, 0.72, z]} name={`island-hearth-${island.id}`} userData={{ phase3: true, islandId: island.id }}>
      <Lighthouse3D onClick={open} healthRatio={hp / Math.max(1, maxHp)} />
      <Billboard position={[0, 3.12, 0]}>
        <group onClick={open}>
          <mesh><planeGeometry args={[1.55, 0.19]} /><meshBasicMaterial color="#422e2b" /></mesh>
          <mesh position={[-(1 - hp / maxHp) * 0.76, 0, 0.012]} scale={[Math.max(0.001, hp / maxHp), 1, 1]}>
            <planeGeometry args={[1.48, 0.12]} /><meshBasicMaterial color={hp / maxHp < 0.3 ? '#e44b42' : '#78c76a'} />
          </mesh>
        </group>
      </Billboard>
    </group>
  );
}

const manureCircle = new CircleGeometry(.19, 16);
const manurePlane = new PlaneGeometry(.23, .23);
const manureBackground = new MeshBasicMaterial({ color: '#fff7df' });
let manureIcon: MeshBasicMaterial | undefined;

export function ManureDrop({ id, x: gx, z: gz, island, active }: { id: string; x: number; z: number; island: IslandState; active: boolean }) {
  const [x, , z] = gridToLocal(gx + 0.5, gz + 0.5, island.gridSize, island.id);
  const texture = useMemo(() => loadPixelTexture(ASSETS.icons.fertilizer), []);
  manureIcon ??= new MeshBasicMaterial({ map: texture, transparent: true, alphaTest: .15, toneMapped: false });
  const collect = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (!active) { useGameStore.getState().setActiveIsland(island.id); return; }
    useGameStore.setState((state) => {
      const current = state.islands[island.id];
      const drop = current.manureDrops.find((drop) => drop.id === id);
      if (!drop) return state;
      return {
        inventory: { ...state.inventory, fertilizer: (state.inventory.fertilizer ?? 0) + manureAmount(drop) },
        islands: { ...state.islands, [island.id]: { ...current, manureDrops: current.manureDrops.filter((drop) => drop.id !== id) } },
      };
    });
  };
  return <group name={'manure-drop-' + id} position={[x, .78, z]} onClick={collect} dispose={null}>
    <Billboard><mesh geometry={manureCircle} material={manureBackground} /><mesh position={[0, 0, .02]} geometry={manurePlane} material={manureIcon} /></Billboard>
  </group>;
}

export function MemorialMarker({ memorial, island, active }: { memorial: IslandState['memorials'][number]; island: IslandState; active: boolean }) {
  const [x, , z] = gridToLocal(memorial.x + 0.5, memorial.z + 0.5, island.gridSize, island.id);
  const clear = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (!active) { useGameStore.getState().setActiveIsland(island.id); return; }
    useGameStore.getState().clearMemorial(memorial.id);
  };
  return <group position={[x, 0.72, z]}>
    <VoxelSprite path={ASSETS.pirates.memorial} size={1.2} canvasSize={256} sampleSize={32} onClick={clear} />
    <mesh position={[0, 0.6, 0]} onClick={clear} raycast={undefined}><planeGeometry args={[1, 1.4]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
  </group>;
}
