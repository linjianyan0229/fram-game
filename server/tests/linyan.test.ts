import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readLinyanConfig, verifyLinyan } from '../src/linyan';
import { test } from 'node:test';
import { createApp } from '../src/app';
import { withTestDatabase } from '../../scripts/test-database';

const config = {
  gameId: 'game-test-001',
  secret: randomBytes(24).toString('hex'),
  providerKey: randomBytes(24).toString('hex'),
  mode: 'HMAC_SHA256' as const,
};

function signed(event: Record<string, unknown>, timestamp: number, nonce: string) {
  const raw = Buffer.from(JSON.stringify(event));
  const seconds = Math.floor(timestamp / 1000);
  const signature = 'v1=' + createHmac('sha256', config.providerKey).update(seconds + '.' + nonce + '.').update(raw).digest('hex');
  return {
    raw: raw.toString(),
    headers: {
      'content-type': 'application/json',
      'x-linyan-game-id': config.gameId,
      'x-linyan-timestamp': String(Math.floor(timestamp / 1000)),
      'x-linyan-nonce': nonce,
      'x-linyan-signature': signature,
    },
  };
}

test('signed platform launch is replay protected and idempotent by openId', async () => {
  await withTestDatabase('linyan_push', async database => {
    const now = Date.now();
    const app = createApp({ pool: database.pool, jwtSecret: 'linyan-tests-secret-with-at-least-32-characters', corsOrigins: [], enableRateLimit: false, now: () => now, linyan: config });
    database.cleanup(() => app.close());
    await app.ready();
    const handshake = signed({ event: 'HANDSHAKE', gameId: config.gameId, slug: 'star-realm', timestamp: Math.floor(now / 1000) }, now, 'nonce-handshake');
    const handshakeResponse = await app.inject({ method: 'POST', url: '/api/linyan/push', headers: handshake.headers, payload: handshake.raw });
    assert.equal(handshakeResponse.statusCode, 200);
    assert.deepEqual(handshakeResponse.json(), { ok: true });
    const launch = signed({ event: 'PLAYER_LAUNCH', gameId: config.gameId, slug: 'star-realm', timestamp: Math.floor(now / 1000), launchId: 'launch-1', openId: 'platform-player-1', nickname: '平台岛主' }, now, 'nonce-launch-1');
    const first = await app.inject({ method: 'POST', url: '/api/linyan/push', headers: launch.headers, payload: launch.raw });
    assert.equal(first.statusCode, 200);
    const firstBody = first.json() as { playerId: string; sessionToken: string };
    assert.ok(firstBody.playerId);
    assert.ok(firstBody.sessionToken);
    const replay = await app.inject({ method: 'POST', url: '/api/linyan/push', headers: launch.headers, payload: launch.raw });
    assert.equal(replay.statusCode, 401);
    const second = signed({ event: 'PLAYER_LAUNCH', gameId: config.gameId, slug: 'star-realm', timestamp: Math.floor(now / 1000), launchId: 'launch-2', openId: 'platform-player-1', nickname: '换一个名字' }, now, 'nonce-launch-2');
    const secondResponse = await app.inject({ method: 'POST', url: '/api/linyan/push', headers: second.headers, payload: second.raw });
    assert.equal(secondResponse.statusCode, 200);
    assert.equal(secondResponse.json().playerId, firstBody.playerId);
    const login = await app.inject({ method: 'POST', url: '/api/auth/linyan', payload: { ticket: firstBody.sessionToken, source: 'fragment' } });
    assert.equal(login.statusCode, 200);
    assert.equal(login.json().player.id, firstBody.playerId);
    const usedAgain = await app.inject({ method: 'POST', url: '/api/auth/linyan', payload: { ticket: firstBody.sessionToken, source: 'fragment' } });
    assert.equal(usedAgain.statusCode, 400);
    const count = await database.pool.query('SELECT COUNT(*)::int AS count FROM players');
    assert.equal(count.rows[0].count, 1);
  });
});

