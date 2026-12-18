import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { BUILD_CONFIG, EQUIPMENT_CONFIG, MARKET_HEADLINES, ORCHARD_CONFIG, SPECIES_CONFIG } from '../src/config/gameConfig';
import { currentDailyOrders, dateKey, generateDailyOrders, minutesToReset } from '../src/engine/dailyOrders';
import { baseItemPrice, creditBarn, produceQuote } from '../src/engine/economy';
import type { BuildableType, OrchardTreeType } from '../src/types/game';

const saved = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
} });
const { useGameStore: game } = await import('../src/store/useGameStore');
const state = game.getState;
const home = () => state().islands.island_meadow;
const catalog = [...Object.keys(SPECIES_CONFIG), ...Object.keys(ORCHARD_CONFIG), ...Object.keys(EQUIPMENT_CONFIG)];
const place = (type: BuildableType, x = 0) => {
  state().selectBuildItem(type);
  return state().placeStructure(x, 0);
};
function stock(level = 8) {
  game.setState({ level, coins: 30000, collection: { discovered: [], blueprints: [], medals: 50 },
    inventory: Object.fromEntries(Object.keys(state().inventory).map(key => [key, 30])),
    dailyOrders: generateDailyOrders(state().dailyOrders.dateKey, level) });
}
beforeEach(() => { saved.clear(); state().resetGame(); });

test('fertilizer NPC price and all 14 level-gated market headlines', (t) => {
  assert.equal(baseItemPrice('fertilizer'), 12);
  const targets = Object.fromEntries(MARKET_HEADLINES.map(entry => [entry.target, entry.minLevel]));
  assert.deepEqual(targets, { egg: 1, wool: 1, milk: 1, apple: 2, orange: 2, truffle: 2, alpaca_wool: 3,
    coconut: 3, dewdrop: 4, peach: 4, adult_sheep: 1, adult_cow: 1, adult_pig: 2, adult_deer: 4 });
  let n = 0;
  t.mock.method(Math, 'random', () => n / 20);
  for (; n < 20; n++) {
    game.setState({ marketBonus: { ...state().marketBonus, expiresAt: 0 } });
    state().tick(.1);
    assert.equal(targets[state().marketBonus.target], 1);
  }
});

test('daily order streams are repeatable, level-gated and priced per tier', () => {
  for (const level of [1, 2, 3, 4, 8]) for (let d = 10; d <= 28; d++) {
    const day = '2026-02-' + d;
    const daily = generateDailyOrders(day, level);
    assert.deepEqual(daily, generateDailyOrders(day, level));
    const allowed = MARKET_HEADLINES.filter(h => h.minLevel <= level && !h.target.startsWith('adult_')).map(h => h.target);
    assert.ok(allowed.includes(daily.special.target));
    assert.equal(daily.orders.length, 3);
    daily.orders.forEach((order, slot) => {
      assert.equal(order.tier, ['basic', 'advanced', 'featured'][slot]);
      for (const { itemId, required } of order.requirements) {
        const gold = level >= 4 && slot === 2;
        assert.equal(itemId.startsWith('golden_'), gold);
        assert.ok(allowed.some(item => item === itemId.replace(/^golden_/, '')));
        assert.ok(gold ? required >= 1 && required <= 2 : required >= 4 && required <= 10);
      }
      if (slot === 1 && level >= 2) {
        assert.equal(order.requirements.length, 2);
        assert.ok(Object.values(SPECIES_CONFIG).some(c => c.produce === order.requirements[0].itemId));
        assert.ok(Object.values(ORCHARD_CONFIG).some(c => c.fruit === order.requirements[1].itemId));
      }
      const sum = order.requirements.reduce((total, r) => total + baseItemPrice(r.itemId) * r.required, 0);
      assert.equal(order.rewardCoins, Math.round(sum * [1.45, 1.55, 1.7][slot]));
      assert.equal(order.rewardXp, [40 + level * 5, 70 + level * 10, 110 + level * 15][slot]);
    });
  }
});

