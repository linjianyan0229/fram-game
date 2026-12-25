import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { createApp } from '../server/src/app';
import { withTestDatabase } from './test-database';

// Use the built client, an isolated PostgreSQL schema, and a stand-in for the two platform calls.
await withTestDatabase('ly_browser', async db => {
  const gameId = 'qa-' + randomUUID();
  const key = randomBytes(32).toString('hex');
  let exchanges = 0;
  let playerId = '';
  const app = createApp({
    pool: db.pool, jwtSecret: randomBytes(32).toString('hex'),
    linyan: { gameId, providerKey: key, mode: 'HMAC_SHA256', secret: randomBytes(32).toString('hex') },
    platformFetch: async (endpoint, init) => {
      if (String(endpoint).endsWith('/tickets/exchange')) {
        exchanges++;
        return Response.json({ openId: 'qa-browser', nickname: '平台测试岛主' });
      }
      playerId = JSON.parse(String(init?.body)).providerPlayerId;
      return Response.json({ ok: true });
    },
  });
  db.cleanup(() => app.close());
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  const web = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0,
    proxy: { '/api': url, '/ws': { target: url.replace('http:', 'ws:'), ws: true } } } });
  db.cleanup(() => web.close());
  const address = web.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  db.cleanup(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(20_000);
  let errors = 0;
  let logins = 0;
  page.on('pageerror', () => { errors++; });
  page.on('request', request => { if (request.url().endsWith('/api/auth/linyan')) logins++; });
  await page.addInitScript(() => {
    localStorage.setItem('create-world-online-auth-v1', 'previous-user');
    localStorage.setItem('create-world-last-play-mode', 'online');
  });
  const connected = '.online-status-light.connected';
  await page.goto(origin + '/game?ly_ticket=qa&ly_game=' + gameId + '&ly_lang=zh-CN');
  await page.waitForSelector(connected);
  assert.equal(page.url(), origin + '/game');
  assert.equal(await page.evaluate(() => localStorage.getItem('create-world-online-auth-v1')), 'previous-user');
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('create-world-online-auth-v1')!).id), playerId);
  assert.equal(exchanges, 1);
  const sync = page.waitForResponse(response => response.url().endsWith('/api/save/sync'));
  await page.getByRole('button', { name: '保存进度' }).click();
  assert.equal((await sync).status(), 200);
  await page.reload();
  await page.waitForSelector(connected);
  assert.equal(logins, 1);
  await page.close();

  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomUUID();
  const body = JSON.stringify({ event: 'PLAYER_LAUNCH', gameId, slug: 'star-realm', timestamp, launchId: randomUUID(), openId: 'qa-browser' }, null, 2);
  const signature = 'v1=' + createHmac('sha256', key).update(timestamp + '.' + nonce + '.' + body).digest('hex');
  const push = await fetch(origin + '/api/linyan/push', { method: 'POST', body, headers: {
    'content-type': 'application/json', 'x-linyan-game-id': gameId, 'x-linyan-timestamp': String(timestamp),
    'x-linyan-nonce': nonce, 'x-linyan-signature': signature,
  } });
  assert.equal(push.status, 200);
  const grant = await push.json();
  assert.equal(grant.playerId, playerId);
  const framePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  framePage.setDefaultTimeout(20_000);
  framePage.on('pageerror', () => { errors++; });
  await framePage.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, { get() { throw new DOMException('Blocked', 'SecurityError'); } });
    }
  });
  const frameUrl = origin + '/game#ly_ticket=' + grant.sessionToken;
  await framePage.setContent('<iframe width="375" height="810" src="' + frameUrl + '"></iframe>');
  const frame = framePage.frameLocator('iframe');
  await frame.locator(connected).waitFor();
  assert.ok(framePage.frames().some(f => f.url() === origin + '/game'));
  await frame.getByRole('button', { name: '联机', exact: true }).click();
  await frame.locator('.p4-account-name').getByText('平台测试岛主').waitFor();
  await framePage.setContent('<iframe width="375" height="810" src="' + frameUrl + '"></iframe>');
  await frame.getByText('入口已失效，请从游戏中心重新启动。').waitFor();
  await frame.getByRole('button', { name: '进入单机模式' }).click();
  await frame.locator('#game-hud').waitFor();
  assert.equal(framePage.url(), 'about:blank');
  assert.equal(errors, 0);
  assert.equal(exchanges, 1);
  console.info('PASS query, cloud sync, reload, WebSocket, isolated storage, mobile frame, one-use fragment and offline fallback');
});
