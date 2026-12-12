import { resolve } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { ensureSchema } from '../server/src/db';

/**
 * One-time import: SQLITE_PATH=server/data/create-world.sqlite DATABASE_URL=...
 * npx tsx scripts/migrate-sqlite-to-pg.ts
 *
 * Stop writes to the target app while importing. The source is opened read-only
 * and held in one read transaction (including any committed WAL contents).
 * Target schema migrations run first; all imported rows and sequence recovery
 * commit in one PostgreSQL transaction. A malformed row rolls back that import.
 *
 * ON CONFLICT DO NOTHING preserves existing target rows, including newer saves,
 * balances, listing status and claimed mail. A skipped row must have the same
 * immutable identity/ownership. Conflicting usernames, listing transaction IDs
 * or audit IDs that refer to different records abort the entire import. Thus a
 * retry never overwrites online progress or silently remaps foreign keys.
 */
type SourceRow = Record<string, SQLOutputValue>;
type TableName = 'players' | 'player_saves' | 'market_listings' | 'player_mail' | 'market_transactions' | 'save_audit';
interface TableSpec {
  name: TableName;
  columns: readonly string[];
  key: readonly string[];
  identity: readonly string[];
  json?: readonly string[];
  defaults?: Record<string, SQLOutputValue>;
}
const tables: readonly TableSpec[] = [
  { name: 'players', columns: ['id', 'username', 'password_hash', 'nickname', 'avatar_id', 'coins', 'total_earned', 'level', 'xp', 'islands_owned', 'max_island_tier', 'pirates_defeated', 'island_founded_at', 'best_survival_seconds', 'island_fallen_at', 'island_falls_count', 'created_at', 'updated_at'], key: ['id'], identity: ['id'], defaults: { island_fallen_at: null } },
  { name: 'player_saves', columns: ['player_id', 'mode', 'save_blob', 'save_version', 'revision', 'last_sync_at', 'coin_credit', 'item_credit_json'], key: ['player_id', 'mode'], identity: ['player_id', 'mode'], json: ['save_blob', 'item_credit_json'], defaults: { coin_credit: 0, item_credit_json: '{}' } },
  { name: 'market_listings', columns: ['id', 'seller_id', 'seller_nickname', 'category', 'item_id', 'item_payload', 'quantity', 'unit_price', 'status', 'created_at', 'expires_at'], key: ['id'], identity: ['id', 'seller_id', 'category', 'item_id', 'item_payload', 'quantity', 'unit_price', 'created_at', 'expires_at'], json: ['item_payload'] },
  { name: 'player_mail', columns: ['id', 'player_id', 'kind', 'title', 'coins', 'items_json', 'claimed', 'created_at'], key: ['id'], identity: ['id', 'player_id', 'kind', 'coins', 'items_json', 'created_at'], json: ['items_json'] },
  { name: 'market_transactions', columns: ['id', 'listing_id', 'buyer_id', 'seller_id', 'gross', 'tax', 'net', 'created_at'], key: ['id'], identity: ['id', 'listing_id', 'buyer_id', 'seller_id', 'gross', 'tax', 'net', 'created_at'] },
  { name: 'save_audit', columns: ['id', 'player_id', 'code', 'details', 'created_at'], key: ['id'], identity: ['id', 'player_id', 'code', 'details', 'created_at'], json: ['details'] },
];
export interface ImportCounts { inserted: number; skipped: number; }
export type MigrationReport = Record<TableName, ImportCounts>;
export interface SqliteMigrationOptions { sqlitePath?: string; pool: Pool; }

