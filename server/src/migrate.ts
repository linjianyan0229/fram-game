import { createDatabasePool, ensureSchema } from './db';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl?.trim()) throw new Error('DATABASE_URL is required');
const pool = createDatabasePool(databaseUrl);
pool.on('error', () => { process.exitCode = 1; });
try {
  await ensureSchema(pool);
  console.info('PostgreSQL schema migrations completed');
} catch {
  console.error('PostgreSQL schema migration failed');
  process.exitCode = 1;
} finally { await pool.end(); }
