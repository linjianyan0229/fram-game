import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createApp } from '../src/app';
import { createTestDatabase, withTestDatabase, type TestDatabase } from '../../scripts/test-database';

let app: FastifyInstance;
let database: TestDatabase;
let clock = 1_700_000_000_000;

async function register(username: string): Promise<{ token: string; id: string }> {
  const response = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'correct horse battery staple', nickname: username } });
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json() as { token: string; player: { id: string } };
  return { token: body.token, id: body.player.id };
}

async function sync(token: string, save: Record<string, unknown>): Promise<void> {
  const response = await app.inject({ method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + token }, payload: { mode: 'online', revision: 0, saveVersion: 1, save } });
  assert.equal(response.statusCode, 200, response.body);
}

before(async () => {
  database = await createTestDatabase('market');
  try {
    app = createApp({ pool: database.pool, jwtSecret: 'market-tests-only-secret-at-least-32-characters', now: () => clock, enableRateLimit: false });
    database.cleanup(() => app.close());
    await app.ready();
  } catch (error) { await database.close(); throw error; }
});
after(async () => { await database?.close(); });

test('two concurrent buyers settle one listing exactly once', async () => {
  const seller = await register('seller_one'); const buyerA = await register('buyer_one'); const buyerB = await register('buyer_two');
  await sync(seller.token, { coins: 500, level: 1, xp: 0, inventory: { wool: 1 }, stats: { totalEarned: 0 }, animals: [] });
  const listingResponse = await app.inject({ method: 'POST', url: '/api/market/listings', headers: { authorization: 'Bearer ' + seller.token }, payload: { category: 'produce', itemId: 'wool', quantity: 1, unitPrice: 25 } });
  assert.equal(listingResponse.statusCode, 201, listingResponse.body);
  const listingId = (listingResponse.json() as { listing: { id: string } }).listing.id;
  const outcomes = await Promise.all([buyerA, buyerB].map((buyer) => app.inject({ method: 'POST', url: '/api/market/listings/' + listingId + '/buy', headers: { authorization: 'Bearer ' + buyer.token } })));
  assert.equal(outcomes.filter((response) => response.statusCode === 200).length, 1);
  assert.equal(outcomes.filter((response) => response.statusCode === 409).length, 1);
  const listings = await app.inject({ method: 'GET', url: '/api/market/listings', headers: { authorization: 'Bearer ' + buyerA.token } });
  assert.equal((listings.json() as { listings: unknown[] }).listings.length, 0);
  const mail = await app.inject({ method: 'GET', url: '/api/mail', headers: { authorization: 'Bearer ' + seller.token } });
  const messages = mail.json() as { mail: Array<{ coins: number; claimed: boolean }> };
  assert.equal(messages.mail.length, 1);
  assert.equal(messages.mail[0].coins, 24);
  assert.equal(messages.mail[0].claimed, false);
  const transactions = await database.pool.query('SELECT buyer_id, gross, tax, net FROM market_transactions WHERE listing_id = $1', [listingId]);
  assert.equal(transactions.rowCount, 1);
  assert.equal(transactions.rows[0].gross, 25);
  assert.equal(transactions.rows[0].net, 24);
  for (const buyer of [buyerA, buyerB]) {
    const saved = await app.inject({ method: 'GET', url: '/api/save', headers: { authorization: 'Bearer ' + buyer.token } });
    const state = saved.json().save.state ?? saved.json().save;
    const won = transactions.rows[0].buyer_id === buyer.id;
    assert.equal(state.coins, won ? 475 : 500);
    assert.equal(state.inventory.wool ?? 0, won ? 1 : 0);
  }
});

test('online save returns server-authoritative pirate stage and rejects offline mode', async () => {
  const player = await register('stage_player');
  const save = await app.inject({ method: 'GET', url: '/api/save?mode=offline', headers: { authorization: 'Bearer ' + player.token } });
  assert.equal(save.statusCode, 409);
  const response = await app.inject({ method: 'GET', url: '/api/save', headers: { authorization: 'Bearer ' + player.token } });
  assert.equal(response.statusCode, 200);
  const body = response.json() as { server: { pirateStage: string; currentSurvivalSeconds: number } };
  assert.equal(body.server.pirateStage, 'cozy');
  assert.equal(body.server.currentSurvivalSeconds, 0);
});

