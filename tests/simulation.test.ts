import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EQUIPMENT_CONFIG } from '../src/config/gameConfig';
import { generateDailyOrders } from '../src/engine/dailyOrders';
import { simulateGame, settleRaid, stageForAge } from '../src/engine/simulation';
import { isSafePosition } from '../src/engine/locomotion';
import { pirateIsVisible, sanitizePirateRaidOnRestore } from '../src/engine/pirates';
import type { AnimalState, GameState, IslandId, IslandState, OrchardPlotState, PirateDifficultyMode, WorkerState } from '../src/types/game';

const DAY = 86_400_000;
const fixedRandom = (value: number) => () => value;
const sequenceRandom = (values: number[]) => {
  let index = 0;
  return () => values[index++] ?? values.at(-1) ?? 0;
};

function island(id: IslandId, unlocked = false): IslandState {
  return {
    id,
    unlocked,
    tier: 1,
    gridSize: 8,
    structures: {},
    enclosedCells: [],
    orchardPlots: {},
    manureDrops: [],
    damagedCells: {},
    memorials: [],
    securityRating: 0,
  };
}

function baseState(): GameState {
  const foundedAt = 1_000;
  return {
    coins: 500,
    level: 1,
    xp: 0,
    activeIslandId: 'island_meadow',
    cameraFocusTarget: [0, 0, 0],
    toolMode: 'interact',
    selectedBuildItem: null,
    selectedSpecies: null,
    selectedAnimalId: null,
    selectedStructure: null,
    selectedOrchardKey: null,
    selectedOrchardType: null,
    islands: {
      island_meadow: island('island_meadow', true),
      island_flower: island('island_flower'),
      island_tropical: island('island_tropical'),
      island_snow: island('island_snow'),
    },
    animals: [],
    inventory: { wool: 0, milk: 0 },
    barnInventory: { wool: 0, milk: 0 },
    dailyOrders: generateDailyOrders('2026-01-01', 1),
    marketBonus: { target: 'wool', multiplier: 1, headline: '', expiresAt: 0 },
    soundEnabled: false,
    tutorialStep: 0,
    tutorialDismissed: false,
    stats: { totalEarned: 0, totalSoldProduce: 0, totalSoldAnimals: 0, totalHarvested: 0, fencesBuilt: 0, hasBuiltEnclosure: false, piratesDefeated: 0 },
    lastSavedAt: foundedAt,
    activeModal: null,
    toasts: [],
    levelUpNotice: null,
    barnTimer: 0,
    workers: [],
    equipmentBag: [],
    pirateRaid: { phase: 'peace', effectiveMode: 'cozy', targetIslandId: null, warningEndsAt: 0, raidEndsAt: 0, nextEligibleAt: foundedAt, shipProgress: 0, pirates: [], difficultyTier: 1 },
    offlinePirateMode: 'cozy',
    survival: { islandFoundedAt: foundedAt, hearthHp: 200, hearthMaxHp: 200, currentSurvivalSeconds: 0, bestSurvivalSeconds: 0, fallsCount: 0, fallen: false },
    renderMode: 'voxel3d',
    qualityTier: 'balanced',
    playMode: 'offline',
    onlineTab: 'overview',
    onlineChatPeerId: null,
    onlineConnected: false,
    onlineUnread: { mail: 0, friendRequests: 0, dm: 0, friendsChat: 0 },
    phase2Panel: null,
    herdAnimalId: null,
    mockSurvivalOffsetDays: 0,
    marketIdentity: null,
    serverPirateMode: 'cozy',
    serverClockOffsetMs: 0,
  };
}

function animal(overrides: Partial<AnimalState> = {}): AnimalState {
  return {
    id: 'animal-1',
    species: 'chicken',
    islandId: 'island_meadow',
    x: 2.5,
    z: 2.5,
    facing: 1,
    ageSeconds: 0,
    isAdult: true,
    produceTimer: 0,
    readyProduceCount: 0,
    inEnclosure: false,
    nearTrough: false,
    createdAt: 0,
    hunger: 90,
    mood: 100,
    cleanliness: 100,
    bond: 0,
    scaredUntil: 0,
    ...overrides,
  };
}

function worker(overrides: Partial<WorkerState> = {}): WorkerState {
  return {
    id: 'worker-1',
    name: '牧工',
    role: 'rancher',
    rarity: 'common',
    level: 1,
    exp: 0,
    islandId: 'island_meadow',
    x: 1.5,
    z: 1.5,
    stamina: 100,
    maxStamina: 100,
    state: 'idle',
    equipment: {},
    ...overrides,
  };
}

function defeatState(mode: PirateDifficultyMode = 'normal') {
  const state = baseState();
  state.offlinePirateMode = mode;
  state.pirateRaid = {
    ...state.pirateRaid,
    phase: 'raiding',
    effectiveMode: mode,
    targetIslandId: 'island_meadow',
    difficultyTier: 1,
    pirates: [{ id: 'pirate', kind: mode === 'danger' ? 'boss' : 'raider', islandId: 'island_meadow', x: 4, z: 4, hp: 90, maxHp: 90, attack: 10, targetType: 'hearth', stolenValue: 0, stunUntil: 0 }],
  };
  return state;
}

function combatState(mode: PirateDifficultyMode = 'normal') {
  const state = defeatState(mode);
  state.pirateRaid.warningEndsAt = 1_000;
  state.pirateRaid.raidEndsAt = 46_000;
  Object.assign(state.pirateRaid.pirates[0], { hp: 1_000, maxHp: 1_000, attack: 20 });
  return state;
}

function equip(state: GameState, member: WorkerState, templateId: string) {
  const { slot, rarity } = EQUIPMENT_CONFIG[templateId];
  const uid = member.id + '-' + templateId;
  member.equipment[slot] = uid;
  state.equipmentBag.push({ uid, templateId, slot, rarity, equippedByWorkerId: member.id });
}

function orchard(overrides: Partial<OrchardPlotState> = {}): OrchardPlotState {
  return { key: '2,2', treeType: 'apple_tree', plantedAt: 0, growthSeconds: 75, hasMatured: true, stage: 'fruiting', readyFruits: 4, wateredUntil: 60_000, fertilized: true, ...overrides };
}

function socialState() {
  const state = baseState();
  state.animals = [animal({ x: 2, mood: 70, readyProduceCount: 3 }), animal({ id: 'partner', x: 3, mood: 99, readyProduceCount: 3 })];
  return state;
}

test('guard and tower kills stamp deadAt and remove corpses after 600ms while other pirates survive', () => {
  for (const source of ['guard', 'tower']) {
    const state = combatState();
    const target = { ...state.pirateRaid.pirates[0], id: 'fragile', hp: 1, x: 2.5, z: 2.5 };
    state.pirateRaid.pirates = [target, { ...target, id: 'distant', x: 7, z: 7, hp: 10000, maxHp: 10000 }];
    if (source === 'guard') state.workers = [worker({ role: 'guard', x: 2.5, z: 2.5 })];
    else state.islands.island_meadow.structures['2,2'] = { type: 'watchtower', placedAt: 0 };
    const elapsed = source === 'guard' ? 1.01 : 1.81;
    const killed = simulateGame(state, elapsed, 1000 + elapsed * 1000, fixedRandom(.99));
    const corpse = killed.pirateRaid.pirates.find(pirate => pirate.id === 'fragile')!;
    assert.equal(corpse.hp, 0, source);
    assert.ok(corpse.deadAt !== undefined);
    assert.equal(pirateIsVisible(corpse, killed.pirateRaid.phase, corpse.deadAt! + 450), false);
    const cleaned = simulateGame(killed, .7, 1700 + elapsed * 1000, fixedRandom(.99));
    assert.equal(cleaned.pirateRaid.pirates.some(pirate => pirate.id === 'fragile'), false);
    assert.equal(cleaned.pirateRaid.phase, 'raiding');
  }
});