const quoted = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`;

function valueFor(spec: TableSpec, row: SourceRow, column: string): string | number | boolean | null {
  const value = Object.hasOwn(row, column) ? row[column] : spec.defaults?.[column];
  if (value === undefined) throw new Error(`SQLite ${spec.name} is missing required column ${column}`);
  if (column === 'claimed') {
    if (value !== 0 && value !== 0n && value !== 1 && value !== 1n) throw new Error('SQLite player_mail.claimed must be 0 or 1');
    return value === 1 || value === 1n;
  }
  if (spec.json?.includes(column)) {
    if (value === null && column === 'item_payload') return null;
    if (typeof value !== 'string') throw new Error(`SQLite ${spec.name}.${column} must be JSON text`);
    try { JSON.parse(value); return value; } catch { throw new Error(`Invalid JSON in SQLite ${spec.name}.${column}`); }
  }
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) return value;
  throw new Error(`Unsupported value in SQLite ${spec.name}.${column}`);
}

async function importTable(client: PoolClient, source: DatabaseSync, spec: TableSpec): Promise<ImportCounts> {
  const counts: ImportCounts = { inserted: 0, skipped: 0 };
  // Old databases may predate audit logging; the five business tables are required.
  const exists = source.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(spec.name);
  if (!exists && spec.name === 'save_audit') return counts;
  if (!exists) throw new Error(`SQLite source is missing required table ${spec.name}`);
  const statement = source.prepare(`SELECT * FROM ${quoted(spec.name)} ORDER BY ${spec.key.map(quoted).join(', ')}`);
  statement.setReadBigInts(true);
  const placeholders = spec.columns.map((column, index) => `$${index + 1}${spec.json?.includes(column) ? '::jsonb' : ''}`);
  const insert = `INSERT INTO ${quoted(spec.name)} (${spec.columns.map(quoted).join(', ')}) VALUES (${placeholders.join(', ')}) ON CONFLICT DO NOTHING`;
  for (const row of statement.iterate()) {
    const values = spec.columns.map(column => valueFor(spec, row, column));
    const inserted = await client.query(insert, values);
    if (inserted.rowCount === 1) { counts.inserted++; continue; }
    // Verify identities with PostgreSQL equality (JSONB compares structurally).
    // Supply only used parameters, otherwise unreferenced $n have unknown types.
    const identityColumns = [...spec.identity, ...(spec.name === 'players' ? ['username'] : [])];
    const identityValues = identityColumns.map(column => valueFor(spec, row, column));
    const checks = identityColumns.map((column, index) => column === 'username'
      ? `LOWER(username) = LOWER($${index + 1})`
      : `${quoted(column)} IS NOT DISTINCT FROM $${index + 1}${spec.json?.includes(column) ? '::jsonb' : ''}`);
    const same = await client.query(`SELECT 1 FROM ${quoted(spec.name)} WHERE ${checks.join(' AND ')} FOR UPDATE`, identityValues);
    if (same.rowCount !== 1) throw new Error(`Conflicting identity in ${spec.name}; import rolled back. Resolve the target collision before retrying.`);
    counts.skipped++;
  }
  return counts;
}

/** Caller owns the pool; this function never ends it. */
export async function migrateSqliteToPg(options: SqliteMigrationOptions): Promise<MigrationReport> {
  const source = new DatabaseSync(resolve(options.sqlitePath ?? process.env.SQLITE_PATH ?? 'server/data/create-world.sqlite'), { readOnly: true });
  let client: PoolClient | undefined;
  let discard = false;
  try {
    source.exec('PRAGMA query_only = ON; BEGIN');
    if (source.prepare('PRAGMA foreign_key_check').get()) throw new Error('SQLite source contains foreign-key violations');
    await ensureSchema(options.pool);
    client = await options.pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '15s'");
    await client.query('SELECT pg_advisory_xact_lock(77202602)');
    // Prevent writes/nextval racing the import or transactional sequence reset.
    await client.query(`LOCK TABLE ${tables.map(table => quoted(table.name)).join(', ')} IN SHARE ROW EXCLUSIVE MODE`);
    const report = {} as MigrationReport;
    for (const spec of tables) report[spec.name] = await importTable(client, source, spec);
    const sequence = await client.query<{ schema: string; name: string; seqmax: string }>(`
      SELECT n.nspname AS schema, c.relname AS name, s.seqmax::text
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_sequence s ON s.seqrelid = c.oid
      WHERE c.oid = pg_get_serial_sequence('save_audit', 'id')::regclass`);
    if (sequence.rowCount !== 1) throw new Error('save_audit.id sequence is missing');
    const seq = sequence.rows[0];
    const sequenceName = `${quoted(seq.schema)}.${quoted(seq.name)}`;
    const existingSequence = await client.query<{ last_value: string; is_called: boolean }>(`SELECT last_value::text, is_called FROM ${sequenceName}`);
    const maximum = await client.query<{ max_id: string }>('SELECT COALESCE(MAX(id), 0)::text AS max_id FROM save_audit');
    const state = existingSequence.rows[0];
    const nextExisting = BigInt(state.last_value) + (state.is_called ? 1n : 0n);
    const nextImported = BigInt(maximum.rows[0].max_id) + 1n;
    const next = nextExisting > nextImported ? nextExisting : nextImported;
    if (next > BigInt(seq.seqmax)) throw new Error('save_audit sequence exhausted');
    // ALTER SEQUENCE RESTART is transactional; setval is not rolled back.
    await client.query(`ALTER SEQUENCE ${sequenceName} RESTART WITH ${next}`);
    await client.query('COMMIT');
    return report;
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackError) { discard = true; throw new AggregateError([error, rollbackError], 'SQLite import and PostgreSQL rollback failed'); }
    }
    throw error;
  } finally {
    client?.release(discard);
    source.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required for the SQLite import');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5_000 });
  try {
    const report = await migrateSqliteToPg({ pool });
    console.log(JSON.stringify({ imported: true, tables: report }, null, 2));
  } catch (error) {
    // Do not include connection strings or row contents in CLI output.
    console.error('SQLite import failed; imported rows were rolled back.', error instanceof Error ? error.message : 'Unknown error');
    process.exitCode = 1;
  } finally { await pool.end(); }
}