test('special and headline take the higher price up to unit 20, including sales split across two calls', () => {
  const type = state().dailyOrders.special.target;
  game.setState({ inventory: { ...state().inventory, [type]: 25 }, marketBonus: { ...state().marketBonus, target: type } });
  const base = baseItemPrice(type);
  assert.equal(produceQuote(state(), type, 21, Date.now()).coins, Math.round(base * (30 + 1.3)));
  state().sellProduce(type, 19);
  assert.equal(state().dailyOrders.special.sold, 19);
  const before = state().coins;
  state().sellProduce(type, 2);
  assert.equal(state().coins - before, Math.round(base * 2.8));
  assert.equal(state().dailyOrders.special.sold, 20);
  assert.equal(produceQuote(state(), type, 1, Date.now()).coins, Math.round(base * 1.3));
  state().sellProduce(type, 4);
  assert.equal(state().dailyOrders.special.sold, 20);
});

test('legacy barn stock and new harvests retain their mixed premium until spent', () => {
  const inventory = { ...state().inventory, peach: 5 };
  const marked = { barnInventory: { peach: 1 }, barnPremiumInventory: {} };
  creditBarn(marked, 'peach', 2, 2);
  creditBarn(marked, 'peach', 1, 3);
  game.setState({ inventory, ...marked });
  const premium = .2 + 2 * .28 + .35;
  assert.equal(produceQuote(state(), 'peach', 5, Date.now()).coins, Math.round(145 * (5 + premium)));
  state().sellProduce('peach', 2);
  assert.equal(state().barnInventory.peach, 2);
  assert.ok(Math.abs(state().barnPremiumInventory!.peach - premium / 2) < 1e-9);
  state().sellProduce('peach', 3);
  assert.equal(state().barnPremiumInventory!.peach, 0);
});

test('delivery is atomic, pays all rewards, consumes premiums and grants one chest', () => {
  assert.equal(state().deliverOrder(state().dailyOrders.orders[0].id), false);
  stock();
  const start = state();
  assert.equal(state().claimDailyBonus(), false);
  game.setState({ barnInventory: { ...start.inventory } });
  let earned = 0;
  for (const order of start.dailyOrders.orders) {
    const before = state();
    assert.ok(state().deliverOrder(order.id));
    for (const { itemId, required } of order.requirements) {
      assert.equal(state().inventory[itemId], before.inventory[itemId] - required);
      assert.equal(state().barnInventory[itemId], state().inventory[itemId]);
    }
    assert.equal(state().coins - before.coins, order.rewardCoins);
    assert.equal(state().xp - before.xp, order.rewardXp);
    assert.equal(state().inventory.fertilizer - before.inventory.fertilizer, [2, 3, 0][order.slot]);
    assert.equal(state().collection!.medals - before.collection!.medals, Number(order.slot === 2));
    earned += order.rewardCoins;
    assert.equal(state().deliverOrder(order.id), false);
    assert.equal(state().rerollOrder(order.id), false);
  }
  const xp = state().xp;
  assert.ok(state().claimDailyBonus());
  assert.equal(state().claimDailyBonus(), false);
  assert.equal(state().coins - start.coins, earned + 2000);
  assert.equal(state().stats.totalEarned, earned + 2000);
  assert.equal(state().xp - xp, 100);
  assert.equal(state().collection!.medals, 52);
  assert.equal(state().inventory.fertilizer, 40);
});

test('one free and two paid rerolls, stale ids rejected, same-day rehydration stable', async () => {
  const first = state().dailyOrders.orders[0];
  assert.ok(state().rerollOrder(first.id));
  assert.equal(state().coins, 500);
  assert.equal(state().rerollOrder(first.id), false);
  assert.notDeepEqual(state().dailyOrders.orders[0].requirements, first.requirements);
  const refresh = () => state().rerollOrder(state().dailyOrders.orders[1].id);
  game.setState({ coins: 49 });
  assert.equal(refresh(), false);
  game.setState({ coins: 200 });
  assert.ok(refresh() && refresh());
  assert.equal(refresh(), false);
  assert.equal(state().coins, 100);
  const daily = state().dailyOrders;
  assert.equal(daily.paidRerollsUsed, 2);
  await game.persist.rehydrate();
  assert.deepEqual(state().dailyOrders, daily);
});

