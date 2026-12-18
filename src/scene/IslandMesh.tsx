import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useFrame } from '@react-three/fiber';
import { DoubleSide, Object3D, type InstancedMesh } from 'three';
import type { Group, Vector3, LineBasicMaterial } from 'three';
import { BUILD_CONFIG, ISLAND_CONFIG } from '../config/gameConfig';
import { ASSETS } from '../config/assets';
import { canReplaceFence, isFenceBoundary } from '../engine/enclosure';
import { loadPixelTexture } from '../engine/textureLoader';
import { playTone } from '../engine/audio';
import { useGameStore } from '../store/useGameStore';
import { pirateIsVisible } from '../engine/pirates';
import type { IslandState } from '../types/game';
import { AnimalEntity } from './AnimalEntity';
import { IslandTerrain, MeadowDetails } from './IslandTerrain';
import { InterIslandBridge } from './InterIslandBridge';
import { IslandHearth, ManureDrop, MemorialMarker, OrchardEntity, PirateEntity } from './IslandEntities';
import { BUILD_SPRITES, PropBillboard } from './PropBillboard';
import { PixelSprite } from './PixelSprite';
import { WorkerEntity } from './WorkerEntity';
import { WoodenFenceSystem } from './WoodenFenceSystem';
import { emitSceneVfx, gridToLocal, islandRenderOffset, islandRiseOffset, NO_RAYCAST, worldToCell } from './sceneUtils';

interface IslandMeshProps { island: IslandState; active: boolean }

