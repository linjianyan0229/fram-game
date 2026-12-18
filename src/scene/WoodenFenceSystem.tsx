import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { BoxGeometry, Object3D, MeshStandardMaterial, type Group, type InstancedMesh } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canReplaceFence, isFenceBoundary, isFenceGate } from '../engine/enclosure';
import { loadPixelTexture } from '../engine/textureLoader';
import { useGameStore } from '../store/useGameStore';
import type { IslandState } from '../types/game';
import { CARDINALS, gridToLocal, popScale } from './sceneUtils';
import { StaticGeometry } from './StaticGeometry';

const shaft = new BoxGeometry(.16, .72, .16).translate(0, .36, 0);
const cap = new BoxGeometry(.21, .06, .21).translate(0, .74, 0);
const postGeometry = mergeGeometries([shaft, cap])!;
shaft.dispose();
cap.dispose();
const beamGeometry = new BoxGeometry(.51, .095, .11);
const frameParts = [-.46, .46].flatMap(x => [
  new BoxGeometry(.12, .94, .16).translate(x, .47, 0),
  new BoxGeometry(.19, .07, .21).translate(x, .97, 0),
]);
const gateFrameGeometry = mergeGeometries(frameParts)!;
frameParts.forEach(part => part.dispose());
const leafParts = [.26, .63].map(y => new BoxGeometry(.8, .095, .1).translate(.4, y, 0));
leafParts.push(new BoxGeometry(.075, .49, .1).translate(.4, .445, 0));
const gateLeafGeometry = mergeGeometries(leafParts)!;
leafParts.forEach(part => part.dispose());
const hingeParts = [.26, .63].map(y => new BoxGeometry(.065, .11, .19).translate(-.46, y, 0));
const gateHingeGeometry = mergeGeometries(hingeParts)!;
hingeParts.forEach(part => part.dispose());
const gateMetal = new MeshStandardMaterial({ color: '#bd9550', metalness: .45, roughness: .65 });
let wood: MeshStandardMaterial | undefined;

const brass = { color: '#ffbf4d', emissive: '#f19821', emissiveIntensity: .32, metalness: .42, roughness: .38 };

function GoldenArch() {
  return <group name="golden-gate-arch">
    <StaticGeometry cacheKey="golden-arch">
      {[-.46, .46].map(x => <group key={x} position={[x, 0, 0]}>
        {[.12, .88, 1.02].map(y => <mesh key={y} position={[0, y, 0]}>
          <boxGeometry args={[.17, .065, .2]} /><meshStandardMaterial {...brass} />
        </mesh>)}
        <mesh position={[0, 1.1, 0]}><octahedronGeometry args={[.105]} /><meshStandardMaterial {...brass} /></mesh>
      </group>)}
      {[.28, .43].map(rise => <mesh key={rise} position={[0, 1, 0]} scale={[1, rise / .46, 1]}>
        <torusGeometry args={[.46, .024, 6, 20, Math.PI]} /><meshStandardMaterial {...brass} />
      </mesh>)}
      <mesh position={[0, 1.38, 0]} scale={[1, 1.35, .65]}><octahedronGeometry args={[.13]} /><meshStandardMaterial {...brass} /></mesh>
    </StaticGeometry>
  </group>;
}

function GoldenLeaf() {
  return <StaticGeometry cacheKey="golden-leaf">
    {[0, 1, 2].map(i => <mesh key={i} position={[.067 + i * .131, .455 + i * .028, 0]} castShadow>
      <boxGeometry args={[.125, .65 + i * .056, .082]} /><meshStandardMaterial map={wood?.map} color="#a56840" />
    </mesh>)}
    {[.2, .65].map(y => <mesh key={y} position={[.145, y, 0]}>
      <boxGeometry args={[.29, .05, .106]} /><meshStandardMaterial {...brass} />
    </mesh>)}
    <mesh position={[.2, .835, 0]} rotation={[0, 0, .29]}><boxGeometry args={[.41, .058, .11]} /><meshStandardMaterial {...brass} /></mesh>
    <mesh position={[.354, .47, 0]}><boxGeometry args={[.045, .79, .108]} /><meshStandardMaterial {...brass} /></mesh>
    <mesh position={[.293, .456, 0]}><octahedronGeometry args={[.09]} /><meshStandardMaterial {...brass} /></mesh>
  </StaticGeometry>;
}

interface FenceProps {
  island: IslandState;
  onHover?: (cell: [number, number] | null) => void;
}

