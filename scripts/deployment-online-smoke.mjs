import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const baseUrl = process.env.PRODUCTION_URL ?? 'http://localhost:8088/';
const root = 'artifacts/deployment';
await mkdir(root, { recursive: true });
const stateFile = root + '/persistence-private.json';
const stateOf = result => result.save.state ?? result.save;
async function api(path, identity, method = 'GET', body) {
  const response = await fetch(new URL(path, baseUrl), {
    method, headers: { ...(identity ? { Authorization: 'Bearer ' + identity.token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.ok(response.ok, method + ' ' + path + ': HTTP ' + response.status);
  return response.json();
}
async function login(account) {
  const result = await api('/api/auth/login', null, 'POST', { username: account.username, password: account.password });
  return { ...account, token: result.token, id: result.player.id };
}
if (process.argv.includes('--verify-persistence')) {
  const saved = JSON.parse(await readFile(stateFile, 'utf8'));
  for (const account of saved.accounts) {
    const identity = await login(account);
    const cloud = await api('/api/save', identity);
    const state = stateOf(cloud);
    assert.equal(state.coins, account.coins);
    assert.equal(state.inventory.wool ?? 0, account.wool);
    assert.ok(cloud.revision >= account.revision);
  }
  const seller = await login(saved.accounts[0]);
  const mail = await api('/api/mail', seller);
  assert.equal(mail.mail.find(message => message.id === saved.mailId)?.claimed, true);
  await writeFile(root + '/persistence-report.json', JSON.stringify({ measuredAt: new Date().toISOString(), baseUrl, accounts: 2, coinsAndStockPreserved: true, revisionsPreserved: true, claimedMailPreserved: true }, null, 2));
  console.log('Container restart persistence: PASS (two accounts, coins, stock, revisions, claimed mail)');
} else {
  for (const path of ['/health', '/ready']) assert.equal((await fetch(new URL(path, baseUrl))).status, 200);
  assert.equal((await fetch(new URL('/assets/raw/nonexistent.png', baseUrl))).status, 404);
  const suffix = Date.now().toString(36) + randomBytes(2).toString('hex');
  const accounts = [];
  for (const role of ['seller', 'buyer']) {
    const account = { username: 'qa_' + role + '_' + suffix, password: randomBytes(20).toString('hex'), nickname: role === 'seller' ? '部署卖家' : '部署买家' };
    const result = await api('/api/auth/register', null, 'POST', account);
    accounts.push({ ...account, token: result.token, id: result.player.id });
  }
  const [seller, buyer] = accounts;
  await api('/api/save/sync', seller, 'PUT', { mode: 'online', revision: 0, saveVersion: 2,
    save: { coins: 500, level: 1, xp: 0, inventory: { wool: 2 }, stats: { totalEarned: 0 }, animals: [] } });
  const ticket = await api('/api/ws-ticket', seller, 'POST');
  const wsUrl = new URL('/ws', baseUrl);
  wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  wsUrl.searchParams.set('ticket', ticket.ticket);
  const events = [];
  const socket = new WebSocket(wsUrl);
  socket.addEventListener('message', event => events.push(JSON.parse(String(event.data))));
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); setTimeout(() => reject(new Error('Nginx WebSocket handshake timed out')), 10000).unref(); });
  const created = await api('/api/market/listings', seller, 'POST', { category: 'produce', itemId: 'wool', quantity: 2, unitPrice: 25 });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  const pages = [];
  try {
    for (const account of accounts) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage(); pages.push(page);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: '联机', exact: true }).click();
      await page.getByLabel('账号', { exact: true }).fill(account.username);
      await page.getByLabel('密码', { exact: true }).fill(account.password);
      await page.locator('.p4-auth-card').getByRole('button', { name: '登录并载入云档', exact: true }).click();
      await page.locator('.p4-account-name').filter({ hasText: account.nickname }).waitFor();
      await page.locator('.p4-account-strip .p4-connection.is-online').filter({ hasText: 'WebSocket 已连接' }).waitFor();
    }
    const [sellerPage, buyerPage] = pages;
    await buyerPage.getByRole('tab', { name: '海港交易所', exact: true }).click();
    const listing = buyerPage.locator('.p4-listing-card').filter({ hasText: seller.nickname });
    await listing.getByRole('button', { name: '购买', exact: true }).click();
    await buyerPage.waitForFunction(() => document.querySelector('#hud-coin-target')?.getAttribute('aria-label')?.includes('450'));
    await sellerPage.getByRole('tab', { name: /^港湾邮箱/ }).click();
    // Mail titles use canonical item ids, while attachment names are localized.
    const unclaimed = sellerPage.locator('.p4-mail-card').filter({ has: sellerPage.getByRole('button', { name: '领取附件', exact: true }) });
    await unclaimed.getByRole('button', { name: '领取附件', exact: true }).click();
    await sellerPage.waitForFunction(() => document.querySelector('#hud-coin-target')?.getAttribute('aria-label')?.includes('548'));
    await sellerPage.getByRole('tab', { name: '海域榜单', exact: true }).click();
    for (const label of ['现持金币', '累计收益', '岛主等级', '当前存活', '历史最长']) {
      await sellerPage.getByRole('tab', { name: label, exact: true }).click();
      await sellerPage.locator('.p4-podium-card,.p4-board-row').first().waitFor();
    }
    await sellerPage.keyboard.press('Escape');
    const saved = sellerPage.waitForResponse(response => new URL(response.url()).pathname === '/api/save/sync' && response.request().method() === 'PUT' && response.ok());
    await sellerPage.getByRole('button', { name: '保存进度', exact: true }).click();
    await saved;
    await sellerPage.reload({ waitUntil: 'networkidle' });
    await sellerPage.waitForFunction(() => document.querySelector('#hud-coin-target')?.getAttribute('aria-label')?.includes('548'));
    await sellerPage.screenshot({ path: root + '/online-production.png', fullPage: true });
    const sellerCloud = await api('/api/save', seller), buyerCloud = await api('/api/save', buyer);
    assert.equal(stateOf(sellerCloud).coins, 548); assert.equal(stateOf(buyerCloud).coins, 450);
    assert.equal(stateOf(sellerCloud).inventory.wool ?? 0, 0); assert.equal(stateOf(buyerCloud).inventory.wool, 2);
    const mail = await api('/api/mail', seller);
    const payout = mail.mail.find(entry => entry.kind === 'sale_payout');
    assert.equal(payout.claimed, true); assert.equal(payout.coins, 48);
    assert.ok(events.some(event => event.type === 'listing_created' && event.listingId === created.listing.id));
    assert.ok(events.some(event => event.type === 'listing_sold' && event.listingId === created.listing.id));
    assert.ok(events.some(event => event.type === 'mail_arrived' && event.playerId === seller.id));
    assert.deepEqual(errors, []);
    await writeFile(stateFile, JSON.stringify({ mailId: payout.id, accounts: accounts.map((account, index) => ({ username: account.username, password: account.password, coins: index ? 450 : 548, wool: index ? 2 : 0, revision: index ? buyerCloud.revision : sellerCloud.revision })) }, null, 2));
    const report = { measuredAt: new Date().toISOString(), baseUrl, registration: true, browserLogin: true, cloudSyncAndReload: true, fiveLeaderboards: true, purchaseThroughNginx: true, gross: 50, tax: 2, net: 48, sellerCoins: 548, buyerCoins: 450, claimedMail: true, websocketEvents: events.map(event => event.type), errors };
    await writeFile(root + '/online-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { socket.close(); await browser.close(); }
}