test('both raid outcomes clear units and ship immediately while retaining the report and cooldown', () => {
  for (const outcome of ['victory', 'defeated'] as const) {
    const state = defeatState(); state.pirateRaid.shipProgress = 1;
    const next = settleRaid(state, outcome, 10000, fixedRandom(.99));
    assert.equal(next.pirateRaid.pirates.length, 0);
    assert.equal(next.pirateRaid.shipProgress, 0);
    assert.equal(next.pirateRaid.lastRaidReport?.outcome, outcome);
    assert.ok(next.pirateRaid.nextEligibleAt > 10000);
    assert.equal(pirateIsVisible(state.pirateRaid.pirates[0], outcome, 10000), false);
    assert.equal(pirateIsVisible(state.pirateRaid.pirates[0], 'warning', 10000), false);
    const restored = sanitizePirateRaidOnRestore({ ...state.pirateRaid, phase: outcome }, 10000);
    assert.equal(restored.pirates.length, 0);
    assert.equal(restored.shipProgress, 0);
  }
});

function digState() {
  const state = baseState();
  state.animals = [animal({ species: 'pig', readyProduceCount: 3, mood: 70 })];
  state.islands.island_meadow.orchardPlots['2,2'] = orchard();
  return state;
}

test('island age changes stage exactly at days 7 and 30', () => {
  const foundedAt = 50_000;
  assert.equal(stageForAge(foundedAt, foundedAt), 'cozy');
  assert.equal(stageForAge(foundedAt, foundedAt + 7 * DAY - 1), 'cozy');
  assert.equal(stageForAge(foundedAt, foundedAt + 7 * DAY), 'normal');
  assert.equal(stageForAge(foundedAt, foundedAt + 30 * DAY - 1), 'normal');
  assert.equal(stageForAge(foundedAt, foundedAt + 30 * DAY), 'danger');
  assert.equal(stageForAge(foundedAt, foundedAt - 1), 'cozy');
});

test('simulation copies nested state and applies hunger growth and mood production bonuses', () => {
  const state = baseState();
  state.animals = [animal()];
  const next = simulateGame(state, 10, 11_000, fixedRandom(0.99));
  assert.notEqual(next, state);
  assert.notEqual(next.animals, state.animals);
  assert.notEqual(next.animals[0], state.animals[0]);
  assert.equal(state.animals[0].ageSeconds, 0);
  assert.equal(next.animals[0].ageSeconds, 12);
  assert.equal(next.animals[0].readyProduceCount, 1);
  assert.equal(next.animals[0].readyGoldenCount, 0);
});

test('golden-next guarantees one golden unit without doubling and is consumed on production', () => {
  const state = baseState();
  state.animals = [animal({ goldenNextProduce: true })];
  let next = simulateGame(state, 8, 9_000, fixedRandom(0.99));
  assert.equal(next.animals[0].readyProduceCount, 1);
  assert.equal(next.animals[0].readyGoldenCount, 1);
  assert.equal(next.animals[0].goldenNextProduce, false);

  next.workers = [worker({ x: 2.5, z: 2.5 })];
  next = simulateGame(next, 4, 13_000, fixedRandom(0.99));
  assert.equal(next.inventory.golden_egg, 1);
  assert.equal(next.inventory.egg ?? 0, 0);
  assert.equal(next.animals[0].readyProduceCount, 0);
});

test('golden production uses the mood chance and level-eight additive bonus', () => {
  const state = baseState();
  state.animals = [animal({ produceTimer: 5 })];
  const justBelow = simulateGame(state, 3, 4_000, fixedRandom(0.149));
  const justAbove = simulateGame(state, 3, 4_000, fixedRandom(0.151));
  assert.equal(justBelow.animals[0].readyGoldenCount, 1);
  assert.equal(justAbove.animals[0].readyGoldenCount, 0);

  state.level = 8;
  const lv8Below = simulateGame(state, 3, 4_000, fixedRandom(0.229));
  const lv8Above = simulateGame(state, 3, 4_000, fixedRandom(0.231));
  assert.equal(lv8Below.animals[0].readyGoldenCount, 1);
  assert.equal(lv8Above.animals[0].readyGoldenCount, 0);
});

test('animals receive tropical and snow island production bonuses', () => {
  const state = baseState();
  state.islands.island_tropical.unlocked = true;
  state.islands.island_snow.unlocked = true;
  state.animals = [
    animal({ id: 'tropical', islandId: 'island_tropical', species: 'chicken', mood: 0, hunger: 60, produceTimer: 8 }),
    animal({ id: 'snow-alpaca', islandId: 'island_snow', species: 'alpaca', mood: 0, hunger: 60, produceTimer: 26 }),
    animal({ id: 'snow-sheep', islandId: 'island_snow', species: 'sheep', mood: 0, hunger: 60, produceTimer: 12 }),
  ];
  const next = simulateGame(state, 1, 2_000, fixedRandom(0.99));
  assert.equal(next.animals[0].readyProduceCount, 1);
  assert.equal(next.animals[1].readyProduceCount, 1);
  assert.equal(next.animals[2].readyProduceCount, 0);
});

test('cow creates two manure units every 90 seconds and sheep creates one', () => {
  const state = baseState();
  state.animals = [animal({ id: 'cow', species: 'cow', manureTimer: 89 }), animal({ id: 'sheep', species: 'sheep', manureTimer: 89 })];
  const next = simulateGame(state, 1, 2_000, fixedRandom(0.99));
  assert.equal(next.islands.island_meadow.manureDrops.length, 3);
});

test('orchard growth, water, deer aura, capped harvest cycles, and one-use fertilizer settle independently', () => {
  const state = baseState();
  state.islands.island_meadow.orchardPlots['2,2'] = {
    key: '2,2', treeType: 'apple_tree', plantedAt: 0, growthSeconds: 0, stage: 'seedling', readyFruits: 0, wateredUntil: 60_000, fertilized: false,
  };
  state.animals = [animal({ id: 'deer', species: 'deer', x: 3.5, z: 2.5, mood: 0, hunger: 50 })];
  let next = simulateGame(state, 10, 11_000, fixedRandom(0.99));
  assert.ok(Math.abs(next.islands.island_meadow.orchardPlots['2,2'].growthSeconds - 20.7) < 0.00001);

  const plot = next.islands.island_meadow.orchardPlots['2,2'];
  plot.growthSeconds = 75;
  plot.hasMatured = true;
  plot.cycleTimer = 34;
  plot.readyFruits = 0;
  plot.fertilized = true;
  next.inventory.fertilizer = 0;
  next = simulateGame(next, 1, 12_000, fixedRandom(0));
  assert.equal(next.islands.island_meadow.orchardPlots['2,2'].readyFruits, 4);
  assert.equal(next.islands.island_meadow.orchardPlots['2,2'].readyGoldenFruits, 4);
  assert.equal(next.islands.island_meadow.orchardPlots['2,2'].fertilized, false);

  next.islands.island_meadow.orchardPlots['2,2'].cycleTimer = 34;
  next.islands.island_meadow.orchardPlots['2,2'].readyFruits = 0;
  next = simulateGame(next, 1, 13_000, fixedRandom(0.99));
  assert.equal(next.islands.island_meadow.orchardPlots['2,2'].readyFruits, 2);
  assert.equal(next.islands.island_meadow.orchardPlots['2,2'].readyGoldenFruits, 0);
});

test('rancher moves to animal targets, completes care tasks, and gains a level every 20 actions', () => {
  const state = baseState();
  state.animals = Array.from({ length: 7 }, (_, index) => animal({ id: 'animal-' + index, x: 2.5, z: 1.5, readyProduceCount: 3 }));
  state.workers = [worker()];
  const next = simulateGame(state, 82, 83_000, fixedRandom(0));
  assert.ok(next.workers[0].x > state.workers[0].x);
  assert.equal(next.workers[0].level, 2);
  assert.ok(next.workers[0].exp >= 20);
  assert.ok((next.inventory.egg ?? 0) >= 20);
  assert.equal(state.inventory.egg, undefined);
});