function hoverBarrier({ island, onHover }: FenceProps, key: string, event: ThreeEvent<PointerEvent>) {
  const store = useGameStore.getState();
  if (store.activeIslandId !== island.id || store.toolMode !== 'build' || !isFenceGate(store.selectedBuildItem ?? undefined)) return;
  event.stopPropagation();
  const [gx, gz] = key.split(',').map(Number);
  onHover?.([gx, gz]);
}

function clickBarrier(island: IslandState, key: string, event: ThreeEvent<MouseEvent>) {
  const store = useGameStore.getState();
  if (event.delta > 5 || store.activeIslandId !== island.id) return;
  const [gx, gz] = key.split(',').map(Number);
  if (store.toolMode === 'demolish') {
    event.stopPropagation();
    store.demolishStructure(gx, gz);
  } else if (store.toolMode === 'build' && store.selectedBuildItem && isFenceGate(store.selectedBuildItem)) {
    event.stopPropagation();
    if (canReplaceFence(store.selectedBuildItem, island.structures[key]?.type)) store.placeStructure(gx, gz);
  } else if (store.toolMode === 'interact') {
    event.stopPropagation();
    store.selectStructure({ islandId: island.id, key });
  }
}

interface GateProps extends FenceProps {
  cellKey: string;
  placedAt: number;
  rotation: number;
}

const WoodenGate = memo(function WoodenGate({ island, cellKey, placedAt, rotation, onHover }: GateProps) {
  const type = island.structures[cellKey].type;
  const golden = type === 'deco_golden_gate';
  const frame = useRef<Group>(null);
  const hinge = useRef<Group>(null);
  const otherHinge = useRef<Group>(null);
  const openingDirection = useRef(1);
  const [gx, gz] = cellKey.split(',').map(Number);
  const position = gridToLocal(gx + .5, gz + .5, island.gridSize, island.id);
  useFrame((_, delta) => {
    if (!frame.current || !hinge.current) return;
    frame.current.scale.setScalar(popScale(placedAt));
    const workers = useGameStore.getState().workers;
    let nearest: (typeof workers)[number] | undefined;
    let distance = 1.35;
    for (const worker of workers) {
      if (worker.islandId !== island.id) continue;
      const nextDistance = Math.hypot(worker.x - gx - .5, worker.z - gz - .5);
      if (nextDistance <= distance) { nearest = worker; distance = nextDistance; }
    }
    // Keep the push direction for the whole crossing, including at the doorway.
    if (nearest && Math.abs(hinge.current.rotation.y) < .05) {
      const forwardX = (nearest.targetX ?? nearest.x) - nearest.x;
      const forwardZ = (nearest.targetZ ?? nearest.z) - nearest.z;
      const forward = Math.sin(rotation) * forwardX + Math.cos(rotation) * forwardZ;
      const side = Math.sin(rotation) * (nearest.x - gx - .5) + Math.cos(rotation) * (nearest.z - gz - .5);
      openingDirection.current = Math.sign(-forward || side) || 1;
    }
    const target = nearest ? openingDirection.current * Math.PI * 85 / 180 : 0;
    hinge.current.rotation.y += (target - hinge.current.rotation.y) * (1 - Math.exp(-delta / .12));
    if (Math.abs(target - hinge.current.rotation.y) < .0001) hinge.current.rotation.y = target;
    if (otherHinge.current) otherHinge.current.rotation.y = -hinge.current.rotation.y;
    frame.current.userData.open = Boolean(nearest);
    frame.current.userData.angle = hinge.current.rotation.y;
  });
  return <group ref={frame} name={'fence-gate-' + island.id + '-' + cellKey} position={[position[0], .72, position[2]]}
    rotation={[0, rotation, 0]} userData={{ propType: type }} dispose={null} onClick={event => clickBarrier(island, cellKey, event)}
    onPointerMove={event => hoverBarrier({ island, onHover }, cellKey, event)} onPointerOut={() => onHover?.(null)}>
    <mesh geometry={gateFrameGeometry} material={wood} castShadow receiveShadow />
    {golden ? <GoldenArch /> : <mesh geometry={gateHingeGeometry} material={gateMetal} />}
    <group ref={hinge} name={'gate-leaf-' + cellKey} position={[-.4, 0, 0]}>
      {golden ? <GoldenLeaf /> : <mesh geometry={gateLeafGeometry} material={wood} castShadow receiveShadow />}
    </group>
    {golden && <group ref={otherHinge} name={'golden-gate-right-leaf-' + cellKey} position={[.4, 0, 0]}>
      <group rotation={[0, Math.PI, 0]}><GoldenLeaf /></group>
    </group>}
  </group>;
});

