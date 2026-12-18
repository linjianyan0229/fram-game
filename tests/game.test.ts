import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { produceQuote } from '../src/engine/economy';
import { collectionFor } from '../src/engine/collection';
import { rebuildWorld } from '../shared/rebuild';
import { LEVEL_XP, SPECIES_CONFIG } from '../src/config/gameConfig';
import { ITEM_IDS, ITEM_NAMES } from '../src/engine/items';
import { pirateIsVisible } from '../src/engine/pirates';

interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

function createMemoryStorage(): MemoryStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
}

const memoryStorage = createMemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage });

type GameStore = typeof import('../src/store/useGameStore').useGameStore;
let store: GameStore;

async function loadStore(): Promise<GameStore> {
  if (!store) {
    store = (await import('../src/store/useGameStore')).useGameStore;
  }
  return store;
}

beforeEach(async () => {
  memoryStorage.clear();
  const gameStore = await loadStore();
  gameStore.getState().resetGame();
  // These legacy price checks exercise regular quotes independent of the calendar.
  const { dailyOrders } = gameStore.getState();
  gameStore.setState({ dailyOrders: { ...dailyOrders, special: { ...dailyOrders.special, sold: 20 } } });
});

after(() => {
  Reflect.deleteProperty(globalThis, 'localStorage');
});

test('starts with 500 coins and only the meadow island unlocked', async () => {
  const state = (await loadStore()).getState();

  assert.equal(state.coins, 500);
  assert.equal(state.level, 1);
  assert.equal(state.islands.island_meadow.unlocked, true);
  assert.equal(state.islands.island_flower.unlocked, false);
  assert.equal(state.islands.island_tropical.unlocked, false);
});

test('building fences charges per tile, closes a pen, and refunds half when a side is removed', async () => {
  const gameStore = await loadStore();
  gameStore.getState().selectBuildItem('fence');
  const ring: Array<[number, number]> = [];
  for (let x = 1; x <= 4; x += 1) ring.push([x, 1], [x, 4]);
  for (let z = 2; z < 4; z += 1) ring.push([1, z], [4, z]);

  for (const [x, z] of ring) assert.equal(gameStore.getState().placeStructure(x, z), true);
  let state = gameStore.getState();
  assert.equal(state.coins, 500 - ring.length * 10);
  assert.equal(state.stats.fencesBuilt, ring.length);
  assert.deepEqual(state.islands.island_meadow.enclosedCells, ['2,2', '2,3', '3,2', '3,3']);
  assert.equal(state.stats.hasBuiltEnclosure, true);

  state.demolishStructure(2, 1);
  state = gameStore.getState();
  assert.equal(state.coins, 500 - ring.length * 10 + 5);
  assert.deepEqual(state.islands.island_meadow.enclosedCells, []);
});

test('rejects fence placement and animal purchases when the balance is too low', async () => {
  const gameStore = await loadStore();
  gameStore.setState({ coins: 5 });
  gameStore.getState().selectBuildItem('fence');

  assert.equal(gameStore.getState().placeStructure(2, 2), false);
  assert.equal(gameStore.getState().islands.island_meadow.structures['2,2'], undefined);
  assert.equal(gameStore.getState().buyAnimal('sheep'), false);
  assert.equal(gameStore.getState().animals.length, 0);
  assert.equal(gameStore.getState().coins, 5);
});

test('charges configured animal prices and enforces the Tier 1 island capacity', async () => {
  const gameStore = await loadStore();
  gameStore.setState({ coins: 5_000 });

  for (let count = 0; count < 10; count += 1) {
    assert.equal(gameStore.getState().buyAnimal('sheep'), true);
  }
  assert.equal(gameStore.getState().buyAnimal('sheep'), false);

  const state = gameStore.getState();
  assert.equal(state.animals.length, 10);
  assert.equal(state.coins, 5_000 - 10 * 80);
  assert.equal(new Set(state.animals.map((animal) => `${Math.floor(animal.x)},${Math.floor(animal.z)}`)).size, 10);
});

test('ticks grow a lamb into an adult and cap uncollected produce at three', async () => {
  const gameStore = await loadStore();
  assert.equal(gameStore.getState().buyAnimal('sheep'), true);
  const id = gameStore.getState().animals[0].id;

  for (let count = 0; count < 40; count += 1) gameStore.getState().tick(1.5);
  let animal = gameStore.getState().animals.find((item) => item.id === id)!;
  assert.equal(animal.isAdult, true);
  assert.ok(Math.abs(animal.ageSeconds - 70.2) < 0.000001);
  assert.equal(animal.readyProduceCount, 3);

  for (let count = 0; count < 20; count += 1) gameStore.getState().tick(1.5);
  animal = gameStore.getState().animals.find((item) => item.id === id)!;
  assert.equal(animal.readyProduceCount, 3);
});