test('captain hat multiplies work efficiency including tool, quality, level, and vigor bonuses', () => {
  for (const role of ['rancher', 'gardener'] as const) {
    const state = baseState();
    const member = worker({ role, rarity: 'rare', level: 2, x: 2.5, z: 2.5, vigorUntil: 60_000 });
    state.workers = [member];
    if (role === 'rancher') {
      state.animals = [animal({ readyProduceCount: 1 })];
      equip(state, member, 'oak_crook');
    } else {
      state.islands.island_meadow.orchardPlots['2,2'] = {
        key: '2,2', treeType: 'apple_tree', plantedAt: 0, growthSeconds: 0, stage: 'seedling', readyFruits: 0, wateredUntil: 0, fertilized: false,
      };
      equip(state, member, 'copper_can');
    }
    const toolMultiplier = role === 'rancher' ? 1.25 : 1.5;
    const duration = 4 / (toolMultiplier * 1.25 * 1.1 * 1.3 * 1.15);
    const withoutHat = simulateGame(state, duration + 0.001, 1_000 + (duration + 0.001) * 1_000, fixedRandom(0.99));
    assert.equal(withoutHat.workers[0].exp, 0, role);

    equip(state, member, 'captain_hat');
    const before = simulateGame(state, duration - 0.001, 1_000 + (duration - 0.001) * 1_000, fixedRandom(0.99));
    assert.equal(before.workers[0].exp, 0, role);
    const after = simulateGame(before, 0.002, 1_000 + (duration + 0.001) * 1_000, fixedRandom(0.99));
    assert.equal(after.workers[0].exp, 1.3, role);
    if (role === 'rancher') assert.equal(after.inventory.egg, 1);
    else assert.ok(after.islands.island_meadow.orchardPlots['2,2'].wateredUntil > after.lastSavedAt);
    assert.equal(state.workers[0].exp, 0);
  }
});

test('automatic animal harvest records bond premium at each 100-bond threshold and caps at 25 percent', () => {
  for (const [bond, premium] of [[0, 0], [99, 0], [100, 0.05], [199, 0.05], [200, 0.1], [499, 0.2], [500, 0.25], [600, 0.25]]) {
    const state = baseState();
    state.animals = [animal({ species: 'sheep', readyProduceCount: 1, bond })];
    state.workers = [worker({ x: 2.5, z: 2.5 })];
    const next = simulateGame(state, 4, 5_000, fixedRandom(0.99));
    assert.equal(next.inventory.wool, 1, String(bond));
    assert.equal(next.bondPremiumInventory?.wool ?? 0, premium, String(bond));
    assert.equal(state.bondPremiumInventory, undefined);
  }
});

test('golden-shears harvest credits premium per awarded unit using the 15-percent double threshold', () => {
  for (const [random, count] of [[0.149, 2], [0.15, 1]]) {
    const state = baseState();
    state.bondPremiumInventory = { golden_wool: 0.1, wool: 0.05 };
    state.animals = [animal({ species: 'sheep', readyProduceCount: 1, readyGoldenCount: 1, bond: 500 })];
    const rancher = worker({ x: 2.5, z: 2.5 });
    state.workers = [rancher];
    equip(state, rancher, 'golden_shears');
    const next = simulateGame(state, 3, 4_000, fixedRandom(random));
    assert.equal(next.inventory.golden_wool, count);
    assert.equal(next.inventory.wool, 0);
    assert.equal(next.bondPremiumInventory?.golden_wool, 0.1 + count * 0.25);
    assert.equal(next.bondPremiumInventory?.wool, 0.05);
    assert.deepEqual(state.bondPremiumInventory, { golden_wool: 0.1, wool: 0.05 });
    assert.notEqual(next.bondPremiumInventory, state.bondPremiumInventory);
  }
});

test('barn harvest accumulates premiums by actual produce without counting the barn ledger twice', () => {
  const state = baseState();
  state.bondPremiumInventory = { wool: 0.4, golden_wool: 0.2, milk: 0.1 };
  state.islands.island_meadow.structures['1,1'] = { type: 'barn_shed', placedAt: 0 };
  state.animals = [animal({ species: 'sheep', readyProduceCount: 3, readyGoldenCount: 1, bond: 300 })];
  const next = simulateGame(state, 8, 9_000, fixedRandom(0.99));
  assert.equal(next.inventory.wool, 2);
  assert.equal(next.inventory.golden_wool, 1);
  assert.equal(next.barnInventory.wool, 2);
  assert.equal(next.barnInventory.golden_wool, 1);
  assert.ok(Math.abs(next.bondPremiumInventory!.wool - 0.7) < 1e-10);
  assert.ok(Math.abs(next.bondPremiumInventory!.golden_wool - 0.35) < 1e-10);
  assert.equal(next.bondPremiumInventory?.milk, 0.1);
  assert.deepEqual(state.bondPremiumInventory, { wool: 0.4, golden_wool: 0.2, milk: 0.1 });
  const later = simulateGame(next, 0, 9_000, fixedRandom(0.99));
  assert.deepEqual(later.bondPremiumInventory, next.bondPremiumInventory);
  assert.notEqual(later.bondPremiumInventory, next.bondPremiumInventory);
});

test('captain hat multiplies attack and defense without adding fractional flat stats', () => {
  for (const withHat of [false, true]) {
    const state = combatState();
    const guard = worker({ role: 'guard', rarity: 'master', level: 2, x: 4, z: 4, hp: 120, maxHp: 120, stamina: 120, maxStamina: 120 });
    state.workers = [guard];
    if (withHat) equip(state, guard, 'captain_hat');
    const attacked = simulateGame(state, 1.01, 2_010, fixedRandom(0.99));
    assert.equal(attacked.pirateRaid.pirates[0].hp, withHat ? 970 : 974);
    const retaliated = simulateGame(state, 2.01, 3_010, fixedRandom(0.99));
    assert.equal(retaliated.workers[0].hp, withHat ? 105 : 104);
  }
});

test('captain hat scales sword and shield stats while preserving sword critical hits', () => {
  const state = combatState();
  const guard = worker({ role: 'guard', rarity: 'rare', level: 2, x: 4, z: 4, hp: 120, maxHp: 120 });
  state.workers = [guard];
  equip(state, guard, 'iron_sword');
  equip(state, guard, 'oak_shield');
  equip(state, guard, 'captain_hat');
  const normal = simulateGame(state, 1.01, 2_010, fixedRandom(0.99));
  const critical = simulateGame(state, 1.01, 2_010, fixedRandom(0));
  assert.equal(normal.pirateRaid.pirates[0].hp, 946);
  assert.equal(critical.pirateRaid.pirates[0].hp, 892);
  assert.equal(simulateGame(state, 2.01, 3_010, fixedRandom(0.99)).workers[0].hp, 109);
});

test('guards approach distant pirates before attacking and spend stamina only on hits', () => {
  const state = combatState();
  state.workers = [worker({ role: 'guard', x: 4, z: 10, hp: 120, maxHp: 120 })];
  const approaching = simulateGame(state, 1.01, 2_010, fixedRandom(0.99));
  assert.ok(approaching.workers[0].z < 10);
  assert.equal(approaching.workers[0].state, 'moving');
  assert.equal(approaching.workers[0].stamina, 100);
  assert.equal(approaching.pirateRaid.pirates[0].hp, 1_000);
  const fighting = simulateGame(approaching, 2, 4_010, fixedRandom(0.99));
  assert.ok(fighting.pirateRaid.pirates[0].hp < 1_000);
  assert.ok(fighting.workers[0].stamina < 100);
  const distance = Math.hypot(fighting.workers[0].x - fighting.pirateRaid.pirates[0].x, fighting.workers[0].z - fighting.pirateRaid.pirates[0].z);
  assert.ok(distance <= 1.0001);
});

