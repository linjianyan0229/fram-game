import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, type TestDatabase } from '../../scripts/test-database';
import { EQUIPMENT_CONFIG, ORCHARD_CONFIG, SPECIES_CONFIG } from '../../src/config/gameConfig';
import { generateDailyOrders, generateOrder, reroll } from '../../src/engine/dailyOrders';
import { createApp } from '../src/app';
import { LISTING_TTL_MS, MARKET_ITEMS, gameState, liquidatedValue, readStock, record, type JsonRecord } from '../src/domain';

const day = '2026-12-10';
const midnight = Date.parse(day + 'T16:00:00Z');
const tomorrow = '2026-12-11';
let now = Date.parse(day + 'T15:55:00Z');
let app: FastifyInstance;
let database: TestDatabase;
before(async () => {
  database = await createTestDatabase('phase5a');
  app = createApp({ pool: database.pool, jwtSecret: 'phase5a-tests-only-secret-at-least-32-characters', now: () => now, enableRateLimit: false });
  database.cleanup(() => app.close());
  await app.ready();
});
after(async () => { await database?.close(); });
beforeEach(() => { now = Date.parse(day + 'T15:55:00Z'); });

async function player(username: string) {
  const registered = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, nickname: username, password: 'test passphrase for market' } });
  assert.equal(registered.statusCode, 201, registered.body);
  const headers = { authorization: 'Bearer ' + registered.json().token };
  let revision = 0;
  async function request(method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: JsonRecord, status = 200) {
    const result = await app.inject({ method, url: '/api/' + url, headers, payload });
    assert.equal(result.statusCode, status, result.body);
    const body = result.json();
    if (body.revision !== undefined) revision = body.revision;
    return body;
  }
  async function sync(state: JsonRecord, status = 200, legacy = false) {
    const body = await request('PUT', 'save/sync', { mode: 'online', revision, saveVersion: legacy ? 1 : 2, save: legacy ? state : { state } }, status);
    if (status === 422) assert.equal(body.error.code, 'SAVE_REJECTED');
    return body;
  }
  const load = () => request('GET', 'save');
  const list = (itemId: string, quantity: number, unitPrice: number, status = 201) => request('POST', 'market/listings', {
    itemId, quantity, unitPrice, category: MARKET_ITEMS[itemId].category,
  }, status);
  return { request, sync, load, list };
}

test('Phase 5A price rails accept both endpoints and reject the adjacent prices', async () => {
  const user = await player('rails');
  await user.sync({ inventory: { fertilizer: 1 }, equipmentBag: [{ uid: 'can', templateId: 'spirit_can' }, { uid: 'sword', templateId: 'pirate_cutlass' }] });
  for (const [id, basePrice, minPrice, maxPrice] of [['fertilizer', 16, 13, 56], ['spirit_can', 1050, 840, 3675], ['pirate_cutlass', 1450, 1160, 5075]] as const) {
    for (const price of [minPrice - 1, maxPrice + 1]) {
      const { error } = await user.list(id, 1, price, 422);
      assert.equal(error.code, 'PRICE_OUT_OF_RANGE');
      assert.deepEqual(error.details, { basePrice, minPrice, maxPrice });
    }
    for (const price of [minPrice, maxPrice]) {
      const { listing } = await user.list(id, 1, price);
      await user.request('DELETE', 'market/listings/' + listing.id);
    }
  }
});

