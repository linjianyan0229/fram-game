import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORCHARD_CONFIG } from '../src/config/gameConfig';
import { getEnclosedCells } from '../src/engine/enclosure';
import { generateDailyOrders } from '../src/engine/dailyOrders';
import { harvestOrchard, settleRaid, simulateGame, syncWorkerLimits } from '../src/engine/simulation';
import type { AnimalState, GameState, IslandId, IslandState, OrchardPlotState, PirateDifficultyMode, WorkerState } from '../src/types/game';

const rng = (value = 0.99) => () => value;
function closeTo(actual: number | undefined, expected: number) {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, String(actual) + ' ≈ ' + expected);
}

function island(id: IslandId, unlocked = false): IslandState {
  return { id, unlocked, tier: 1, gridSize: 8, structures: {}, enclosedCells: [], orchardPlots: {}, manureDrops: [], damagedCells: {}, memorials: [], securityRating: 0 };
}
function state(): GameState {
  const at = 1000;
  return {
    coins: 500, level: 1, xp: 0, activeIslandId: 'island_meadow', cameraFocusTarget: [0, 0, 0],
    toolMode: 'interact', selectedBuildItem: null, selectedSpecies: null, selectedAnimalId: null,
    selectedStructure: null, selectedOrchardKey: null, selectedOrchardType: null,
    islands: { island_meadow: island('island_meadow', true), island_flower: island('island_flower'), island_tropical: island('island_tropical'), island_snow: island('island_snow') },
    animals: [], inventory: { wool: 0, milk: 0 }, barnInventory: { wool: 0, milk: 0 },
    dailyOrders: generateDailyOrders('2026-01-01', 1), marketBonus: { target: 'wool', multiplier: 1, headline: '', expiresAt: 0 },
    soundEnabled: false, tutorialStep: 0, tutorialDismissed: false,
    stats: { totalEarned: 0, totalSoldProduce: 0, totalSoldAnimals: 0, totalHarvested: 0, fencesBuilt: 0, hasBuiltEnclosure: false, piratesDefeated: 0 },
    lastSavedAt: at, activeModal: null, toasts: [], levelUpNotice: null, barnTimer: 0, workers: [], equipmentBag: [],
    collection: { discovered: [], blueprints: [], medals: 0 },
    pirateRaid: { phase: 'peace', effectiveMode: 'cozy', targetIslandId: null, warningEndsAt: 0, raidEndsAt: 0, nextEligibleAt: at, shipProgress: 0, pirates: [], difficultyTier: 1 },
    offlinePirateMode: 'cozy', survival: { islandFoundedAt: at, hearthHp: 200, hearthMaxHp: 200, currentSurvivalSeconds: 0, bestSurvivalSeconds: 0, fallsCount: 0, fallen: false },
    renderMode: 'voxel3d', qualityTier: 'balanced', playMode: 'offline', phase2Panel: null, herdAnimalId: null,
    onlineTab: 'overview', onlineChatPeerId: null, onlineConnected: false, onlineUnread: { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 },
    mockSurvivalOffsetDays: 0, marketIdentity: null, serverPirateMode: 'cozy', serverClockOffsetMs: 0,
  };
}
function animal(overrides: Partial<AnimalState> = {}): AnimalState {
  return {
    id: 'animal', species: 'chicken', islandId: 'island_meadow', x: 2.5, z: 2.5, facing: 1,
    ageSeconds: 0, isAdult: true, produceTimer: 0, readyProduceCount: 0, inEnclosure: false, nearTrough: false,
    createdAt: 0, hunger: 60, mood: 0, cleanliness: 100, bond: 0, scaredUntil: 0, ...overrides,
  };
}
function worker(overrides: Partial<WorkerState> = {}): WorkerState {
  return {
    id: 'worker', name: '雇员', role: 'rancher', rarity: 'common', level: 1, exp: 0, islandId: 'island_meadow',
    x: 2.5, z: 2.5, stamina: 100, maxStamina: 100, state: 'idle', equipment: {}, ...overrides,
  };
}
function plot(treeType: OrchardPlotState['treeType'], readyGoldenFruits = 0): OrchardPlotState {
  return { key: '2,2', treeType, plantedAt: 0, growthSeconds: 180, hasMatured: true, stage: 'fruiting', readyFruits: 3, readyGoldenFruits, wateredUntil: 0, fertilized: false };
}
function raid(mode: PirateDifficultyMode = 'danger') {
  const s = state();
  s.offlinePirateMode = mode;
  s.pirateRaid = { ...s.pirateRaid, phase: 'raiding', effectiveMode: mode, targetIslandId: 'island_meadow', warningEndsAt: 1000, raidEndsAt: 46000, difficultyTier: 1,
    pirates: [{ id: 'pirate', kind: mode === 'danger' ? 'boss' : 'raider', islandId: 'island_meadow', x: 2.5, z: 2.5, hp: 10000, maxHp: 10000, attack: 10, targetType: 'hearth', stolenValue: 0, stunUntil: 0 }] };
  return s;
}
function towerHit(level: 1 | 2 | 3, interval: number) {
  const s = raid();
  s.islands.island_meadow.structures['2,2'] = { type: 'watchtower', placedAt: 0, level };
  const reach = ({ 1: 2.5, 2: 3, 3: 3.5 } as const)[level];
  // Hold both pirates in place up to the first shot. The closer one is just beyond the square.
  const target = s.pirateRaid.pirates[0];
  target.stunUntil = 1000 + interval * 1000;
  target.x = target.z = 2.5 + reach;
  s.pirateRaid.pirates.push({ ...target, id: 'outside', x: target.x + 0.01, z: 2.5 });
  let next = simulateGame(s, interval - 0.01, 1000 + (interval - 0.01) * 1000, rng());
  assert.equal(next.pirateRaid.pirates[0].hp, 10000);
  next = simulateGame(next, 0.01, 1000 + interval * 1000, rng());
  assert.equal(next.pirateRaid.pirates[1].hp, 10000);
  return next;
}