test('pirates pursue guards inside the taunt radius and shields double its inclusive boundary', () => {
  for (const [shield, distance, taunted] of [[false, 2, true], [false, 2.001, false], [true, 4, true], [true, 4.001, false]] as const) {
    const state = combatState();
    const guard = worker({ role: 'guard', x: 4 - distance, z: 4, stamina: 0, hp: 120, maxHp: 120 });
    state.workers = [guard];
    if (shield) equip(state, guard, 'oak_shield');
    const next = simulateGame(state, 0.2, 1_200, fixedRandom(0.99));
    assert.equal(next.pirateRaid.pirates[0].targetType, taunted ? 'guard' : 'hearth', String([shield, distance]));
    assert.equal(next.pirateRaid.pirates[0].x < 4, taunted);
    assert.equal(next.workers[0].hp, 120);
  }
});

test('pirates cannot damage distant guards or redirect attacks to downed or off-island guards', () => {
  const state = combatState();
  state.workers = [
    worker({ id: 'distant', role: 'guard', x: 7, z: 7, stamina: 0, hp: 120, maxHp: 120 }),
    worker({ id: 'downed', role: 'guard', x: 4, z: 4, hp: 0, maxHp: 120 }),
    worker({ id: 'other-island', role: 'guard', islandId: 'island_flower', x: 4, z: 4, stamina: 0, hp: 120, maxHp: 120 }),
  ];
  const next = simulateGame(state, 2.01, 3_010, fixedRandom(0.99));
  assert.equal(next.workers[0].hp, 120);
  assert.equal(next.workers[1].hp, 0);
  assert.equal(next.pirateRaid.pirates[0].targetType, 'hearth');
});

test('guards retarget living pirates after another guard lands a killing blow', () => {
  const state = combatState('cozy');
  state.pirateRaid.pirates[0].hp = 1;
  state.pirateRaid.pirates.push({ ...state.pirateRaid.pirates[0], id: 'second', hp: 100 });
  state.workers = [worker({ id: 'first', role: 'guard', x: 4, z: 4 }), worker({ id: 'second', role: 'guard', x: 4, z: 4 })];
  const next = simulateGame(state, 1.01, 2_010, fixedRandom(0.99));
  assert.equal(next.pirateRaid.pirates[0].hp, 0);
  assert.equal(next.pirateRaid.pirates[1].hp, 84);
});

test('victory grants local surviving guards proficiency and animals 15 bond once with caps', () => {
  const state = combatState();
  const hatted = worker({ id: 'captain', role: 'guard', exp: 19 });
  state.workers = [
    worker({ role: 'guard', exp: 19 }),
    hatted,
    worker({ id: 'max-level', role: 'guard', exp: 100, level: 5 }),
    worker({ id: 'downed', role: 'guard', exp: 19, hp: 0 }),
    worker({ id: 'rancher', exp: 19 }),
    worker({ id: 'other-island', role: 'guard', islandId: 'island_flower', exp: 19 }),
  ];
  equip(state, hatted, 'captain_hat');
  state.animals = [animal(), animal({ id: 'almost-max', bond: 490 }), animal({ id: 'max', bond: 500 }), animal({ id: 'other', islandId: 'island_flower', bond: 100 })];
  const next = settleRaid(state, 'victory', 2_000, fixedRandom(0.99));
  assert.deepEqual(next.workers.map((member) => [member.exp, member.level]), [[20, 2], [20.3, 2], [101, 5], [19, 1], [19, 1], [19, 1]]);
  assert.deepEqual(next.animals.map((member) => member.bond), [15, 500, 500, 100]);
  assert.equal(settleRaid(next, 'victory', 3_000, fixedRandom(0.99)), next);
  assert.equal(state.workers[0].exp, 19);
  assert.equal(state.animals[0].bond, 0);
  const defeated = settleRaid(state, 'defeated', 2_000, fixedRandom(0.99));
  assert.equal(defeated.workers[0].exp, 19);
  assert.equal(defeated.animals[0].bond, 0);
});

test('combat victory uses the same proficiency and bond rewards as explicit settlement', () => {
  const state = combatState('cozy');
  state.pirateRaid.pirates[0].hp = 1;
  state.workers = [worker({ role: 'guard', x: 4, z: 4, exp: 19 })];
  state.animals = [animal({ bond: 100 })];
  const next = simulateGame(state, 1.01, 2_010, fixedRandom(0.99));
  assert.equal(next.pirateRaid.phase, 'victory');
  assert.equal(next.workers[0].exp, 20);
  assert.equal(next.workers[0].level, 2);
  assert.equal(next.animals[0].bond, 115);
});

test('normal raid destruction, animal death, and hearth attack use exact 35/25/40 percent thresholds', () => {
  const withBuilding = () => {
    const state = defeatState();
    state.islands.island_meadow.structures['1,1'] = { type: 'fence', placedAt: 0 };
    return state;
  };
  assert.equal(settleRaid(withBuilding(), 'defeated', 10_000, sequenceRandom([0.349, 0.99, 0.99, 0.99, 0.99])).pirateRaid.lastRaidReport?.destroyedStructures, 1);
  assert.equal(settleRaid(withBuilding(), 'defeated', 10_000, sequenceRandom([0.35, 0.99, 0.99])).pirateRaid.lastRaidReport?.destroyedStructures, 0);

  const withAnimal = () => {
    const state = defeatState();
    state.animals = [animal({ x: 7, z: 7 })];
    return state;
  };
  assert.equal(settleRaid(withAnimal(), 'defeated', 10_000, sequenceRandom([0.99, 0.249, 0, 0.99, 0.99])).pirateRaid.lastRaidReport?.killedAnimals, 1);
  assert.equal(settleRaid(withAnimal(), 'defeated', 10_000, sequenceRandom([0.99, 0.25, 0.99])).pirateRaid.lastRaidReport?.killedAnimals, 0);

  const normalHearthHit = settleRaid(defeatState(), 'defeated', 10_000, sequenceRandom([0.99, 0.99, 0.399, 0, 0.99]));
  const normalHearthMiss = settleRaid(defeatState(), 'defeated', 10_000, sequenceRandom([0.99, 0.99, 0.4, 0.99]));
  assert.equal(normalHearthHit.pirateRaid.lastRaidReport?.hearthDamage, 15);
  assert.equal(normalHearthMiss.pirateRaid.lastRaidReport?.hearthDamage, 0);
});

test('cozy defeat never destroys, kills, or damages the hearth, and only scares animals', () => {
  const state = defeatState('cozy');
  state.animals = [animal()];
  state.islands.island_meadow.structures['1,1'] = { type: 'fence', placedAt: 0 };
  const next = settleRaid(state, 'defeated', 20_000, fixedRandom(0));
  assert.equal(next.pirateRaid.lastRaidReport?.destroyedStructures, 0);
  assert.equal(next.pirateRaid.lastRaidReport?.killedAnimals, 0);
  assert.equal(next.pirateRaid.lastRaidReport?.hearthDamage, 0);
  assert.equal(next.animals.length, 1);
  assert.equal(next.animals[0].scaredUntil, 40_000);
  assert.equal(next.islands.island_meadow.structures['1,1'].type, 'fence');
});