test('level eight orders pay all three tiers and a single chest, with no duplicate stock or rewards', async () => {
  const user = await player('orders');
  now += 80_000;
  const dailyOrders = generateDailyOrders(day, 8);
  const inventory: Record<string, number> = {};
  for (const order of dailyOrders.orders) {
    for (const req of order.requirements) inventory[req.itemId] = (inventory[req.itemId] ?? 0) + req.required;
  }
  const start = { xp: 10000, inventory, dailyOrders, coins: 500 };
  await user.sync(start);
  const forged = structuredClone(dailyOrders);
  forged.orders[2].rewardCoins += 1;
  await user.sync({ ...start, dailyOrders: forged }, 422);
  await user.sync({ ...start, dailyOrders: { ...dailyOrders, bonusClaimed: true } }, 422);
  const completed = { ...dailyOrders, bonusClaimed: true, orders: dailyOrders.orders.map(order => ({ ...order, completed: true })) };
  const totalEarned = 2000 + completed.orders.reduce((sum, order) => sum + order.rewardCoins, 0);
  assert.ok(totalEarned > 2500);
  const end = { dailyOrders: completed, xp: 10560, inventory: { fertilizer: 10 }, stats: { totalEarned }, coins: 500 + totalEarned, collection: { medals: 2 } };
  await user.sync({ ...end, inventory }, 422);
  await user.sync({ ...end, collection: { medals: 3 } }, 422);
  const saved = await user.sync(end);
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.save.state.dailyOrders, completed);
  assert.equal(saved.save.state.stats.totalEarned, totalEarned);
  assert.equal(saved.save.state.collection.medals, 2);
  assert.deepEqual(saved.save.state.inventory, { fertilizer: 10 });
  await user.sync({ ...end, dailyOrders }, 422);
  await user.sync({ ...end, collection: { medals: 4 } }, 422);
  await user.sync({ ...end, coins: end.coins + totalEarned }, 422);
  const legacy = await user.sync({ inventory: end.inventory }, 200, true);
  assert.deepEqual(legacy.save.state.dailyOrders, completed);
  await user.sync({ ...end, dailyOrders }, 422);
});

test('daily slots persist across level ups, validate rerolls and reset at UTC+8 midnight', async () => {
  const user = await player('refresh');
  const initial = generateDailyOrders(day, 1);
  await user.sync({ dailyOrders: initial });
  const free = reroll(initial, initial.orders[0].id, 2, 500)!;
  const first = reroll(free.dailyOrders, free.dailyOrders.orders[0].id, 2, 500)!;
  const paid = reroll(first.dailyOrders, first.dailyOrders.orders[2].id, 3, first.coins)!;
  assert.equal(paid.coins, 400);
  await user.sync({ xp: 380, ...paid });
  await user.sync({ dailyOrders: initial }, 422);
  const fourth = structuredClone(paid.dailyOrders);
  fourth.orders[1] = generateOrder(day, 3, 1, 4);
  fourth.paidRerollsUsed++;
  await user.sync({ dailyOrders: fourth }, 422);
  const fresh = generateDailyOrders(tomorrow, 3);
  await user.sync({ dailyOrders: fresh }, 422);
  now = midnight;
  const saved = await user.sync({ dailyOrders: fresh });
  assert.deepEqual(saved.save.state.dailyOrders, fresh);
  await user.sync({ dailyOrders: paid.dailyOrders }, 422);
});

test('reroll tie breaking survives a PostgreSQL JSONB round trip', async () => {
  const key = '2026-12-03';
  now = Date.parse(key + 'T12:00:00Z');
  const user = await player('rerolljson');
  const dailyOrders = generateDailyOrders(key, 1);
  const raw = generateOrder(key, 1, 0, 1);
  assert.deepEqual(raw.requirements, dailyOrders.orders[0].requirements);
  await user.sync({ dailyOrders });
  const rolled = reroll(dailyOrders, dailyOrders.orders[0].id, 1, 500)!;
  assert.notDeepEqual(rolled.dailyOrders.orders[0].requirements, raw.requirements);
  await user.sync({ dailyOrders: { ...rolled.dailyOrders, orders: [raw, ...dailyOrders.orders.slice(1)] } }, 422);
  await user.sync(rolled);
});