test('equipment listings use owned canonical data and never duplicate a uid', async () => {
  const seller = await register('equipment_seller');
  const collisionBuyer = await register('equipment_collision');
  const buyer = await register('equipment_buyer');
  const owned = { uid: 'gear-instance-1', templateId: 'oak_crook', slot: 'weapon', rarity: 'common', equippedByWorkerId: null };
  await sync(seller.token, { coins: 500, xp: 0, inventory: {}, equipmentBag: [owned], stats: { totalEarned: 0 }, animals: [] });
  await sync(collisionBuyer.token, { coins: 500, xp: 0, inventory: {}, equipmentBag: [{ ...owned, templateId: 'straw_hat', slot: 'hat' }], stats: { totalEarned: 0 }, animals: [] });
  await sync(buyer.token, { coins: 500, xp: 0, inventory: {}, equipmentBag: [], stats: { totalEarned: 0 }, animals: [] });

  const created = await app.inject({ method: 'POST', url: '/api/market/listings', headers: { authorization: 'Bearer ' + seller.token }, payload: { category: 'equipment', itemId: 'oak_crook', quantity: 1, unitPrice: 100, itemPayload: { ...owned, templateId: 'spirit_can', slot: 'accessory', rarity: 'epic' } } });
  assert.equal(created.statusCode, 201, created.body);
  const listing = (created.json() as { listing: { id: string; itemPayload: Record<string, unknown> } }).listing;
  assert.equal(listing.itemPayload.templateId, 'oak_crook');
  assert.equal(listing.itemPayload.slot, 'weapon');
  assert.equal(listing.itemPayload.rarity, 'common');

  const collision = await app.inject({ method: 'POST', url: '/api/market/listings/' + listing.id + '/buy', headers: { authorization: 'Bearer ' + collisionBuyer.token } });
  assert.equal(collision.statusCode, 409);
  const available = await app.inject({ method: 'GET', url: '/api/market/listings', headers: { authorization: 'Bearer ' + buyer.token } });
  assert.equal((available.json() as { listings: Array<{ id: string }> }).listings[0].id, listing.id);

  const purchased = await app.inject({ method: 'POST', url: '/api/market/listings/' + listing.id + '/buy', headers: { authorization: 'Bearer ' + buyer.token } });
  assert.equal(purchased.statusCode, 200, purchased.body);
  const saved = await app.inject({ method: 'GET', url: '/api/save', headers: { authorization: 'Bearer ' + buyer.token } });
  const equipment = (saved.json() as { save: { state?: { equipmentBag: Array<Record<string, unknown>> }; equipmentBag?: Array<Record<string, unknown>> } }).save;
  const bag = equipment.state?.equipmentBag ?? equipment.equipmentBag ?? [];
  assert.equal(bag.length, 1);
  assert.equal(bag[0].templateId, 'oak_crook');
  assert.equal(bag[0].rarity, 'common');
  assert.equal(bag[0].uid, 'gear-instance-1');
});

test('cloud sync rejects inflated total earnings and duplicate equipment uids', async () => {
  const player = await register('anti_forgery');
  const inflated = await app.inject({ method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + player.token }, payload: { mode: 'online', revision: 0, saveVersion: 1, save: { coins: 500, xp: 0, inventory: {}, stats: { totalEarned: 9_000_000 }, animals: [] } } });
  assert.equal(inflated.statusCode, 422);
  const duplicate = await app.inject({ method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + player.token }, payload: { mode: 'online', revision: 0, saveVersion: 1, save: { coins: 500, xp: 0, inventory: {}, stats: { totalEarned: 0 }, animals: [], equipmentBag: [{ uid: 'same-uid', templateId: 'oak_crook' }, { uid: 'same-uid', templateId: 'straw_hat' }] } } });
  assert.equal(duplicate.statusCode, 400);
  assert.equal(duplicate.json().error.code, 'DUPLICATE_EQUIPMENT_UID');
});