test('danger defeat always damages 2-4 targets and kills 1-3 animals', () => {
  const state = defeatState('danger');
  state.islands.island_meadow.structures = {
    '1,1': { type: 'fence', placedAt: 0 },
    '2,1': { type: 'tree_oak', placedAt: 0 },
    '3,1': { type: 'smithy', placedAt: 0 },
    '4,1': { type: 'watchtower', placedAt: 0 },
  };
  state.islands.island_meadow.orchardPlots['5,1'] = { key: '5,1', treeType: 'apple_tree', plantedAt: 0, growthSeconds: 0, stage: 'seedling', readyFruits: 0, wateredUntil: 0, fertilized: false };
  state.animals = Array.from({ length: 4 }, (_, index) => animal({ id: 'victim-' + index, x: 7, z: 7 }));
  const low = settleRaid(state, 'defeated', 10_000, fixedRandom(0));
  const high = settleRaid(state, 'defeated', 10_000, fixedRandom(0.999));
  assert.equal(low.pirateRaid.lastRaidReport?.destroyedStructures, 2);
  assert.equal(low.pirateRaid.lastRaidReport?.killedAnimals, 1);
  assert.equal(high.pirateRaid.lastRaidReport?.destroyedStructures, 4);
  assert.equal(high.pirateRaid.lastRaidReport?.killedAnimals, 3);
  assert.ok(low.pirateRaid.lastRaidReport!.hearthDamage >= 30);
  assert.equal(low.equipmentBag.length, state.equipmentBag.length);
  assert.equal(high.equipmentBag.length, state.equipmentBag.length);
  assert.equal(low.survival.fallen, false);
  assert.equal(low.survival.bestSurvivalSeconds, 9);
});

test('downed guards return equipped items on death and cozy cannot kill them', () => {
  const state = defeatState();
  state.workers = [worker({ role: 'guard', hp: 0, maxHp: 120, equipment: { weapon: 'sword' } })];
  state.equipmentBag = [{ uid: 'sword', templateId: 'iron_sword', slot: 'weapon', rarity: 'uncommon', equippedByWorkerId: 'worker-1' }];
  const normal = settleRaid(state, 'defeated', 10_000, fixedRandom(0));
  assert.equal(normal.workers.length, 0);
  assert.equal(normal.equipmentBag[0].equippedByWorkerId, null);

  state.pirateRaid.effectiveMode = 'cozy';
  const cozy = settleRaid(state, 'defeated', 10_000, fixedRandom(0));
  assert.equal(cozy.workers.length, 1);
  assert.equal(cozy.equipmentBag[0].equippedByWorkerId, 'worker-1');
});

test('victory pays difficulty and mode multipliers, grants XP and guarantees danger equipment', () => {
  const state = defeatState('danger');
  state.level = 5;
  state.xp = 1_000;
  state.pirateRaid.difficultyTier = 2;
  const next = settleRaid(state, 'victory', 20_000, fixedRandom(0.99));
  assert.equal(next.coins, 500 + 150 * 2 * 1.8);
  assert.equal(next.xp, 1_000 + 40 * 2 * 1.8);
  assert.equal(next.level, 5);
  assert.equal(next.stats.piratesDefeated, 1);
  assert.equal(next.equipmentBag.length, 1);
  assert.equal(next.pirateRaid.lastRaidReport?.outcome, 'victory');
});

test('automatic raids warn for 30 seconds, last 45 seconds, and never start during offline simulation', () => {
  const onlineTickState = baseState();
  onlineTickState.level = 2;
  onlineTickState.offlinePirateMode = 'cozy';
  let next = simulateGame(onlineTickState, 0, 1_000, fixedRandom(0.99));
  assert.equal(next.pirateRaid.phase, 'warning');
  assert.equal(next.pirateRaid.warningEndsAt, 31_000);
  next = simulateGame(next, 30, 31_000, fixedRandom(0.99));
  assert.equal(next.pirateRaid.phase, 'raiding');
  next = simulateGame(next, 45, 76_000, fixedRandom(0.99));
  assert.equal(next.pirateRaid.phase, 'defeated');

  const offline = baseState();
  offline.level = 8;
  offline.offlinePirateMode = 'danger';
  const rested = simulateGame(offline, DAY / 1000, DAY + 1_000, fixedRandom(0), true);
  assert.equal(rested.pirateRaid.phase, 'peace');
  assert.equal(rested.pirateRaid.pirates.length, 0);
});

test('fall condition archives best survival and prevents cozy-mode fall', () => {
  const state = defeatState();
  state.coins = 0;
  state.survival.hearthHp = 0;
  state.survival.currentSurvivalSeconds = 123;
  const fallen = settleRaid(state, 'defeated', 200_000, fixedRandom(0.99));
  assert.equal(fallen.survival.fallen, true);
  assert.equal(fallen.survival.bestSurvivalSeconds, 199);

  const cozy = defeatState('cozy');
  cozy.coins = 0;
  cozy.survival.hearthHp = 0;
  assert.equal(settleRaid(cozy, 'defeated', 200_000, fixedRandom(0)).survival.fallen, false);
});

test('social chance is strictly below 20 percent and adds capped mood with two-second music', () => {
  for (const [random, success] of [[0.199, true], [0.2, false]] as const) {
    const state = socialState();
    let calls = 0;
    const next = simulateGame(state, 0.1, 15_000, () => { calls += 1; return random; });
    assert.equal(calls, 1);
    assert.equal(next.animals[0].lastSocialAt, 15_000);
    assert.equal(next.animals[1].lastSocialAt, 15_000);
    assert.ok(Math.abs(next.animals[0].mood - (success ? 72.999 : 69.999)) < 1e-10);
    assert.ok(Math.abs(next.animals[1].mood - (success ? 100 : 98.999)) < 1e-10);
    for (const member of next.animals) {
      assert.equal(member.socialUntil, success ? 17_000 : undefined);
      assert.equal(member.careEffect, success ? 'music' : undefined);
      assert.equal(member.careEffectUntil, success ? 17_000 : undefined);
    }
    assert.equal(next.animals[0].facing, 1);
    assert.equal(next.animals[1].facing, success ? -1 : 1);
    assert.equal(state.animals[0].lastSocialAt, undefined);
  }
});

test('social cooldown covers failed attempts, all partners, and repeated frame ticks', () => {
  let next = socialState();
  next.animals.push(animal({ id: 'third', x: 2.5, mood: 70, readyProduceCount: 3 }));
  let calls = 0;
  next = simulateGame(next, 0.1, 14_999, () => { calls += 1; return 0.2; });
  assert.equal(calls, 0);
  next = simulateGame(next, 0.001, 15_000, () => { calls += 1; return 0.2; });
  assert.equal(calls, 1);
  for (let frame = 1; frame <= 30; frame += 1) {
    next = simulateGame(next, 0.01, 15_000 + frame * 10, () => { calls += 1; return 0; });
  }
  next = simulateGame(next, 0.1, 29_999, () => { calls += 1; return 0; });
  assert.equal(calls, 1);
  next = simulateGame(next, 0.001, 30_000, () => { calls += 1; return 0; });
  assert.equal(calls, 2);
  assert.equal(next.animals[0].socialUntil, 32_000);
  assert.equal(next.animals[1].socialUntil, 32_000);
  assert.equal(next.animals[2].lastSocialAt, undefined);
});

test('social requires same-island idle animals strictly closer than 1.2 units', () => {
  const cases: Array<Partial<AnimalState>> = [
    { islandId: 'island_flower' }, { x: 1.2 }, { scaredUntil: 16_000 },
    { socialUntil: 16_000 }, { careEffect: 'bubbles', careEffectUntil: 16_000 },
  ];
  for (const overrides of cases) {
    const state = socialState();
    state.animals[0].x = 0;
    Object.assign(state.animals[1], { x: 1 }, overrides);
    let calls = 0;
    const next = simulateGame(state, 0.1, 15_000, () => { calls += 1; return 0; });
    assert.equal(calls, 0, JSON.stringify(overrides));
    assert.equal(next.animals[0].lastSocialAt, undefined);
  }
  const herded = socialState();
  herded.herdAnimalId = herded.animals[0].id;
  assert.equal(simulateGame(herded, 0.1, 15_000, fixedRandom(0)).animals[0].lastSocialAt, undefined);
  const tended = socialState();
  tended.workers = [worker({ x: 2.5, z: 2.5, state: 'working', targetX: 2.5, targetZ: 2.5 })];
  assert.equal(simulateGame(tended, 0.1, 15_000, fixedRandom(0)).animals[0].lastSocialAt, undefined);
});

