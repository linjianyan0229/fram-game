import assert from 'node:assert/strict';
import test from 'node:test';
import { getEnclosedCells } from '../src/engine/enclosure';
import type { IslandState, StructureState } from '../src/types/game';

function islandWith(structures: Record<string, StructureState> = {}, gridSize = 6): Pick<IslandState, 'gridSize' | 'structures'> {
  return { gridSize, structures };
}

function squareFenceRing(min = 1, max = 4): Record<string, StructureState> {
  const structures: Record<string, StructureState> = {};
  for (let x = min; x <= max; x += 1) {
    structures[`${x},${min}`] = { type: 'fence', placedAt: 0 };
    structures[`${x},${max}`] = { type: 'fence', placedAt: 0 };
  }
  for (let z = min + 1; z < max; z += 1) {
    structures[`${min},${z}`] = { type: 'fence', placedAt: 0 };
    structures[`${max},${z}`] = { type: 'fence', placedAt: 0 };
  }
  return structures;
}

test('an empty island has no enclosed cells', () => {
  assert.deepEqual(getEnclosedCells(islandWith()), []);
});

test('a closed fence ring encloses only its interior cells', () => {
  const structures = squareFenceRing();

  assert.deepEqual(getEnclosedCells(islandWith(structures)), ['2,2', '2,3', '3,2', '3,3']);
});

test('a fence gate completes the enclosure and remains a boundary cell', () => {
  const structures = squareFenceRing();
  structures['2,1'] = { type: 'fence_gate', placedAt: 1 };

  assert.deepEqual(getEnclosedCells(islandWith(structures)), ['2,2', '2,3', '3,2', '3,3']);
  assert.equal(getEnclosedCells(islandWith(structures)).includes('2,1'), false);
});

test('a gap in the ring reconnects the interior to the outside', () => {
  const structures = squareFenceRing();
  delete structures['2,1'];

  assert.deepEqual(getEnclosedCells(islandWith(structures)), []);
});

test('disconnected fence segments do not create an enclosure', () => {
  const structures: Record<string, StructureState> = {
    '1,1': { type: 'fence', placedAt: 0 },
    '2,1': { type: 'fence', placedAt: 0 },
    '4,4': { type: 'fence', placedAt: 0 },
  };

  assert.deepEqual(getEnclosedCells(islandWith(structures)), []);
});

test('non-fence structures do not block the outside flood fill', () => {
  const structures: Record<string, StructureState> = {
    '2,2': { type: 'tree_oak', placedAt: 0 },
    ...squareFenceRing(),
  };

  assert.deepEqual(getEnclosedCells(islandWith(structures)), ['2,2', '2,3', '3,2', '3,3']);
});
