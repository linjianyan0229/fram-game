import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { rebuildWorld } from '../../shared/rebuild';
import type { GameState } from '../../src/types/game';
import type { Pool } from 'pg';
import type { MarketEvent, MarketListing, SaveResponse, ServerIslandState, OnlineRealtimeEvent } from '../../shared/protocol';
import { readLeaderboard } from './leaderboard';
import { moderateText } from './moderation';
import { createSocialModule } from './social';
import { hashPassword, normalizeCredentials, normalizeLogin, verifyPassword } from './auth';
import { createDatabasePool, createInitialSave, ensureSchema, transaction, type DbExecutor, type ListingRow, type MailAttachment, type MailRow, type PlayerRow, type SaveRow } from './db';
import { ApiError, LISTING_TTL_MS, MARKET_ITEMS, MAX_LISTING_QUANTITY, canonicalSave, derivedLevel, gameState, islandMetrics, liquidatedValue, isRecord, parseJsonObject, parseSave, pirateStageAt, readEquipmentBag, readInventory, record, replaceGameState, reportedPiratesDefeated, theoreticalCoinRate, withEquipmentBag, withInventory } from './domain';

export interface AppOptions { databaseUrl?: string; pool?: Pool; jwtSecret?: string; now?: () => number; corsOrigins?: string[]; enableRateLimit?: boolean; }
interface SocketLike { send(value: string): void; close(code?: number, reason?: string): void; terminate(): void; on(event: string, handler: () => void): void; }
interface EquipmentSpec { slot: 'weapon' | 'hat' | 'accessory'; rarity: 'common' | 'uncommon' | 'rare' | 'epic'; }
interface Query { mode?: string; revision?: string; page?: string; tab?: string; category?: string; itemId?: string; sort?: string; }

const json = (value: unknown): Record<string, unknown> => isRecord(value) ? value : {};
const integer = (value: unknown, name: string, minimum = 0): number => { if (!Number.isSafeInteger(value) || (value as number) < minimum) throw new ApiError(400, 'INVALID_' + name.toUpperCase(), name + ' must be a non-negative integer'); return value as number; };
const queryString = (value: unknown): string | undefined => typeof value === 'string' && value.length > 0 ? value : undefined;
const EQUIPMENT_SPECS: Record<string, EquipmentSpec> = {
  oak_crook: { slot: 'weapon', rarity: 'common' }, golden_shears: { slot: 'weapon', rarity: 'rare' },
  copper_can: { slot: 'weapon', rarity: 'uncommon' }, spirit_can: { slot: 'weapon', rarity: 'epic' },
  iron_sword: { slot: 'weapon', rarity: 'uncommon' }, pirate_cutlass: { slot: 'weapon', rarity: 'epic' },
  straw_hat: { slot: 'hat', rarity: 'common' }, captain_hat: { slot: 'hat', rarity: 'rare' },
  oak_shield: { slot: 'accessory', rarity: 'uncommon' }, clover_charm: { slot: 'accessory', rarity: 'rare' },
};

function canonicalEquipmentBag(save: Record<string, unknown>): Record<string, unknown>[] {
  const items = readEquipmentBag(save); const seen = new Set<string>();
  return items.map((item) => {
    if (typeof item.uid !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(item.uid)) throw new ApiError(400, 'INVALID_EQUIPMENT', 'equipment uid is invalid');
    if (seen.has(item.uid)) throw new ApiError(400, 'DUPLICATE_EQUIPMENT_UID', 'equipment uids must be unique within a save');
    seen.add(item.uid);
    const templateId = typeof item.templateId === 'string' ? item.templateId : ''; const spec = EQUIPMENT_SPECS[templateId];
    if (!spec || MARKET_ITEMS[templateId]?.category !== 'equipment') throw new ApiError(400, 'INVALID_EQUIPMENT', 'equipment template is not supported');
    const equippedByWorkerId = item.equippedByWorkerId === null || typeof item.equippedByWorkerId === 'string' ? item.equippedByWorkerId : null;
    return { uid: item.uid, templateId, slot: spec.slot, rarity: spec.rarity, equippedByWorkerId };
  });
}

function freshMeadow(): Record<string, unknown> {
  return { id: 'island_meadow', unlocked: true, tier: 1, gridSize: 8, structures: {}, enclosedCells: [], orchardPlots: {}, manureDrops: [], damagedCells: {}, memorials: [], securityRating: 0 };
}

function canonicalizeOnlineSave(save: Record<string, unknown>): Record<string, unknown> {
  const state = gameState(save);
  const inventory = readInventory(save);
  const premiums = Object.fromEntries(Object.entries(record(state.bondPremiumInventory)).map(([id,value])=>[id, Math.min((inventory[id] ?? 0)*.25, typeof value==='number'&&Number.isFinite(value)?Math.max(0,value):0)]));
  const islands = record(state.islands);
  return replaceGameState(save, {
    ...state,
    bondPremiumInventory: premiums,
    islands: { ...islands, island_meadow: isRecord(islands.island_meadow) ? islands.island_meadow : freshMeadow() },
    equipmentBag: canonicalEquipmentBag(save),
  });
}