test('only victories drop gear, doubling the cozy and normal chances on snow and capping danger at one', () => {
  for (const [mode, chance] of [['cozy', .1], ['normal', .25], ['danger', 1]] as const) {
    for (const id of ['island_meadow', 'island_snow'] as const) {
      const s = raid(mode);
      s.pirateRaid.targetIslandId = id;
      const threshold = Math.min(1, chance * (id === 'island_snow' ? 2 : 1));
      assert.equal(settleRaid(s, 'defeated', 10000, rng(0)).equipmentBag.length, 0);
      assert.equal(settleRaid(s, 'victory', 10000, rng(threshold - .001)).equipmentBag.length, 1);
      if (threshold < 1) assert.equal(settleRaid(s, 'victory', 10000, rng(threshold)).equipmentBag.length, 0);
    }
  }
});

test('danger timeout debits stolen stock and cannot be settled again for loot', () => {
  const s = raid();
  s.inventory.apple = s.barnInventory.apple = 2;
  s.barnPremiumInventory = { apple: .7 };
  s.equipmentBag = [{ uid: 'kept', templateId: 'oak_crook', slot: 'weapon', rarity: 'common', equippedByWorkerId: null }];
  const next = simulateGame(s, .1, 46000, rng(0));
  assert.equal(next.pirateRaid.phase, 'defeated');
  assert.equal(next.inventory.apple, 1);
  assert.equal(next.barnInventory.apple, 1);
  assert.equal(next.barnPremiumInventory?.apple, .35);
  assert.equal(s.barnPremiumInventory.apple, .7);
  assert.deepEqual(next.equipmentBag, s.equipmentBag);
  assert.equal(settleRaid(next, 'victory', 47000, rng(0)), next);
});

test('medal awards keep independently copied perks and claimed milestones', () => {
  const s = raid();
  s.collection = { discovered: ['pig'], blueprints: ['captain_hat'], medals: 3,
    claimedMilestones: [6], unlockedPerks: ['hearth_blessing'] };
  const next = settleRaid(s, 'victory', 10000, rng());
  assert.deepEqual(next.collection, { ...s.collection, medals: 5 });
  assert.notEqual(next.collection?.unlockedPerks, s.collection.unlockedPerks);
  assert.notEqual(next.collection?.claimedMilestones, s.collection.claimedMilestones);
  assert.equal(s.collection.medals, 3);
});

