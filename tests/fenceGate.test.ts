import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { BUILD_CONFIG } from '../src/config/gameConfig';
import { canAnimalEnter } from '../src/scene/sceneUtils';
import type { AnimalState } from '../src/types/game';

interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

const values = new Map<string, string>();
const memoryStorage: MemoryStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => { values.set(key, value); },
  removeItem: key => { values.delete(key); },
  clear: () => values.clear(),
};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage });

type GameStore = typeof import('../src/store/useGameStore').useGameStore;
let store: GameStore;
async function getStore() {
  store ??= (await import('../src/store/useGameStore')).useGameStore;
  return store;
}

beforeEach(async () => {
  memoryStorage.clear();
  (await getStore()).getState().resetGame();
});
after(() => { Reflect.deleteProperty(globalThis, 'localStorage'); });

function squareRing() {
  const result: Array<[number, number]> = [];
  for (let x = 1; x <= 4; x += 1) result.push([x, 1], [x, 4]);
  for (let z = 2; z < 4; z += 1) result.push([1, z], [4, z]);
  return result;
}

test('placing a gate directly replaces fence for the 20-coin difference and preserves its pen', async () => {
  const game = await getStore();
  game.getState().selectBuildItem('fence');
  for (const [x, z] of squareRing()) assert.equal(game.getState().placeStructure(x, z), true);
  const before = game.getState();
  assert.equal(before.coins, 500 - 12 * BUILD_CONFIG.fence.price);
  assert.deepEqual(before.islands.island_meadow.enclosedCells, ['2,2', '2,3', '3,2', '3,3']);

  game.getState().selectBuildItem('fence_gate');
  assert.equal(game.getState().placeStructure(2, 1), true);
  const after = game.getState();
  assert.equal(after.islands.island_meadow.structures['2,1'].type, 'fence_gate');
  assert.equal(after.coins, before.coins - (BUILD_CONFIG.fence_gate.price - BUILD_CONFIG.fence.refund));
  assert.equal(after.xp, before.xp + BUILD_CONFIG.fence_gate.xp);
  assert.equal(after.stats.fencesBuilt, 12, 'replacement is not a second barrier');
  assert.deepEqual(after.islands.island_meadow.enclosedCells, before.islands.island_meadow.enclosedCells);
  assert.equal(after.stats.hasBuiltEnclosure, true);
});

test('a fresh gate charges full price, increments fence statistics, and animals cannot occupy or cross it', async () => {
  const game = await getStore();
  game.getState().selectBuildItem('fence_gate');
  assert.equal(game.getState().placeStructure(3, 2), true);
  const animal: AnimalState = {
    id: 'gate-test-animal', species: 'sheep', islandId: 'island_meadow', x: 3.5, z: 1.5, facing: 1,
    ageSeconds: 0, isAdult: true, produceTimer: 0, readyProduceCount: 0, inEnclosure: false, nearTrough: false,
    createdAt: 0, hunger: 90, mood: 100, cleanliness: 100, bond: 0, scaredUntil: 0,
  };
  game.setState({ animals: [animal] });

  assert.equal(game.getState().coins, 500 - BUILD_CONFIG.fence_gate.price);
  assert.equal(game.getState().stats.fencesBuilt, 1);
  assert.equal(canAnimalEnter(game.getState().islands.island_meadow, 3.5, 2.5, false), false);
  game.getState().moveAnimal(animal.id, 3.5, 2.5, 1);
  assert.equal(game.getState().animals[0].z, 1.5);
});

test('a replacement the player cannot afford is rejected without changing the fence or balance', async () => {
  const game = await getStore();
  game.getState().selectBuildItem('fence');
  assert.equal(game.getState().placeStructure(2, 1), true);
  game.setState({ coins: BUILD_CONFIG.fence_gate.price - BUILD_CONFIG.fence.refund - 1 });
  const before = game.getState();
  game.getState().selectBuildItem('fence_gate');

  assert.equal(game.getState().placeStructure(2, 1), false);
  const after = game.getState();
  assert.equal(after.coins, before.coins);
  assert.equal(after.islands.island_meadow.structures['2,1'].type, 'fence');
  assert.deepEqual(after.islands.island_meadow.enclosedCells, before.islands.island_meadow.enclosedCells);
});
