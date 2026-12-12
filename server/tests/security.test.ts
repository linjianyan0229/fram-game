import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pool } from 'pg';
import { createApp } from '../src/app';
import { withTestDatabase } from '../../scripts/test-database';

test('production rejects missing, short, and known development JWT secrets', async () => {
  await withTestDatabase('secrets', async database => {
    const previous = { nodeEnv: process.env.NODE_ENV, jwt: process.env.JWT_SECRET };
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    try {
      for (const secret of [undefined, 'short', 'CHANGE_ME_'.repeat(5), 'create-world-local-development-secret-change-me']) {
        assert.throws(() => {
          const unexpected = createApp({ pool: database.pool, jwtSecret: secret });
          database.cleanup(() => unexpected.close());
        }, /JWT_SECRET|jwt|secret/i);
      }
    } finally {
      if (previous.nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous.nodeEnv;
      if (previous.jwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous.jwt;
    }
  });
});

test('health probes, CORS allowlist, and caller-owned pool lifetime use real PostgreSQL', async () => {
  await withTestDatabase('security', async database => {
    const app = createApp({ pool: database.pool, jwtSecret: 'security-tests-secret-with-at-least-32-characters', corsOrigins: ['https://allowed.example'], enableRateLimit: false });
    database.cleanup(() => app.close()); await app.ready();
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200); assert.equal(health.json().ok, true);
    const ready = await app.inject({ method: 'GET', url: '/ready' });
    assert.equal(ready.statusCode, 200); assert.deepEqual(ready.json(), { ok: true, db: 'up' });
    const allowed = await app.inject({ method: 'OPTIONS', url: '/api/auth/login', headers: { origin: 'https://allowed.example', 'access-control-request-method': 'POST' } });
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://allowed.example');
    const denied = await app.inject({ method: 'OPTIONS', url: '/api/auth/login', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
    const noOrigin = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(noOrigin.headers['access-control-allow-origin'], undefined);
    await app.close();
    // createApp must only close pools it created itself.
    const usable = await database.pool.query('SELECT current_schema() AS schema');
    assert.equal(usable.rows[0].schema, database.schema);
  });
});

test('authentication endpoints enforce twelve requests per client per minute', async () => {
  await withTestDatabase('rate_limit', async database => {
    const app = createApp({ pool: database.pool, jwtSecret: 'rate-limit-tests-secret-at-least-32-characters', enableRateLimit: true });
    database.cleanup(() => app.close()); await app.ready();
    for (let index = 0; index < 12; index++) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.12', payload: { username: 'missing_account', password: 'wrong password' } });
      assert.equal(response.statusCode, 401, response.body);
    }
    const blocked = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.12', payload: { username: 'missing_account', password: 'wrong password' } });
    assert.equal(blocked.statusCode, 429, blocked.body);
    assert.ok(Number(blocked.headers['retry-after']) > 0);
    const different = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.13', payload: { username: 'missing_account', password: 'wrong password' } });
    assert.equal(different.statusCode, 401, different.body);
  });
});

test('readiness reports unavailable PostgreSQL while liveness remains healthy', async () => {
  await withTestDatabase('unavailable', async database => {
    const disconnected = new Pool({ connectionString: database.pool.options.connectionString, max: 1, connectionTimeoutMillis: 5_000 });
    let ended = false;
    database.cleanup(async () => { if (!ended) await disconnected.end(); });
    const app = createApp({ pool: disconnected, jwtSecret: 'readiness-tests-secret-at-least-32-characters', enableRateLimit: false });
    database.cleanup(() => app.close()); await app.ready();
    await disconnected.end(); ended = true;
    const ready = await app.inject({ method: 'GET', url: '/ready' });
    assert.equal(ready.statusCode, 503, ready.body);
    assert.deepEqual(ready.json(), { ok: false, db: 'down' });
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200); assert.equal(health.json().ok, true);
  });
});