test('pig digging uses a 20-percent chance and gives one fertilizer or that tree ordinary fruit', () => {
  for (const [random, loot, expected] of [[0.199, 0.499, 'fertilizer'], [0.199, 0.5, 'orange'], [0.2, 0, undefined]] as const) {
    const state = digState();
    state.islands.island_meadow.orchardPlots['2,2'].treeType = 'orange_tree';
    const next = simulateGame(state, 0.1, 30_000, sequenceRandom([random, loot]));
    assert.equal(next.animals[0].lastDigAt, 30_000);
    assert.equal(next.inventory.fertilizer ?? 0, expected === 'fertilizer' ? 1 : 0);
    assert.equal(next.inventory.orange ?? 0, expected === 'orange' ? 1 : 0);
    assert.equal(next.inventory.golden_orange, undefined);
    assert.equal(next.animals[0].careEffect, expected ? 'dig' : undefined);
    assert.equal(next.animals[0].careEffectUntil, expected ? 32_000 : undefined);
    assert.equal(next.animals[0].socialUntil, expected ? 32_000 : undefined);
    assert.equal(next.islands.island_meadow.orchardPlots['2,2'].readyFruits, 4);
    assert.equal(state.animals[0].lastDigAt, undefined);
  }
});

test('pig digging cooldown records misses and cannot reroll from additional trees or frames', () => {
  let next = digState();
  next.islands.island_meadow.orchardPlots['3,2'] = orchard({ key: '3,2' });
  let calls = 0;
  next = simulateGame(next, 0.1, 29_999, () => { calls += 1; return 0.2; });
  assert.equal(calls, 0);
  next = simulateGame(next, 0.001, 30_000, () => { calls += 1; return 0.2; });
  assert.equal(calls, 1);
  next = simulateGame(next, 0.1, 30_100, () => { calls += 1; return 0; });
  next = simulateGame(next, 0.1, 59_999, () => { calls += 1; return 0; });
  assert.equal(calls, 1);
  next = simulateGame(next, 0.001, 60_000, () => { calls += 1; return 0; });
  assert.equal(calls, 3);
  assert.equal(next.inventory.fertilizer, 1);
});

test('digging excludes other islands, distant or frightened animals, and non-pigs', () => {
  for (const overrides of [{ islandId: 'island_flower' }, { x: 6 }, { scaredUntil: 31_000 }, { species: 'sheep' }] as Array<Partial<AnimalState>>) {
    const state = digState();
    Object.assign(state.animals[0], overrides);
    assert.equal(simulateGame(state, 0.1, 30_000, fixedRandom(0)).animals[0].lastDigAt, undefined);
  }
  const seedling = digState();
  seedling.islands.island_meadow.orchardPlots['2,2'] = orchard({ readyFruits: 0, hasMatured: false, growthSeconds: 0, stage: 'seedling' });
  const next = simulateGame(seedling, 0.1, 30_000, sequenceRandom([0.1, 0.9]));
  assert.equal(next.inventory.fertilizer, 1);
  assert.equal(next.inventory.apple, undefined);
});

test('offline half-hour settlement gives no social or dig rewards and foreground large ticks attempt once', () => {
  const social = socialState();
  const pigs = digState();
  const offlineSocial = simulateGame(social, 1_800, 1_801_000, fixedRandom(0), true);
  const offlinePig = simulateGame(pigs, 1_800, 1_801_000, fixedRandom(0), true);
  assert.equal(offlineSocial.animals[0].lastSocialAt, undefined);
  assert.equal(offlineSocial.animals[0].socialUntil, undefined);
  assert.equal(offlinePig.animals[0].lastDigAt, undefined);
  assert.equal(offlinePig.inventory.fertilizer, undefined);
  assert.equal(offlinePig.inventory.apple, undefined);
  const foregroundSocial = simulateGame(social, 1_800, 1_801_000, fixedRandom(0));
  assert.equal(foregroundSocial.animals[0].lastSocialAt, 1_801_000);
  assert.equal(foregroundSocial.animals[0].mood, 55);
  const foregroundPig = simulateGame(pigs, 1_800, 1_801_000, fixedRandom(0));
  assert.equal(foregroundPig.inventory.fertilizer, 1);
  assert.equal(simulateGame(pigs, 0, 30_000, fixedRandom(0)).animals[0].lastDigAt, undefined);
});

test('completed rancher tasks record matching worker and animal effects for exactly two seconds', () => {
  for (const [task, overrides, effect] of [
    ['groom', { cleanliness: 20 }, 'bubbles'],
    ['feed', { hunger: 30 }, 'heart'],
    ['calm', { scaredUntil: 10_000 }, 'heart'],
    ['harvest', { readyProduceCount: 1 }, 'harvest'],
  ] as const) {
    const state = baseState();
    state.animals = [animal({ species: 'sheep', ...overrides })];
    state.workers = [worker({ x: 2.5, z: 2.5 })];
    const before = simulateGame(state, 3.999, 4_999, fixedRandom(0.99));
    assert.equal(before.workers[0].actionEffect, undefined, task);
    assert.equal(before.animals[0].careEffect, undefined, task);
    const next = simulateGame(before, 0.001, 5_000, fixedRandom(0.99));
    assert.equal(next.workers[0].actionEffect, task);
    assert.equal(next.workers[0].actionEffectUntil, 7_000);
    assert.equal(next.animals[0].careEffect, effect);
    assert.equal(next.animals[0].careEffectUntil, 7_000);
    assert.equal(next.workers[0].exp, 1);
    assert.equal(next.workers[0].stamina, 94);
    assert.equal(state.workers[0].actionEffect, undefined);
    assert.equal(state.animals[0].careEffect, undefined);
    const later = simulateGame(next, 2.001, 7_001, fixedRandom(0.99));
    assert.equal(later.workers[0].actionEffectUntil, 7_000);
    assert.equal(later.animals[0].careEffectUntil, 7_000);
    if (task === 'groom') assert.equal(next.inventory.fertilizer, 1);
    if (task === 'feed') assert.ok(next.animals[0].hunger > 50);
    if (task === 'calm') assert.equal(next.animals[0].scaredUntil, 0);
    if (task === 'harvest') assert.equal(next.inventory.wool, 1);
  }
});

test('gardener records harvest, water, and fertilize only after successful work', () => {
  for (const task of ['harvest', 'water', 'fertilize'] as const) {
    const state = baseState();
    state.workers = [worker({ role: 'gardener', x: 2.5, z: 2.5 })];
    state.islands.island_meadow.orchardPlots['2,2'] = orchard({
      readyFruits: task === 'harvest' ? 2 : 0,
      wateredUntil: task === 'water' ? 0 : 60_000,
      fertilized: task !== 'fertilize',
    });
    state.inventory.fertilizer = 1;
    const before = simulateGame(state, 3.999, 4_999, fixedRandom(0.99));
    assert.equal(before.workers[0].actionEffect, undefined);
    const next = simulateGame(before, 0.001, 5_000, fixedRandom(0.99));
    assert.equal(next.workers[0].actionEffect, task);
    assert.equal(next.workers[0].actionEffectUntil, 7_000);
    assert.equal(next.workers[0].exp, 1);
    if (task === 'harvest') {
      assert.equal(next.inventory.apple, 2);
      assert.equal(next.stats.totalHarvested, 2);
      assert.equal(next.xp, 8);
    }
    if (task === 'water') assert.equal(next.islands.island_meadow.orchardPlots['2,2'].wateredUntil, 65_000);
    if (task === 'fertilize') {
      assert.equal(next.inventory.fertilizer, 0);
      assert.equal(next.islands.island_meadow.orchardPlots['2,2'].fertilized, true);
    }
  }
  const idle = baseState();
  idle.workers = [worker({ role: 'gardener', x: 2.5, z: 2.5 })];
  idle.islands.island_meadow.orchardPlots['2,2'] = orchard({ readyFruits: 0, fertilized: false });
  const next = simulateGame(idle, 4, 5_000, fixedRandom(0.99));
  assert.equal(next.workers[0].actionEffect, undefined);
  assert.equal(next.workers[0].exp, 0);
  assert.equal(next.workers[0].stamina, 100);
});