test('local midnight resets on tick or merchant open without paying missed bonuses', () => {
  const today = dateKey(state(), Date.now());
  assert.equal(dateKey(state(), new Date(2026, 0, 2, 0, 0).getTime()), '2026-01-02');
  for (const transition of [() => state().tick(1), () => state().setModal('merchant')]) {
    const stale = generateDailyOrders('2020-01-01', 1);
    stale.orders.forEach(order => { order.completed = true; });
    stale.special.sold = 20;
    stale.freeRerollsLeft = 0;
    game.setState({ dailyOrders: stale });
    transition();
    assert.deepEqual(state().dailyOrders, generateDailyOrders(today, 1));
    assert.equal(state().coins, 500);
  }
});

test('old local and cloud saves initialize separately at local and Shanghai midnight', async () => {
  saved.set('create-world-save-v2', JSON.stringify({ version: 2, state: { level: 3, coins: 456 } }));
  await game.persist.rehydrate();
  const offline = state().dailyOrders;
  assert.deepEqual(offline, generateDailyOrders(dateKey(state(), Date.now()), 3));
  const serverNow = Date.parse('2026-05-20T15:59:55Z');
  state().applyOnlineSave({ level: 4 }, { serverNow, islandFoundedAt: serverNow, currentSurvivalSeconds: 0,
    bestSurvivalSeconds: 0, fallsCount: 0, pirateStage: 'cozy' }, { id: 'p', username: 'p', nickname: 'p', token: '' });
  assert.deepEqual(state().dailyOrders, generateDailyOrders('2026-05-20', 4));
  assert.equal(minutesToReset(state(), Date.now()), 1);
  assert.equal(currentDailyOrders(state(), Date.now() + 6000).dateKey, '2026-05-21');
  game.setState({ serverClockOffsetMs: state().serverClockOffsetMs + 6000 });
  state().tick(.1);
  assert.equal(state().dailyOrders.dateKey, '2026-05-21');
  state().restoreOfflineSave();
  assert.deepEqual(state().dailyOrders, offline);
  assert.equal(state().coins, 456);
});

for (const [treeType, xp] of Object.entries({ apple_tree: 4, orange_tree: 6, coconut_tree: 10, golden_peach_tree: 18 })) {
  test(treeType + ' gives normal + golden harvest XP, statistics and Lv.3 barn credit once', () => {
    stock();
    const type = treeType as OrchardTreeType;
    const fruit = ORCHARD_CONFIG[type].fruit;
    const island = home();
    game.setState({ islands: { ...state().islands, island_meadow: { ...island,
      structures: { '0,1': { type: 'barn_shed', placedAt: 0, level: 3 } },
      orchardPlots: { '1,1': { key: '1,1', treeType: type, plantedAt: 0, growthSeconds: 400, stage: 'fruiting',
        readyFruits: 3, readyGoldenFruits: 1, wateredUntil: 0, fertilized: false } } } } });
    assert.ok(state().harvestOrchard('1,1'));
    assert.equal(state().harvestOrchard('1,1'), false);
    assert.equal(state().xp, xp * 2 + Math.floor(xp * 1.5));
    assert.equal(state().stats.totalHarvested, 3);
    assert.equal(state().barnInventory[fruit], 2);
    assert.equal(state().barnInventory['golden_' + fruit], 1);
    assert.equal(state().barnPremiumInventory![fruit], .7);
  });
}


test('milestone thresholds and one-time prizes survive rebuilding a fallen island', () => {
  assert.equal(catalog.length, 20);
  for (const [count, medals, coins] of [[6, 1, 300], [12, 2, 800], [20, 4, 2000]]) {
    const discover = (n: number) => game.setState({ collection: { ...state().collection!, discovered: catalog.slice(0, n) } });
    discover(count - 1);
    assert.equal(state().claimMilestone(count), false);
    discover(count);
    const before = state();
    assert.ok(state().claimMilestone(count));
    assert.equal(state().coins - before.coins, coins);
    assert.equal(state().collection!.medals - before.collection!.medals, medals);
    assert.equal(state().claimMilestone(count), false);
  }
  game.setState({ survival: { ...state().survival, fallen: true } });
  state().rebuildIsland();
  assert.deepEqual(state().collection!.claimedMilestones, [6, 12, 20]);
  assert.equal(state().collection!.medals, 7);
  for (const count of [6, 12, 20]) assert.equal(state().claimMilestone(count), false);
});

