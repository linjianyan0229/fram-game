import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BoxGeometry, MeshStandardMaterial, Object3D, type InstancedMesh } from 'three';
import { loadPixelTexture } from '../engine/textureLoader';
import { useGameStore } from '../store/useGameStore';
import type { IslandId } from '../types/game';
import { islandWorldCenter, NO_RAYCAST } from './sceneUtils';

const LINKS: ReadonlyArray<readonly [IslandId, IslandId]> = [
  ['island_meadow', 'island_flower'], ['island_meadow', 'island_tropical'], ['island_tropical', 'island_snow'],
];
const deckGeometry = new BoxGeometry(1.6, .13, .4), postGeometry = new BoxGeometry(.16, .48, .16);
let deckMaterial: MeshStandardMaterial, postMaterial: MeshStandardMaterial;
const BridgeLink = memo(function BridgeLink({ from, to }: { from: IslandId; to: IslandId }) {
  const islandA = useGameStore(state => state.islands[from]);
  const islandB = useGameStore(state => state.islands[to]);
  const decks = useRef<InstancedMesh>(null), posts = useRef<InstancedMesh>(null);
  const data = useMemo(() => {
    const a = islandWorldCenter(from, islandA.gridSize), b = islandWorldCenter(to, islandB.gridSize);
    const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    const ux = dx / length, uz = dz / length;
    const edgeA = (islandA.gridSize / 2 + .08) / Math.max(Math.abs(ux), Math.abs(uz));
    const edgeB = (islandB.gridSize / 2 + .08) / Math.max(Math.abs(ux), Math.abs(uz));
    const start = [a[0] + ux * edgeA, a[2] + uz * edgeA];
    const end = [b[0] - ux * edgeB, b[2] - uz * edgeB];
    const count = Math.max(1, Math.ceil(Math.hypot(end[0] - start[0], end[1] - start[1]) / .42));
    return { start, end, count, rotation: Math.atan2(dx, dz), dummy: new Object3D(), animating: true };
  }, [from, to, islandA.gridSize, islandB.gridSize]);
  const open = islandA.unlocked && islandB.unlocked;
  const unlockedAt = Math.max(islandA.unlockedAt ?? 0, islandB.unlockedAt ?? 0);
  const update = () => {
    if (!open || !decks.current || !posts.current) return;
    let p = 0; const elapsed = (Date.now() - unlockedAt) / 1000;
    for (let i = 0; i < data.count; i++) {
      const f = data.count === 1 ? .5 : i / (data.count - 1);
      const t = Math.max(0, Math.min(1, (elapsed - 1.2 - f * .55) / .42));
      const scale = t > 0 ? .8 + t * .2 : 0;
      const x = data.start[0] + (data.end[0] - data.start[0]) * f;
      const z = data.start[1] + (data.end[1] - data.start[1]) * f;
      const y = .68 + Math.sin(f * Math.PI) * .12 - (1 - t) * .85;
      data.dummy.position.set(x, y, z); data.dummy.rotation.set(0, data.rotation, 0); data.dummy.scale.setScalar(scale); data.dummy.updateMatrix();
      decks.current.setMatrixAt(i, data.dummy.matrix);
      if (i % 2 === 0) for (const side of [-.69, .69]) {
        data.dummy.position.set(x + Math.cos(data.rotation) * side * scale, y - .18 * scale, z - Math.sin(data.rotation) * side * scale);
        data.dummy.updateMatrix(); posts.current.setMatrixAt(p++, data.dummy.matrix);
      }
    }
    decks.current.instanceMatrix.needsUpdate = posts.current.instanceMatrix.needsUpdate = true;
    decks.current.computeBoundingSphere(); posts.current.computeBoundingSphere(); data.animating = elapsed < 2.3;
  };
  useLayoutEffect(update, [data, open, unlockedAt]);
  useFrame(() => { if (data.animating) update(); });
  if (!open) return null;
  const map = loadPixelTexture('/assets/textures/tile_wood_plank.png', [1, .35]);
  deckMaterial ??= new MeshStandardMaterial({ map, color: '#b37a43', roughness: 1 });
  postMaterial ??= new MeshStandardMaterial({ map, color: '#795337', roughness: 1 });
  return <group name={'bridge-' + from + '-' + to} dispose={null}>
    <instancedMesh name="bridge-decks" ref={decks} args={[deckGeometry, deckMaterial, data.count]} castShadow receiveShadow raycast={NO_RAYCAST} />
    <instancedMesh name="bridge-posts" ref={posts} args={[postGeometry, postMaterial, Math.ceil(data.count / 2) * 2]} receiveShadow raycast={NO_RAYCAST} />
  </group>;
});
export const InterIslandBridge = memo(function InterIslandBridge() {
  return <group>{LINKS.map(([from, to]) => <BridgeLink key={from + to} from={from} to={to} />)}</group>;
});