function canonicalEquipmentPayload(itemId: string, payload: Record<string, unknown> | null, existing: Record<string, unknown>[]): Record<string, unknown> {
  const spec = EQUIPMENT_SPECS[itemId];
  if (!spec) throw new ApiError(500, 'INVALID_EQUIPMENT', 'market equipment template is not supported');
  const uid = payload && typeof payload.uid === 'string' ? payload.uid : randomUUID();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(uid) || existing.some((item) => item.uid === uid)) throw new ApiError(409, 'DUPLICATE_EQUIPMENT_UID', 'equipment uid is already present in the receiving inventory');
  return { uid, templateId: itemId, slot: spec.slot, rarity: spec.rarity, equippedByWorkerId: null };
}

export function islandState(player: PlayerRow, now: number): ServerIslandState {
  const age = Math.max(0, (player.island_fallen_at ?? now) - player.island_founded_at); const current = Math.floor(age / 1000); const stage = pirateStageAt(age);
  return { mode: 'online', islandFoundedAt: player.island_founded_at, currentSurvivalSeconds: current, bestSurvivalSeconds: Math.max(player.best_survival_seconds, current), fallsCount: player.island_falls_count, pirateStage: stage, serverNow: now };
}

function rowToListing(row: ListingRow): MarketListing {
  const payload = row.item_payload === null ? null : parseJsonObject(row.item_payload, 'equipment');
  return { id: row.id, sellerId: row.seller_id, sellerNickname: row.seller_nickname, category: row.category as MarketListing['category'], itemId: row.item_id, itemPayload: payload, quantity: row.quantity, unitPrice: row.unit_price, totalPrice: safeAmount(row.quantity * row.unit_price), status: row.status, createdAt: row.created_at, expiresAt: row.expires_at };
}

function safeAmount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new ApiError(409, 'AMOUNT_OUT_OF_RANGE', 'amount exceeds the safe integer range');
  return value;
}

async function playerSave(db: DbExecutor, playerId: string, lock = false): Promise<SaveRow> {
  const row = (await db.query<SaveRow>("SELECT * FROM player_saves WHERE player_id = $1 AND mode = 'online'" + (lock ? ' FOR UPDATE' : ''), [playerId])).rows[0];
  if (!row) throw new ApiError(500, 'SAVE_MISSING', 'online save is missing');
  return row;
}

async function player(db: DbExecutor, playerId: string, lock = false): Promise<PlayerRow> {
  const row = (await db.query<PlayerRow>('SELECT * FROM players WHERE id = $1' + (lock ? ' FOR UPDATE' : ''), [playerId])).rows[0];
  if (!row) throw new ApiError(401, 'AUTH_REQUIRED', 'player account no longer exists');
  return row;
}

async function saveResponse(db: DbExecutor, playerId: string, now: number): Promise<SaveResponse> {
  // A single statement prevents mixing revisions across two READ COMMITTED snapshots.
  const result = await db.query<PlayerRow & { online_save: SaveRow | null }>("SELECT p.*, to_jsonb(s) AS online_save FROM players p LEFT JOIN player_saves s ON s.player_id = p.id AND s.mode = 'online' WHERE p.id = $1", [playerId]);
  const account = result.rows[0];
  if (!account) throw new ApiError(401, 'AUTH_REQUIRED', 'player account no longer exists');
  const save = account.online_save;
  if (!save) throw new ApiError(500, 'SAVE_MISSING', 'online save is missing');
  return { mode: 'online', revision: save.revision, saveVersion: save.save_version, save: parseJsonObject(save.save_blob, 'save'), server: islandState(account, now) };
}

async function updateSaveRow(db: DbExecutor, playerRow: PlayerRow, saveRow: SaveRow, save: Record<string, unknown>, now: number): Promise<void> {
  const canonicalInput = canonicalizeOnlineSave(save);
  const state = gameState(canonicalInput); const inventory = readInventory(canonicalInput); const metrics = islandMetrics(canonicalInput); const xp = Number.isSafeInteger(state.xp) && (state.xp as number) >= 0 ? state.xp as number : playerRow.xp;
  const coins = Number.isSafeInteger(state.coins) && (state.coins as number) >= 0 ? state.coins as number : playerRow.coins;
  const totalEarned = playerRow.total_earned;
  const survival = islandState(playerRow, now);
  const canonical = canonicalSave(canonicalInput, { coins, totalEarned, level: derivedLevel(xp), xp, inventory, ...survival });
  await db.query('UPDATE players SET coins = $1, total_earned = $2, level = $3, xp = $4, islands_owned = $5, max_island_tier = $6, pirates_defeated = $7, updated_at = $8 WHERE id = $9', [coins, totalEarned, derivedLevel(xp), xp, metrics.islandsOwned, metrics.maxTier, playerRow.pirates_defeated, now, playerRow.id]);
  safeAmount(saveRow.revision + 1);
  await db.query("UPDATE player_saves SET save_blob = $1::jsonb, save_version = $2, revision = revision + 1, last_sync_at = $3 WHERE player_id = $4 AND mode = 'online'", [JSON.stringify(canonical), saveRow.save_version, now, playerRow.id]);
}