test('harvests one item and harvests all remaining ready produce into inventory', async () => {
  const gameStore = await loadStore();
  assert.equal(gameStore.getState().buyAnimal('sheep'), true);
  assert.equal(gameStore.getState().buyAnimal('cow'), true);
  const [sheep, cow] = gameStore.getState().animals;

  for (let count = 0; count < 18; count += 1) gameStore.getState().tick(1.5);
  gameStore.getState().harvestAnimal(sheep.id);
  let state = gameStore.getState();
  assert.equal(state.inventory.wool, 1);
  assert.equal(state.animals.find((animal) => animal.id === sheep.id)?.readyProduceCount, 0);
  assert.equal(state.stats.totalHarvested, 1);
  assert.equal(state.xp, 6);

  gameStore.getState().harvestAll();
  state = gameStore.getState();
  assert.equal(state.inventory.wool, 1);
  assert.equal(state.inventory.milk, 1);
  assert.equal(state.stats.totalHarvested, 2);
  assert.equal(state.xp, 16);
  assert.equal(state.animals.find((animal) => animal.id === cow.id)?.readyProduceCount, 0);
});

test('sells only available produce and applies the active market multiplier', async () => {
  const gameStore = await loadStore();
  gameStore.setState({
    inventory: { wool: 2, milk: 0 },
    marketBonus: { target: 'wool', multiplier: 1.3, headline: 'Test market', expiresAt: Date.now() + 60_000 },
  });

  gameStore.getState().sellProduce('wool', 5);
  const state = gameStore.getState();
  assert.equal(state.inventory.wool, 0);
  assert.equal(state.coins, 500 + Math.round(25 * 1.3 * 2));
  assert.equal(state.xp, 12);
  assert.equal(state.stats.totalSoldProduce, 2);
  assert.equal(state.stats.totalEarned, 65);
});

test('sells an adult animal at the market price and removes it from the island', async () => {
  const gameStore = await loadStore();
  assert.equal(gameStore.getState().buyAnimal('sheep'), true);
  const id = gameStore.getState().animals[0].id;
  for (let count = 0; count < 40; count += 1) gameStore.getState().tick(1.5);
  gameStore.setState({
    marketBonus: { target: 'adult_sheep', multiplier: 1.3, headline: 'Test livestock market', expiresAt: Date.now() + 60_000 },
  });

  gameStore.getState().sellAnimal(id);
  const state = gameStore.getState();
  assert.equal(state.animals.length, 0);
  assert.equal(state.coins, 500 - 80 + Math.round(150 * 1.3));
  assert.equal(state.xp, 25);
  assert.equal(state.stats.totalSoldAnimals, 1);
  assert.equal(state.stats.totalEarned, 195);
});

test('selling produce grants a level while the flower island keeps its Tier 2 gate', async () => {
  const gameStore = await loadStore();
  assert.equal(gameStore.getState().buyIsland('island_flower'), false);
  assert.equal(gameStore.getState().coins, 500);
  gameStore.setState({ inventory: { wool: 0, milk: 25 }, stats: { ...gameStore.getState().stats, hasBuiltEnclosure: true } });

  gameStore.getState().sellProduce('milk', 25);
  let state = gameStore.getState();
  gameStore.setState({ islands: { ...state.islands, island_meadow: { ...state.islands.island_meadow, tier: 2 } } });
  state = gameStore.getState();
  assert.equal(state.xp, 250);
  assert.equal(state.level, 2);
  assert.equal(state.levelUpNotice, 2);
  assert.equal(state.activeModal, 'level');
  assert.equal(state.coins, 1_875);

  assert.equal(state.buyIsland('island_flower'), true);
  state = gameStore.getState();
  assert.equal(state.coins, 675);
  assert.equal(state.islands.island_flower.unlocked, true);
  assert.equal(state.activeIslandId, 'island_flower');
  assert.deepEqual(state.cameraFocusTarget, [-13.5, 0, -3.5]);
  assert.equal(Object.values(state.islands.island_flower.structures).filter((item) => item.type === 'bush_flower').length, 3);
  assert.equal(Object.values(state.islands.island_flower.structures).filter((item) => item.type === 'tree_oak').length, 1);
  assert.equal(state.buyIsland('island_flower'), false);
});