test('golden gate increases the animal production rate in its closed pen', () => {
  const setup = (golden: boolean) => {
    const s = state();
    const layout = s.islands.island_meadow;
    for (let x = 1; x <= 3; x++) {
      layout.structures[x + ',1'] = { type: x === 2 && golden ? 'deco_golden_gate' : 'fence', placedAt: 0 };
      layout.structures[x + ',3'] = { type: 'fence', placedAt: 0 };
    }
    layout.structures['1,2'] = { type: 'fence', placedAt: 0 };
    layout.structures['3,2'] = { type: 'fence', placedAt: 0 };
    layout.enclosedCells = getEnclosedCells(layout);
    s.animals = [animal()];
    return s;
  };
  const golden = setup(true);
  const boosted = simulateGame(golden, 6.8, 7800, rng()).animals[0];
  assert.equal(boosted.readyProduceCount, 1);
  closeTo(boosted.produceTimer, 6.8 - 9 / 1.35);
  assert.equal(simulateGame(setup(false), 6.8, 7800, rng()).animals[0].readyProduceCount, 0);
  const home = golden.islands.island_meadow;
  home.structures = { ...home.structures, '2,1': { type: 'fence_gate', placedAt: 0 } };
  assert.equal(simulateGame(golden, 6.8, 7800, rng()).animals[0].readyProduceCount, 0);
});

test('mini lighthouse adds fifty percent to enclosed mood recovery and preserves flower-island bonus', () => {
  const result = (lighthouse: boolean, flower = false) => {
    const s = state();
    const home = s.islands[flower ? 'island_flower' : 'island_meadow'];
    home.unlocked = true;
    home.enclosedCells = ['4,4'];
    if (lighthouse) home.structures['2,2'] = { type: 'deco_lighthouse_mini', placedAt: 0 };
    s.animals = [animal({ islandId: home.id, x: 4.5, z: 4.5, mood: 50 })];
    return simulateGame(s, 10, 11000, rng()).animals[0].mood;
  };
  assert.ok(Math.abs(result(true) - 50.3) < 1e-9);
  assert.ok(Math.abs(result(false) - 50.2) < 1e-9);
  assert.ok(Math.abs(result(true, true) - 50.39) < 1e-9);
});

test('orchard manual harvest grants normal and golden XP and counts every fruit for all trees', () => {
  for (const [tree, normalXp, goldXp] of [['apple_tree', 4, 6], ['orange_tree', 6, 9], ['coconut_tree', 10, 15], ['golden_peach_tree', 18, 27]] as const) {
    for (const gold of [0, 1, 2, 3]) {
      const s = state();
      const p = plot(tree, gold);
      const home = s.islands.island_flower;
      home.unlocked = true;
      home.structures['1,1'] = { type: 'barn_shed', placedAt: 0, level: 3 };
      assert.equal(harvestOrchard(s, p, null, rng(), home), 3);
      assert.equal(harvestOrchard(s, p, null, rng(), home), 0);
      const fruit = ORCHARD_CONFIG[tree].fruit;
      assert.equal(s.xp, (3 - gold) * normalXp + gold * goldXp);
      assert.equal(s.stats.totalHarvested, 3);
      assert.equal(s.inventory[fruit] ?? 0, 3 - gold);
      assert.equal(s.inventory['golden_' + fruit] ?? 0, gold);
      assert.equal(s.barnInventory[fruit] ?? 0, 3 - gold);
      assert.equal(s.barnInventory['golden_' + fruit] ?? 0, gold);
      assert.equal(p.readyFruits, 0);
      assert.equal(p.readyGoldenFruits, 0);
      assert.equal(p.stage, 'blooming');
    }
  }
});