export const WoodenFenceSystem = memo(function WoodenFenceSystem({ island, onHover }: FenceProps) {
  wood ??= new MeshStandardMaterial({ map: loadPixelTexture('/assets/textures/tile_wood_plank.png', [1, .5]), color: '#f6e5ce', roughness: .92 });
  const posts = useRef<InstancedMesh>(null), rails = useRef<InstancedMesh>(null);
  const data = useMemo(() => {
    const barriers = Object.entries(island.structures).filter(([, item]) => isFenceBoundary(item.type));
    const fences = barriers.filter(([, item]) => item.type === 'fence');
    const keys = new Set(barriers.map(([key]) => key));
    const beams = fences.flatMap(([key, fence]) => {
      const [gx, gz] = key.split(',').map(Number);
      const neighbors = CARDINALS.filter(([dx, dz]) => keys.has((gx + dx) + ',' + (gz + dz)));
      return (neighbors.length ? neighbors : [[1, 0]]).flatMap(([dx, dz]) => [.25, .51].map(y => ({ key, fence, gx, gz, dx, dz, y })));
    });
    const gates = barriers.filter(([, item]) => isFenceGate(item.type)).map(([key, item]) => {
      const [gx, gz] = key.split(',').map(Number);
      const horizontal = keys.has((gx - 1) + ',' + gz) || keys.has((gx + 1) + ',' + gz);
      const vertical = keys.has(gx + ',' + (gz - 1)) || keys.has(gx + ',' + (gz + 1));
      return { key, item, rotation: !horizontal && vertical ? Math.PI / 2 : 0 };
    });
    return { fences, beams, gates, dummy: new Object3D(), animating: true };
  }, [island.structures, island.gridSize]);
  const update = () => {
    if (!posts.current || !rails.current) return;
    let animating = false;
    data.fences.forEach(([key, fence], i) => {
      const [gx, gz] = key.split(',').map(Number);
      const [x, , z] = gridToLocal(gx + .5, gz + .5, island.gridSize, island.id);
      const scale = popScale(fence.placedAt);
      animating ||= Date.now() - fence.placedAt < 1000;
      data.dummy.position.set(x, .72, z); data.dummy.rotation.set(0, 0, 0); data.dummy.scale.setScalar(scale);
      data.dummy.updateMatrix(); posts.current!.setMatrixAt(i, data.dummy.matrix);
    });
    data.beams.forEach((beam, i) => {
      const [x, , z] = gridToLocal(beam.gx + .5, beam.gz + .5, island.gridSize, island.id);
      const scale = popScale(beam.fence.placedAt);
      data.dummy.position.set(x + beam.dx * .245 * scale, .72 + beam.y * scale, z + beam.dz * .245 * scale);
      data.dummy.rotation.set(0, beam.dx ? 0 : Math.PI / 2, 0); data.dummy.scale.setScalar(scale);
      data.dummy.updateMatrix(); rails.current!.setMatrixAt(i, data.dummy.matrix);
    });
    posts.current.instanceMatrix.needsUpdate = rails.current.instanceMatrix.needsUpdate = true;
    posts.current.computeBoundingSphere(); rails.current.computeBoundingSphere(); data.animating = animating;
  };
  useLayoutEffect(update, [data, island.id, island.gridSize]);
  useFrame(() => { if (data.animating) update(); });
  const handlers = (keyAt: (index: number) => string) => ({
    onClick(event: ThreeEvent<MouseEvent>) {
      if (event.instanceId !== undefined) clickBarrier(island, keyAt(event.instanceId), event);
    },
    onPointerMove(event: ThreeEvent<PointerEvent>) {
      if (event.instanceId !== undefined) hoverBarrier({ island, onHover }, keyAt(event.instanceId), event);
    },
    onPointerOut: () => onHover?.(null),
  });
  if (!data.fences.length && !data.gates.length) return null;
  return <group name={'fence-batches-' + island.id} dispose={null}>
    {!!data.fences.length && <>
      <instancedMesh name="fence-posts" ref={posts} args={[postGeometry, wood, data.fences.length]} castShadow receiveShadow {...handlers(i => data.fences[i][0])} />
      <instancedMesh name="fence-rails" ref={rails} args={[beamGeometry, wood, data.beams.length]} receiveShadow {...handlers(i => data.beams[i].key)} />
    </>}
    {data.gates.map(gate => <WoodenGate key={gate.key} island={island} cellKey={gate.key} placedAt={gate.item.placedAt} rotation={gate.rotation} onHover={onHover} />)}
  </group>;
}, (a, b) => a.onHover === b.onHover && a.island.id === b.island.id && a.island.gridSize === b.island.gridSize && a.island.structures === b.island.structures);