test('persists game data and rehydrates it from the injected localStorage', async () => {
  const gameStore = await loadStore();
  gameStore.setState({ coins: 321, inventory: { wool: 4, milk: 2 } });
  const key = 'create-world-save-v2';
  const saved = memoryStorage.getItem(key);
  assert.ok(saved);
  assert.equal(JSON.parse(saved).state.coins, 321);
  assert.equal(JSON.parse(saved).state.inventory.wool, 4);

  gameStore.getState().resetGame();
  assert.equal(gameStore.getState().coins, 500);
  memoryStorage.setItem(key, saved);
  await gameStore.persist.rehydrate();

  assert.equal(gameStore.getState().coins, 321);
  assert.equal(gameStore.getState().inventory.wool, 4);
  assert.equal(gameStore.getState().inventory.milk, 2);
});

test('migrates a legacy v1 save without losing coins, inventory, animals, or island structures', async () => {
  const gameStore = await loadStore();
  const legacy = {
    coins: 321,
    level: 3,
    xp: 300,
    activeIslandId: 'island_meadow',
    islands: { island_meadow: { id: 'island_meadow', unlocked: true, gridSize: 8, structures: { '2,2': { type: 'fence', placedAt: 123 } }, enclosedCells: [] } },
    animals: [{ id: 'legacy-sheep', species: 'sheep', islandId: 'island_meadow', x: 2.5, z: 2.5, facing: 1, ageSeconds: 12, isAdult: false, produceTimer: 4, readyProduceCount: 1, inEnclosure: false, nearTrough: false, createdAt: 100 }],
    inventory: { wool: 7, milk: 2 },
    barnInventory: { wool: 3, milk: 0 },
    stats: { totalEarned: 91, totalSoldProduce: 3, totalSoldAnimals: 0, totalHarvested: 5, fencesBuilt: 1, hasBuiltEnclosure: false },
    lastSavedAt: Date.now(),
  };
  memoryStorage.setItem('create-world-save-v1', JSON.stringify({ state: legacy, version: 1 }));
  memoryStorage.removeItem('create-world-save-v2');
  await gameStore.persist.rehydrate();
  const migrated = gameStore.getState();
  assert.equal(migrated.coins, 321);
  assert.equal(migrated.level, 3);
  assert.equal(migrated.xp, 380);
  assert.equal(migrated.inventory.wool, 7);
  assert.equal(migrated.inventory.milk, 2);
  assert.equal(migrated.animals[0].hunger, 85);
  assert.equal(migrated.animals[0].mood, 80);
  assert.equal(migrated.islands.island_meadow.structures['2,2'].placedAt, 123);
  assert.equal(migrated.islands.island_meadow.tier, 1);
  assert.ok(memoryStorage.getItem('create-world-save-v2'));
});

test('v1 level 3 with 350 XP stays level 3 after migration, first harvest, sale, and reload', async () => {
  const game = await loadStore();
  assert.equal(game.getState().buyAnimal('sheep'), true);
  const snapshot = game.getState();
  const legacy = {
    ...snapshot, level: 3, xp: 350, activeModal: null, levelUpNotice: null,
    animals: snapshot.animals.map(animal => ({ ...animal, readyProduceCount: 1 })),
    lastSavedAt: Date.now(),
  };
  memoryStorage.clear();
  memoryStorage.setItem('create-world-save-v1', JSON.stringify({ state: legacy, version: 1 }));
  await game.persist.rehydrate();
  assert.equal(game.getState().level, 3);
  assert.equal(game.getState().xp, LEVEL_XP[2]);
  game.getState().harvestAnimal(legacy.animals[0].id);
  const harvested = game.getState();
  assert.equal(harvested.level, 3);
  assert.equal(harvested.xp, LEVEL_XP[2] + SPECIES_CONFIG.sheep.harvestXp);
  assert.equal(harvested.inventory.wool, 1);
  assert.equal(harvested.animals[0].readyProduceCount, 0);
  assert.equal(harvested.levelUpNotice, null);
  assert.equal(harvested.activeModal, null);
  harvested.sellProduce('wool', 1);
  const earnedXp = game.getState().xp;
  assert.equal(game.getState().level, 3);
  assert.equal(game.getState().activeModal, null);
  assert.equal(game.getState().levelUpNotice, null);
  await game.persist.rehydrate();
  assert.equal(game.getState().level, 3);
  assert.equal(game.getState().xp, earnedXp);
});