test('cloud sync updates best survival and limits reported pirate wins to plausible account time', async () => {
  const player = await register('leaderboard_sync');
  clock += 5 * 60 * 1000;
  try {
    const response = await app.inject({ method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + player.token }, payload: { mode: 'online', revision: 0, saveVersion: 1, save: { coins: 500, xp: 0, inventory: {}, stats: { totalEarned: 0, piratesDefeated: 1000 }, animals: [] } } });
    assert.equal(response.statusCode, 200, response.body);
    const save = response.json() as { server: { bestSurvivalSeconds: number } };
    assert.equal(save.server.bestSurvivalSeconds, 300);
    const survival = await app.inject({ method: 'GET', url: '/api/leaderboard/survival?tab=best', headers: { authorization: 'Bearer ' + player.token } });
    const survivalEntries = (survival.json() as { entries: Array<{ playerId: string; survivalSeconds: number }> }).entries;
    assert.equal(survivalEntries.find((entry) => entry.playerId === player.id)?.survivalSeconds, 300);
    const level = await app.inject({ method: 'GET', url: '/api/leaderboard/level', headers: { authorization: 'Bearer ' + player.token } });
    const levelEntries = (level.json() as { entries: Array<{ playerId: string; piratesDefeated: number }> }).entries;
    assert.equal(levelEntries.find((entry) => entry.playerId === player.id)?.piratesDefeated, 2);
  } finally {
    clock = 1_700_000_000_000;
  }
});


test('survival stages use server time, fallen islands stop ranking, and rebuild preserves history and level', async () => {
  const original = clock;
  const user = await register('rebuild_flow');
  const headers = { authorization: 'Bearer ' + user.token };
  let revision = 0;
  for (const [days, expected] of [[3, 'cozy'], [10, 'normal'], [35, 'danger']] as const) {
    clock = original + days * 86400000;
    const response = await app.inject({ method: 'GET', url: '/api/save', headers });
    assert.equal(response.json().server.pirateStage, expected);
    assert.equal(response.json().server.currentSurvivalSeconds, days * 86400);
  }
  const forbidden = await app.inject({ method: 'POST', url: '/api/island/rebuild', headers });
  assert.equal(forbidden.statusCode, 409);
  const fallen = await app.inject({ method: 'PUT', url: '/api/save/sync', headers, payload: { mode: 'online', revision, saveVersion: 2, save: { coins: 400, xp: 900, inventory: { wool: 2 }, survival: { fallen: true, hearthHp: 0 }, animals: [], equipmentBag: [{ uid: 'rebuild-sword', templateId: 'iron_sword', equippedByWorkerId: 'old-worker' }] } } });
  assert.equal(fallen.statusCode, 200, fallen.body);
  revision = fallen.json().revision;
  clock += 86400000;
  const stopped = await app.inject({ method: 'GET', url: '/api/save', headers });
  assert.equal(stopped.json().server.currentSurvivalSeconds, 35 * 86400);
  const liveBoard = await app.inject({ method: 'GET', url: '/api/leaderboard/survival?tab=current', headers });
  assert.equal(liveBoard.json().entries.some((entry: { playerId: string }) => entry.playerId === user.id), false);
  const rebuilt = await app.inject({ method: 'POST', url: '/api/island/rebuild', headers });
  assert.equal(rebuilt.statusCode, 200, rebuilt.body);
  const result = rebuilt.json();
  assert.equal(result.server.pirateStage, 'cozy');
  assert.equal(result.server.currentSurvivalSeconds, 0);
  assert.equal(result.server.bestSurvivalSeconds, 35 * 86400);
  assert.equal(result.server.fallsCount, 1);
  assert.equal(result.save.state.level, 4);
  assert.equal(result.save.state.xp, 900);
  assert.equal(result.save.state.coins, 500);
  assert.equal(result.save.state.survival.hearthHp, 200);
  assert.equal(result.save.state.equipmentBag[0].equippedByWorkerId, null);
  assert.equal(result.save.state.animals.length, 0);
  assert.equal(Object.values(result.save.state.islands).filter((island: any) => island.unlocked).length, 1);
  const again = await app.inject({ method: 'POST', url: '/api/island/rebuild', headers });
  assert.equal(again.statusCode, 409);
  const stale = await app.inject({ method: 'PUT', url: '/api/save/sync', headers, payload: { mode: 'online', revision, saveVersion: 2, save: { coins: 400 } } });
  assert.equal(stale.statusCode, 409);
  clock = original;
});