test('guards rally to their island dock during warnings and rest takes precedence', () => {
  const state = combatState();
  state.pirateRaid.phase = 'warning';
  state.pirateRaid.warningEndsAt = 31_000;
  state.pirateRaid.raidEndsAt = 76_000;
  state.islands.island_flower.gridSize = 12;
  state.workers = [
    worker({ id: 'local', role: 'guard', x: 4, z: 4 }),
    worker({ id: 'other', role: 'guard', islandId: 'island_flower', x: 6, z: 6 }),
    worker({ id: 'exhausted', role: 'guard', x: 4, z: 7, stamina: 0, hp: 80 }),
  ];
  const next = simulateGame(state, 0.5, 1_500, fixedRandom(0.99));
  for (const [index, x] of [[0, 4], [1, 6]]) {
    assert.equal(next.workers[index].actionEffect, 'rally');
    assert.equal(next.workers[index].actionEffectUntil, 3_500);
    assert.equal(next.workers[index].targetX, x);
    assert.equal(next.workers[index].targetZ, 0.5);
    assert.ok(next.workers[index].z < state.workers[index].z);
  }
  assert.equal(next.workers[2].state, 'resting');
  assert.equal(next.workers[2].actionEffect, 'rest');
  assert.equal(next.workers[2].actionEffectUntil, 3_500);
  assert.equal(next.workers[2].stamina, 2.5);
  assert.equal(next.workers[2].hp, 81);
});

test('a raid warning triggered this tick immediately replaces a patrol bubble with rally', () => {
  const state = baseState();
  state.level = 2;
  state.workers = [worker({ role: 'guard', x: 4, z: 4, actionEffect: 'safe', actionEffectUntil: 10_000 })];
  const next = simulateGame(state, 0.5, 1_500, fixedRandom(0.99));
  assert.equal(next.pirateRaid.phase, 'warning');
  assert.equal(next.workers[0].actionEffect, 'rally');
  assert.equal(next.workers[0].targetX, 4);
  assert.equal(next.workers[0].targetZ, 0.5);
});

test('peaceful guard patrol bubbles require a nearby fence or orchard on that island', () => {
  for (const fixture of ['fence', 'orchard', 'other-island', 'distant', 'empty'] as const) {
    const state = baseState();
    state.workers = [worker({ role: 'guard', x: 1, z: 1 })];
    if (fixture === 'fence') state.islands.island_meadow.structures['1,1'] = { type: 'fence', placedAt: 0 };
    if (fixture === 'orchard') state.islands.island_meadow.orchardPlots['1,1'] = orchard({ key: '1,1' });
    if (fixture === 'other-island') state.islands.island_flower.orchardPlots['1,1'] = orchard({ key: '1,1' });
    if (fixture === 'distant') state.islands.island_meadow.structures['7,7'] = { type: 'fence', placedAt: 0 };
    const next = simulateGame(state, 0.1, 1_100, fixedRandom(0.99));
    const showsSafe = fixture === 'fence' || fixture === 'orchard';
    assert.equal(next.workers[0].actionEffect, showsSafe ? 'safe' : undefined, fixture);
    assert.equal(next.workers[0].actionEffectUntil, showsSafe ? 3_100 : undefined);
  }
});

test('captain hat capacities remain stable across ticks, unloading, and re-equipping without healing', () => {
  const state = baseState();
  const member = worker({ hp: 40, maxHp: 100, stamina: 30 });
  state.workers = [member];
  equip(state, member, 'captain_hat');
  let next = simulateGame(state, 0, 1_000, fixedRandom(0.99));
  for (let index = 0; index < 20; index += 1) next = simulateGame(next, 0.01, 1_010 + index * 10, fixedRandom(0.99));
  assert.equal(next.workers[0].maxStamina, 115);
  assert.equal(next.workers[0].maxHp, 115);
  assert.equal(next.workers[0].stamina, 30);
  assert.equal(next.workers[0].hp, 40);
  const saved = JSON.parse(JSON.stringify(next)) as GameState;
  const hat = saved.workers[0].equipment.hat;
  delete saved.workers[0].equipment.hat;
  next = simulateGame(saved, 0, 2_000, fixedRandom(0.99));
  assert.equal(next.workers[0].maxStamina, 100);
  assert.equal(next.workers[0].maxHp, 100);
  assert.equal(next.workers[0].stamina, 30);
  assert.equal(next.workers[0].hp, 40);
  next.workers[0].equipment.hat = hat;
  next = simulateGame(next, 0, 2_000, fixedRandom(0.99));
  assert.equal(next.workers[0].maxHp, 115);
  assert.equal(next.workers[0].hp, 40);
  assert.equal(state.workers[0].maxHp, 100);
});

test('derived caps include quality and level, clamp on unequip, and preserve downed workers', () => {
  const state = baseState();
  const guard = worker({ role: 'guard', rarity: 'rare', level: 3, hp: 200, maxHp: 207, stamina: 200, maxStamina: 207 });
  state.workers = [guard];
  equip(state, guard, 'captain_hat');
  let next = simulateGame(state, 0, 1_000, fixedRandom(0.99));
  assert.equal(next.workers[0].maxHp, 207);
  assert.equal(next.workers[0].maxStamina, 207);
  assert.equal(next.workers[0].hp, 200);
  assert.equal(next.workers[0].stamina, 200);
  delete next.workers[0].equipment.hat;
  next = simulateGame(next, 0, 1_000, fixedRandom(0.99));
  assert.equal(next.workers[0].maxHp, 180);
  assert.equal(next.workers[0].hp, 180);
  assert.equal(next.workers[0].stamina, 180);
  next.workers[0].hp = 0;
  next.workers[0].equipment.hat = guard.equipment.hat;
  next = simulateGame(next, 0, 1_000, fixedRandom(0.99));
  assert.equal(next.workers[0].maxHp, 207);
  assert.equal(next.workers[0].hp, 0);
});

test('captain hat applies movement speed to care travel and combat approach without tick compounding', () => {
  for (const combat of [false, true]) {
    const plain = combat ? combatState() : baseState();
    plain.workers = [worker({ role: combat ? 'guard' : 'rancher', x: 4, z: 12 })];
    if (!combat) plain.animals = [animal({ x: 4.5, z: 2.5, readyProduceCount: 1 })];
    const hatted = structuredClone(plain);
    equip(hatted, hatted.workers[0], 'captain_hat');
    const duration = combat ? 1.01 : 0.5;
    const normal = simulateGame(plain, duration, 1_000 + duration * 1_000, fixedRandom(0.99));
    const boosted = simulateGame(hatted, duration, 1_000 + duration * 1_000, fixedRandom(0.99));
    const traveled = (member: WorkerState) => Math.hypot(member.x - 4, member.z - 12);
    assert.ok(Math.abs(traveled(boosted.workers[0]) / traveled(normal.workers[0]) - 1.15) < 1e-10);
    assert.equal(boosted.workers[0].hp, 115 * (combat ? 120 / 100 : 1));
  }
});

test('victory awards one medal or two in danger and deep-copies existing collection without repeating', () => {
  for (const mode of ['cozy', 'normal', 'danger'] as const) {
    const state = combatState(mode);
    state.collection = { discovered: ['pig', 'apple_tree'], blueprints: ['captain_hat'], medals: 5 };
    const next = settleRaid(state, 'victory', 2_000, fixedRandom(0.99));
    assert.deepEqual(next.collection, { discovered: ['pig', 'apple_tree'], blueprints: ['captain_hat'], medals: mode === 'danger' ? 7 : 6 });
    assert.notEqual(next.collection, state.collection);
    assert.notEqual(next.collection!.discovered, state.collection.discovered);
    assert.notEqual(next.collection!.blueprints, state.collection.blueprints);
    assert.equal(state.collection.medals, 5);
    assert.equal(settleRaid(next, 'victory', 3_000, fixedRandom(0.99)), next);
    assert.deepEqual(settleRaid(state, 'defeated', 2_000, fixedRandom(0.99)).collection, state.collection);
  }
  const legacy = combatState('cozy');
  legacy.pirateRaid.pirates[0].hp = 1;
  legacy.workers = [worker({ role: 'guard', x: 4, z: 4 })];
  assert.deepEqual(simulateGame(legacy, 1.01, 2_010, fixedRandom(0.99)).collection, { discovered: [], blueprints: [], medals: 1 });
  assert.equal(legacy.collection, undefined);
});


