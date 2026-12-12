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

function pen(gate = true) {
  const structures: IslandState['structures'] = {};
  for (let x = 2; x <= 5; x += 1) {
    structures[`${x},2`] = { type: 'fence', placedAt: 0 };
    structures[`${x},5`] = { type: 'fence', placedAt: 0 };
  }
  for (let z = 3; z < 5; z += 1) {
    structures[`2,${z}`] = { type: 'fence', placedAt: 0 };
    structures[`5,${z}`] = { type: 'fence', placedAt: 0 };
  }
  if (gate) structures['3,2'] = { type: 'fence_gate', placedAt: 0 };
  return structures;
}

test('employees can route through a gate, but default (animal/pirate) routes cannot', () => {
  const world = island(pen());
  const entry = [3.5, 1.5] as const;
  const interior = [3.5, 3.5] as const;
  const employeeRoute = groundRoute(world, entry, interior, { passGates: true });
  assert.ok(employeeRoute.length > 0);
  assert.deepEqual(groundRoute(world, entry, interior), []);

  const walkableForEmployee = (x: number, z: number) => x >= 0 && z >= 0 && x < 8 && z < 8
    && (!world.structures[Math.floor(x) + ',' + Math.floor(z)] || world.structures[Math.floor(x) + ',' + Math.floor(z)].type === 'fence_gate');
  let previous: GroundPoint = entry;
  for (const point of employeeRoute) {
    assert.ok(isSafeSegment(previous, point, walkableForEmployee), `unsafe segment ${previous} -> ${point}`);
    // A smoothed segment need not stop at the gate center, but it must pass
    // through the gate cell rather than clipping either adjacent fence post.
    for (let step = 1; step <= 40; step += 1) {
      const t = step / 40;
      const x = previous[0] + (point[0] - previous[0]) * t;
      const z = previous[1] + (point[1] - previous[1]) * t;
      if (Math.floor(z) === 2) assert.equal(Math.floor(x), 3);
    }
    previous = point;
  }
  assert.deepEqual(employeeRoute.at(-1), interior);
});

test('a solid pen with no gate has no staff or pirate route through its wall', () => {
  const world = island(pen(false));
  assert.deepEqual(groundRoute(world, [3.5, 1.5], [3.5, 3.5], { passGates: true }), []);
  assert.deepEqual(groundRoute(world, [3.5, 1.5], [3.5, 3.5]), []);
});
