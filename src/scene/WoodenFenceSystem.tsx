import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BoxGeometry, Object3D, MeshStandardMaterial, type InstancedMesh } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadPixelTexture } from '../engine/textureLoader';
import { useGameStore } from '../store/useGameStore';
import type { IslandState } from '../types/game';
import { CARDINALS, gridToLocal, popScale } from './sceneUtils';

const shaft = new BoxGeometry(.16, .72, .16).translate(0, .36, 0);
const cap = new BoxGeometry(.21, .06, .21).translate(0, .74, 0);
const postGeometry = mergeGeometries([shaft, cap])!;
shaft.dispose(); cap.dispose();
const beamGeometry = new BoxGeometry(.51, .095, .11);
let wood: MeshStandardMaterial | undefined;

export const WoodenFenceSystem = memo(function WoodenFenceSystem({ island }: { island: IslandState }) {
  wood ??= new MeshStandardMaterial({ map: loadPixelTexture('/assets/textures/tile_wood_plank.png', [1, .5]), color: '#f6e5ce', roughness: .92 });
  const posts = useRef<InstancedMesh>(null), rails = useRef<InstancedMesh>(null);
  const data = useMemo(() => {
    const fences = Object.entries(island.structures).filter(([, item]) => item.type === 'fence');
    const keys = new Set(fences.map(([key]) => key));
    const beams = fences.flatMap(([key, fence]) => {
      const [gx, gz] = key.split(',').map(Number);
      const neighbors = CARDINALS.filter(([dx, dz]) => keys.has((gx + dx) + ',' + (gz + dz)));
      return (neighbors.length ? neighbors : [[1, 0]]).flatMap(([dx, dz]) => [.25, .51].map(y => ({ key, fence, gx, gz, dx, dz, y })));
    });
    return { fences, beams, dummy: new Object3D(), animating: true };
  }, [island.structures, island.gridSize]);
  const update = () => {
    if (!posts.current || !rails.current) return;
    let animating = false;
    data.fences.forEach(([key, fence], i) => {
      const [gx, gz] = key.split(',').map(Number);
      const [x, , z] = gridToLocal(gx + .5, gz + .5, island.gridSize, island.id);
      const scale = popScale(fence.placedAt); animating ||= Date.now() - fence.placedAt < 1000;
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
  const click = (instanceId: number | undefined, rail: boolean, stop: () => void) => {
    const store = useGameStore.getState();
    if (instanceId === undefined || store.toolMode !== 'demolish' || store.activeIslandId !== island.id) return;
    const key = rail ? data.beams[instanceId].key : data.fences[instanceId][0];
    stop(); const [gx, gz] = key.split(',').map(Number); store.demolishStructure(gx, gz);
  };
  if (!data.fences.length) return null;
  return <group name={'fence-batches-' + island.id} dispose={null}>
    <instancedMesh name="fence-posts" ref={posts} args={[postGeometry, wood, data.fences.length]} castShadow receiveShadow onClick={e => click(e.instanceId, false, () => e.stopPropagation())} />
    <instancedMesh name="fence-rails" ref={rails} args={[beamGeometry, wood, data.beams.length]} receiveShadow onClick={e => click(e.instanceId, true, () => e.stopPropagation())} />
  </group>;
}, (a, b) => a.island.id === b.island.id && a.island.gridSize === b.island.gridSize && a.island.structures === b.island.structures);