test('mail claims are atomic and a stale save cannot restore sold inventory', async () => {
  const seller = await register('claim_seller'); const buyer = await register('claim_buyer');
  const sellerHeaders = { authorization: 'Bearer ' + seller.token };
  await sync(seller.token, { coins: 500, inventory: { wool: 2 }, xp: 0 });
  const created = await app.inject({ method: 'POST', url: '/api/market/listings', headers: sellerHeaders, payload: { category: 'produce', itemId: 'wool', quantity: 2, unitPrice: 25 } });
  const listing = created.json().listing;
  const bought = await app.inject({ method: 'POST', url: '/api/market/listings/' + listing.id + '/buy', headers: { authorization: 'Bearer ' + buyer.token } });
  assert.equal(bought.statusCode, 200);
  const mailId = bought.json().mailId;
  const claims = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: '/api/mail/' + mailId + '/claim', headers: sellerHeaders })));
  assert.deepEqual(claims.map((result) => result.statusCode).sort(), [200, 409]);
  const saved = await app.inject({ method: 'GET', url: '/api/save', headers: sellerHeaders });
  const state = saved.json().save.state ?? saved.json().save;
  assert.equal(state.coins, 548);
  assert.equal(state.inventory.wool ?? 0, 0);
  const stale = await app.inject({ method: 'PUT', url: '/api/save/sync', headers: sellerHeaders, payload: { mode: 'online', revision: 1, saveVersion: 2, save: { coins: 500, inventory: { wool: 2 } } } });
  assert.equal(stale.statusCode, 409);
});

test('selling already synchronized inventory can exceed the passive production allowance', async () => {
  const user = await register('stock_sale');
  await sync(user.token, { coins: 500, xp: 0, inventory: { golden_dewdrop: 10 }, stats: { totalEarned: 0 } });
  const response = await app.inject({ method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + user.token }, payload: { mode: 'online', revision: 1, saveVersion: 2, save: { coins: 6700, xp: 100, inventory: {}, stats: { totalEarned: 6200 } } } });
  assert.equal(response.statusCode, 200, response.body);
});


test('websocket tickets authenticate actual upgraded connections and are single use', async () => {
  const user = await register('ws_player');
  const ticketResponse = await app.inject({ method: 'POST', url: '/api/ws-ticket', headers: { authorization: 'Bearer ' + user.token } });
  assert.equal(ticketResponse.statusCode, 200, ticketResponse.body);
  const ticket = ticketResponse.json().ticket;
  const socket = await app.injectWS('/ws?ticket=' + ticket);
  assert.equal(socket.readyState, 1);
  await assert.rejects(app.injectWS('/ws?ticket=' + ticket), /401/);
  await assert.rejects(app.injectWS('/ws'), /401/);
  socket.terminate();
});


test('level seven sellers receive the three percent market tax reduction',async()=>{
 const seller=await register('level_seven_seller'),buyer=await register('level_seven_buyer');
 const before=clock;clock+=60_000;
 await sync(seller.token,{coins:500,xp:6200,inventory:{wool:4},stats:{totalEarned:0},animals:[]});
 const listing=await app.inject({method:'POST',url:'/api/market/listings',headers:{authorization:'Bearer '+seller.token},payload:{category:'produce',itemId:'wool',quantity:4,unitPrice:25}});
 assert.equal(listing.statusCode,201,listing.body);
 const result=await app.inject({method:'POST',url:'/api/market/listings/'+listing.json().listing.id+'/buy',headers:{authorization:'Bearer '+buyer.token}});
 assert.equal(result.statusCode,200,result.body);assert.equal(result.json().tax,3);assert.equal(result.json().net,97);clock=before;
});

test('case insensitive usernames, invalid credentials, and unauthenticated writes are rejected', async () => {
  const user = await register('CaseInsensitive');
  const duplicate = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'caseinsensitive', password: 'correct horse battery staple', nickname: 'Duplicate' } });
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().error.code, 'USERNAME_TAKEN');
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'CASEINSENSITIVE', password: 'correct horse battery staple' } });
  assert.equal(login.statusCode, 200, login.body);
  assert.equal(login.json().player.id, user.id);
  const invalid = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'CaseInsensitive', password: 'wrong password' } });
  assert.equal(invalid.statusCode, 401, invalid.body);
  for (const headers of [{}, { authorization: 'Bearer invalid-token' }]) {
    const response = await app.inject({ method: 'PUT', url: '/api/save/sync', headers, payload: { mode: 'online', revision: 0, saveVersion: 1, save: { coins: 999999 } } });
    assert.equal(response.statusCode, 401, response.body);
  }
});