test('a delayed snapshot can advance yesterday once, without rolling back the new day', async () => {
  const user = await player('inflight');
  const dailyOrders = generateDailyOrders(day, 8);
  const featured = dailyOrders.orders[2];
  const [{ itemId, required }] = featured.requirements;
  now = midnight - 1;
  await user.sync({ xp: 10000, dailyOrders, inventory: { [itemId]: required } });
  now = midnight + 1;
  featured.completed = true;
  const late = { xp: 10000 + featured.rewardXp, dailyOrders, inventory: {}, collection: { medals: 1 },
    coins: 500 + featured.rewardCoins, stats: { totalEarned: featured.rewardCoins } };
  await user.sync({ ...late, collection: { medals: 2 } }, 422);
  await user.sync(late);
  await user.sync({ ...late, ...reroll(dailyOrders, dailyOrders.orders[0].id, 8, late.coins) }, 422);
  const fresh = { ...late, dailyOrders: generateDailyOrders(tomorrow, 8) };
  await user.sync(fresh);
  await user.sync(late, 422);
  await user.sync({ ...fresh, collection: { medals: 2 } }, 422);
});

test('midnight rollover accounts for unflushed deliveries and the chest once, with evidence for both', async () => {
  const user = await player('rollover');
  const dailyOrders = generateDailyOrders(day, 8);
  const inventory = { egg: 5, milk: 6, orange: 9, golden_alpaca_wool: 1 };
  now = midnight - 1;
  await user.sync({ xp: 10000, dailyOrders, inventory });
  now = midnight;
  const totalEarned = dailyOrders.orders.reduce((sum, order) => sum + order.rewardCoins, 2000);
  const fresh = { dailyOrders: generateDailyOrders(tomorrow, 8), inventory: { fertilizer: 10 }, collection: { medals: 2 },
    coins: 500 + totalEarned, stats: { totalEarned }, xp: 10560 };
  for (const invalid of [{ inventory }, { xp: 10000 }, { stats: { totalEarned: 0 } }, { collection: { medals: 3 } }]) {
    await user.sync({ ...fresh, ...invalid }, 422);
  }
  const saved = await user.sync(fresh);
  assert.deepEqual(saved.save.state.dailyOrders, fresh.dailyOrders);
  assert.equal(saved.save.state.collection.medals, 2);
  await user.sync({ ...fresh, collection: { medals: 3 } }, 422);
  await user.sync({ ...fresh, coins: fresh.coins + 2501 }, 422);
});

test('midnight special sale is bounded by yesterday’s unused quota and actual sales, even after the board resets', async () => {
  const user = await player('overnightsale');
  const dailyOrders = generateDailyOrders(day, 8);
  now = midnight - 10;
  await user.sync({ xp: 10000, dailyOrders, inventory: { dewdrop: 22 }, barnInventory: { dewdrop: 22 },
    barnPremiumInventory: { dewdrop: 22 * .35 }, bondPremiumInventory: { dewdrop: 22 * .25 } });
  dailyOrders.special.sold = 2;
  const first = Math.round(310 * 2 * 1.5 * 1.35 * 1.1 * 1.25);
  await user.sync({ xp: 10064, dailyOrders, inventory: { dewdrop: 20 }, barnInventory: { dewdrop: 20 },
    barnPremiumInventory: { dewdrop: 7 }, bondPremiumInventory: { dewdrop: 5 }, coins: 500 + first,
    stats: { totalSoldProduce: 2, totalEarned: first } });
  now = midnight;
  const sale = Math.round(310 * (18 * 1.5 + 2) * 1.35 * 1.1 * 1.25);
  const fresh = { xp: 10704, inventory: {}, dailyOrders: generateDailyOrders(tomorrow, 8),
    coins: 500 + first + sale, stats: { totalSoldProduce: 22, totalEarned: first + sale } };
  assert.ok(sale > 20 * 310 * 2 + 2500);
  await user.sync({ ...fresh, stats: { ...fresh.stats, totalSoldProduce: 2 } }, 422);
  const over = await user.sync({ ...fresh, coins: fresh.coins + 2501 }, 422);
  assert.equal(over.error.details.maxIncrease, sale + 2500);
  await user.sync(fresh);
});