function saveAttachment(save: Record<string, unknown>, itemId: string, quantity: number, equipmentUid?: string): Record<string, unknown> {
  const inventory = readInventory(save); const bag = readEquipmentBag(save);
  if (MARKET_ITEMS[itemId]?.category === 'equipment') {
    const nextBag = bag.slice(); for (let count = 0; count < quantity; count += 1) { const index = nextBag.findIndex((item) => equipmentUid ? item.uid === equipmentUid : item.templateId === itemId); if (index < 0) throw new ApiError(409, 'ITEM_UNAVAILABLE', 'equipment is no longer in the online inventory'); nextBag.splice(index, 1); }
    return withEquipmentBag(save, nextBag);
  }
  if ((inventory[itemId] ?? 0) < quantity) throw new ApiError(409, 'ITEM_UNAVAILABLE', 'insufficient online inventory for ' + itemId);
  inventory[itemId] -= quantity; if (inventory[itemId] === 0) delete inventory[itemId]; return withInventory(save, inventory);
}

function receiveAttachment(save: Record<string, unknown>, itemId: string, quantity: number, itemPayload: Record<string, unknown> | null): Record<string, unknown> {
  if (MARKET_ITEMS[itemId]?.category === 'equipment') {
    const bag = readEquipmentBag(save); const entries = Array.from({ length: quantity }, () => canonicalEquipmentPayload(itemId, itemPayload, bag)); return withEquipmentBag(save, bag.concat(entries));
  }
  const inventory = readInventory(save); inventory[itemId] = safeAmount((inventory[itemId] ?? 0) + quantity); return withInventory(save, inventory);
}
export async function expireListings(db: DbExecutor, now: number): Promise<Array<{ playerId: string; mailId: string }>> {
  // Call inside transaction(): SKIP LOCKED only protects rows until commit.
  const rows = (await db.query<ListingRow>("SELECT * FROM market_listings WHERE status = 'active' AND expires_at <= $1 ORDER BY expires_at, id LIMIT 500 FOR UPDATE SKIP LOCKED", [now])).rows;
  const notifications: Array<{ playerId: string; mailId: string }> = [];
  for (const row of rows) {
    const changed = await db.query("UPDATE market_listings SET status = 'expired' WHERE id = $1 AND status = 'active'", [row.id]);
    if (changed.rowCount !== 1) continue;
    const mailId = randomUUID();
    const attachments = [{ category: row.category, itemId: row.item_id, quantity: row.quantity, itemPayload: row.item_payload === null ? null : parseJsonObject(row.item_payload, 'equipment') }];
    await db.query("INSERT INTO player_mail (id, player_id, kind, title, coins, items_json, claimed, created_at) VALUES ($1, $2, 'listing_expired', $3, 0, $4::jsonb, FALSE, $5)", [mailId, row.seller_id, '挂单已过期：' + row.item_id, JSON.stringify(attachments), now]);
    notifications.push({ playerId: row.seller_id, mailId });
  }
  return notifications;
}