test('level-two barns auto-harvest island orchards, level-three barns shorten their separate clocks and mark fruit', () => {
  const s = state();
  const meadow = s.islands.island_meadow;
  const flower = s.islands.island_flower;
  const tropical = s.islands.island_tropical;
  flower.unlocked = tropical.unlocked = true;
  meadow.structures['1,1'] = { type: 'barn_shed', placedAt: 0, level: 2 };
  flower.structures['1,1'] = { type: 'barn_shed', placedAt: 0, level: 2 };
  tropical.structures['1,1'] = { type: 'barn_shed', placedAt: 0, level: 3 };
  meadow.barnTimer = 7.9;
  meadow.orchardPlots['2,2'] = plot('apple_tree');
  flower.orchardPlots['2,2'] = plot('orange_tree');
  tropical.orchardPlots['2,2'] = plot('coconut_tree');
  s.animals = [
    animal({ id: 'sheep', species: 'sheep', readyProduceCount: 1 }),
    animal({ id: 'cow', species: 'cow', islandId: 'island_flower', readyProduceCount: 1 }),
    animal({ id: 'alpaca', species: 'alpaca', islandId: 'island_tropical', readyProduceCount: 1 }),
  ];
  s.barnPremiumInventory = {};
  const original = structuredClone(s);
  let next = simulateGame(s, 0.1, 1100, rng());
  assert.equal(next.inventory.apple, 3);
  assert.equal(next.inventory.wool, 1);
  assert.equal(next.barnPremiumInventory?.wool, .28);
  assert.equal(next.stats.totalHarvested, 4);
  assert.equal(next.xp, 18);
  assert.equal(next.inventory.orange, undefined);
  assert.equal(next.inventory.milk, 0);
  assert.equal(next.islands.island_flower.barnTimer, 0.1);
  next = simulateGame(next, 5.5, 6600, rng());
  assert.equal(next.inventory.coconut, 3);
  assert.equal(next.inventory.orange, undefined);
  assert.equal(next.barnInventory.coconut, 3);
  closeTo(next.barnPremiumInventory?.coconut, 1.05);
  assert.equal(next.barnPremiumInventory?.alpaca_wool, .35);
  next = simulateGame(next, 2.4, 9000, rng());
  assert.equal(next.inventory.orange, 3);
  assert.equal(next.barnInventory.apple ?? 0, 0);
  assert.equal(next.barnPremiumInventory?.milk, .28);
  assert.equal(next.barnPremiumInventory?.orange, undefined);
  closeTo(next.islands.island_meadow.barnTimer, 7.9);
  closeTo(next.islands.island_flower.barnTimer, 0);
  closeTo(next.islands.island_tropical.barnTimer, 2.4);
  assert.equal(next.stats.totalHarvested, 12);
  assert.equal(next.xp, 98);
  assert.deepEqual(s, original);
});

test('a legacy barn clock is inherited once, with no fruit or premature golden feed consumption at level one', () => {
  const s = state();
  const home = s.islands.island_meadow;
  s.barnTimer = 7;
  home.structures['1,1'] = { type: 'barn_shed', placedAt: 0 };
  home.orchardPlots['2,2'] = plot('orange_tree', 1);
  s.animals = [animal({ readyProduceCount: 3, goldenNextProduce: true })];
  const first = simulateGame(s, 1, 2000, rng());
  assert.equal(first.inventory.egg, 3);
  assert.equal(first.inventory.golden_egg, undefined);
  closeTo(first.barnPremiumInventory?.egg, .6);
  assert.equal(first.animals[0].goldenNextProduce, true);
  assert.equal(first.islands.island_meadow.orchardPlots['2,2'].readyFruits, 3);
  assert.equal(first.inventory.orange, undefined);
  assert.equal(first.barnTimer, 0);
  assert.equal(first.islands.island_meadow.barnTimer, 0);
  const next = simulateGame(first, 9, 11000, rng());
  assert.equal(next.animals[0].goldenNextProduce, false);
  assert.equal(next.inventory.golden_egg, 1);
  assert.equal(next.barnPremiumInventory?.golden_egg, .2);
  assert.equal(next.islands.island_meadow.barnTimer, 1);
});

test('gardener spirit can conversions count towards XP, level-up and island fruit premiums', () => {
  const s = state();
  const home = s.islands.island_flower;
  home.unlocked = true;
  home.structures['1,1'] = { type: 'barn_shed', placedAt: 0, level: 3 };
  home.orchardPlots['2,2'] = plot('apple_tree', 1);
  s.xp = 104;
  s.workers = [worker({ role: 'gardener', islandId: home.id, equipment: { weapon: 'can' } })];
  s.equipmentBag = [{ uid: 'can', templateId: 'spirit_can', slot: 'weapon', rarity: 'epic', equippedByWorkerId: 'worker' }];
  const rolls = [.149, .15];
  const next = simulateGame(s, 2.3, 3300, () => rolls.shift() ?? .99);
  assert.equal(next.inventory.apple, 1);
  assert.equal(next.inventory.golden_apple, 2);
  assert.equal(next.barnPremiumInventory?.apple, .35);
  assert.equal(next.barnPremiumInventory?.golden_apple, .7);
  assert.equal(next.xp, 120);
  assert.equal(next.levelUpNotice, 2);
  assert.equal(next.stats.totalHarvested, 3);
  assert.equal(home.orchardPlots['2,2'].readyFruits, 3);
});

