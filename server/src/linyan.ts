import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { AuthResponse } from '../../shared/protocol';
import { insertPlayer, transaction, type DbExecutor } from './db';
import { ApiError, isRecord, type JsonRecord } from './domain';
import { moderateText } from './moderation';

const BASE = 'https://auth.sulmate.cn/api/v1/games/';
const SLUG = 'star-realm';
const CODE_TTL = 60_000;
const SESSION_SECONDS = 3600;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const unauthorized = () => new ApiError(401, 'GAME_PROVIDER_UNAUTHORIZED', 'Platform authentication failed');
const invalidTicket = () => new ApiError(400, 'GAME_TICKET_INVALID', 'Invalid or expired game ticket');
const unavailable = () => new ApiError(502, 'GAME_PLATFORM_UNAVAILABLE', 'Platform service unavailable');
const disabled = () => new ApiError(503, 'GAME_NOT_VERIFIED', 'Platform login is not configured');

export interface LinyanConfig {
  gameId: string;
  secret: string;
  providerKey?: string;
  mode: 'HMAC_SHA256' | 'BEARER_KEY';
}

export function readLinyanConfig(env = process.env): LinyanConfig | undefined {
  const gameId = env.LINYAN_GAME_ID?.trim();
  const secret = env.LINYAN_PLATFORM_SECRET;
  const providerKey = env.LINYAN_PROVIDER_KEY || undefined;
  const mode = env.LINYAN_AUTH_MODE || 'HMAC_SHA256';
  if (!gameId && !secret && !providerKey) return;
  if (!gameId || !secret || [gameId, secret, providerKey ?? 'optional'].some(value =>
    !/^[\x21-\x7e]+$/.test(value) || /[<>]|^CHANGE_ME/i.test(value)) ||
    (mode !== 'HMAC_SHA256' && mode !== 'BEARER_KEY')) throw new Error('Invalid LINYAN configuration');
  return { gameId, secret, providerKey, mode };
}

async function platformPost(config: LinyanConfig, path: 'provider/verify' | 'tickets/exchange' | 'players/ack',
  data: JsonRecord, send: typeof fetch): Promise<JsonRecord> {
  try {
    const response = await send(BASE + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'X-Linyan-Game-Id': config.gameId, 'X-Linyan-Platform-Secret': config.secret },
      body: JSON.stringify(data),
    });
    if (response.status === 400 && path === 'tickets/exchange') throw invalidTicket();
    if (response.status === 401 || response.status === 403) throw unauthorized();
    const result: unknown = await response.json();
    if (!isRecord(result)) throw unavailable();
    if (response.status === 409) {
      const code = isRecord(result.error) ? result.error.code : result.code;
      if (code === 'GAME_MAINTENANCE' || code === 'GAME_NOT_VERIFIED') throw new ApiError(409, code, 'Game unavailable');
    }
    if (response.status !== 200 || result.ok === false ||
        (result.platformGameId !== undefined && result.platformGameId !== config.gameId)) throw unavailable();
    return result;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw unavailable();
  }
}

export async function verifyLinyan(config = readLinyanConfig(), send = fetch) {
  if (!config) throw disabled();
  const result = await platformPost(config, 'provider/verify', { version: '1.0' }, send);
  if (result.ok !== true || result.platformGameId !== config.gameId || result.slug !== SLUG) throw unauthorized();
}

function parseBody(raw: unknown): JsonRecord {
  if (Buffer.isBuffer(raw)) {
    try {
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      if (isRecord(value)) return value;
    } catch { /* Do not include any payload in an error. */ }
  }
  throw new ApiError(400, 'INVALID_REQUEST', 'Invalid platform JSON');
}

