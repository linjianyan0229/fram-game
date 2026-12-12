import assert from 'node:assert/strict';
import test from 'node:test';
import { groundRoute } from '../src/engine/navigation';
import { isSafeSegment, type GroundPoint } from '../src/engine/locomotion';
import type { IslandState } from '../src/types/game';

const island = (structures: IslandState['structures'] = {}, orchardPlots: IslandState['orchardPlots'] = {}) => ({ gridSize: 8, structures, orchardPlots }) as IslandState;
test('ground routes retain open diagonal shortcuts and go around buildings without cutting corners', () => {
  assert.deepEqual(groundRoute(island(), [1.5, 1.5], [6.5, 6.5]), [[6.5, 6.5]]);
  const world = island({ '3,3': { type: 'barn_shed', placedAt: 0 }, '3,4': { type: 'fence', placedAt: 0 } });
  const path = groundRoute(world, [1.5, 3.5], [6.5, 3.5]);
  assert.ok(path.length > 1);
  let previous: GroundPoint = [1.5, 3.5];
  for (const point of path) {
    assert.ok(isSafeSegment(previous, point, (x, z) => x >= 0 && z >= 0 && x < 8 && z < 8 && !world.structures[Math.floor(x) + ',' + Math.floor(z)]));
    previous = point;
  }
  assert.deepEqual(path.at(-1), [6.5, 3.5]);
});
test('orchard tasks stop beside the tree and inaccessible cells have no route', () => {
  const world = island({}, { '3,3': { key: '3,3' } as IslandState['orchardPlots'][string] });
  const route = groundRoute(world, [1.5, 3.5], [3.5, 3.5]);
  assert.ok(route.length);
  const last = route.at(-1)!;
  assert.ok(Math.hypot(last[0] - 3.5, last[1] - 3.5) <= 1.14);
  assert.ok(Math.floor(last[0]) !== 3 || Math.floor(last[1]) !== 3);
  const wall = Object.fromEntries(Array.from({ length: 8 }, (_, z) => ['3,' + z, { type: 'fence' as const, placedAt: 0 }]));
  assert.deepEqual(groundRoute(island(wall), [1.5, 3.5], [6.5, 3.5]), []);
});