test('level-three smithy increases local guard attack and worker stamina and health limits', () => {
  const s = raid();
  s.islands.island_meadow.structures['1,1'] = { type: 'smithy', placedAt: 0, level: 3 };
  const guard = worker({ role: 'guard', hp: 120, maxHp: 120, stamina: 120, maxStamina: 120 });
  syncWorkerLimits(s, guard);
  assert.equal(guard.maxHp, 130);
  assert.equal(guard.maxStamina, 130);
  assert.equal(guard.hp, 120);
  assert.equal(guard.stamina, 120);
  s.workers = [guard];
  const next = simulateGame(s, 2, 3000, rng());
  assert.equal(next.pirateRaid.pirates[0].hp, 10000 - 2 * 17);
  assert.equal(next.workers[0].hp, 120 - (10 - 3));
});

test('smithy efficiency is local, starts at level three, and stacks once with worker quality', () => {
  const s = state();
  const flower = s.islands.island_flower;
  flower.unlocked = true;
  flower.structures['1,1'] = { type: 'smithy', level: 2, placedAt: 0 };
  s.islands.island_meadow.structures['1,1'] = { type: 'smithy', level: 3, placedAt: 0 };
  s.workers = [worker({ rarity: 'rare' }), worker({ id: 'away', islandId: flower.id, rarity: 'rare' })];
  s.animals = [animal({ readyProduceCount: 1 }), animal({ id: 'away', islandId: flower.id, readyProduceCount: 1 })];
  const duration = 4 / (1.25 * 1.08);
  const before = simulateGame(s, duration - .001, 999 + duration * 1000, rng());
  assert.equal(before.stats.totalHarvested, 0);
  const next = simulateGame(before, .002, 1001 + duration * 1000, rng());
  assert.deepEqual(next.animals.map(a => a.readyProduceCount), [0, 1]);
  assert.deepEqual(next.workers.map(w => w.maxStamina), [135, 125]);
  const promoted = next.workers[0];
  promoted.rarity = 'master';
  syncWorkerLimits(next, promoted);
  syncWorkerLimits(next, promoted);
  assert.equal(promoted.maxStamina, 162);
});

test('watchtower levels have their configured range, fire cadence, damage, stun, and per-tower timers', () => {
  for (const [level, interval, damage, stun] of [[1, 1.8, 22, 600], [2, 1.6, 34, 800], [3, 1.4, 50, 1000]] as const) {
    const next = towerHit(level, interval);
    assert.equal(next.pirateRaid.pirates[0].hp, 10000 - damage);
    assert.equal(next.pirateRaid.pirates[0].stunUntil, 1000 + interval * 1000 + stun);
    assert.ok((next.pirateRaid.towerTimers?.['2,2'] ?? 1) < 1e-8);
  }
  const s = raid();
  s.islands.island_meadow.structures['2,2'] = { type: 'watchtower', placedAt: 0, level: 1 };
  s.islands.island_meadow.structures['4,2'] = { type: 'watchtower', placedAt: 0, level: 2 };
  let next = simulateGame(s, 1.6, 2600, rng());
  assert.equal(next.pirateRaid.pirates[0].hp, 10000 - 34);
  assert.ok(Math.abs((next.pirateRaid.towerTimers?.['2,2'] ?? 0) - 1.6) < 1e-8);
  assert.ok((next.pirateRaid.towerTimers?.['4,2'] ?? 1) < 1e-8);
  next = simulateGame(next, 0.2, 2800, rng());
  assert.equal(next.pirateRaid.pirates[0].hp, 10000 - 34 - 22);
});