test('migration preserves all v1 earned levels and retains XP already above the new threshold', async () => {
  const game = await loadStore();
  const base = game.getState();
  const cases = [
    { level: 1, xp: 0, expectedXp: 0 },
    { level: 2, xp: 100, expectedXp: 120 },
    { level: 3, xp: 300, expectedXp: 380 },
    { level: 4, xp: 700, expectedXp: 900 },
    { level: 5, xp: 1400, expectedXp: 1900 },
    { level: 3, xp: 450, expectedXp: 450 },
    { level: 8, xp: 11000, expectedXp: 11000 },
  ];
  for (const example of cases) {
    memoryStorage.clear();
    memoryStorage.setItem('create-world-save-v1', JSON.stringify({ state: { ...base, level: example.level, xp: example.xp, lastSavedAt: Date.now() }, version: 1 }));
    await game.persist.rehydrate();
    assert.equal(game.getState().level, example.level);
    assert.equal(game.getState().xp, example.expectedXp);
    await game.persist.rehydrate();
    assert.equal(game.getState().level, example.level);
    assert.equal(game.getState().xp, example.expectedXp);
  }
});

test('all 21 produce names are unique and sales use the same Chinese catalog', async () => {
  const game = await loadStore();
  assert.equal(ITEM_IDS.length, 21);
  assert.equal(new Set(Object.values(ITEM_NAMES)).size, ITEM_IDS.length);
  assert.equal(ITEM_NAMES.peach, '金桃');
  assert.equal(ITEM_NAMES.golden_peach, '黄金仙桃');
  for (const item of ITEM_IDS) {
    game.setState({ inventory: { ...game.getState().inventory, [item]: 1 }, toasts: [] });
    game.getState().sellProduce(item, 1);
    assert.ok(game.getState().toasts.at(-1)?.message.startsWith('售出 ' + ITEM_NAMES[item] + ' 1 份，获得 '));
  }
});

test('a slingshot kill records an immediate exit and the final kill clears the raid before cooldown', async () => {
  const game = await loadStore();
  game.setState({ level: 3, xp: 380 });
  assert.equal(game.getState().startPirateRaid(), true);
  const at = Date.now();
  const raid = game.getState().pirateRaid;
  game.setState({ pirateRaid: { ...raid, phase: 'raiding', warningEndsAt: at - 1000, raidEndsAt: at + 45000, pirates: raid.pirates.map(p => ({ ...p, hp: 1 })) } });
  game.getState().playerAttack(raid.pirates[0].id);
  const dead = game.getState().pirateRaid.pirates[0];
  assert.equal(dead.hp, 0);
  assert.ok(dead.deadAt! >= at);
  assert.equal(pirateIsVisible(dead, 'raiding', dead.deadAt! + 449), true);
  assert.equal(pirateIsVisible(dead, 'raiding', dead.deadAt! + 450), false);
  game.setState({ pirateRaid: { ...game.getState().pirateRaid, lastAttackAt: 0 } });
  game.getState().playerAttack(raid.pirates[1].id);
  const settled = game.getState().pirateRaid;
  assert.equal(settled.phase, 'victory');
  assert.equal(settled.pirates.length, 0);
  assert.equal(settled.shipProgress, 0);
  assert.ok(settled.nextEligibleAt > Date.now());
  assert.equal(settled.lastRaidReport?.outcome, 'victory');
});

test('returning from online after 120 seconds withdraws the interrupted offline raid without losses', async () => {
  const game = await loadStore();
  game.setState({ level: 3, xp: 380 });
  assert.equal(game.getState().startPirateRaid('danger'), true);
  const realNow = Date.now;
  const started = realNow();
  game.setState({ pirateRaid: { ...game.getState().pirateRaid, phase: 'raiding', raidEndsAt: started + 45000 }, onlineBusy: true });
  const before = game.getState();
  try {
    game.getState().setPlayMode('online');
    Date.now = () => started + 120000;
    game.getState().restoreOfflineSave();
    const restored = game.getState();
    assert.equal(restored.playMode, 'offline');
    assert.equal(restored.onlineBusy, false);
    assert.equal(restored.pirateRaid.phase, 'peace');
    assert.equal(restored.pirateRaid.pirates.length, 0);
    assert.equal(restored.pirateRaid.shipProgress, 0);
    assert.equal(restored.pirateRaid.targetIslandId, null);
    assert.ok(restored.pirateRaid.nextEligibleAt >= started + 165000);
    restored.tick(.25);
    assert.equal(game.getState().coins, before.coins);
    assert.equal(game.getState().survival.hearthHp, before.survival.hearthHp);
    assert.equal(game.getState().stats.piratesDefeated, before.stats.piratesDefeated);
    assert.equal(game.getState().pirateRaid.lastRaidReport, undefined);
    assert.ok(restored.toasts.some(toast => toast.message.includes('海盗船已暂时退回外海')));
  } finally { Date.now = realNow; }
});