function IslandContents({ island, active }: IslandMeshProps) {
  const grass = useMemo(() => loadPixelTexture(ASSETS.textures.grass, [island.gridSize / 2, island.gridSize / 2]), [island.gridSize]);
  const snow = useMemo(() => loadPixelTexture(ASSETS.textures.snow, [island.gridSize / 2, island.gridSize / 2]), [island.gridSize]);
  const [hoveredCell, setHoveredCell] = useState<[number, number] | null>(null);
  const hover = useCallback((cell: [number, number] | null) => {
    setHoveredCell(previous => previous?.[0] === cell?.[0] && previous?.[1] === cell?.[1] ? previous : cell);
  }, []);
  const paintRef = useRef(false);
  const lastPainted = useRef('');
  const gridMaterial = useRef<LineBasicMaterial>(null);
  const mode = useGameStore((state) => state.toolMode);
  const selectedBuildItem = useGameStore((state) => state.selectedBuildItem);
  const [offsetX, offsetZ] = islandRenderOffset(island.gridSize, ISLAND_CONFIG[island.id].gridSize);
  const config = ISLAND_CONFIG[island.id];
  useFrame((_, delta) => {
    if (!gridMaterial.current) return;
    const show = active && ['build', 'orchard', 'demolish', 'herd'].includes(useGameStore.getState().toolMode);
    gridMaterial.current.opacity += ((show ? .22 : 0) - gridMaterial.current.opacity) * (1 - Math.exp(-delta * 10));
    gridMaterial.current.visible = gridMaterial.current.opacity > .002;
  });

  const paint = (cell: [number, number]) => {
    if (!active || !selectedBuildItem || mode !== 'build') return;
    const key = cell[0] + ',' + cell[1];
    if (key === lastPainted.current) return;
    lastPainted.current = key;
    if (useGameStore.getState().placeStructure(cell[0], cell[1])) {
      playTone(360, 0.07, 'triangle');
      const [x, , z] = gridToLocal(cell[0] + 0.5, cell[1] + 0.5, island.gridSize, island.id);
      emitSceneVfx({ kind: 'dust', position: [config.center[0] + x, config.center[1] + 0.72, config.center[2] + z] });
    }
  };

  useEffect(() => {
    const stopPainting = () => { paintRef.current = false; lastPainted.current = ''; };
    window.addEventListener('pointerup', stopPainting);
    window.addEventListener('pointercancel', stopPainting);
    return () => { window.removeEventListener('pointerup', stopPainting); window.removeEventListener('pointercancel', stopPainting); };
  }, []);

  const gridLines = useMemo(() => {
    const values: number[] = [];
    const base = config.gridSize;
    const origin = -base / 2;
    const end = island.gridSize - base / 2;
    for (let index = 0; index <= island.gridSize; index += 1) {
      const at = origin + index;
      values.push(origin, 0.006, at, end, 0.006, at, at, 0.006, origin, at, 0.006, end);
    }
    return new Float32Array(values);
  }, [config.gridSize, island.gridSize]);

  const placeCell = (gx: number, gz: number, point: Vector3) => {
    const store = useGameStore.getState();
    if (store.toolMode === 'build' && store.selectedBuildItem) { paint([gx, gz]); return; }
    if (store.toolMode === 'livestock' && store.selectedSpecies) {
      const bought = store.buyAnimal(store.selectedSpecies);
      if (bought) { playTone(520, 0.13, 'sine'); emitSceneVfx({ kind: 'sparkle', position: [point.x, point.y + 0.2, point.z] }); }
      return;
    }
    if (store.toolMode === 'orchard' && store.selectedOrchardType) {
      const planted = store.plantOrchard(store.selectedOrchardType, gx, gz);
      if (planted) { playTone(360, 0.08, 'triangle'); emitSceneVfx({ kind: 'dust', position: [point.x, point.y + 0.1, point.z] }); }
      return;
    }
    if (store.toolMode === 'herd' && store.herdAnimalId) {
      store.herdAnimalTo(store.herdAnimalId, gx, gz);
      return;
    }
    if (store.toolMode === 'demolish') { store.demolishStructure(gx, gz); return; }
    if (store.toolMode === 'interact') {
      const key = gx + ',' + gz;
      if (island.damagedCells[key]) store.repairStructure(key);
      else if (island.structures[key]) store.selectStructure({ islandId: island.id, key });
    }
  };

  return (
    <>
      <IslandTerrain island={island} />
      <MeadowDetails island={island} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[offsetX, 0.706, offsetZ]} receiveShadow
        onPointerMove={(event) => {
          if (!active) return;
          const cell = worldToCell(island.id, island.gridSize, event.point.x, event.point.z);
          if (!cell) { setHoveredCell(null); return; }
          hover(cell);
          if (paintRef.current && lastPainted.current) {
            const [lastX, lastZ] = lastPainted.current.split(',').map(Number);
            let x = lastX; let z = lastZ;
            while (x !== cell[0] || z !== cell[1]) {
              if (Math.abs(cell[0] - x) >= Math.abs(cell[1] - z) && x !== cell[0]) x += Math.sign(cell[0] - x);
              else z += Math.sign(cell[1] - z);
              paint([x, z]);
            }
          }
        }}
        onPointerOut={() => setHoveredCell(null)}
        onPointerDown={(event) => {
          if (!active || event.button !== 0) return;
          const cell = worldToCell(island.id, island.gridSize, event.point.x, event.point.z);
          if (!cell) return;
          event.stopPropagation();
          if (mode === 'build' && selectedBuildItem === 'fence') { paintRef.current = true; lastPainted.current = ''; paint(cell); }
        }}
        onPointerUp={() => { paintRef.current = false; lastPainted.current = ''; }}
        onClick={(event) => {
          if (event.delta > 5) return;
          if (!active) { useGameStore.getState().setActiveIsland(island.id); return; }
          const cell = worldToCell(island.id, island.gridSize, event.point.x, event.point.z);
          if (cell) placeCell(cell[0], cell[1], event.point);
        }}>
        <planeGeometry args={[island.gridSize, island.gridSize]} /><meshStandardMaterial map={config.theme === 'snow' ? snow : grass} color="#ffffff" roughness={1} />
      </mesh>
      <lineSegments name={'build-grid-' + island.id} position={[0, 0.706, 0]} raycast={NO_RAYCAST}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[gridLines, 3]} /></bufferGeometry><lineBasicMaterial ref={gridMaterial} color={config.theme === 'snow' ? '#638b9a' : '#285d34'} transparent opacity={0} depthWrite={false} />
      </lineSegments>
      {active && hoveredCell && ['build', 'livestock', 'demolish', 'orchard', 'herd'].includes(mode) &&
        <CellPreview island={island} cell={hoveredCell} />}
      <WoodenFenceSystem island={island} onHover={hover} />
      <group name={'island-tier-flag-' + island.tier} position={[offsetX + island.gridSize / 2 - 0.4, 0.72, offsetZ + island.gridSize / 2 - 0.3]}>
        <mesh position={[0, 0.85 + island.tier * 0.12, 0]} castShadow raycast={NO_RAYCAST}>
          <cylinderGeometry args={[0.045, 0.06, 1.7 + island.tier * 0.24, 6]} /><meshStandardMaterial color="#b98b4e" roughness={1} />
        </mesh>
        <mesh position={[0.33, 1.5 + island.tier * 0.24, 0]} castShadow raycast={NO_RAYCAST}>
          <planeGeometry args={[0.65, 0.4]} /><meshStandardMaterial color={['#82b865', '#e5bf56', '#68adcf', '#bb7ed3'][island.tier - 1]} side={DoubleSide} roughness={1} />
        </mesh>
      </group>
      <EnclosureOverlay island={island} />
      {Object.entries(island.structures).map(([key, item]) => !isFenceBoundary(item.type) &&
        <PlacedStructure key={key} islandId={island.id} gridSize={island.gridSize} cellKey={key}
          type={item.type} placedAt={item.placedAt} level={item.level} />)}
      {island.id === 'island_meadow' && <>
        <PropBillboard type="tree_oak" position={gridToLocal(0.35, 0.35, island.gridSize, island.id)} placedAt={0} />
        <PropBillboard type="rock_mossy" position={gridToLocal(7.65, 7.65, island.gridSize, island.id)} placedAt={0} />
        <IslandHearth island={island} active={active} />
      </>}
      {Object.values(island.orchardPlots).map((plot) => <OrchardEntity key={plot.key} plot={plot} island={island} active={active} />)}
      {island.manureDrops.map((drop) => <ManureDrop key={drop.id} {...drop} island={island} active={active} />)}
      {island.memorials.map((memorial) => <MemorialMarker key={memorial.id} memorial={memorial} island={island} active={active} />)}
      <IslandActors island={island} active={active} />
    </>
  );
}