test('query ticket is exchanged once and acknowledged with the stable game player id', async () => {
  await withTestDatabase('linyan_ticket', async database => {
    const now = Date.now();
    let acknowledged: Record<string, unknown> | undefined;
    const platformFetch: typeof fetch = async (input, init) => {
      const path = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (path.endsWith('/tickets/exchange')) return Response.json({ openId: 'platform-player-ticket', nickname: '票据岛主', locale: 'zh-CN', isNewPlayer: true });
      if (path.endsWith('/players/ack')) { acknowledged = body; return Response.json({ ok: true }); }
      return Response.json({ ok: true, platformGameId: config.gameId, slug: 'star-realm', status: 'PENDING_VERIFY', handshakeStatus: 'UNVERIFIED', frameStatus: 'UNKNOWN' });
    };
    const app = createApp({ pool: database.pool, jwtSecret: 'linyan-ticket-tests-secret-with-32-characters', corsOrigins: [], enableRateLimit: false, now: () => now, linyan: config, platformFetch });
    database.cleanup(() => app.close());
    await app.ready();
    const login = await app.inject({ method: 'POST', url: '/api/auth/linyan', payload: { ticket: 'gt-test-ticket', gameId: config.gameId, source: 'query' } });
    assert.equal(login.statusCode, 200);
    const usedAgain = await app.inject({ method: 'POST', url: '/api/auth/linyan', payload: { ticket: 'gt-test-ticket', gameId: config.gameId, source: 'query' } });
    assert.equal(usedAgain.statusCode, 400);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(acknowledged, { openId: 'platform-player-ticket', providerPlayerId: login.json().player.id });
  });
});

test('provider verification uses the fixed HTTPS endpoint, the two headers and exact game identity', async () => {
  assert.equal(readLinyanConfig({}), undefined);
  assert.throws(() => readLinyanConfig({ LINYAN_GAME_ID: 'id', LINYAN_PLATFORM_SECRET: '<placeholder>' }));
  assert.throws(() => readLinyanConfig({ LINYAN_GAME_ID: 'id', LINYAN_PLATFORM_SECRET: config.secret, LINYAN_AUTH_MODE: 'unknown' }));
  let verified = false;
  await verifyLinyan(config, async (url, init) => {
    const headers = new Headers(init?.headers);
    verified = String(url) === 'https://auth.sulmate.cn/api/v1/games/provider/verify' &&
      init?.redirect === 'error' && init.method === 'POST' && !!init.signal &&
      headers.get('x-linyan-platform-secret') === config.secret && headers.get('x-linyan-game-id') === config.gameId &&
      JSON.parse(String(init.body)).version === '1.0';
    return Response.json({ ok: true, platformGameId: config.gameId, slug: 'star-realm' });
  });
  assert.ok(verified);
  await assert.rejects(verifyLinyan(config, async () => Response.json({ ok: true, platformGameId: config.gameId, slug: 'another-game' })), { statusCode: 401 });
  await assert.rejects(verifyLinyan(config, async () => { throw new Error('transport'); }), { code: 'GAME_PLATFORM_UNAVAILABLE' });
});

