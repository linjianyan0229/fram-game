import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { migrateSqliteToPg } from '../../scripts/migrate-sqlite-to-pg';
import { withTestDatabase } from '../../scripts/test-database';
import { ensureSchema } from '../src/db';

const tableNames = ['players', 'player_saves', 'market_listings', 'player_mail', 'market_transactions', 'save_audit'] as const;
const timestamp = 1_700_000_000_000;
const sourceSchema = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE players (
    id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL, password_hash TEXT NOT NULL, nickname TEXT NOT NULL,
    avatar_id TEXT NOT NULL, coins INTEGER NOT NULL, total_earned INTEGER NOT NULL, level INTEGER NOT NULL, xp INTEGER NOT NULL,
    islands_owned INTEGER NOT NULL, max_island_tier INTEGER NOT NULL, pirates_defeated INTEGER NOT NULL,
    island_founded_at INTEGER NOT NULL, best_survival_seconds INTEGER NOT NULL, island_fallen_at INTEGER,
    island_falls_count INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE player_saves (player_id TEXT REFERENCES players(id), mode TEXT, save_blob TEXT, save_version INTEGER,
    revision INTEGER, last_sync_at INTEGER, coin_credit REAL, item_credit_json TEXT, PRIMARY KEY(player_id, mode));
  CREATE TABLE market_listings (id TEXT PRIMARY KEY, seller_id TEXT REFERENCES players(id), seller_nickname TEXT,
    category TEXT, item_id TEXT, item_payload TEXT, quantity INTEGER, unit_price INTEGER, status TEXT, created_at INTEGER, expires_at INTEGER);
  CREATE TABLE player_mail (id TEXT PRIMARY KEY, player_id TEXT REFERENCES players(id), kind TEXT, title TEXT,
    coins INTEGER, items_json TEXT, claimed INTEGER, created_at INTEGER);
  CREATE TABLE market_transactions (id TEXT PRIMARY KEY, listing_id TEXT UNIQUE REFERENCES market_listings(id),
    buyer_id TEXT REFERENCES players(id), seller_id TEXT REFERENCES players(id), gross INTEGER, tax INTEGER, net INTEGER, created_at INTEGER);
  CREATE TABLE save_audit (id INTEGER PRIMARY KEY, player_id TEXT, code TEXT, details TEXT, created_at INTEGER);
`;

async function withSource<T>(action: (path: string) => Promise<T>, alter?: (source: DatabaseSync) => void): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'cw-pg-import-'));
  const path = join(directory, 'source.sqlite');
  try {
    const source = new DatabaseSync(path);
    try {
      source.exec(sourceSchema);
      for (const [id, username] of [['seller-id', 'LegacySeller'], ['buyer-id', 'LegacyBuyer']]) {
        source.prepare('INSERT INTO players VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          id, username, 'legacy-password-hash', '历史岛主', 'merchant_captain', 4_000_000_000, 6_000_000_000, 7, 6200,
          2, 3, 4, timestamp, 900, null, 1, timestamp, timestamp,
        );
        source.prepare('INSERT INTO player_saves VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, 'online', JSON.stringify({ state: { coins: 4_000_000_000, inventory: { wool: 3 }, nickname: '历史岛主' } }), 2, 7, timestamp, 0.5, '{"wool":2}');
      }
      source.prepare('INSERT INTO market_listings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('sold-listing', 'seller-id', '历史岛主', 'equipment', 'oak_crook', '{"uid":"legacy-gear","templateId":"oak_crook"}', 1, 100, 'sold', timestamp, timestamp + 86400000);
      source.prepare('INSERT INTO market_listings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('active-listing', 'seller-id', '历史岛主', 'produce', 'wool', null, 2, 25, 'active', timestamp, timestamp + 86400000);
      source.prepare('INSERT INTO player_mail VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('payout-mail', 'seller-id', 'sale_payout', '历史收益', 95, '[]', 0, timestamp);
      source.prepare('INSERT INTO player_mail VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('claimed-mail', 'buyer-id', 'system_reward', '已领取', 0, '[{"itemId":"wool","quantity":1}]', 1, timestamp);
      source.prepare('INSERT INTO market_transactions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('legacy-transaction', 'sold-listing', 'buyer-id', 'seller-id', 100, 5, 95, timestamp);
      source.prepare('INSERT INTO save_audit VALUES (?, ?, ?, ?, ?)').run(42, 'seller-id', 'SAVE_REJECTED', '{"why":"历史审计","increase":9000}', timestamp);
      alter?.(source);
    } finally { source.close(); }
    return await action(path);
  } finally {
    // Only this helper's exact files are removed; no recursive directory delete.
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(path + suffix, { force: true });
    await rmdir(directory);
  }
}
const digest = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

test('SQLite import preserves JSONB, booleans, BIGINTs, foreign keys and immutable source; retries keep newer target state', async () => {
  await withTestDatabase('import', async database => withSource(async sqlitePath => {
    const before = await digest(sqlitePath);
    const first = await migrateSqliteToPg({ sqlitePath, pool: database.pool });
    assert.deepEqual(Object.values(first).map(counts => counts.inserted), [2, 2, 2, 2, 1, 1]);
    const player = await database.pool.query('SELECT coins, total_earned, created_at, island_fallen_at FROM players WHERE id = $1', ['seller-id']);
    assert.deepEqual(player.rows[0], { coins: 4_000_000_000, total_earned: 6_000_000_000, created_at: timestamp, island_fallen_at: null });
    const save = await database.pool.query('SELECT save_blob, item_credit_json, coin_credit FROM player_saves WHERE player_id = $1', ['seller-id']);
    assert.equal(save.rows[0].save_blob.state.nickname, '历史岛主');
    assert.deepEqual(save.rows[0].item_credit_json, { wool: 2 }); assert.equal(save.rows[0].coin_credit, 0.5);
    const listing = await database.pool.query('SELECT item_payload FROM market_listings ORDER BY id');
    assert.equal(listing.rows[0].item_payload, null); assert.equal(listing.rows[1].item_payload.uid, 'legacy-gear');
    const mail = await database.pool.query('SELECT id, claimed, items_json FROM player_mail ORDER BY id');
    assert.equal(mail.rows[0].claimed, true); assert.equal(mail.rows[0].items_json[0].quantity, 1); assert.equal(mail.rows[1].claimed, false);
    const generated = await database.pool.query("INSERT INTO save_audit (code, details, created_at) VALUES ('GENERATED', '{}'::jsonb, $1) RETURNING id", [timestamp]);
    assert.equal(generated.rows[0].id, 43);
    await database.pool.query("UPDATE players SET coins = 123 WHERE id = 'seller-id'");
    await database.pool.query("UPDATE player_saves SET revision = 99, save_blob = '{\"state\":{\"coins\":123}}'::jsonb WHERE player_id = 'seller-id'");
    await database.pool.query("UPDATE player_mail SET claimed = TRUE WHERE id = 'payout-mail'");
    await database.pool.query("UPDATE market_listings SET status = 'cancelled' WHERE id = 'active-listing'");
    const second = await migrateSqliteToPg({ sqlitePath, pool: database.pool });
    assert.deepEqual(Object.values(second).map(counts => counts.inserted), [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(Object.values(second).map(counts => counts.skipped), [2, 2, 2, 2, 1, 1]);
    const preserved = await database.pool.query("SELECT p.coins, s.revision, s.save_blob FROM players p JOIN player_saves s ON s.player_id = p.id WHERE p.id = 'seller-id'");
    assert.equal(preserved.rows[0].coins, 123); assert.equal(preserved.rows[0].revision, 99); assert.equal(preserved.rows[0].save_blob.state.coins, 123);
    assert.equal((await database.pool.query("SELECT claimed FROM player_mail WHERE id = 'payout-mail'")).rows[0].claimed, true);
    assert.equal((await database.pool.query("SELECT status FROM market_listings WHERE id = 'active-listing'")).rows[0].status, 'cancelled');
    assert.equal(await digest(sqlitePath), before);
  }));
});

test('invalid late JSON rolls back every imported table and leaves the audit sequence untouched', async () => {
  await withTestDatabase('rollback', async database => withSource(async sqlitePath => {
    const before = await digest(sqlitePath);
    await ensureSchema(database.pool);
    const initial = await database.pool.query('SELECT last_value::text, is_called FROM save_audit_id_seq');
    await assert.rejects(migrateSqliteToPg({ sqlitePath, pool: database.pool }), /Invalid JSON in SQLite save_audit.details/);
    for (const table of tableNames) {
      const count = await database.pool.query(`SELECT count(*)::int AS count FROM ${table}`);
      assert.equal(count.rows[0].count, 0, `${table} import must roll back`);
    }
    assert.deepEqual((await database.pool.query('SELECT last_value::text, is_called FROM save_audit_id_seq')).rows, initial.rows);
    assert.equal(await digest(sqlitePath), before);
  }, source => { source.exec("UPDATE save_audit SET details = 'not-json'"); }));
});

test('case insensitive username collision with a different player id aborts rather than remaps ownership', async () => {
  await withTestDatabase('collision', async database => withSource(async sqlitePath => {
    await ensureSchema(database.pool);
    await database.pool.query(`INSERT INTO players (id, username, password_hash, nickname, island_founded_at, created_at, updated_at)
      VALUES ('unrelated-id', 'legacyseller', 'existing-hash', 'Existing', $1, $1, $1)`, [timestamp]);
    await assert.rejects(migrateSqliteToPg({ sqlitePath, pool: database.pool }), /Conflicting identity in players/);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM players')).rows[0].count, 1);
    for (const table of tableNames.slice(1)) assert.equal((await database.pool.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count, 0);
  }));
});

test('sequence recovery never moves an already advanced audit sequence backwards', async () => {
  await withTestDatabase('sequence', async database => withSource(async sqlitePath => {
    await ensureSchema(database.pool);
    await database.pool.query('ALTER SEQUENCE save_audit_id_seq RESTART WITH 1000');
    await migrateSqliteToPg({ sqlitePath, pool: database.pool });
    const audit = await database.pool.query("INSERT INTO save_audit (code, details, created_at) VALUES ('AFTER_IMPORT', '{}'::jsonb, $1) RETURNING id", [timestamp]);
    assert.equal(audit.rows[0].id, 1000);
  }));
});

test('immutable payout conflicts abort after earlier tables without overwriting or partially importing', async () => {
  await withTestDatabase('payout', async database => withSource(async sqlitePath => {
    await migrateSqliteToPg({ sqlitePath, pool: database.pool });
    await database.pool.query("UPDATE player_mail SET coins = 94 WHERE id = 'payout-mail'");
    await database.pool.query("DELETE FROM market_listings WHERE id = 'active-listing'");
    await assert.rejects(migrateSqliteToPg({ sqlitePath, pool: database.pool }), /Conflicting identity in player_mail/);
    assert.equal((await database.pool.query("SELECT coins FROM player_mail WHERE id = 'payout-mail'")).rows[0].coins, 94);
    assert.equal((await database.pool.query("SELECT count(*)::int AS count FROM market_listings WHERE id = 'active-listing'")).rows[0].count, 0);
  }));
});

test('JSONB numeric literals retain their precision during import', async () => {
  await withTestDatabase('json_number', async database => withSource(async sqlitePath => {
    await migrateSqliteToPg({ sqlitePath, pool: database.pool });
    const value = await database.pool.query("SELECT details ->> 'largeLiteral' AS literal FROM save_audit WHERE id = 42");
    assert.equal(value.rows[0].literal, '9007199254740993');
  }, source => { source.exec("UPDATE save_audit SET details = '{\"largeLiteral\":9007199254740993}'"); }));
});

test('legacy sources without audit table, fallen-at or credit columns use documented defaults', async () => {
  await withTestDatabase('legacy', async database => withSource(async sqlitePath => {
    const report = await migrateSqliteToPg({ sqlitePath, pool: database.pool });
    assert.deepEqual(report.save_audit, { inserted: 0, skipped: 0 });
    const save = await database.pool.query('SELECT coin_credit, item_credit_json FROM player_saves LIMIT 1');
    assert.equal(save.rows[0].coin_credit, 0); assert.deepEqual(save.rows[0].item_credit_json, {});
    assert.equal((await database.pool.query('SELECT island_fallen_at FROM players LIMIT 1')).rows[0].island_fallen_at, null);
  }, source => {
    source.exec('DROP TABLE save_audit; ALTER TABLE players DROP COLUMN island_fallen_at; ALTER TABLE player_saves DROP COLUMN coin_credit; ALTER TABLE player_saves DROP COLUMN item_credit_json;');
  }));
});

test('migration CLI actually imports, retries idempotently, and exits after closing its own pool', async () => {
  await withTestDatabase('import_cli', async database => withSource(async sqlitePath => {
    const run = promisify(execFile);
    const options = {
      env: { ...process.env, DATABASE_URL: database.pool.options.connectionString, SQLITE_PATH: sqlitePath },
      timeout: 90_000, windowsHide: true,
    };
    const first = await run(process.execPath, ['--import', 'tsx', resolve('scripts/migrate-sqlite-to-pg.ts')], options);
    const report = JSON.parse(first.stdout);
    assert.equal(report.imported, true); assert.equal(report.tables.players.inserted, 2);
    const retry = JSON.parse((await run(process.execPath, ['--import', 'tsx', resolve('scripts/migrate-sqlite-to-pg.ts')], options)).stdout);
    assert.equal(retry.tables.players.inserted, 0); assert.equal(retry.tables.players.skipped, 2);
  }));
});