test('concurrent syncs using one revision commit one canonical save', async () => {
  const user = await register('sync_race');
  const responses = await Promise.all([400, 450].map(coins => app.inject({
    method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + user.token },
    payload: { mode: 'online', revision: 0, saveVersion: 2, save: { coins, xp: 0, inventory: {} } },
  })));
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [200, 409]);
  const winner = responses.find(response => response.statusCode === 200)!.json();
  const persisted = await database.pool.query('SELECT p.coins, s.save_blob, s.revision FROM players p JOIN player_saves s ON s.player_id = p.id WHERE p.id = $1', [user.id]);
  assert.equal(persisted.rows[0].revision, 1);
  assert.equal(persisted.rows[0].coins, (winner.save.state ?? winner.save).coins);
  assert.equal(persisted.rows[0].save_blob.state.coins, persisted.rows[0].coins);
  assert.equal(responses.find(response => response.statusCode === 409)!.json().error.code, 'REVISION_CONFLICT');
});

test('save updates wait on their player row lock while unrelated accounts continue', { timeout: 20_000 }, async () => {
  const locked = await register('locked_save'); const independent = await register('independent_save');
  const locker = await database.pool.connect();
  let pending: Promise<LightMyRequestResponse> | undefined;
  try {
    await locker.query('BEGIN');
    await locker.query('SELECT id FROM players WHERE id = $1 FOR UPDATE', [locked.id]);
    const process = await locker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    pending = app.inject({ method: 'PUT', url: '/api/save/sync', headers: { authorization: 'Bearer ' + locked.token }, payload: { mode: 'online', revision: 0, saveVersion: 2, save: { coins: 400, inventory: {} } } });
    // Start injection before inspecting pg_stat_activity.
    const started = Promise.resolve(pending);
    let blocked = false;
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const waiting = await database.pool.query("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%players%' AND $1::int = ANY(pg_blocking_pids(pid))) AS blocked", [process.rows[0].pid]);
      if (waiting.rows[0].blocked) { blocked = true; break; }
      await delay(20);
    }
    assert.equal(blocked, true, 'save transaction must wait for the locked PostgreSQL player row');
    await sync(independent.token, { coins: 450, xp: 0, inventory: {} });
    await locker.query('COMMIT');
    const response = await started;
    assert.equal(response.statusCode, 200, response.body);
  } finally {
    await locker.query('ROLLBACK').catch(() => undefined);
    locker.release();
    if (pending) await pending;
  }
});

test('one buyer racing two listings cannot overspend or lose a save update', async () => {
  const seller = await register('overspend_seller');
  const buyer = await register('overspend_buyer');
  await sync(seller.token, { coins: 500, xp: 0, inventory: { wool: 24 } });
  const ids: string[] = [];
  for (let index = 0; index < 2; index++) {
    const listing = await app.inject({ method: 'POST', url: '/api/market/listings', headers: { authorization: 'Bearer ' + seller.token }, payload: { category: 'produce', itemId: 'wool', quantity: 12, unitPrice: 25 } });
    assert.equal(listing.statusCode, 201, listing.body); ids.push(listing.json().listing.id);
  }
  const outcomes = await Promise.all(ids.map(id => app.inject({ method: 'POST', url: '/api/market/listings/' + id + '/buy', headers: { authorization: 'Bearer ' + buyer.token } })));
  assert.deepEqual(outcomes.map(response => response.statusCode).sort(), [200, 409]);
  const failed = outcomes.find(response => response.statusCode === 409)!;
  assert.equal(failed.json().error.code, 'INSUFFICIENT_COINS');
  const saved = await app.inject({ method: 'GET', url: '/api/save', headers: { authorization: 'Bearer ' + buyer.token } });
  const state = saved.json().save.state ?? saved.json().save;
  assert.equal(state.coins, 200); assert.equal(state.inventory.wool, 12);
  const transactions = await database.pool.query('SELECT count(*)::int AS count FROM market_transactions WHERE buyer_id = $1', [buyer.id]);
  assert.equal(transactions.rows[0].count, 1);
  const listings = await database.pool.query('SELECT status FROM market_listings WHERE seller_id = $1 ORDER BY status', [seller.id]);
  assert.deepEqual(listings.rows.map(row => row.status), ['active', 'sold']);
});