test('permanent purchases, level gates, hearth health and early master recipes survive rebuild', () => {
  stock(3);
  assert.equal(state().buyMedalItem('blueprint_master_bundle'), false);
  game.setState({ level: 4, survival: { ...state().survival, hearthHp: 120 } });
  for (const [id, coins, medals] of [['blueprint_master_bundle', 0, 10], ['hearth_blessing', 1000, 4],
    ['deco_lighthouse_mini', 1500, 6], ['deco_golden_gate', 2000, 8]] as const) {
    const before = state();
    assert.ok(state().buyMedalItem(id));
    assert.equal(before.coins - state().coins, coins);
    assert.equal(state().collection!.medals - before.collection!.medals, -medals);
    assert.equal(state().buyMedalItem(id), false);
  }
  assert.equal(state().survival.hearthMaxHp, 250);
  assert.equal(state().survival.hearthHp, 150);
  assert.ok(place('smithy'));
  assert.ok(state().craftEquipment('pirate_cutlass'));
  const perks = state().collection!.unlockedPerks;
  game.setState({ survival: { ...state().survival, fallen: true } });
  state().rebuildIsland();
  assert.deepEqual(state().collection!.unlockedPerks, perks);
  assert.deepEqual(state().collection!.blueprints, ['pirate_cutlass', 'captain_hat']);
  assert.equal(state().survival.hearthHp, 250);
  assert.equal(state().survival.hearthMaxHp, 250);
  stock(6);
  assert.equal(state().buyMedalItem('blueprint_master_bundle'), false);
});

test('golden feed checks affordability, consumes only with animals and affects the current island only', () => {
  assert.equal(state().buyMedalItem('golden_feed_bag'), false);
  stock();
  game.setState({ coins: 299 });
  assert.equal(state().buyMedalItem('golden_feed_bag'), false);
  game.setState({ coins: 3000 });
  assert.ok(state().buyMedalItem('golden_feed_bag'));
  assert.equal(state().coins, 2700);
  assert.equal(state().collection!.medals, 48);
  assert.equal(state().useGoldenFeed(), false);
  assert.ok(state().buyAnimal('chicken') && state().buyAnimal('cow'));
  const other = { ...state().animals[0], id: 'other', islandId: 'island_flower' as const };
  game.setState({ animals: [...state().animals, other] });
  assert.ok(state().useGoldenFeed());
  assert.equal(state().useGoldenFeed(), false);
  for (const animal of state().animals.slice(0, 2)) {
    assert.deepEqual([animal.hunger, animal.mood, animal.goldenNextProduce], [100, 100, true]);
  }
  assert.deepEqual(state().animals[2], other);
});

test('training scrolls advance exactly one rank and recalculate stamina/HP limits', () => {
  stock();
  assert.ok(state().recruitWorker('rancher'));
  const worker = () => state().workers[0];
  for (const rarity of ['rare', 'master']) {
    const before = state();
    assert.ok(state().buyMedalItem('worker_promote_scroll'));
    assert.equal(state().coins - before.coins, -600);
    assert.equal(state().collection!.medals - before.collection!.medals, -3);
    assert.equal(state().promoteWorker('missing'), false);
    assert.ok(state().promoteWorker(worker().id));
    assert.equal(worker().rarity, rarity);
    assert.equal(state().toasts.at(-1)?.message, worker().name + '进修成功，已晋升' + (rarity === 'rare' ? '精良' : '大师'));
    assert.ok(worker().maxStamina > before.workers[0].maxStamina);
    assert.equal(worker().maxHp, worker().maxStamina);
    assert.equal(state().specialItems!.worker_promote_scroll, 0);
  }
  assert.ok(state().buyMedalItem('worker_promote_scroll'));
  assert.equal(state().promoteWorker(worker().id), false);
  assert.equal(state().specialItems!.worker_promote_scroll, 1);
});