test('persisted active raids and legacy resolved raids restore cleanly without ghost units', async () => {
  const game = await loadStore();
  game.setState({ level: 3, xp: 380 });
  game.getState().startPirateRaid();
  const active = game.getState().pirateRaid;
  const persisted = JSON.parse(memoryStorage.getItem('create-world-save-v2')!);
  assert.equal(persisted.state.pirateRaid.phase, 'peace');
  assert.equal(persisted.state.pirateRaid.pirates.length, 0);
  for (const phase of ['warning', 'raiding', 'victory', 'defeated'] as const) {
    memoryStorage.setItem('create-world-save-v2', JSON.stringify({ version: 2, state: { ...game.getState(), pirateRaid: { ...active, phase, shipProgress: 1 }, lastSavedAt: Date.now() - 120000 } }));
    await game.persist.rehydrate();
    assert.equal(game.getState().pirateRaid.pirates.length, 0);
    assert.equal(game.getState().pirateRaid.shipProgress, 0);
    assert.equal(game.getState().coins, 500);
    assert.equal(game.getState().survival.hearthHp, 200);
  }
});

test('cloud restoration uses server time and switching offline also cleans the original warning snapshot', async () => {
  const game = await loadStore();
  game.setState({ level: 3, xp: 380 });
  assert.equal(game.getState().startPirateRaid('normal'), true);
  const original = game.getState();
  const serverNow = Date.now() + 3600000;
  const identity = { id: 'phase3-account', token: 'local-test', username: 'islander', nickname: '岛主' };
  game.getState().applyOnlineSave({ ...original, coins: 777 }, {
    mode: 'online', serverNow, islandFoundedAt: serverNow, currentSurvivalSeconds: 0, bestSurvivalSeconds: 0, fallsCount: 0, pirateStage: 'cozy',
  }, identity);
  const online = game.getState();
  assert.equal(online.pirateRaid.phase, 'peace');
  assert.equal(online.pirateRaid.pirates.length, 0);
  assert.ok(online.pirateRaid.nextEligibleAt >= serverNow + 45000);
  assert.equal(online.coins, 777);
  assert.equal(online.survival.hearthHp, original.survival.hearthHp);
  game.getState().setPlayMode('offline');
  const offline = game.getState();
  assert.equal(offline.pirateRaid.phase, 'peace');
  assert.equal(offline.pirateRaid.pirates.length, 0);
  assert.equal(offline.pirateRaid.targetIslandId, null);
  assert.equal(offline.coins, original.coins);
  assert.equal(offline.survival.hearthHp, original.survival.hearthHp);
  assert.equal(offline.marketIdentity, null);
});