test('peaceful ticks retain untouched island collections and orchard updates detach only changed plots', () => {
  const state = baseState();
  const first = simulateGame(state, .5, 1500, fixedRandom(.99));
  assert.equal(first.islands, state.islands);
  for (const id of Object.keys(state.islands) as IslandId[]) assert.equal(first.islands[id], state.islands[id]);
  state.islands.island_meadow.orchardPlots['2,2'] = { key: '2,2', treeType: 'apple_tree', plantedAt: 1000, growthSeconds: 0, stage: 'seedling', readyFruits: 0, wateredUntil: 0, fertilized: false };
  const before = structuredClone(state);
  const next = simulateGame(state, .5, 1500, fixedRandom(.99));
  assert.deepEqual(state, before);
  assert.notEqual(next.islands.island_meadow.orchardPlots, state.islands.island_meadow.orchardPlots);
  for (const field of ['structures', 'enclosedCells', 'damagedCells', 'memorials', 'manureDrops'] as const) {
    assert.equal(next.islands.island_meadow[field], state.islands.island_meadow[field]);
  }
  assert.equal(next.islands.island_flower, state.islands.island_flower);
});

test('long cow settlement caps each island at six manure markers while conserving all units', () => {
  const state = baseState(); state.animals = [animal({ species: 'cow', manureTimer: 0 })];
  const next = simulateGame(state, 1800, 1801000, fixedRandom(.99), true);
  assert.equal(next.islands.island_meadow.manureDrops.length, 6);
  assert.equal(next.islands.island_meadow.manureDrops.reduce((sum, drop) => sum + (drop.amount ?? 1), 0), 40);
  assert.equal(state.islands.island_meadow.manureDrops.length, 0);
  const again = simulateGame(next, 90, 1891000, fixedRandom(.99), true);
  assert.equal(again.islands.island_meadow.manureDrops.length, 6);
  assert.equal(again.islands.island_meadow.manureDrops.reduce((sum, drop) => sum + (drop.amount ?? 1), 0), 42);
  assert.equal(next.islands.island_meadow.manureDrops.reduce((sum, drop) => sum + (drop.amount ?? 1), 0), 40);
});

function gatePen(state: GameState, gate: boolean) {
  const structures = state.islands.island_meadow.structures;
  for (let x = 2; x <= 5; x += 1) {
    structures[`${x},2`] = { type: 'fence', placedAt: 0 };
    structures[`${x},5`] = { type: 'fence', placedAt: 0 };
  }
  for (let z = 3; z < 5; z += 1) {
    structures[`2,${z}`] = { type: 'fence', placedAt: 0 };
    structures[`5,${z}`] = { type: 'fence', placedAt: 0 };
  }
  if (gate) structures['3,2'] = { type: 'fence_gate', placedAt: 0 };
  state.islands.island_meadow.enclosedCells = ['3,3', '3,4', '4,3', '4,4'];
}

test('ranchers pass through a gate to complete each animal care task and manure pickup', () => {
  const cases = [
    { task: 'harvest', effect: 'harvest', animal: { readyProduceCount: 1 } },
    { task: 'groom', effect: 'groom', animal: { cleanliness: 20 } },
    { task: 'feed', effect: 'feed', animal: { hunger: 20 } },
    { task: 'calm', effect: 'calm', animal: { scaredUntil: 100_000 } },
    { task: 'manure', effect: 'harvest', animal: null },
  ] as const;

  for (const scenario of cases) {
    const state = baseState();
    gatePen(state, true);
    if (scenario.animal) state.animals = [animal({
      id: scenario.task,
      species: 'cow',
      x: 3.5,
      z: 3.5,
      inEnclosure: true,
      isAdult: false,
      produceTimer: 0,
      ...scenario.animal,
    })];
    else state.islands.island_meadow.manureDrops = [{ id: 'inside', x: 3.5, z: 3.5, createdAt: 0, amount: 1 }];
    // The one completed task exhausts the worker, forcing the same route back
    // out of the pen to the rest point.
    state.workers = [worker({ x: 3.5, z: 1.5, stamina: scenario.task === 'manure' ? 19 : 100 })];

    let next = state;
    let sawWork = false;
    let enteredPen = false;
    let exitedPen = false;
    for (let frame = 1; frame <= 1_600; frame += 1) {
      next = simulateGame(next, 0.05, 1_000 + frame * 50, fixedRandom(0.99));
      const member = next.workers[0];
      const walkable = (x: number, z: number) => {
        if (x < 0 || z < 0 || x >= 8 || z >= 8) return false;
        const structure = next.islands.island_meadow.structures[Math.floor(x) + ',' + Math.floor(z)];
        return !structure || structure.type === 'fence_gate';
      };
      assert.ok(isSafePosition([member.x, member.z], walkable, 0.25), `${scenario.task}: worker clipped a fence at frame ${frame}`);
      enteredPen ||= member.z > 2.25 && member.z < 4.75;
      sawWork ||= member.actionEffect === scenario.effect;
      if (scenario.task === 'manure' && next.islands.island_meadow.manureDrops.length === 0) sawWork = true;
      exitedPen ||= sawWork && member.z > 5.25 && member.state === 'resting';
      if ((scenario.task === 'manure' && exitedPen) || (scenario.task !== 'manure' && sawWork)) break;
    }

    assert.equal(enteredPen, true, scenario.task);
    assert.equal(sawWork, true, `${scenario.task}; final worker=${JSON.stringify(next.workers[0])}`);
    if (scenario.task === 'manure') assert.equal(exitedPen, true, scenario.task);
    if (scenario.task === 'harvest') assert.equal(next.inventory.milk, 1);
    if (scenario.task === 'groom') assert.equal(next.animals[0].cleanliness, 100);
    if (scenario.task === 'feed') assert.ok(next.animals[0].hunger >= 49);
    if (scenario.task === 'calm') assert.equal(next.animals[0].scaredUntil, 0);
    if (scenario.task === 'manure') {
      assert.equal(next.islands.island_meadow.manureDrops.length, 0);
      assert.equal(next.inventory.fertilizer, 1);
    }
  }
});

test('a sealed pen without a gate skips unreachable manure and still cares for outside animals', () => {
  const state = baseState();
  gatePen(state, false);
  state.animals = [
    animal({ id: 'inside', species: 'cow', x: 3.5, z: 3.5, inEnclosure: true, readyProduceCount: 1, isAdult: false, produceTimer: 0 }),
    animal({ id: 'outside', species: 'cow', x: 6.5, z: 1.5, hunger: 20, isAdult: false, produceTimer: 0 }),
  ];
  state.islands.island_meadow.manureDrops = [{ id: 'blocked', x: 3.5, z: 3.5, createdAt: 0, amount: 1 }];
  state.workers = [worker({ x: 3.5, z: 1.5 })];

  const next = simulateGame(state, 8, 9_000, fixedRandom(0.99));
  assert.ok((next.animals.find(value => value.id === 'outside')?.hunger ?? 0) >= 49,
    `reachable outside care was skipped: ${JSON.stringify({ worker: next.workers[0], animals: next.animals })}`);
  assert.equal(next.animals.find(value => value.id === 'inside')?.readyProduceCount, 1);
  assert.equal(next.islands.island_meadow.manureDrops.length, 1);
  assert.equal(next.inventory.fertilizer ?? 0, 0);
});