export function createApp(options: AppOptions = {}): FastifyInstance {
  const production = process.env.NODE_ENV === 'production';
  const now = options.now ?? Date.now;
  const secret = options.jwtSecret ?? process.env.JWT_SECRET ?? (production ? '' : 'create-world-local-development-secret-change-me');
  if (production && (secret.trim().length < 32 || /change[_-]?me|create-world-local-development/i.test(secret))) {
    throw new Error('Production JWT_SECRET must contain at least 32 characters and must not be a placeholder');
  }
  const origins = options.corsOrigins ?? (process.env.CORS_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
  for (const origin of origins) {
    try { const url = new URL(origin); if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) throw new Error(); }
    catch { throw new Error('CORS_ORIGINS must contain exact HTTP or HTTPS origins'); }
  }
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!options.pool && !databaseUrl?.trim()) throw new Error('DATABASE_URL or an injected PostgreSQL pool is required');
  const db = options.pool ?? createDatabasePool(databaseUrl!);
  const ownsPool = !options.pool;
  const app = Fastify({
    logger: production ? { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password'] } : false,
    bodyLimit: 2 * 1024 * 1024, trustProxy: true,
    // Do not log one-use WS tickets from raw request URLs.
    logController: new LogController({ disableRequestLogging: true }),
  });
  const sockets = new Set<{ socket: SocketLike; playerId: string }>();
  const wsTickets = new Map<string, { playerId: string; expiresAt: number }>();
  const wsOwners = new WeakMap<object, string>();
  let closing = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let sweep: Promise<void> | undefined;
  const broadcast = (event: OnlineRealtimeEvent, recipientId?: string): void => {
    if (closing) return;
    const payload = JSON.stringify(event);
    for (const connection of sockets) {
      if (recipientId && connection.playerId !== recipientId) continue;
      try { connection.socket.send(payload); } catch { sockets.delete(connection); }
    }
  };
  const social = createSocialModule({ app, db, now, sockets, broadcast });
  const cleanupTickets = (): void => { for (const [ticket, entry] of wsTickets) if (entry.expiresAt <= now()) wsTickets.delete(ticket); };
  const expire = async (timestamp: number): Promise<void> => {
    const notifications = await transaction(db, (client) => expireListings(client, timestamp));
    for (const entry of notifications) broadcast({ type: 'mail_arrived', ...entry }, entry.playerId);
  };
  const poolError = (): void => { app.log.error('PostgreSQL idle connection failed'); };
  db.on('error', poolError);
  let poolClosed = false;
  const closeOwnedPool = async (): Promise<void> => {
    if (ownsPool && !poolClosed) { poolClosed = true; await db.end(); }
  };

  app.register(cors, { origin: origins });
  app.register(jwt, { secret, sign: { expiresIn: '7d' } });
  if (options.enableRateLimit !== false) app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
  app.register(websocket, {
    options: { maxPayload: 64 * 1024 },
    preClose: async function (this: FastifyInstance) {
      const clients = [...this.websocketServer.clients];
      await Promise.all(clients.map((socket) => new Promise<void>((resolve) => {
        if (socket.readyState === 3) { resolve(); return; }
        const timeout = setTimeout(() => { socket.terminate(); resolve(); }, 1000);
        timeout.unref();
        socket.once('close', () => { clearTimeout(timeout); resolve(); });
        socket.close(1001, 'Server shutting down');
      })));
      await new Promise<void>((resolve) => this.websocketServer.close(() => resolve()));
    },
  });
  app.addHook('onReady', async () => {
    try { await ensureSchema(db); await expire(now()); }
    catch (error) { await closeOwnedPool(); db.off('error', poolError); throw error; }
    timer = setInterval(() => {
      cleanupTickets();
      social.pruneRateLimits(now());
      if (closing || sweep) return;
      sweep = expire(now()).catch(() => { app.log.error('Background market expiration failed'); }).finally(() => { sweep = undefined; });
    }, 5 * 60_000);
    timer.unref();
  });
  app.addHook('preClose', async () => {
    closing = true;
    if (timer) clearInterval(timer);
    wsTickets.clear();
    if (sweep) await sweep;
  });
  app.addHook('onClose', async () => {
    try { await closeOwnedPool(); }
    finally { db.off('error', poolError); sockets.clear(); }
  });
  app.setErrorHandler(async (error, request, reply) => {
    if (error instanceof ApiError) {
      if (error.code === 'SAVE_REJECTED') {
        try { await db.query('INSERT INTO save_audit (player_id, code, details, created_at) VALUES ($1, $2, $3::jsonb, $4)', [(request.user as { sub?: string } | undefined)?.sub ?? null, error.code, JSON.stringify(error.details ?? {}), now()]); }
        catch { request.log.error('Save rejection audit could not be written'); }
      }
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    const detail = error as { statusCode?: number; code?: string };
    if (detail.statusCode && detail.statusCode >= 400 && detail.statusCode < 500) {
      const code = detail.statusCode === 429 ? 'RATE_LIMITED' : detail.statusCode === 401 ? 'AUTH_REQUIRED' : detail.statusCode === 413 ? 'SAVE_TOO_LARGE' : 'INVALID_REQUEST';
      return reply.code(detail.statusCode).send({ error: { code, message: detail.statusCode === 401 ? 'valid bearer token required' : (error as Error).message } });
    }
    request.log.error({ code: detail.code }, 'Request failed');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'internal server error' } });
  });
  const auth = async (request: FastifyRequest): Promise<string> => {
    await request.jwtVerify();
    const subject = (request.user as { sub?: unknown }).sub;
    if (typeof subject !== 'string') throw new ApiError(401, 'AUTH_REQUIRED', 'valid bearer token required');
    return subject;
  };
  const authRoute = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } };

  // Register routes once websocket and rate-limit hooks have been installed.
  app.after(() => {
    app.get('/health', { config: { rateLimit: false } }, async () => ({ ok: true, service: 'create-world-online', now: now() }));
    app.get('/ready', { config: { rateLimit: false } }, async (_request, reply) => {
      if (closing) return reply.code(503).send({ ok: false, db: 'down' });
      try { await db.query('SELECT 1'); return { ok: true, db: 'up' }; }
      catch { return reply.code(503).send({ ok: false, db: 'down' }); }
    });
    app.post('/api/ws-ticket', async (request) => {
      const playerId = await auth(request);
      cleanupTickets();
      const ticket = randomUUID() + randomUUID();
      wsTickets.set(ticket, { playerId, expiresAt: now() + 30_000 });
      return { ticket, expiresIn: 30 };
    });
    app.get('/ws', { websocket: true, preHandler: async (request, reply) => {
      const origin = request.headers.origin;
      if (origin && !origins.includes(origin) && origin !== request.protocol + '://' + request.host) {
        return reply.code(403).send({ error: { code: 'ORIGIN_DENIED', message: 'websocket origin is not allowed' } });
      }
      const ticket = queryString((request.query as { ticket?: unknown }).ticket);
      const entry = ticket ? wsTickets.get(ticket) : undefined;
      if (ticket) wsTickets.delete(ticket);
      if (!entry || entry.expiresAt <= now()) return reply.code(401).send({ error: { code: 'WS_AUTH_REQUIRED', message: 'a fresh one-use websocket ticket is required' } });
      wsOwners.set(request, entry.playerId);
    } }, (socket, request) => {
      const playerId = wsOwners.get(request); const client = socket as unknown as SocketLike;
      if (!playerId || closing) { client.close(1001); return; }
      // Snapshot players already online before admitting this connection. It lets
      // concurrent first-connect presence broadcasts avoid echoing the snapshot.
      const existingConnections = [...sockets];
      const existingPlayers = new Set(existingConnections.map(existing => existing.playerId));
      const connection = { socket: client, playerId };
      const firstConnection = !existingPlayers.has(playerId);
      sockets.add(connection);
      const detach = () => {
        if (!sockets.delete(connection)) return;
        if (![...sockets].some(existing => existing.playerId === playerId)) void social.presence(playerId, false);
      };
      client.on('close', detach);
      client.on('error', detach);
      if (firstConnection) void (async () => {
        await social.presence(playerId, true, existingPlayers);
        for (const peerId of await social.friendIds(playerId)) {
          if (existingPlayers.has(peerId) && existingConnections.some(item => item.playerId === peerId && [...sockets].includes(item)))
            broadcast({ type: 'presence_update', playerId: peerId, online: true }, playerId);
        }
      })();
    });

    app.post('/api/auth/register', authRoute, async (request, reply) => {
      const input = normalizeCredentials(request.body);
      input.nickname = moderateText(input.nickname).slice(0, 24);
      if (!input.nickname.trim()) throw new ApiError(400, 'INVALID_NICKNAME', 'nickname must not be empty after moderation');
      const timestamp = now(); const id = randomUUID();
      const passwordHash = hashPassword(input.password);
      try {
        await transaction(db, async (client) => {
          await client.query('INSERT INTO players (id, username, password_hash, nickname, island_founded_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5, $5)', [id, input.username, passwordHash, input.nickname, timestamp]);
          await client.query("INSERT INTO player_saves (player_id, mode, save_blob, save_version, revision, last_sync_at) VALUES ($1, 'online', $2::jsonb, 1, 0, $3)", [id, JSON.stringify(createInitialSave()), timestamp]);
        });
      } catch (error) {
        if ((error as { code?: string }).code === '23505') throw new ApiError(409, 'USERNAME_TAKEN', 'username is already registered');
        throw error;
      }
      return reply.code(201).send({ token: app.jwt.sign({ sub: id, username: input.username }), tokenType: 'Bearer', expiresIn: 604800, player: { id, username: input.username, nickname: input.nickname, coins: 500 } });
    });
    app.post('/api/auth/login', authRoute, async (request) => {
      const input = normalizeLogin(request.body);
      const row = (await db.query<PlayerRow>('SELECT * FROM players WHERE LOWER(username) = LOWER($1)', [input.username])).rows[0];
      if (!row || !verifyPassword(input.password, row.password_hash)) throw new ApiError(401, 'INVALID_LOGIN', 'username or password is incorrect');
      return { token: app.jwt.sign({ sub: row.id, username: row.username }), tokenType: 'Bearer', expiresIn: 604800, player: { id: row.id, username: row.username, nickname: row.nickname, coins: row.coins } };
    });
    social.registerRoutes(auth);

    app.get('/api/save', async (request) => {
      const playerId = await auth(request);
      if (queryString((request.query as Query).mode) === 'offline') throw new ApiError(409, 'MODE_ISOLATED', 'offline saves never enter the online service');
      return saveResponse(db, playerId, now());
    });
    app.put('/api/save/sync', async (request) => {
      const playerId = await auth(request); const body = json(request.body);
      if (body.mode !== 'online') throw new ApiError(409, 'MODE_ISOLATED', 'only online saves can be synchronized here');
      const revision = integer(body.revision, 'revision'); const saveVersion = integer(body.saveVersion, 'saveVersion', 1);
      const incoming = canonicalizeOnlineSave(parseSave(body.save));
      return transaction(db, async (client) => {
        const account = await player(client, playerId, true); const existing = await playerSave(client, playerId, true);
        const timestamp = now();
        if (revision !== existing.revision) throw new ApiError(409, 'REVISION_CONFLICT', 'online save revision is stale', { currentRevision: existing.revision });
        safeAmount(existing.revision + 1);
        const previous = parseJsonObject(existing.save_blob, 'save'); const incomingState = gameState(incoming);
        const incomingCoins = integer(incomingState.coins ?? account.coins, 'coins');
        const elapsedSeconds = Math.min(1800, Math.max(0, (timestamp - existing.last_sync_at) / 1000));
        const maxIncrease = Math.ceil(theoreticalCoinRate(previous) * elapsedSeconds + liquidatedValue(previous, incoming) + 2500);
        const proposedTotal = integer(record(incomingState.stats).totalEarned ?? account.total_earned, 'totalEarned');
        if (incomingCoins - account.coins > maxIncrease || proposedTotal - account.total_earned > maxIncrease) throw new ApiError(422, 'SAVE_REJECTED', 'earnings exceed the server production allowance', { maxIncrease });
        const xp = integer(incomingState.xp ?? account.xp, 'xp');
        if (xp - account.xp > 2500 + elapsedSeconds * 100) throw new ApiError(422, 'SAVE_REJECTED', 'experience exceeds the server activity allowance');
        const stage = pirateStageAt(Math.max(0, timestamp - account.island_founded_at));
        const reportedFall = record(incomingState.survival).fallen === true;
        const fallenAt = account.island_fallen_at ?? (reportedFall && stage !== 'cozy' ? timestamp : null);
        const currentSurvival = Math.floor(Math.max(0, (fallenAt ?? timestamp) - account.island_founded_at) / 1000);
        const bestSurvival = Math.max(account.best_survival_seconds, currentSurvival);
        const maxPlausibleWins = Math.floor(Math.max(0, timestamp - account.created_at) / (4 * 60 * 1000)) + 1;
        const piratesDefeated = Math.max(account.pirates_defeated, Math.min(reportedPiratesDefeated(incoming), maxPlausibleWins));
        const state = { ...incomingState, playMode: 'online', coins: incomingCoins, stats: { ...record(incomingState.stats), piratesDefeated }, survival: { ...record(incomingState.survival), fallen: fallenAt !== null } };
        const normalized = canonicalSave({ state }, { coins: incomingCoins, totalEarned: Math.max(account.total_earned, proposedTotal), level: derivedLevel(xp), xp, inventory: readInventory(incoming), islandFoundedAt: account.island_founded_at, currentSurvivalSeconds: currentSurvival, bestSurvivalSeconds: bestSurvival, fallsCount: account.island_falls_count, pirateStage: stage });
        const metrics = islandMetrics(normalized);
        await client.query('UPDATE players SET coins = $1, total_earned = $2, level = $3, xp = $4, islands_owned = $5, max_island_tier = $6, pirates_defeated = $7, best_survival_seconds = $8, island_fallen_at = $9, updated_at = $10 WHERE id = $11', [incomingCoins, Math.max(account.total_earned, proposedTotal), derivedLevel(xp), xp, metrics.islandsOwned, metrics.maxTier, piratesDefeated, bestSurvival, fallenAt, timestamp, playerId]);
        await client.query("UPDATE player_saves SET save_blob = $1::jsonb, save_version = $2, revision = revision + 1, last_sync_at = $3 WHERE player_id = $4 AND mode = 'online'", [JSON.stringify(normalized), saveVersion, timestamp, playerId]);
        return saveResponse(client, playerId, timestamp);
      });
    });
    app.post('/api/island/rebuild', async (request) => {
      const playerId = await auth(request);
      return transaction(db, async (client) => {
        const account = await player(client, playerId, true); const save = await playerSave(client, playerId, true); const timestamp = now();
        const raw = parseJsonObject(save.save_blob, 'save'); const old = gameState(raw);
        if (!record(old.survival).fallen || account.island_fallen_at === null || pirateStageAt(timestamp - account.island_founded_at) === 'cozy') throw new ApiError(409, 'ISLAND_NOT_FALLEN', 'only a fallen island may be rebuilt');
        safeAmount(account.island_falls_count + 1); safeAmount(save.revision + 1);
        const current = Math.floor(Math.max(0, account.island_fallen_at - account.island_founded_at) / 1000);
        const rebuilt = rebuildWorld(old as Partial<GameState>, timestamp);
        const blob = { state: { ...old, ...rebuilt } };
        await client.query('UPDATE players SET coins = 500, islands_owned = 1, max_island_tier = 1, best_survival_seconds = GREATEST(best_survival_seconds, $1), island_falls_count = island_falls_count + 1, island_fallen_at = NULL, island_founded_at = $2, updated_at = $2 WHERE id = $3', [current, timestamp, playerId]);
        const refreshed = await player(client, playerId);
        const canonical = canonicalSave(blob, { coins: 500, totalEarned: refreshed.total_earned, level: refreshed.level, xp: refreshed.xp, inventory: {}, ...islandState(refreshed, timestamp) });
        await client.query("UPDATE player_saves SET save_blob = $1::jsonb, revision = revision + 1, last_sync_at = $2 WHERE player_id = $3 AND mode = 'online'", [JSON.stringify(canonical), timestamp, playerId]);
        return saveResponse(client, playerId, timestamp);
      });
    });
    for (const kind of ['coins', 'level', 'survival'] as const) {
      app.get('/api/leaderboard/' + kind, async (request) => readLeaderboard(db, await auth(request), kind, request.query as Query, now()));
    }
    app.get('/api/market/listings', async (request) => {
      await auth(request); const query = request.query as Query; const timestamp = now();
      await expire(timestamp);
      const where = ["status = 'active'", 'expires_at > $1']; const params: Array<string | number> = [timestamp];
      if (queryString(query.category)) { params.push(query.category!); where.push('category = $' + params.length); }
      if (queryString(query.itemId)) { params.push(query.itemId!); where.push('item_id = $' + params.length); }
      const order = query.sort === 'created_desc' ? 'created_at DESC, id ASC' : 'unit_price ASC, created_at ASC, id ASC';
      const rows = (await db.query<ListingRow>('SELECT * FROM market_listings WHERE ' + where.join(' AND ') + ' ORDER BY ' + order, params)).rows;
      return { listings: rows.map(rowToListing) };
    });
    app.post('/api/market/listings', async (request, reply) => {
      const playerId = await auth(request); const body = json(request.body); const category = body.category; const itemId = body.itemId;
      if ((category !== 'produce' && category !== 'fruit' && category !== 'golden' && category !== 'equipment') || typeof itemId !== 'string' || !MARKET_ITEMS[itemId] || MARKET_ITEMS[itemId].category !== category) throw new ApiError(400, 'INVALID_ITEM', 'category and itemId do not match a supported market item');
      const quantity = integer(body.quantity, 'quantity', 1);
      if (quantity > MAX_LISTING_QUANTITY || category === 'equipment' && quantity !== 1) throw new ApiError(400, 'INVALID_QUANTITY', 'equipment listings must contain exactly one instance');
      const unitPrice = integer(body.unitPrice, 'unitPrice', 1); const base = MARKET_ITEMS[itemId].basePrice;
      const minPrice = Math.ceil(base * 0.8); const maxPrice = Math.floor(base * 3.5);
      if (unitPrice < minPrice || unitPrice > maxPrice) throw new ApiError(422, 'PRICE_OUT_OF_RANGE', 'unit price must stay within the NPC price rail', { minPrice, maxPrice, basePrice: base });
      safeAmount(quantity * unitPrice);
      const result = await transaction(db, async (client) => {
        const account = await player(client, playerId, true); const saveRow = await playerSave(client, playerId, true); const timestamp = now();
        const save = parseJsonObject(saveRow.save_blob, 'save'); let payload: Record<string, unknown> | null = null;
        if (category === 'equipment') {
          const requestedUid = isRecord(body.itemPayload) && typeof body.itemPayload.uid === 'string' ? body.itemPayload.uid : null;
          const owned = readEquipmentBag(save).find((item) => item.templateId === itemId && (!requestedUid || item.uid === requestedUid));
          if (!owned || owned.equippedByWorkerId) throw new ApiError(409, 'ITEM_UNAVAILABLE', 'unequip the owned equipment before listing it');
          payload = { ...owned };
        }
        const nextSave = saveAttachment(save, itemId, quantity, category === 'equipment' && payload?.uid ? String(payload.uid) : undefined);
        await updateSaveRow(client, account, saveRow, nextSave, timestamp);
        const listingId = randomUUID();
        const created = await client.query<ListingRow>("INSERT INTO market_listings (id, seller_id, seller_nickname, category, item_id, item_payload, quantity, unit_price, status, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 'active', $9, $10) RETURNING *", [listingId, playerId, account.nickname, category, itemId, payload ? JSON.stringify(payload) : null, quantity, unitPrice, timestamp, safeAmount(timestamp + LISTING_TTL_MS)]);
        return rowToListing(created.rows[0]);
      });
      broadcast({ type: 'listing_created', listingId: result.id, playerId, category, itemId, quantity });
      return reply.code(201).send({ listing: result });
    });
    app.delete('/api/market/listings/:id', async (request) => {
      const playerId = await auth(request); const listingId = (request.params as { id?: string }).id;
      if (!listingId) throw new ApiError(400, 'INVALID_LISTING', 'listing id is required');
      const result = await transaction(db, async (client) => {
        const listing = (await client.query<ListingRow>('SELECT * FROM market_listings WHERE id = $1 FOR UPDATE', [listingId])).rows[0];
        if (!listing || listing.seller_id !== playerId) throw new ApiError(404, 'LISTING_NOT_FOUND', 'listing not found');
        if (listing.status !== 'active') throw new ApiError(409, 'LISTING_CLOSED', 'listing is already closed');
        await client.query("UPDATE market_listings SET status = 'cancelled' WHERE id = $1 AND status = 'active'", [listingId]);
        const account = await player(client, playerId, true); const saveRow = await playerSave(client, playerId, true); const timestamp = now();
        const save = parseJsonObject(saveRow.save_blob, 'save');
        const restored = receiveAttachment(save, listing.item_id, listing.quantity, listing.item_payload === null ? null : parseJsonObject(listing.item_payload, 'equipment'));
        await updateSaveRow(client, account, saveRow, restored, timestamp);
        return rowToListing({ ...listing, status: 'cancelled' });
      });
      return { listing: result };
    });
    app.post('/api/market/listings/:id/buy', async (request) => {
      const playerId = await auth(request); const listingId = (request.params as { id?: string }).id;
      if (!listingId) throw new ApiError(400, 'INVALID_LISTING', 'listing id is required');
      const result = await transaction(db, async (client) => {
        const listing = (await client.query<ListingRow>('SELECT * FROM market_listings WHERE id = $1 FOR UPDATE', [listingId])).rows[0];
        const timestamp = now();
        if (!listing || listing.status !== 'active' || listing.expires_at <= timestamp) throw new ApiError(409, 'LISTING_UNAVAILABLE', 'listing is no longer available');
        if (listing.seller_id === playerId) throw new ApiError(400, 'SELF_PURCHASE', 'seller cannot buy their own listing');
        // Lock both accounts in a stable order. FK checks acquire KEY SHARE on the
        // seller when inserting payout mail; reciprocal purchases must not deadlock.
        const accounts = (await client.query<PlayerRow>('SELECT * FROM players WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [[listing.seller_id, playerId]])).rows;
        const seller = accounts.find((account) => account.id === listing.seller_id);
        const buyer = accounts.find((account) => account.id === playerId);
        if (!seller || !buyer) throw new ApiError(401, 'AUTH_REQUIRED', 'player account no longer exists');
        const saveRow = await playerSave(client, playerId, true);
        const gross = safeAmount(listing.quantity * listing.unit_price);
        const tax = Number(BigInt(gross) * BigInt(seller.level >= 7 ? 3 : 5) / 100n); const net = gross - tax;
        const debited = await client.query('UPDATE players SET coins = coins - $1, updated_at = $2 WHERE id = $3 AND coins >= $1', [gross, timestamp, playerId]);
        if (debited.rowCount !== 1) throw new ApiError(409, 'INSUFFICIENT_COINS', 'buyer does not have enough coins');
        const updated = await client.query("UPDATE market_listings SET status = 'sold' WHERE id = $1 AND status = 'active' AND expires_at > $2", [listingId, now()]);
        if (updated.rowCount !== 1) throw new ApiError(409, 'LISTING_UNAVAILABLE', 'listing was already purchased or expired');
        const afterBuyer = { ...buyer, coins: buyer.coins - gross };
        const rawBuyerSave = parseJsonObject(saveRow.save_blob, 'save');
        const buyerSave = receiveAttachment(replaceGameState(rawBuyerSave, { ...gameState(rawBuyerSave), coins: afterBuyer.coins }), listing.item_id, listing.quantity, listing.item_payload === null ? null : parseJsonObject(listing.item_payload, 'equipment'));
        await updateSaveRow(client, afterBuyer, saveRow, buyerSave, timestamp);
        const mailId = randomUUID();
        await client.query("INSERT INTO player_mail (id, player_id, kind, title, coins, items_json, claimed, created_at) VALUES ($1, $2, 'sale_payout', $3, $4, '[]'::jsonb, FALSE, $5)", [mailId, listing.seller_id, '市场售出：' + listing.item_id, net, timestamp]);
        await client.query('INSERT INTO market_transactions (id, listing_id, buyer_id, seller_id, gross, tax, net, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [randomUUID(), listingId, playerId, listing.seller_id, gross, tax, net, timestamp]);
        return { listingId, buyerId: playerId, sellerId: listing.seller_id, gross, tax, net, mailId, itemId: listing.item_id, quantity: listing.quantity, category: listing.category };
      });
      broadcast({ type: 'listing_sold', listingId: result.listingId, playerId: result.buyerId, category: result.category as MarketEvent['category'], itemId: result.itemId, quantity: result.quantity, gross: result.gross, tax: result.tax, net: result.net });
      broadcast({ type: 'mail_arrived', playerId: result.sellerId, mailId: result.mailId, gross: result.gross, tax: result.tax, net: result.net }, result.sellerId);
      return result;
    });
    app.get('/api/mail', async (request) => {
      const playerId = await auth(request); await expire(now());
      const rows = (await db.query<MailRow>('SELECT * FROM player_mail WHERE player_id = $1 ORDER BY claimed ASC, created_at DESC, id ASC', [playerId])).rows;
      return { mail: rows.map((row) => ({ id: row.id, kind: row.kind, title: row.title, coins: row.coins, items: mailAttachments(row), claimed: row.claimed, createdAt: row.created_at })) };
    });
    app.post('/api/mail/:id/claim', async (request) => {
      const playerId = await auth(request); const mailId = (request.params as { id?: string }).id;
      if (!mailId) throw new ApiError(400, 'INVALID_MAIL', 'mail id is required');
      return transaction(db, async (client) => {
        const mail = (await client.query<MailRow>('UPDATE player_mail SET claimed = TRUE WHERE id = $1 AND player_id = $2 AND claimed = FALSE RETURNING *', [mailId, playerId])).rows[0];
        if (!mail) {
          const exists = await client.query('SELECT 1 FROM player_mail WHERE id = $1 AND player_id = $2', [mailId, playerId]);
          if (!exists.rowCount) throw new ApiError(404, 'MAIL_NOT_FOUND', 'mail not found');
          throw new ApiError(409, 'MAIL_CLAIMED', 'mail has already been claimed');
        }
        const account = await player(client, playerId, true); const saveRow = await playerSave(client, playerId, true); const timestamp = now();
        let save = parseJsonObject(saveRow.save_blob, 'save'); const attachments = mailAttachments(mail);
        for (const attachment of attachments) save = receiveAttachment(save, attachment.itemId, attachment.quantity, attachment.itemPayload ?? null);
        const coins = safeAmount(account.coins + mail.coins); const total = safeAmount(account.total_earned + mail.coins);
        const after = { ...account, coins, total_earned: total };
        save = replaceGameState(save, { ...gameState(save), coins });
        await updateSaveRow(client, after, saveRow, save, timestamp);
        return { id: mailId, claimed: true, coins: mail.coins, items: attachments };
      });
    });
  });
  return app;
}

function mailAttachments(row: MailRow): MailAttachment[] {
  const value: unknown = typeof row.items_json === 'string' ? JSON.parse(row.items_json) : row.items_json;
  if (!Array.isArray(value) || value.some((item) => !isRecord(item) || typeof item.itemId !== 'string' || !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1)) throw new ApiError(500, 'CORRUPT_MAIL', 'mail attachments are invalid');
  return value as MailAttachment[];
}

export async function startServer(options: AppOptions = {}): Promise<{ app: FastifyInstance; address: string }> {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a valid TCP port');
  const app = createApp(options);
  try { const address = await app.listen({ host: '0.0.0.0', port }); return { app, address }; }
  catch (error) { await app.close().catch(() => undefined); throw error; }
}
