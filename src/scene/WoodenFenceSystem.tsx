import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { BoxGeometry, Object3D, MeshStandardMaterial, type Group, type InstancedMesh } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadPixelTexture } from '../engine/textureLoader';
import { useGameStore } from '../store/useGameStore';
import type { IslandState } from '../types/game';
import { CARDINALS, gridToLocal, popScale } from './sceneUtils';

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

interface GateProps {
  island: IslandState;
  cellKey: string;
  placedAt: number;
  rotation: number;
}

const WoodenGate = memo(function WoodenGate({ island, cellKey, placedAt, rotation }: GateProps) {
  const frame = useRef<Group>(null);
  const hinge = useRef<Group>(null);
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
    frame.current.userData.open = Boolean(nearest);
    frame.current.userData.angle = hinge.current.rotation.y;
  });
  const click = (event: ThreeEvent<MouseEvent>) => {
    const store = useGameStore.getState();
    if (store.activeIslandId !== island.id) return;
    if (store.toolMode === 'demolish') {
      event.stopPropagation();
      store.demolishStructure(gx, gz);
    } else if (store.toolMode === 'interact') {
      event.stopPropagation();
      store.selectStructure({ islandId: island.id, key: cellKey });
    }
  };
  return <group ref={frame} name={'fence-gate-' + island.id + '-' + cellKey} position={[position[0], .72, position[2]]}
    rotation={[0, rotation, 0]} userData={{ propType: 'fence_gate' }} dispose={null} onClick={click}>
    <mesh geometry={gateFrameGeometry} material={wood} castShadow receiveShadow />
    <mesh geometry={gateHingeGeometry} material={gateMetal} />
    <group ref={hinge} name={'gate-leaf-' + cellKey} position={[-.4, 0, 0]}>
      <mesh geometry={gateLeafGeometry} material={wood} castShadow receiveShadow />
    </group>
  </group>;
});

export const WoodenFenceSystem = memo(function WoodenFenceSystem({ island }: { island: IslandState }) {
  wood ??= new MeshStandardMaterial({ map: loadPixelTexture('/assets/textures/tile_wood_plank.png', [1, .5]), color: '#f6e5ce', roughness: .92 });
  const posts = useRef<InstancedMesh>(null), rails = useRef<InstancedMesh>(null);
  const data = useMemo(() => {
    const barriers = Object.entries(island.structures).filter(([, item]) => item.type === 'fence' || item.type === 'fence_gate');
    const fences = barriers.filter(([, item]) => item.type === 'fence');
    const keys = new Set(barriers.map(([key]) => key));
    const beams = fences.flatMap(([key, fence]) => {
      const [gx, gz] = key.split(',').map(Number);
      const neighbors = CARDINALS.filter(([dx, dz]) => keys.has((gx + dx) + ',' + (gz + dz)));
      return (neighbors.length ? neighbors : [[1, 0]]).flatMap(([dx, dz]) => [.25, .51].map(y => ({ key, fence, gx, gz, dx, dz, y })));
    });
    const gates = barriers.filter(([, item]) => item.type === 'fence_gate').map(([key, item]) => {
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
  const click = (instanceId: number | undefined, rail: boolean, event: ThreeEvent<MouseEvent>) => {
    const store = useGameStore.getState();
    if (instanceId === undefined || store.activeIslandId !== island.id) return;
    const key = rail ? data.beams[instanceId].key : data.fences[instanceId][0];
    const [gx, gz] = key.split(',').map(Number);
    if (store.toolMode === 'demolish') {
      event.stopPropagation();
      store.demolishStructure(gx, gz);
    } else if (store.toolMode === 'build' && store.selectedBuildItem === 'fence_gate') {
      event.stopPropagation();
      store.placeStructure(gx, gz);
    }
  };
  if (!data.fences.length && !data.gates.length) return null;
  return <group name={'fence-batches-' + island.id} dispose={null}>
    {!!data.fences.length && <>
      <instancedMesh name="fence-posts" ref={posts} args={[postGeometry, wood, data.fences.length]} castShadow receiveShadow onClick={event => click(event.instanceId, false, event)} />
      <instancedMesh name="fence-rails" ref={rails} args={[beamGeometry, wood, data.beams.length]} receiveShadow onClick={event => click(event.instanceId, true, event)} />
    </>}
    {data.gates.map(gate => <WoodenGate key={gate.key} island={island} cellKey={gate.key} placedAt={gate.item.placedAt} rotation={gate.rotation} />)}
  </group>;
}, (a, b) => a.island.id === b.island.id && a.island.gridSize === b.island.gridSize && a.island.structures === b.island.structures);