function verifyPush(config: LinyanConfig, request: FastifyRequest, timestamp: number) {
  if (!config.providerKey) throw disabled();
  const headers = request.headers;
  const ts = headers['x-linyan-timestamp'];
  const nonce = headers['x-linyan-nonce'];
  if (headers['x-linyan-game-id'] !== config.gameId || !Buffer.isBuffer(request.body) ||
      typeof ts !== 'string' || !/^\d{1,12}$/.test(ts) || Math.abs(Math.floor(timestamp / 1000) - Number(ts)) > 300 ||
      typeof nonce !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(nonce)) throw unauthorized();
  const hmac = config.mode === 'HMAC_SHA256';
  const expected = hmac ? 'v1=' + createHmac('sha256', config.providerKey).update(ts + '.' + nonce + '.').update(request.body).digest('hex')
    : 'Bearer ' + config.providerKey;
  const given = headers[hmac ? 'x-linyan-signature' : 'authorization'];
  if (typeof given !== 'string' || Buffer.byteLength(given) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw unauthorized();
  const body = parseBody(request.body);
  if (body.gameId !== config.gameId || body.slug !== SLUG || body.timestamp !== Number(ts)) throw unauthorized();
  if (body.event !== 'HANDSHAKE' && body.event !== 'PLAYER_LAUNCH') throw new ApiError(400, 'INVALID_REQUEST', 'Unknown event');
  return { body, nonce, expiresAt: (Number(ts) + 301) * 1000 };
}

async function reserve(db: DbExecutor, game: string, kind: 'nonce' | 'ticket', value: string, expiresAt: number, now: number) {
  const result = await db.query(
    'INSERT INTO linyan_grants (game_id, kind, digest, expires_at) VALUES ($1, $2, $3, $4) ' +
    'ON CONFLICT (game_id, kind, digest) DO UPDATE SET expires_at = EXCLUDED.expires_at WHERE linyan_grants.expires_at <= $5',
    [game, kind, digest(value), expiresAt, now]);
  if (!result.rowCount) throw kind === 'ticket' ? invalidTicket() : unauthorized();
}

function playerOpenId(body: JsonRecord): string {
  if (typeof body.openId !== 'string' || !body.openId || body.openId.length > 256 || /[\s\p{Cc}\p{Cs}]/u.test(body.openId)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Invalid platform player');
  }
  return body.openId;
}

async function findOrCreate(db: DbExecutor, gameId: string, openId: string, profile: JsonRecord, timestamp: number) {
  const id = randomUUID();
  const inserted = await db.query('INSERT INTO linyan_players (game_id, open_id, player_id) VALUES ($1, $2, $3) ON CONFLICT (game_id, open_id) DO NOTHING', [gameId, openId, id]);
  if (!inserted.rowCount) {
    const existing = await db.query<{ player_id: string }>('SELECT player_id FROM linyan_players WHERE game_id = $1 AND open_id = $2', [gameId, openId]);
    return existing.rows[0].player_id;
  }
  const name = typeof profile.nickname === 'string' ? moderateText(profile.nickname).replace(/\p{Cs}/gu, '') : '';
  const nickname = Array.from(name).slice(0, 24).join('') || '海岛岛主';
  // No openId in public profile fields. The password verifier accepts only scrypt hashes.
  await insertPlayer(db, id, 'ly_' + randomBytes(9).toString('hex'), '!', nickname, timestamp);
  return id;
}

export function registerLinyan(app: FastifyInstance, db: Pool, now: () => number, config?: LinyanConfig, send = fetch) {
  app.register(async routes => {
    // Isolate raw-body parsing so unrelated game routes still receive parsed JSON.
    routes.removeAllContentTypeParsers();
    routes.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, raw, done) => done(null, raw));
    routes.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); });

    routes.post('/api/linyan/push', { bodyLimit: 32 * 1024 }, async request => {
      if (!config) throw disabled();
      const timestamp = now();
      const { body, nonce, expiresAt } = verifyPush(config, request, timestamp);
      return transaction(db, async client => {
        await reserve(client, config.gameId, 'nonce', nonce, expiresAt, timestamp);
        if (body.event === 'HANDSHAKE') return { ok: true };
        const playerId = await findOrCreate(client, config.gameId, playerOpenId(body), body, timestamp);
        const sessionToken = randomBytes(32).toString('base64url');
        await client.query("INSERT INTO linyan_grants (game_id, kind, digest, player_id, expires_at) VALUES ($1, 'session', $2, $3, $4)",
          [config.gameId, digest(sessionToken), playerId, now() + CODE_TTL]);
        return { ok: true, playerId, sessionToken };
      });
    });

    routes.post('/api/auth/linyan', { bodyLimit: 8192, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async request => {
      if (!config) throw disabled();
      const { ticket, gameId, source } = parseBody(request.body);
      if (typeof ticket !== 'string' || !ticket || ticket.length > 2048 || /[\s\p{Cc}\p{Cs}]/u.test(ticket) ||
          (gameId !== undefined && gameId !== config.gameId)) throw invalidTicket();
      let id: string;
      if (source === 'fragment') {
        if (!config.providerKey) throw disabled();
        const result = await db.query<{ player_id: string }>(
          "DELETE FROM linyan_grants WHERE game_id = $1 AND kind = 'session' AND digest = $2 AND expires_at > $3 RETURNING player_id",
          [config.gameId, digest(ticket), now()]);
        if (!result.rowCount) throw invalidTicket();
        id = result.rows[0].player_id;
      } else if (source === 'query' && gameId === config.gameId) {
        const timestamp = now();
        await reserve(db, gameId, 'ticket', ticket, timestamp + CODE_TTL, timestamp);
        const profile = await platformPost(config, 'tickets/exchange', { ticket }, send);
        const openId = playerOpenId(profile);
        id = await transaction(db, client => findOrCreate(client, gameId, openId, profile, now()));
        // Acknowledgement is optional. A network error must not strand a consumed ticket.
        void platformPost(config, 'players/ack', { openId, providerPlayerId: id }, send)
          .catch(() => app.log.warn('Platform player acknowledgement unavailable'));
      } else throw invalidTicket();

      const { rows } = await db.query<AuthResponse['player']>('SELECT id, username, nickname, coins FROM players WHERE id = $1', [id]);
      const player = rows[0];
      if (!player) throw invalidTicket();
      const token = app.jwt.sign({ sub: id, username: player.username }, { expiresIn: SESSION_SECONDS });
      return { token, tokenType: 'Bearer', expiresIn: SESSION_SECONDS, player } satisfies AuthResponse;
    });
  });
}