function CellPreview({ island, cell: [gx, gz] }: { island: IslandState; cell: [number, number] }) {
  const mode = useGameStore(state => state.toolMode);
  const type = useGameStore(state => state.toolMode === 'build' ? state.selectedBuildItem : null);
  const key = gx + ',' + gz;
  const old = island.structures[key]?.type;
  const replacing = type && !island.damagedCells[key] && canReplaceFence(type, old);
  const price = type ? BUILD_CONFIG[type].price - (replacing ? BUILD_CONFIG[old].refund : 0) : 0;
  const invalid = useGameStore(state => !!type && (
    state.coins < price || state.level < BUILD_CONFIG[type].level || (type.startsWith('deco_') && !state.collection?.unlockedPerks?.includes(type))
    || (!!old && !replacing) || !!island.orchardPlots[key] || !!island.damagedCells[key]
    || (type === 'barn_shed' && Object.values(island.structures).some(item => item.type === type))
    || state.animals.some(animal => animal.islandId === island.id && Math.floor(animal.x) === gx && Math.floor(animal.z) === gz)
  ));
  return <group name={type ? 'build-preview-' + type : 'cell-preview'} userData={{ key, price, invalid }}
    position={gridToLocal(gx + .5, gz + .5, island.gridSize, island.id)}>
    <mesh position={[0, .018, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={NO_RAYCAST}>
      <planeGeometry args={[.96, .96]} /><meshBasicMaterial color={mode === 'demolish' || invalid ? '#e05a47' : '#8cf079'} transparent opacity={.42} side={DoubleSide} depthWrite={false} />
    </mesh>
    {type && <PixelSprite {...BUILD_SPRITES[type]} opacity={.62} tint={invalid ? '#ff9183' : '#c2ffb1'} />}
  </group>;
}

const EnclosureOverlay = memo(function EnclosureOverlay({ island }: { island: IslandState }) {
  const mesh = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    if (!mesh.current) return;
    const dummy = new Object3D(); dummy.rotation.x = -Math.PI / 2;
    island.enclosedCells.forEach((key, i) => {
      const [gx, gz] = key.split(',').map(Number);
      const [x, , z] = gridToLocal(gx + .5, gz + .5, island.gridSize, island.id);
      dummy.position.set(x, .719, z); dummy.updateMatrix(); mesh.current!.setMatrixAt(i, dummy.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true; mesh.current.computeBoundingSphere();
  }, [island.enclosedCells, island.gridSize, island.id]);
  if (!island.enclosedCells.length) return null;
  return <instancedMesh ref={mesh} name={'enclosure-overlay-' + island.id} args={[undefined, undefined, island.enclosedCells.length]} raycast={NO_RAYCAST}>
    <planeGeometry args={[.96, .96]} /><meshBasicMaterial color="#ffe6a0" transparent opacity={.13} depthWrite={false} />
  </instancedMesh>;
}, (a, b) => a.island.id === b.island.id && a.island.gridSize === b.island.gridSize && a.island.enclosedCells === b.island.enclosedCells);

type PlacedProps = Pick<ComponentProps<typeof PropBillboard>, 'type' | 'placedAt' | 'level'> & {
  islandId: IslandState['id']; gridSize: number; cellKey: string;
};

const PlacedStructure = memo(function PlacedStructure({ islandId, gridSize, cellKey, ...props }: PlacedProps) {
  const [gx, gz] = cellKey.split(',').map(Number);
  const click = useCallback((event: import('@react-three/fiber').ThreeEvent<MouseEvent>) => {
    const store = useGameStore.getState();
    if (event.delta > 5 || (store.toolMode !== 'demolish' && store.toolMode !== 'interact')) return;
    event.stopPropagation();
    if (store.toolMode === 'demolish') {
      if (store.activeIslandId !== islandId) store.setActiveIsland(islandId);
      else store.demolishStructure(gx, gz);
    } else if (store.islands[islandId].damagedCells[cellKey]) store.repairStructure(cellKey, islandId);
    else store.selectStructure({ islandId, key: cellKey });
  }, [islandId, cellKey, gx, gz]);
  return <PropBillboard {...props} position={gridToLocal(gx + .5, gz + .5, gridSize, islandId)} onClick={click} />;
});

const IslandActors = memo(function IslandActors({ island, active }: IslandMeshProps) {
  const allAnimals = useGameStore(state => state.animals);
  const allWorkers = useGameStore(state => state.workers);
  const pirateRaid = useGameStore(state => state.pirateRaid);
  const animals = allAnimals.filter(animal => animal.islandId === island.id);
  const workers = allWorkers.filter(worker => worker.islandId === island.id);
  return <>
      {workers.map((worker) => <WorkerEntity key={worker.id} worker={worker} island={island} />)}
      {animals.map((animal) => <AnimalEntity key={animal.id} animal={animal} island={island} />)}
      {active && pirateRaid.targetIslandId === island.id && pirateRaid.pirates.filter(pirate => pirateIsVisible(pirate, pirateRaid.phase, Date.now() + (useGameStore.getState().playMode === 'online' ? useGameStore.getState().serverClockOffsetMs : 0))).map((pirate) => <PirateEntity key={pirate.id} pirate={pirate} island={island} />)}
  </>;
});

export const IslandMesh = memo(function IslandMesh({ island, active }: IslandMeshProps) {
  const group = useRef<Group>(null);
  const config = ISLAND_CONFIG[island.id];
  const [riseStarted, setRiseStarted] = useState(false);
  useFrame(() => {
    if (!group.current) return;
    const y = islandRiseOffset(island.unlockedAt);
    group.current.position.y = config.center[1] + y;
    if (!riseStarted && island.unlockedAt && Date.now() - island.unlockedAt < 1800) {
      setRiseStarted(true);
      emitSceneVfx({ kind: 'rise', position: config.center });
    }
  });
  const tier = useRef(island.tier);
  useEffect(() => { if (island.tier > tier.current) emitSceneVfx({ kind: 'rise', position: config.center }); tier.current = island.tier; }, [island.tier, config.center]);
  if (!island.unlocked) return null;
  return <group ref={group} position={config.center as [number, number, number]}><IslandContents island={island} active={active} /></group>;
});

export { InterIslandBridge };
