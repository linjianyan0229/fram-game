import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import pg, { type Pool, type PoolClient } from 'pg';
import type { JsonRecord } from './domain';

// Never silently round an int8: the public protocol uses JavaScript safe integers.
pg.types.setTypeParser(20, (value: string): number => {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('PostgreSQL BIGINT exceeds the safe integer range');
  return result;
});

export type DbExecutor = Pick<Pool, 'query'>;
export interface PlayerRow {
  id: string; username: string; password_hash: string; nickname: string; avatar_id: string;
  coins: number; total_earned: number; level: number; xp: number; islands_owned: number;
  max_island_tier: number; pirates_defeated: number; island_founded_at: number;
  best_survival_seconds: number; island_fallen_at: number | null; island_falls_count: number; created_at: number; updated_at: number;
}
export interface SaveRow {
  player_id: string; mode: 'online'; save_blob: JsonRecord | string; save_version: number; revision: number;
  last_sync_at: number; coin_credit: number; item_credit_json: JsonRecord | string;
}
export interface ListingRow {
  id: string; seller_id: string; seller_nickname: string; category: string; item_id: string;
  item_payload: JsonRecord | string | null; quantity: number; unit_price: number;
  status: 'active' | 'sold' | 'cancelled' | 'expired'; created_at: number; expires_at: number;
}
export interface MailAttachment { itemId: string; quantity: number; itemPayload?: JsonRecord | null; category?: string; }
export interface MailRow {
  id: string; player_id: string; kind: string; title: string; coins: number;
  items_json: MailAttachment[] | string; claimed: boolean; created_at: number;
}

export function createDatabasePool(connectionString: string): Pool {
  try {
    const url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error();
  } catch { throw new Error('DATABASE_URL must be a PostgreSQL connection URL'); }
  const max = Number(process.env.PG_POOL_MAX ?? 20);
  if (!Number.isSafeInteger(max) || max < 1) throw new Error('PG_POOL_MAX must be a positive integer');
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, statement_timeout: 15_000 });
  // A socket can deliver a final idle error after end() resolves. Keep a baseline
  // listener for the pool lifetime; createApp adds its own sanitized logging.
  pool.on('error', () => undefined);
  return pool;
}

export async function transaction<T>(pool: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}

async function migrationsDirectory(): Promise<string> {
  // Source execution and the bundled dist-server/main.mjs both work outside cwd.
  const candidates = [fileURLToPath(new URL('../migrations/', import.meta.url)), fileURLToPath(new URL('../server/migrations/', import.meta.url)), resolve('server/migrations')];
  for (const directory of candidates) {
    try { if ((await readdir(directory)).some((name) => /^\d+.*\.sql$/.test(name))) return directory; } catch { /* try next installation layout */ }
  }
  throw new Error('PostgreSQL schema migration files are missing');
}

export async function ensureSchema(pool: Pool): Promise<void> {
  // Wait for the managed database before running migrations. Never retry SQL errors.
  for (let attempt = 0; ; attempt++) {
    try { await pool.query('SELECT 1'); break; }
    catch (error) {
      if (attempt >= 3 || !['ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', '57P03', 'ECONNRESET'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await delay(500 * 2 ** attempt);
    }
  }
  const directory = await migrationsDirectory();
  // Apply every numbered migration in order, including 002_social_and_chat.sql; callers need no per-file registration.
  const files = (await readdir(directory)).filter((name) => /^\d+.*\.sql$/.test(name)).sort();
  await transaction(pool, async (client) => {
    // Transaction-scoped lock also releases on failed startup; concurrent instances serialize here.
    await client.query('SELECT pg_advisory_xact_lock(77202601)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)');
    for (const version of files) {
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
      if (applied.rowCount) continue;
      await client.query(await readFile(resolve(directory, version), 'utf8'));
      await client.query('INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)', [version, Date.now()]);
    }
  });
}

export function createInitialSave(coins = 500): Record<string, unknown> {
  return { coins, level: 1, xp: 0, islands: {}, animals: [], inventory: {}, equipmentBag: [], stats: { totalEarned: 0, piratesDefeated: 0 }, survival: { hearthHp: 200, hearthMaxHp: 200 } };
}

export async function insertPlayer(db: DbExecutor, id: string, username: string, passwordHash: string, nickname: string, timestamp: number) {
  await db.query('INSERT INTO players (id, username, password_hash, nickname, island_founded_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5, $5)', [id, username, passwordHash, nickname, timestamp]);
  await db.query("INSERT INTO player_saves (player_id, mode, save_blob, save_version, revision, last_sync_at) VALUES ($1, 'online', $2::jsonb, 1, 0, $3)", [id, JSON.stringify(createInitialSave()), timestamp]);
}