test('daily special uses 1.5 on 20 units, then 1.3, with 1.35 barn, 1.1 level and 1.25 bond', async () => {
  const user = await player('special');
  now += 80_000;
  const dailyOrders = generateDailyOrders(day, 8);
  assert.equal(dailyOrders.special.target, 'dewdrop');
  const stock = { xp: 10000, inventory: { dewdrop: 21 }, barnInventory: { dewdrop: 21 }, barnPremiumInventory: { dewdrop: 21 * .35 },
    bondPremiumInventory: { dewdrop: 21 * .25 }, marketBonus: { target: 'dewdrop', multiplier: 1.3, expiresAt: now + 60000 }, dailyOrders };
  await user.sync(stock);
  const totalEarned = Math.round(310 * (20 * 1.5 + 1.3) * 1.35 * 1.1 * 1.25);
  const end = { xp: 10672, inventory: {}, coins: 500 + totalEarned, stats: { totalEarned }, dailyOrders: { ...dailyOrders, special: { ...dailyOrders.special, sold: 20 } } };
  assert.ok(totalEarned > 21 * 310 * 2 + 2500);
  assert.equal(liquidatedValue(stock, end, now), totalEarned);
  for (const invalid of [{ sold: 21 }, { sold: -1 }, { sold: 1.5 }, { multiplier: 3 }, { target: 'milk' }, { limit: 21 }]) {
    await user.sync({ ...end, dailyOrders: { ...dailyOrders, special: { ...end.dailyOrders.special, ...invalid } } }, 422);
  }
  const over = await user.sync({ ...end, coins: end.coins + 2501 }, 422);
  assert.equal(over.error.details.maxIncrease, totalEarned + 2500);
  await user.sync({ ...end, stats: { totalEarned: totalEarned + 2501 } }, 422);
  const result = await user.sync(end);
  assert.equal(result.save.state.dailyOrders.special.sold, 20);
  assert.equal(result.save.state.coins, end.coins);
  await user.sync({ ...end, dailyOrders }, 422);
  await user.sync({ ...end, coins: end.coins + 2501 }, 422);
});

test('only newly earned collection milestones extend the limit, and old clients cannot erase claims', async () => {
  const user = await player('milestones');
  const discovered = [...Object.keys(SPECIES_CONFIG), ...Object.keys(ORCHARD_CONFIG), ...Object.keys(EQUIPMENT_CONFIG)];
  const collection = { discovered, blueprints: [], medals: 0 };
  await user.sync({ collection });
  const claimed = { ...collection, claimedMilestones: [6, 12, 20], medals: 7 };
  const reward = { collection: claimed, coins: 3600, stats: { totalEarned: 3100 } };
  for (const invalid of [{ discovered: discovered.slice(0, 19) }, { discovered: Array(20).fill('sheep') },
    { discovered: [...discovered.slice(1), 'unknown'] }, { claimedMilestones: [6, 6, 20] }, { claimedMilestones: [21] }, { medals: 8 }]) {
    await user.sync({ ...reward, collection: { ...claimed, ...invalid } }, 422);
  }
  await user.sync({ ...reward, stats: { totalEarned: 5601 } }, 422);
  const first = await user.sync(reward);
  assert.equal(first.save.state.coins, 3600);
  assert.equal(first.save.state.stats.totalEarned, 3100);
  await user.sync({ ...reward, coins: 6700 }, 422);
  await user.sync({ collection }, 200, true);
  assert.deepEqual((await user.load()).save.state.collection.claimedMilestones, [6, 12, 20]);
  await user.sync({ collection: { ...collection, claimedMilestones: [] } }, 422);
  await user.sync({ collection: { ...claimed, medals: 7 }, specialItems: { golden_feed_bag: 1 } }, 422);
});