test('blueprint-only decorations cost gold and award XP, replacing fences and wooden gates credits their refunds', () => {
  stock();
  for (const [type, cost, refund, xp] of [['deco_lighthouse_mini', 450, 225, 35], ['deco_golden_gate', 120, 60, 15]] as const) {
    assert.equal(place(type), false);
    assert.ok(state().buyMedalItem(type));
    const before = state();
    assert.ok(place(type));
    assert.equal(state().coins, before.coins - cost);
    assert.equal(state().xp, before.xp + xp);
    state().demolishStructure(0, 0);
    assert.equal(state().coins, before.coins - cost + refund);
  }
  for (const [old, cost] of [['fence', 115], ['fence_gate', 108]] as const) {
    assert.ok(place(old));
    const before = state().coins;
    assert.ok(place('deco_golden_gate'));
    assert.equal(state().coins, before - cost);
    assert.equal(home().structures['0,0'].type, 'deco_golden_gate');
    state().demolishStructure(0, 0);
  }
});

for (const [type, second, third, materials, gold, medals] of [
  ['barn_shed', 1200, 3500, { wool: 15, apple: 10, alpaca_wool: 12, peach: 8 }, 3, 0],
  ['smithy', 900, 2800, { milk: 12, truffle: 6, dewdrop: 6 }, 3, 0],
  ['watchtower', 1000, 2600, { coconut: 10, truffle: 5, peach: 8 }, 0, 1],
] as const) {
  test(type + ' validates both upgrade steps, restores level at base repair cost, refunds half invested gold', () => {
    stock(3);
    const key = '0,0';
    const upgrade = () => state().upgradeStructure(key);
    assert.ok(place(type));
    const before = state();
    assert.equal(upgrade(), false);
    game.setState({ level: 4, coins: second - 1 });
    assert.equal(upgrade(), false);
    game.setState({ coins: before.coins, inventory: {} });
    assert.equal(upgrade(), false);
    game.setState({ inventory: before.inventory });
    assert.ok(upgrade());
    assert.equal(state().coins, before.coins - second);
    assert.equal(home().structures[key].level, 2);
    assert.equal(upgrade(), false);
    const midway = state();
    game.setState({ level: 6, collection: { ...midway.collection!, medals: 0 },
      inventory: Object.fromEntries(Object.entries(midway.inventory).filter(([k]) => !k.startsWith('golden_'))) });
    assert.equal(upgrade(), false);
    game.setState({ inventory: midway.inventory, collection: midway.collection });
    assert.ok(upgrade());
    assert.equal(state().coins, before.coins - second - third);
    assert.equal(home().structures[key].level, 3);
    assert.equal(upgrade(), false);
    for (const [item, units] of Object.entries(materials)) assert.equal(state().inventory[item], 30 - units);
    assert.equal(state().collection!.medals, 50 - medals);
    const goldUsed = Object.entries(state().inventory).reduce((n, [k,v]) => n + (k.startsWith('golden_') ? 30 - v : 0), 0);
    assert.equal(goldUsed, gold);
    game.setState({ islands: { ...state().islands, island_meadow: { ...home(),
      damagedCells: { [key]: { originalType: type, originalLevel: 3, damagedAt: 0 } },
      structures: { [key]: { type: 'ruin_damaged', placedAt: 0 } } } } });
    const coins = state().coins;
    assert.ok(state().repairStructure(key));
    assert.equal(home().structures[key].level, 3);
    const cost = Math.ceil(BUILD_CONFIG[type].price * .4);
    assert.equal(state().coins, coins - cost);
    state().demolishStructure(0, 0);
    assert.equal(state().coins, coins - cost + BUILD_CONFIG[type].refund + (second + third) / 2);
  });
}

test('smithy discounts and primary ingredient return apply to actual crafting debits', (t) => {
  stock();
  assert.ok(place('smithy'));
  let roll = .199;
  t.mock.method(Math, 'random', () => roll);
  for (const price of [1020, 900]) {
    assert.ok(state().upgradeStructure('0,0'));
    const before = state();
    assert.ok(state().craftEquipment('pirate_cutlass'));
    assert.equal(before.coins - state().coins, price);
    assert.equal(before.inventory.golden_truffle - state().inventory.golden_truffle, roll < .2 ? 1 : 2);
    if (roll < .2) assert.match(state().toasts.at(-1)!.message, /返还/);
    roll = .2;
  }
});
