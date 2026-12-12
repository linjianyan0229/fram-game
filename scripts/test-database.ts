import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

export interface TestDatabase {
  readonly pool: Pool;
  readonly schema: string;
  /** Register resources immediately after creation; they close in reverse order. */
  cleanup(action: () => Promise<unknown>): void;
  close(): Promise<void>;
}

/** Real PostgreSQL only. No shared tables are ever cleared or migrated. */
export async function createTestDatabase(label = 'test'): Promise<TestDatabase> {
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL) to a real PostgreSQL database with CREATE SCHEMA permission.');
  let scopedUrl: URL;
  try {
    scopedUrl = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(scopedUrl.protocol) || !scopedUrl.hostname) throw new Error();
  } catch { throw new Error('The test database URL must be a valid PostgreSQL connection URL.'); }
  const schema = `cw_test_${label.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 12)}_${process.pid}_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
  const admin = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 1_000 });
  // URI options override Pool.options; replace them in the URI itself. Omitting
  // public prevents a missing test table from falling through to a real table.
  scopedUrl.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new Pool({ connectionString: scopedUrl.toString(), max: 8, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 1_000, statement_timeout: 15_000 });
  const cleanups: Array<() => Promise<unknown>> = [];
  let created = false;
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => closing ??= (async () => {
    const errors: unknown[] = [];
    for (const action of cleanups.reverse()) {
      try { await action(); } catch (error) { errors.push(error); }
    }
    try { await pool.end(); } catch (error) { errors.push(error); }
    try { if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`); } catch (error) { errors.push(error); }
    try { await admin.end(); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, `Failed to clean PostgreSQL test schema ${schema}`);
  })();
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const result = await pool.query<{ schema: string; path: string }>(
      "SELECT current_schema() AS schema, current_setting('search_path') AS path",
    );
    if (result.rows[0]?.schema !== schema || result.rows[0]?.path !== schema) throw new Error('PostgreSQL test search_path isolation failed');
    return { pool, schema, cleanup: action => {
      if (closing) throw new Error('Cannot register cleanup after closing a test database');
      cleanups.push(action);
    }, close };
  } catch (error) {
    try { await close(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], 'PostgreSQL test setup and cleanup failed'); }
    throw error;
  }
}

export async function withTestDatabase<T>(label: string, action: (database: TestDatabase) => Promise<T>): Promise<T> {
  const database = await createTestDatabase(label);
  try { return await action(database); } finally { await database.close(); }
}