test('concurrent cancellations restore inventory once and enforce ownership', async () => {
  const seller = await register('cancel_seller'); const stranger = await register('cancel_stranger');
  await sync(seller.token, { coins: 500, xp: 0, inventory: { wool: 2 } });
  const created = await app.inject({ method: 'POST', url: '/api/market/listings', headers: { authorization: 'Bearer ' + seller.token }, payload: { category: 'produce', itemId: 'wool', quantity: 2, unitPrice: 25 } });
  assert.equal(created.statusCode, 201, created.body); const id = created.json().listing.id;
  const forbidden = await app.inject({ method: 'DELETE', url: '/api/market/listings/' + id, headers: { authorization: 'Bearer ' + stranger.token } });
  assert.equal(forbidden.statusCode, 404, forbidden.body);
  const selfBuy = await app.inject({ method: 'POST', url: '/api/market/listings/' + id + '/buy', headers: { authorization: 'Bearer ' + seller.token } });
  assert.equal(selfBuy.statusCode, 400); assert.equal(selfBuy.json().error.code, 'SELF_PURCHASE');
  const cancelled = await Promise.all([0, 1].map(() => app.inject({ method: 'DELETE', url: '/api/market/listings/' + id, headers: { authorization: 'Bearer ' + seller.token } })));
  assert.deepEqual(cancelled.map(response => response.statusCode).sort(), [200, 409]);
  const saved = await app.inject({ method: 'GET', url: '/api/save', headers: { authorization: 'Bearer ' + seller.token } });
  assert.equal((saved.json().save.state ?? saved.json().save).inventory.wool, 2);
});

test('expiry scans in parallel create one return mail and claims enforce recipient ownership', async () => {
  const seller = await register('expire_seller'); const stranger = await register('expire_stranger');
  await sync(seller.token, { coins: 500, xp: 0, inventory: { wool: 3 } });
  const listing = await app.inject({ method: 'POST', url: '/api/market/listings', headers: { authorization: 'Bearer ' + seller.token }, payload: { category: 'produce', itemId: 'wool', quantity: 3, unitPrice: 25 } });
  assert.equal(listing.statusCode, 201, listing.body);
  const id = listing.json().listing.id;
  await database.pool.query('UPDATE market_listings SET expires_at = $1 WHERE id = $2', [clock - 1, id]);
  const scans = await Promise.all(Array.from({ length: 6 }, (_, index) => app.inject({ method: 'GET', url: index % 2 ? '/api/mail' : '/api/market/listings', headers: { authorization: 'Bearer ' + seller.token } })));
  for (const scan of scans) assert.equal(scan.statusCode, 200, scan.body);
  const mail = await database.pool.query('SELECT id, claimed, items_json FROM player_mail WHERE player_id = $1', [seller.id]);
  assert.equal(mail.rowCount, 1); assert.equal(mail.rows[0].claimed, false);
  assert.equal(mail.rows[0].items_json[0].quantity, 3);
  const stolen = await app.inject({ method: 'POST', url: '/api/mail/' + mail.rows[0].id + '/claim', headers: { authorization: 'Bearer ' + stranger.token } });
  assert.equal(stolen.statusCode, 404, stolen.body);
  const claims = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: '/api/mail/' + mail.rows[0].id + '/claim', headers: { authorization: 'Bearer ' + seller.token } })));
  assert.deepEqual(claims.map(response => response.statusCode).sort(), [200, 409]);
  const saved = await app.inject({ method: 'GET', url: '/api/save', headers: { authorization: 'Bearer ' + seller.token } });
  assert.equal((saved.json().save.state ?? saved.json().save).inventory.wool, 3);
});