test('medal purchases, special items, upgraded buildings and damaged cells round trip, permanent perks survive a fall', async () => {
  const user = await player('perks');
  now += 10 * 86_400_000;
  const discovered = [...Object.keys(SPECIES_CONFIG), ...Object.keys(ORCHARD_CONFIG), ...Object.keys(EQUIPMENT_CONFIG)];
  const collection = { discovered, claimedMilestones: [6, 12, 20], medals: 0, unlockedPerks: ['hearth_blessing'] };
  const specialItems = { worker_promote_scroll: 1, golden_feed_bag: 0 };
  const island = { unlocked: true, structures: { '1,2': { type: 'barn_shed', level: 3, placedAt: now } },
    damagedCells: { '2,1': { originalType: 'smithy', originalLevel: 2, damagedAt: now } } };
  const state = { coins: 2000, xp: 6200, inventory: { milk: 2 }, barnInventory: { milk: 2 }, barnPremiumInventory: { milk: .7 },
    collection, specialItems, islands: { island_meadow: island }, survival: { fallen: true, hearthHp: 0 } };
  for (const bad of [{ specialItems: { golden_feed_bag: -1 } }, { specialItems: { other: 1 } }, { specialItems: { worker_promote_scroll: .5 } },
    { collection: { ...collection, unlockedPerks: ['invented'] } }, { islands: { island_meadow: { structures: { a: { type: 'barn_shed', level: 4 } } } } },
    { islands: { island_meadow: { damagedCells: { a: { originalType: 'smithy', originalLevel: -1 } } } } }]) {
    await user.sync({ ...state, ...bad }, 422);
  }
  await user.sync(state);
  const loaded = (await user.load()).save.state;
  assert.deepEqual(loaded.islands.island_meadow, island);
  assert.deepEqual(loaded.specialItems, specialItems);
  const rebuilt = (await user.request('POST', 'island/rebuild', {})).save.state;
  assert.deepEqual(rebuilt.collection.claimedMilestones, collection.claimedMilestones);
  assert.deepEqual(rebuilt.collection.unlockedPerks, collection.unlockedPerks);
  assert.equal(rebuilt.survival.hearthMaxHp, 250);
  assert.deepEqual(rebuilt.barnPremiumInventory, {});
  await user.sync({ ...rebuilt, coins: rebuilt.coins + 3100 }, 422);
});

test('demolition of upgraded facilities credits only the wallet, once, and never pays for raid damage', async () => {
  const user = await player('refund');
  now += 80_000;
  const layout = (structures: JsonRecord, damagedCells: JsonRecord = {}) => ({
    xp: 10000, islands: { island_meadow: { unlocked: true, structures, damagedCells } },
  });
  const barn = { type: 'barn_shed', level: 3, placedAt: now };
  await user.sync(layout({ '1,2': barn, '2,2': { ...barn, type: 'smithy' } }));
  const damaged = layout({ '1,2': { type: 'ruin_damaged' }, '2,2': { ...barn, type: 'smithy' } },
    { '1,2': { originalType: 'barn_shed', originalLevel: 3 } });
  await user.sync({ ...damaged, coins: 500 + 2650 }, 422);
  const end = { ...layout({}), coins: 500 + 2650 + 1980 };
  await user.sync({ ...end, stats: { totalEarned: 2650 } }, 422);
  await user.sync({ ...end, coins: end.coins + 2501 }, 422);
  const saved = await user.sync(end);
  assert.equal(saved.save.state.coins, end.coins);
  assert.equal(saved.save.state.stats.totalEarned, 0);
  await user.sync({ ...end, coins: end.coins + 2650 }, 422);
});

