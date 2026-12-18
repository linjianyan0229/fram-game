import assert from 'node:assert/strict';
import test from 'node:test';
import { canReplaceFence, getEnclosedCells, getGoldenEnclosedCells, isFenceBoundary, isFenceGate } from '../src/engine/enclosure';
import { isSafeSegment } from '../src/engine/locomotion';
import { groundRoute } from '../src/engine/navigation';
import { canAnimalEnter } from '../src/scene/sceneUtils';
import type { IslandState } from '../src/types/game';

const left = ['2,2', '2,3', '3,2', '3,3'];
const right = ['5,2', '5,3', '6,2', '6,3'];

function adjacentPens() {
  const structures: IslandState['structures'] = {};
  for (let x = 1; x <= 7; x++) for (let z = 1; z <= 4; z++) {
    if (x === 1 || x === 4 || x === 7 || z === 1 || z === 4) {
      structures[x + ',' + z] = { type: 'fence', placedAt: 0 };
    }
  }
  structures['2,1'].type = 'deco_golden_gate';
  structures['6,1'].type = 'fence_gate';
  return { gridSize: 9, structures };
}

test('both gate types are boundaries, while only gates grant worker passage', () => {
  for (const type of ['fence_gate', 'deco_golden_gate']) {
    assert.ok(isFenceGate(type));
    assert.ok(isFenceBoundary(type));
  }
  assert.ok(isFenceBoundary('fence'));
  assert.ok(!isFenceGate('fence'));
  for (const type of [undefined, 'deco_lighthouse_mini', 'ruin_damaged', 'barn_shed']) {
    assert.ok(!isFenceGate(type));
    assert.ok(!isFenceBoundary(type));
  }
});

test('gate replacements only upgrade existing barriers', () => {
  assert.ok(canReplaceFence('fence_gate', 'fence'));
  assert.ok(canReplaceFence('deco_golden_gate', 'fence'));
  assert.ok(canReplaceFence('deco_golden_gate', 'fence_gate'));
  for (const type of ['fence', 'fence_gate', 'deco_golden_gate']) {
    assert.ok(!canReplaceFence(type, type));
    assert.ok(!canReplaceFence(type, 'deco_golden_gate'));
    assert.ok(!canReplaceFence(type, 'ruin_damaged'));
    assert.ok(!canReplaceFence(type, undefined));
  }
});

test('golden coverage fills only the adjoining closed pen, once even with multiple gates', () => {
  const island = adjacentPens();
  assert.deepEqual(getEnclosedCells(island), [...left, ...right]);
  assert.deepEqual(getGoldenEnclosedCells(island), left);
  island.structures['1,3'].type = 'deco_golden_gate';
  assert.deepEqual(getGoldenEnclosedCells(island), left);
  delete island.structures['3,4'];
  assert.deepEqual(getEnclosedCells(island), right);
  assert.deepEqual(getGoldenEnclosedCells(island), []);
});

test('a shared golden gate serves both sides, but a corner or an ordinary gate serves neither', () => {
  const island = adjacentPens();
  island.structures['2,1'].type = 'fence_gate';
  assert.deepEqual(getGoldenEnclosedCells(island), []);
  island.structures['4,1'].type = 'deco_golden_gate';
  assert.deepEqual(getGoldenEnclosedCells(island), []);
  island.structures['4,3'].type = 'deco_golden_gate';
  assert.deepEqual(getGoldenEnclosedCells(island), [...left, ...right]);
  island.structures['1,2'].type = 'ruin_damaged';
  assert.deepEqual(getGoldenEnclosedCells(island), right);
});

test('workers route through the golden gate both ways, animals and pirates cannot cross it', () => {
  const layout = adjacentPens();
  const island = { ...layout, orchardPlots: {}, enclosedCells: getEnclosedCells(layout) } as IslandState;
  const outside = [5.5, .5] as const;
  const inside = [3.5, 3.5] as const;
  const throughGate = [2.5, 1.5] as const;
  for (const [from, to] of [[outside, inside], [inside, outside]] as const) {
    const route = groundRoute(island, from, to, { passGates: true });
    assert.deepEqual(route.at(-1), to);
    assert.ok(route.length > 1, 'the diagonal shortcut through the wall must be blocked');
    assert.deepEqual(groundRoute(island, from, to), []);
    assert.deepEqual(groundRoute(island, from, to, { passGates: false }), []);
  }
  assert.deepEqual(groundRoute(island, throughGate, [2.5, 3.5], { passGates: true }), [[2.5, 3.5]]);
  assert.equal(canAnimalEnter(island, ...throughGate, false), false);
  assert.equal(isSafeSegment([2.5, .5], [2.5, 2.5], (x, z) => canAnimalEnter(island, x, z, false)), false);
  island.structures['2,1'].type = 'fence';
  assert.deepEqual(groundRoute(island, outside, inside, { passGates: true }), []);
});