test('independent PostgreSQL schemas isolate migrations and survive neighboring cleanup', async () => {
  const neighboring = await createTestDatabase('neighbor');
  const other = createApp({ pool: neighboring.pool, jwtSecret: 'neighbor-schema-secret-at-least-32-characters', enableRateLimit: false });
  neighboring.cleanup(() => other.close());
  try {
    await other.ready();
    const empty = await neighboring.pool.query('SELECT count(*)::int AS count FROM players');
    assert.equal(empty.rows[0].count, 0);
    const user = await other.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'seller_one', password: 'correct horse battery staple', nickname: 'Independent' } });
    assert.equal(user.statusCode, 201, user.body);
    assert.notEqual(neighboring.schema, database.schema);
  } finally { await neighboring.close(); }
  const surviving = await app.inject({ method: 'GET', url: '/ready' });
  assert.equal(surviving.statusCode, 200, surviving.body);
});

test('SQL leaderboards paginate ties deterministically and compute my off-page rank', async () => {
  await withTestDatabase('pagination', async isolated => {
    const boardApp = createApp({ pool: isolated.pool, jwtSecret: 'pagination-secret-at-least-32-characters', now: () => clock, enableRateLimit: false });
    isolated.cleanup(() => boardApp.close()); await boardApp.ready();
    const registered = await boardApp.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'pagination_me', password: 'correct horse battery staple', nickname: 'Me' } });
    assert.equal(registered.statusCode, 201, registered.body);
    const user = registered.json();
    await isolated.pool.query('UPDATE players SET coins = 400 WHERE id = $1', [user.player.id]);
    await isolated.pool.query(`INSERT INTO players (id, username, password_hash, nickname, coins, total_earned, level, xp, island_founded_at, created_at, updated_at)
      SELECT 'board-' || lpad(n::text, 3, '0'), 'board_' || n, 'fixture-not-for-login', 'Board ' || n,
      CASE WHEN n <= 51 THEN 500 ELSE 300 END, 100, 1, 0, $1::bigint - n * 1000, $1::bigint - 1000, $1::bigint
      FROM generate_series(1, 101) n`, [clock]);
    const headers = { authorization: 'Bearer ' + user.token };
    const pages = await Promise.all([1, 2, 3].map(page => boardApp.inject({ method: 'GET', url: '/api/leaderboard/coins?page=' + page, headers })));
    const bodies = pages.map(response => { assert.equal(response.statusCode, 200, response.body); return response.json(); });
    assert.deepEqual(bodies.map(body => body.entries.length), [50, 50, 2]);
    for (const body of bodies) {
      assert.equal(body.total, 102); assert.equal(body.pageSize, 50);
      assert.deepEqual(body.me, { rank: 52, score: 400, differenceToPrevious: 100 });
    }
    const all = bodies.flatMap(body => body.entries);
    assert.equal(new Set(all.map(entry => entry.playerId)).size, 102);
    assert.deepEqual(all.map(entry => entry.rank), Array.from({ length: 102 }, (_, index) => index + 1));
    assert.deepEqual(all.slice(0, 51).map(entry => entry.playerId), Array.from({ length: 51 }, (_, index) => 'board-' + String(index + 1).padStart(3, '0')));
    const beyond = await boardApp.inject({ method: 'GET', url: '/api/leaderboard/coins?page=4', headers });
    assert.equal(beyond.statusCode, 200); assert.deepEqual(beyond.json().entries, []); assert.equal(beyond.json().me.rank, 52);
    const total = await boardApp.inject({ method: 'GET', url: '/api/leaderboard/coins?tab=total&page=3', headers });
    assert.equal(total.statusCode, 200); assert.deepEqual(total.json().me, { rank: 102, score: 0, differenceToPrevious: 100 });
    const level = await boardApp.inject({ method: 'GET', url: '/api/leaderboard/level?page=3', headers });
    assert.equal(level.statusCode, 200); assert.equal(level.json().entries.length, 2);
    await isolated.pool.query('UPDATE players SET island_fallen_at = $1, best_survival_seconds = 500 WHERE id = $2', [clock, user.player.id]);
    const live = await boardApp.inject({ method: 'GET', url: '/api/leaderboard/survival?tab=current&page=3', headers });
    assert.equal(live.statusCode, 200); assert.equal(live.json().total, 101); assert.equal(live.json().me, null);
    const best = await boardApp.inject({ method: 'GET', url: '/api/leaderboard/survival?tab=best&page=3', headers });
    assert.equal(best.statusCode, 200); assert.equal(best.json().total, 102);
    assert.deepEqual(best.json().me, { rank: 1, score: 500, differenceToPrevious: 0 });
  });
});