test('old flat cloud save keeps game data and the original 20% barn bonus through wrapped syncs and market writes', async () => {
  const user = await player('legacy5a');
  const old = { xp: 900, inventory: { wool: 5 }, barnInventory: { wool: 3 }, bondPremiumInventory: { wool: .5 },
    collection: { discovered: ['sheep'], blueprints: [], medals: 0 }, islands: { island_meadow: { unlocked: true,
      structures: { '2,3': { type: 'barn_shed', placedAt: now } } } }, soundEnabled: false, stats: { totalHarvested: 5 } };
  await user.sync(old, 200, true);
  const cloud = await user.load();
  assert.equal(cloud.saveVersion, 1);
  assert.ok(Math.abs(cloud.save.state.barnPremiumInventory.wool - .6) < 1e-10);
  const dailyOrders = generateDailyOrders(day, 4);
  await user.sync({ ...cloud.save.state, dailyOrders });
  const { listing } = await user.list('wool', 1, 25);
  await user.request('DELETE', 'market/listings/' + listing.id);
  const saved = (await user.load()).save.state;
  assert.deepEqual(saved.dailyOrders, dailyOrders);
  assert.deepEqual(saved.collection, old.collection);
  assert.deepEqual(saved.islands, old.islands);
  assert.equal(saved.soundEnabled, false);
  assert.equal(saved.stats.totalHarvested, 5);
  assert.deepEqual(saved.inventory, old.inventory);
  assert.deepEqual(saved.barnInventory, old.barnInventory);
  assert.ok(Math.abs(saved.barnPremiumInventory.wool - .6) < 1e-10);
  await user.sync(saved);
});

test('listing premiums scale down, return on cancellation and expiry, and never transfer to buyers', async () => {
  const seller = await player('tagged');
  const buyer = await player('untagged');
  const stock = { inventory: { milk: 4, egg: 2 }, barnInventory: { milk: 4, egg: 2 }, barnPremiumInventory: { milk: 1.4, egg: .4 }, bondPremiumInventory: { milk: .8 } };
  await seller.sync(stock);
  const reserved = await seller.list('milk', 2, 55);
  assert.equal(reserved.listing.itemPayload, null);
  const half = (await seller.load()).save.state;
  assert.equal(half.inventory.milk, 2);
  assert.equal(half.barnInventory.milk, 2);
  assert.equal(half.barnPremiumInventory.milk, .7);
  assert.equal(half.bondPremiumInventory.milk, .4);
  assert.equal(half.barnPremiumInventory.egg, .4);
  await seller.request('DELETE', 'market/listings/' + reserved.listing.id);
  assert.deepEqual(readStock((await seller.load()).save), stock);
  await seller.list('milk', 2, 55);
  now += LISTING_TTL_MS + 1;
  const mail = (await seller.request('GET', 'mail')).mail[0];
  await seller.request('POST', 'mail/' + mail.id + '/claim', {});
  assert.deepEqual(readStock((await seller.load()).save), stock);
  const sold = await seller.list('milk', 4, 55);
  await buyer.request('POST', 'market/listings/' + sold.listing.id + '/buy', {});
  const from = (await seller.load()).save.state;
  const to = gameState((await buyer.load()).save);
  assert.equal(from.inventory.milk, undefined);
  assert.equal(record(to.inventory).milk, 4);
  for (const key of ['barnInventory', 'barnPremiumInventory', 'bondPremiumInventory']) {
    assert.equal(from[key].milk ?? 0, 0);
    assert.equal(record(to[key]).milk ?? 0, 0);
  }
});

test('stock tags cannot create liquidation, equipment credit, or unbounded multipliers', async () => {
  const user = await player('bounds');
  const state = { inventory: { dewdrop: 10, spirit_can: 50 }, barnInventory: { dewdrop: 500, egg: 5 },
    barnPremiumInventory: { dewdrop: 999, egg: 1 }, bondPremiumInventory: { dewdrop: 999 }, stats: { totalEarned: 0 } };
  const saved = (await user.sync(state)).save.state;
  assert.deepEqual(saved.barnInventory, { dewdrop: 10 });
  assert.deepEqual(saved.barnPremiumInventory, { dewdrop: 3.5 });
  assert.deepEqual(saved.bondPremiumInventory, { dewdrop: 2.5 });
  const stripped = { inventory: { dewdrop: 10 }, stats: { totalEarned: 2501 } };
  assert.equal(liquidatedValue(saved, stripped), 0);
  await user.sync(stripped, 422);
  await user.sync({ ...saved, barnInventory: { dewdrop: 'invalid' } }, 400);
  await user.sync({ ...saved, xp: 2501 }, 422);
  const current = await user.load();
  assert.equal(current.revision, 1);
  assert.deepEqual(current.save.state, saved);
});