test('assigns unique ids to notifications emitted in the same millisecond', async () => {
  const gameStore = await loadStore();
  gameStore.getState().resetGame();
  gameStore.getState().addToast('First');
  gameStore.getState().addToast('Second');
  gameStore.getState().addToast('Third');
  const ids = gameStore.getState().toasts.map((toast) => toast.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('shows the exact produce sale payout with market, barn, and level bonuses', async () => {
  const gameStore = await loadStore();
  assert.equal(gameStore.getState().buyAnimal('sheep'), true);
  const state = gameStore.getState();
  gameStore.setState({
    level: 4,
    xp: 700,
    inventory: { wool: 2, milk: 0 },
    barnInventory: { wool: 2, milk: 0 },
    marketBonus: { target: 'wool', multiplier: 1.3, headline: 'Test market', expiresAt: Date.now() + 60_000 },
    islands: {
      ...state.islands,
      island_meadow: {
        ...state.islands.island_meadow,
        structures: { '1,1': { type: 'barn_shed', placedAt: Date.now() } },
      },
    },
  });

  const before = gameStore.getState();
  const quote = produceQuote(before, 'wool', 2, Date.now());
  const coinsBefore = before.coins;
  gameStore.getState().sellProduce('wool', 2);

  assert.equal(quote.coins, 86);
  assert.equal(gameStore.getState().coins - coinsBefore, quote.coins);
  assert.equal(gameStore.getState().xp, 712);
  assert.equal(gameStore.getState().level, 4, 'earning XP must never reduce an already earned level');
  assert.equal(gameStore.getState().levelUpNotice, null);
});

test('barn harvest preserves its value after changing islands and awards harvest experience', async () => {
  const gameStore = await loadStore();
  gameStore.setState({ xp: 900, level: 4, coins: 5000 });
  gameStore.getState().selectBuildItem('barn_shed');
  assert.equal(gameStore.getState().placeStructure(1, 1), true);
  assert.equal(gameStore.getState().placeStructure(2, 2), false);
  assert.equal(gameStore.getState().buyAnimal('sheep'), true);
  gameStore.setState({
    animals: gameStore.getState().animals.map((animal) => ({ ...animal, readyProduceCount: 2 })),
    barnTimer: 7,
    marketBonus: { target: 'milk', multiplier: 1.3, expiresAt: Date.now() + 60000, headline: 'Milk' },
  });
  const beforeXp = gameStore.getState().xp;
  gameStore.getState().tick(1);
  assert.equal(gameStore.getState().inventory.wool, 2);
  assert.equal(gameStore.getState().barnInventory.wool, 2);
  assert.equal(gameStore.getState().stats.totalHarvested, 2);
  assert.equal(gameStore.getState().xp - beforeXp, 12);
  const afterHarvest = gameStore.getState();
  gameStore.setState({ islands: { ...afterHarvest.islands, island_meadow: { ...afterHarvest.islands.island_meadow, tier: 2 } }, stats: { ...afterHarvest.stats, hasBuiltEnclosure: true, totalSoldProduce: 25 } });
  assert.equal(gameStore.getState().buyIsland('island_flower'), true);
  const beforeCoins = gameStore.getState().coins;
  gameStore.getState().sellProduce('wool', 2);
  assert.equal(gameStore.getState().coins - beforeCoins, 66);
  assert.equal(gameStore.getState().barnInventory.wool, 0);
});

test('trough and level five bonuses accelerate growth without stacking duplicate troughs', async () => {
  const gameStore = await loadStore();
  gameStore.setState({ xp: 3600, level: 6, coins: 2000 });
  gameStore.getState().selectBuildItem('hay_trough');
  assert.equal(gameStore.getState().placeStructure(2, 2), true);
  assert.equal(gameStore.getState().placeStructure(2, 3), true);
  assert.equal(gameStore.getState().buyAnimal('cow'), true);
  gameStore.setState({ animals: gameStore.getState().animals.map((animal) => ({ ...animal, x: 3.5, z: 2.5 })) });
  gameStore.getState().tick(1);
  const animal = gameStore.getState().animals[0];
  assert.ok(Math.abs(animal.ageSeconds - 1.932) < 0.00001);
  assert.equal(animal.nearTrough, true);
});

test('rejects invalid sale amounts without changing inventory or balance', async () => {
  const gameStore = await loadStore();
  gameStore.setState({ inventory: { milk: 5, wool: 5 } });
  for (const amount of [-1, NaN, Infinity]) gameStore.getState().sellProduce('milk', amount);
  assert.equal(gameStore.getState().coins, 500);
  assert.equal(gameStore.getState().inventory.milk, 5);
});


test('animal care cooldowns prevent repeated fertilizer and bond farming', async () => {
  const game=await loadStore();game.getState().buyAnimal('sheep');const id=game.getState().animals[0].id;
  game.getState().petAnimal(id);const first=game.getState().animals[0].bond;game.getState().petAnimal(id);
  assert.equal(game.getState().animals[0].bond,first);
  assert.equal(game.getState().groomAnimal(id),true);assert.equal(game.getState().groomAnimal(id),false);
  assert.equal(game.getState().inventory.fertilizer,1);
});

test('orchard ruins restore their original tree at forty percent', async () => {
  const game=await loadStore();const s=game.getState();
  const orchard={key:'5,5',treeType:'apple_tree' as const,plantedAt:Date.now(),growthSeconds:75,stage:'fruiting' as const,readyFruits:2,wateredUntil:0,fertilized:false};
  game.setState({coins:1000,islands:{...s.islands,island_meadow:{...s.islands.island_meadow,structures:{'5,5':{type:'tree_stump_damaged',placedAt:Date.now()}},damagedCells:{'5,5':{originalType:'tree_stump_damaged',damagedAt:Date.now(),orchard}}}}});
  assert.equal(game.getState().repairStructure('5,5'),true);assert.equal(game.getState().coins,952);
  assert.equal(game.getState().islands.island_meadow.orchardPlots['5,5'].treeType,'apple_tree');
  assert.equal(game.getState().islands.island_meadow.structures['5,5'],undefined);
  assert.equal(game.getState().islands.island_meadow.orchardPlots['5,5'].readyFruits,0);
  assert.equal(game.getState().islands.island_meadow.orchardPlots['5,5'].hasMatured,false);
  game.getState().tick(1);
  assert.equal(game.getState().islands.island_meadow.orchardPlots['5,5'].hasMatured,false);
});

test('cleared orchard stumps reopen planting without coins or duplicate recovery', async () => {
  const game = await loadStore(); const s = game.getState();
  const orchard = { key: '5,5', treeType: 'apple_tree' as const, plantedAt: Date.now(), growthSeconds: 75, stage: 'fruiting' as const, readyFruits: 2, wateredUntil: 0, fertilized: false };
  game.setState({ coins: 1000, level: 2, islands: { ...s.islands, island_meadow: { ...s.islands.island_meadow, structures: { '5,5': { type: 'tree_stump_damaged', placedAt: Date.now() } }, damagedCells: { '5,5': { originalType: 'tree_stump_damaged', damagedAt: Date.now(), orchard } } } } });
  assert.equal(game.getState().plantOrchard('apple_tree', 5, 5), false);
  assert.equal(game.getState().clearTreeStump('5,5'), true);
  assert.equal(game.getState().coins, 1000);
  assert.equal(game.getState().clearTreeStump('5,5'), false);
  assert.equal(game.getState().repairStructure('5,5'), false);
  assert.equal(game.getState().plantOrchard('apple_tree', 5, 5), true);
  assert.equal(game.getState().coins, 880);
});

test('master blueprints gate crafting and collection survives rebuilding', async () => {
  const game = await loadStore(); const s = game.getState();
  game.setState({ coins: 5000, level: 5, inventory: { ...s.inventory, dewdrop: 10 }, islands: { ...s.islands, island_meadow: { ...s.islands.island_meadow, structures: { '5,5': { type: 'smithy', placedAt: Date.now() } } } } });
  assert.equal(game.getState().craftEquipment('captain_hat'), false);
  game.setState({ level: 6, xp: 3600 });
  assert.equal(game.getState().craftEquipment('captain_hat'), true);
  assert.equal(game.getState().buyAnimal('sheep'), true);
  const collection = collectionFor({ ...game.getState(), collection: { discovered: [], blueprints: [], medals: 3 } });
  assert.ok(collection.discovered.includes('sheep'));
  assert.ok(collection.discovered.includes('captain_hat'));
  assert.equal(collection.blueprints.length, 2);
  const rebuilt = rebuildWorld({ ...game.getState(), collection }, Date.now());
  assert.deepEqual(rebuilt.collection, collection);
  assert.equal(rebuilt.equipmentBag?.[0].templateId, 'captain_hat');
  assert.equal(rebuilt.equipmentBag?.[0].equippedByWorkerId, null);
  assert.deepEqual(rebuilt.animals, []);
});

test('island upgrades retain world coordinates and only consume their configured offerings', async () => {
  const game=await loadStore();game.setState({coins:50000,level:8,xp:10000});
  game.getState().selectBuildItem('fence');for(const [x,z] of [[0,0],[1,0],[2,0],[0,1],[2,1],[0,2],[1,2],[2,2]])assert.equal(game.getState().placeStructure(x,z),true);
  game.setState({inventory:{...game.getState().inventory,wool:15,milk:10,egg:12}});
  assert.equal(game.getState().upgradeIsland('island_meadow'),true);assert.equal(game.getState().islands.island_meadow.gridSize,9);
  assert.equal(game.getState().inventory.wool,0);assert.equal(game.getState().inventory.milk,0);assert.equal(game.getState().inventory.egg,0);
  assert.ok(game.getState().islands.island_meadow.structures['2,2']);
  assert.equal(game.getState().recruitWorker('rancher'),true);assert.equal(game.getState().recruitWorker('gardener'),true);
  game.setState({inventory:{...game.getState().inventory,apple:18,orange:12,truffle:10},stats:{...game.getState().stats,piratesDefeated:6}});
  assert.equal(game.getState().upgradeIsland('island_meadow'),true);assert.equal(game.getState().islands.island_meadow.gridSize,10);
  game.getState().selectBuildItem('barn_shed');assert.equal(game.getState().placeStructure(6,6),true);game.getState().selectBuildItem('watchtower');assert.equal(game.getState().placeStructure(7,7),true);
  game.setState({inventory:{...game.getState().inventory,alpaca_wool:20,peach:12,dewdrop:8,golden_wool:5}});
  assert.equal(game.getState().upgradeIsland('island_meadow'),true);assert.equal(game.getState().islands.island_meadow.gridSize,12);assert.equal(game.getState().survival.hearthMaxHp,800);
  assert.ok(game.getState().islands.island_meadow.structures['2,2']);assert.equal(game.getState().inventory.golden_wool,0);
});


test('harvest all includes orchards on other islands without moving the active island',async()=>{
 const game=await loadStore(),s=game.getState();
 game.setState({islands:{...s.islands,island_flower:{...s.islands.island_flower,unlocked:true,orchardPlots:{'1,1':{key:'1,1',treeType:'apple_tree',plantedAt:Date.now(),growthSeconds:75,stage:'fruiting',readyFruits:3,readyGoldenFruits:1,wateredUntil:0,fertilized:false}}}}});
 game.getState().harvestAll();assert.equal(game.getState().inventory.apple,2);assert.equal(game.getState().inventory.golden_apple,1);assert.equal(game.getState().activeIslandId,'island_meadow');assert.equal(game.getState().islands.island_flower.orchardPlots['1,1'].readyFruits,0);
});

test('animal bond premiums remain attached to stored produce and are consumed proportionally',async()=>{
 const game=await loadStore();game.getState().buyAnimal('sheep');game.setState({animals:game.getState().animals.map(a=>({...a,bond:500,readyProduceCount:2})),marketBonus:{target:'milk',multiplier:1,headline:'',expiresAt:0}});
 game.getState().harvestAll();assert.equal(game.getState().bondPremiumInventory?.wool,.5);
 assert.equal(produceQuote(game.getState(),'wool',2,Date.now()).coins,63);
 game.getState().sellProduce('wool',1);assert.equal(game.getState().bondPremiumInventory?.wool,.25);
 game.getState().sellProduce('wool',1);assert.equal(game.getState().bondPremiumInventory?.wool,0);
});


test('repairing a damaged fence recomputes enclosed cells',async()=>{
 const game=await loadStore(),s=game.getState();const structures:any={};for(const key of ['0,0','1,0','2,0','0,1','2,1','0,2','1,2','2,2'])structures[key]={type:'fence',placedAt:0};structures['1,0']={type:'ruin_damaged',placedAt:0};
 game.setState({islands:{...s.islands,island_meadow:{...s.islands.island_meadow,structures,enclosedCells:[],damagedCells:{'1,0':{originalType:'fence',damagedAt:0}}}}});
 assert.equal(game.getState().repairStructure('1,0'),true);assert.deepEqual(game.getState().islands.island_meadow.enclosedCells,['1,1']);assert.equal(game.getState().coins,496);
});


test('harvest all collects every manure stack across islands once without replacing untouched islands', async () => {
  const game = await loadStore(), state = game.getState();
  game.setState({ islands: { ...state.islands,
    island_meadow: { ...state.islands.island_meadow, manureDrops: [{ id: 'a', x: 1, z: 1, createdAt: 0, amount: 12 }] },
    island_flower: { ...state.islands.island_flower, manureDrops: [{ id: 'b', x: 1, z: 1, createdAt: 0 }] } } });
  const unchanged = game.getState().islands.island_snow;
  game.getState().harvestAll();
  assert.equal(game.getState().inventory.fertilizer, 13);
  assert.equal(game.getState().islands.island_meadow.manureDrops.length, 0);
  assert.equal(game.getState().islands.island_flower.manureDrops.length, 0);
  assert.equal(game.getState().islands.island_snow, unchanged);
  game.getState().harvestAll(); assert.equal(game.getState().inventory.fertilizer, 13);
});

test('old save compacts manure without losing units and defaults invalid quality to balanced', async () => {
  const game = await loadStore();
  const state = game.getState();
  const drops = Array.from({ length: 25 }, (_, i) => ({ id: String(i), x: 1, z: 1, createdAt: i, amount: i + 1 }));
  memoryStorage.setItem('create-world-save-v2', JSON.stringify({ version: 2, state: { ...state, qualityTier: 'obsolete', lastSavedAt: Date.now(), islands: { ...state.islands, island_meadow: { ...state.islands.island_meadow, manureDrops: drops } } } }));
  await game.persist.rehydrate();
  assert.equal(game.getState().qualityTier, 'balanced');
  assert.equal(game.getState().islands.island_meadow.manureDrops.length, 6);
  game.getState().harvestAll(); assert.equal(game.getState().inventory.fertilizer, 325);
  game.getState().setQualityTier('high'); await game.persist.rehydrate();
  assert.equal(game.getState().qualityTier, 'high');
});