test('raw bytes, timestamp, game and nonce are verified across instances, and codes expire after 60s', async () => {
  await withTestDatabase('ly_guards', async database => {
    let now = 1_798_160_000_000;
    const instances = [0, 1].map(() => {
      const app = createApp({ pool: database.pool, now: () => now, linyan: config, enableRateLimit: false });
      database.cleanup(() => app.close());
      return app;
    });
    await Promise.all(instances.map(app => app.ready()));
    const event = { event: 'PLAYER_LAUNCH', gameId: config.gameId, slug: 'star-realm', timestamp: now / 1000, openId: 'shared-player', nickname: '开始' };
    const push = (launch: ReturnType<typeof signed>, index = 0) => instances[index].inject({
      method: 'POST', url: '/api/linyan/push', payload: launch.raw, headers: launch.headers,
    });
    const launch = signed(event, now, 'nonce-shared');
    assert.equal((await push({ ...launch, raw: launch.raw + ' ' })).statusCode, 401);
    assert.equal((await push(signed({ ...event, gameId: 'other' }, now, 'other'))).statusCode, 401);
    for (const seconds of [-301, 301]) {
      assert.equal((await push(signed({ ...event, timestamp: now / 1000 + seconds }, now + seconds * 1000, 'invalid-time'))).statusCode, 401);
    }
    const raced = await Promise.all([push(launch), push(launch, 1), push(signed(event, now, 'second'), 1)]);
    assert.deepEqual(raced.map(item => item.statusCode).sort(), [200, 200, 401]);
    const codes = raced.filter(item => item.statusCode === 200).map(item => item.json());
    assert.equal(codes[0].playerId, codes[1].playerId);
    const consume = (ticket: string, index = 0) => instances[index].inject({ method: 'POST', url: '/api/auth/linyan', payload: { source: 'fragment', ticket } });
    const redeemed = await Promise.all([consume(codes[0].sessionToken), consume(codes[0].sessionToken, 1)]);
    assert.deepEqual(redeemed.map(item => item.statusCode).sort(), [200, 400]);
    const success = redeemed.find(item => item.statusCode === 200)!;
    assert.equal(success.headers['cache-control'], 'no-store');
    const profile = success.json();
    assert.equal(profile.expiresIn, 3600);
    assert.equal(success.body.includes(event.openId), false);
    assert.equal((await instances[0].inject({ method: 'POST', url: '/api/auth/login', payload: { username: profile.player.username, password: '!' } })).statusCode, 401);
    const save = await instances[0].inject({ url: '/api/save', headers: { authorization: 'Bearer ' + profile.token } });
    assert.equal(save.json().save.coins, 500);
    now += 60_000;
    assert.equal((await consume(codes[1].sessionToken)).statusCode, 400);
    assert.equal((await database.pool.query('SELECT count(*)::int AS n FROM player_saves')).rows[0].n, 1);
  });
});

test('ticket validation, bearer handshake, platform errors and both login modes share one save', async () => {
  await withTestDatabase('ly_modes', async database => {
    const now = Date.now();
    let exchanges = 0;
    const app = createApp({ pool: database.pool, now: () => now, enableRateLimit: false,
      linyan: { ...config, mode: 'BEARER_KEY' }, platformFetch: async (url, init) => {
        if (String(url).endsWith('/ack')) throw new Error('ack failure');
        exchanges++;
        const { ticket } = JSON.parse(String(init?.body));
        if (ticket === 'expired') return Response.json({ message: 'private details' }, { status: 400 });
        if (ticket === 'paused') return Response.json({ error: { code: 'GAME_MAINTENANCE' } }, { status: 409 });
        if (ticket === 'empty') return Response.json({ openId: ' ' });
        return Response.json({ openId: 'linked-player', nickname: 'Changed', isNewPlayer: true });
      },
    });
    database.cleanup(() => app.close());
    const launch = signed({ event: 'PLAYER_LAUNCH', gameId: config.gameId, slug: 'star-realm', timestamp: Math.floor(now / 1000), openId: 'linked-player', nickname: 'Original' }, now, 'bearer-1');
    const push = (authorization: string) => app.inject({ method: 'POST', url: '/api/linyan/push', headers: { ...launch.headers, authorization }, payload: launch.raw });
    assert.equal((await push('Bearer wrong')).statusCode, 401);
    const result = await push('Bearer ' + config.providerKey);
    assert.equal(result.statusCode, 200);
    const query = (ticket: string, gameId = config.gameId) => app.inject({ method: 'POST', url: '/api/auth/linyan', payload: { source: 'query', gameId, ticket } });
    assert.equal((await query('wrong', 'wrong')).statusCode, 400);
    assert.equal(exchanges, 0);
    assert.equal((await query('paused')).json().error.code, 'GAME_MAINTENANCE');
    assert.equal((await query('empty')).statusCode, 400);
    const expired = await query('expired');
    assert.equal(expired.json().error.code, 'GAME_TICKET_INVALID');
    assert.equal(expired.body.includes('private details'), false);
    const simultaneous = await Promise.all([query('fresh'), query('fresh')]);
    assert.equal(exchanges, 4);
    assert.deepEqual(simultaneous.map(item => item.statusCode).sort(), [200, 400]);
    const player = simultaneous.find(item => item.statusCode === 200)!.json().player;
    assert.equal(player.id, result.json().playerId);
    assert.equal(player.nickname, 'Original');
  });
});