test('level-three tower splash deals half damage within 1.2 cells', () => {
  const s = raid();
  s.islands.island_meadow.structures['2,2'] = { type: 'watchtower', placedAt: 0, level: 3 };
  const source = { ...s.pirateRaid.pirates[0], stunUntil: 2400 };
  s.pirateRaid.pirates = [
    { ...source, id: 'main', x: 4.5, z: 4.5, hp: 1000 },
    { ...source, id: 'near', x: 5, z: 4.5, hp: 25 },
    { ...source, id: 'edge', x: 5.7, z: 4.5, hp: 100 },
    { ...source, id: 'far', x: 5.8, z: 4.5, hp: 24 },
  ];
  const next = simulateGame(s, 1.4, 2400, rng());
  assert.equal(next.pirateRaid.pirates.find(p => p.id === 'main')?.hp, 950);
  assert.equal(next.pirateRaid.pirates.find(p => p.id === 'near')?.hp, 0);
  assert.equal(next.pirateRaid.pirates.find(p => p.id === 'near')?.deadAt, 2400);
  assert.equal(next.pirateRaid.pirates.find(p => p.id === 'edge')?.hp, 75);
  assert.equal(next.pirateRaid.pirates.find(p => p.id === 'far')?.hp, 24);
});

test('a legacy tower timer carries over once and a new tower starts its own clock', () => {
  const s = raid();
  s.islands.island_meadow.structures['2,2'] = { type: 'watchtower', placedAt: 0 };
  s.pirateRaid.towerTimer = 1.75;
  const first = simulateGame(s, .3, 1300, rng());
  assert.equal(first.pirateRaid.pirates[0].hp, 9978);
  closeTo(first.pirateRaid.pirates[0].stunUntil, 1650);
  closeTo(first.pirateRaid.towerTimers?.['2,2'], .25);
  first.islands.island_meadow.structures = { ...first.islands.island_meadow.structures,
    '3,2': { type: 'watchtower', level: 3, placedAt: 1300 } };
  const next = simulateGame(first, 1.4, 2700, rng());
  closeTo(first.pirateRaid.towerTimers?.['2,2'], .25);
  closeTo(next.pirateRaid.towerTimers?.['2,2'], 1.65);
  closeTo(next.pirateRaid.towerTimers?.['3,2'], 0);
  assert.equal(next.pirateRaid.pirates[0].hp, 9928);
  assert.deepEqual(settleRaid(next, 'victory', 3000, rng()).pirateRaid.towerTimers, {});
});

test('fractional combat ticks do not double a guard hit around the one-second boundary', () => {
  let s = raid();
  s.workers = [worker({ role: 'guard' })];
  for (let frame = 1; frame <= 11; frame++) s = simulateGame(s, .1, 1000 + 100 * frame, rng());
  assert.equal(s.pirateRaid.pirates[0].hp, 10000 - 16);
});

test('destroying a smithy removes the local capacity bonus in the defeat result', () => {
  const s = raid();
  s.islands.island_meadow.structures['1,1'] = { type: 'smithy', placedAt: 0, level: 3 };
  s.workers = [worker({ maxStamina: 108, stamina: 107, maxHp: 108, hp: 93 })];
  const next = settleRaid(s, 'defeated', 10000, rng(0));
  assert.equal(next.workers[0].maxStamina, 100);
  assert.equal(next.workers[0].stamina, 100);
  assert.equal(next.workers[0].hp, 93);
  assert.equal(s.workers[0].stamina, 107);
});

test('damaged upgraded structures retain their level, and hearth blessing reduces report damage by twenty percent', () => {
  const damaged = raid();
  damaged.islands.island_meadow.structures = {
    '1,1': { type: 'watchtower', placedAt: 0, level: 3 }, '2,1': { type: 'fence', placedAt: 0 },
    '3,1': { type: 'fence', placedAt: 0 }, '4,1': { type: 'fence', placedAt: 0 },
  };
  const broken = settleRaid(damaged, 'defeated', 10000, rng(0));
  assert.equal(broken.islands.island_meadow.damagedCells['1,1'].originalType, 'watchtower');
  assert.equal(broken.islands.island_meadow.damagedCells['1,1'].originalLevel, 3);
  assert.equal(broken.islands.island_meadow.damagedCells['2,1'].originalLevel, 1);
  assert.equal(damaged.islands.island_meadow.structures['1,1'].level, 3);
  for (const mode of ['normal', 'danger'] as const) {
    const s = raid(mode);
    s.collection!.unlockedPerks = ['hearth_blessing'];
    const next = settleRaid(s, 'defeated', 10000, rng(0));
    const damage = next.pirateRaid.lastRaidReport!.hearthDamage;
    assert.equal(damage, mode === 'danger' ? 24 : 12);
    assert.equal(next.survival.hearthHp, 200 - damage);
  }
});
