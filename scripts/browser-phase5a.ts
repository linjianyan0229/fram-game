import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { createApp } from '../server/src/app';
import { MARKET_ITEMS } from '../server/src/domain';
import type { DailyOrder } from '../src/types/game';
import { withTestDatabase } from './test-database';

const output = 'artifacts/phase5a';
await mkdir(output, { recursive: true });
const errors: string[] = [];
const screenshots: string[] = [];
const visuals: Record<string, unknown> = {};
const trades: Record<string, unknown> = {};

async function supplyOrder(page: Page, width: number, order: DailyOrder) {
  const { itemId, required: quantity } = order.requirements[0];
  const { category, basePrice } = MARKET_ITEMS[itemId];
  const unitPrice = Math.ceil(basePrice * 0.8);
  const api = new URL('/api/', page.url()).href;
  const seller = await page.request.post(api + 'auth/register', { data: {
    username: 'supply' + width, nickname: '补给船' + width, password: 'phase5a-test-seller',
  } });
  assert.equal(seller.status(), 201);
  const headers = { Authorization: 'Bearer ' + (await seller.json()).token };
  const seeded = await page.request.put(api + 'save/sync', { headers, data: {
    mode: 'online', revision: 0, saveVersion: 2, save: { state: { inventory: { [itemId]: quantity } } },
  } });
  assert.equal(seeded.status(), 200);
  const listing = await page.request.post(api + 'market/listings', { headers, data: { itemId, category, quantity, unitPrice } });
  assert.equal(listing.status(), 201);
  return unitPrice * quantity;
}

async function seedOffline(page: Page) {
  await page.evaluate(async () => {
    const { useGameStore: store } = await import('/src/store/useGameStore.ts');
    const { generateDailyOrders } = await import('/src/engine/dailyOrders.ts');
    const { getEnclosedCells } = await import('/src/engine/enclosure.ts');
    const { groundRoute } = await import('/src/engine/navigation.ts');
    const fiberUrl = performance.getEntriesByType('resource').find(entry => entry.name.includes('@react-three_fiber'))!.name;
    const fiber = await import(fiberUrl);
    (window as any).renderer = fiber._roots.get(document.querySelector('canvas')).store;
    (window as any).game = store;
    const initial = store.getState();
    const structures: Record<string, any> = {};
    for (let x = 1; x <= 5; x++) for (let z = 1; z <= 5; z++) {
      if (x === 1 || z === 1 || x === 5 || z === 5) structures[x + ',' + z] = { type: 'fence', placedAt: 0 };
    }
    for (const [cell, type, level] of [['3,1', 'deco_golden_gate', 1], ['6,2', 'smithy', 3], ['6,5', 'barn_shed', 1],
      ['1,6', 'watchtower', 2], ['3,6', 'deco_lighthouse_mini', 1]] as const) structures[cell] = { type, level, placedAt: 0 };
    const home = { ...initial.islands.island_meadow, tier: 4, structures };
    home.enclosedCells = getEnclosedCells(home);
    const path = groundRoute(home, [3.5, .5], [3.5, 3.5], { passGates: true });
    if (!path.length || groundRoute(home, [3.5, .5], [3.5, 3.5]).length) throw Error('Invalid gate route');
    store.setState({ tutorialDismissed: true, soundEnabled: false, level: 8, coins: 50000,
      inventory: Object.fromEntries(Object.keys(initial.inventory).map(item => [item, 80])),
      dailyOrders: generateDailyOrders(initial.dailyOrders.dateKey, 8),
      islands: { ...initial.islands, island_meadow: home },
      collection: { discovered: ['chicken', 'cow', 'pig', 'sheep', 'alpaca', 'deer'], medals: 32,
        blueprints: [], unlockedPerks: ['deco_golden_gate', 'deco_lighthouse_mini'] },
      pirateRaid: { ...initial.pirateRaid, nextEligibleAt: Date.now() + 3600000 } });
    initial.buyAnimal('sheep');
    initial.recruitWorker('rancher');
    const s = store.getState();
    store.setState({ animals: [{ ...s.animals[0], x: 3.5, z: 4.5, inEnclosure: true, isAdult: true, hunger: 100, mood: 100 }],
      workers: [{ ...s.workers[0], x: 3.5, z: .5 }], toasts: [] });
    (window as any).path = path;
  });
}

async function checkChatClearance(page: Page) {
  const viewport = page.viewportSize()!;
  if (viewport.width > 768) await page.setViewportSize({ width: 1280, height: 900 });
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const width = page.viewportSize()!.width;
  const dock = page.locator('.p4-mini-chat');
  await dock.waitFor();
  const restingBottom = await dock.evaluate(el => el.getBoundingClientRect().bottom);
  for (const [tool, label] of [['建造', '选择建造物品'], ['养殖与果园', '购买畜牧'], ['果园', '选择果树']]) {
    await button(tool).click();
    const palette = page.locator('.palette[aria-label="' + label + '"]');
    await palette.waitFor();
    const top = await palette.evaluate(el => el.getBoundingClientRect().top);
    for (const selector of ['.p4-mini-chat', '.p4-dock-bubble']) {
      const rect = await page.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON());
      const gap = top - rect.bottom;
      assert.ok(gap >= 8 && rect.top >= 0 && rect.left >= 0 && rect.right <= width, width + ' ' + label + ' ' + selector + ' gap ' + gap);
      console.log(width, label, selector, gap + 'px');
      if (selector === '.p4-mini-chat') {
        if (tool === '建造') {
          const path = output + '/' + width + '-chat-build.png';
          await page.screenshot({ path, animations: 'disabled' });
          screenshots.push(path);
        }
        await button('折叠聊天').click();
      } else await button(/^展开港湾聊天/).click();
    }
  }
  await button('互动').click();
  await page.locator('.palette').waitFor({ state: 'detached' });
  assert.equal(await dock.evaluate(el => el.getBoundingClientRect().bottom), restingBottom);
  await page.setViewportSize(viewport);
}

async function exercise(page: Page, width: number) {
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const tab = (name: string | RegExp) => page.getByRole('tab', { name, exact: typeof name === 'string' });
  const close = () => page.locator('.modal-header .modal-close').click();
  const snapshot = async (label: string) => {
    await page.waitForTimeout(280);
    const overlap = await page.evaluate(() => {
      const inspector = document.querySelector('.p5-inspector')?.getBoundingClientRect();
      if (!inspector) return false;
      return [...document.querySelectorAll('.toast-feed .toast, .dock, .hud-left, .hud-right button')].some(node => {
        const bounds = node.getBoundingClientRect();
        return bounds.width && bounds.bottom > inspector.top && bounds.top < inspector.bottom &&
          bounds.right > inspector.left && bounds.left < inspector.right;
      });
    });
    if (overlap) errors.push(width + '-' + label + ' inspector overlaps HUD or notices');
    const overflow = await page.evaluate(() => {
      const check = 'html,body,.modal,.p2-panel-body,.p5-warehouse,.p5-shop-item,.p5-inspector,.trade-list,.order-card,.order-summary,.harbor-orders,.p4-hall,.p4-page';
      return Array.from(document.querySelectorAll<HTMLElement>(check)).filter(el => {
        const box = el.getBoundingClientRect();
        return el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || box.left < -1 || box.right > innerWidth + 1);
      }).map(el => [el.className || el.nodeName, el.scrollWidth, el.clientWidth]);
    });
    const path = output + '/' + width + '-' + label + '.png';
    await page.screenshot({ path, animations: 'disabled' });
    screenshots.push(path);
    if (overflow.length) errors.push(path + ' overflow ' + JSON.stringify(overflow));
    console.log(path, overflow.length ? overflow : 'OK');
  };
  await seedOffline(page);
  await page.waitForFunction(() => {
    const scene = (window as any).renderer.getState().scene;
    return ['golden-gate-arch', 'mini-lighthouse-glow', 'upgrade-badge-watchtower-lv2', 'upgrade-badge-smithy-lv3', 'upgrade-star-halo']
      .every(key => !!scene.getObjectByName(key)) && Math.abs(scene.getObjectByName('gate-leaf-3,1').rotation.y) > .5;
  });
  visuals[width] = await page.evaluate(() => {
    const { scene, gl } = (window as any).renderer.getState();
    return { angle: scene.getObjectByName('gate-leaf-3,1').rotation.y, right: scene.getObjectByName('golden-gate-right-leaf-3,1').rotation.y,
      textures: gl.info.memory.textures, path: (window as any).path };
  });
  await snapshot('island');
  await page.evaluate(() => {
    const store = (window as any).game;
    const s = store.getState();
    store.setState({ animals: [{ ...s.animals[0], hunger: 15 }], workers: [{ ...s.workers[0], x: 3.5, z: .5, state: 'idle', task: undefined }] });
  });
  await page.waitForFunction(() => {
    const worker = (window as any).game.getState().workers[0];
    const scene = (window as any).renderer.getState().scene;
    return worker.z > 2.9 && Math.abs(scene.getObjectByName('gate-leaf-3,1').rotation.y) < .05;
  });
  await page.locator('.hud-action.trade').click();
  assert.equal(await page.locator('.trade-tabs [role=tab]').count(), 3);
  await page.locator('.merchant-special').click();
  await snapshot('special');
  await page.locator('.special-row').getByRole('button', { name: '卖 1 份' }).click();
  assert.match(await page.locator('.merchant-special').innerText(), /19\s*\/\s*20/);
  await tab(/^出售活畜/).click();
  await snapshot('livestock');
  await tab(/^每日委托/).click();
  await snapshot('orders');
  await button(/免费刷新/).first().click();
  await button(/50 金币刷新/).first().click();
  for (let i = 0; i < 3; i++) await button('交付委托').first().click();
  await button('领取全清宝箱').click();
  await button(/今日宝箱已领取/).waitFor();
  await snapshot('completed');
  await close();
  await button('经营中心').click();
  await tab('仓库与图鉴').click();
  await tab('库存清单').click();
  await snapshot('warehouse');
  await tab('海岛图鉴').click();
  await snapshot('collection');
  await button('领取奖励').first().click();
  await tab('海盗').click();
  await button('前往勋章商店').click();
  await snapshot('shop');
  assert.equal(await page.locator('.p5-shop-item').count(), 6);
  for (const item of ['星辉秘制饲料', '雇员进修卷轴']) {
    await page.locator('.p5-shop-item').filter({ hasText: item }).getByRole('button', { name: '购买' }).click();
  }
  await tab('人员').click();
  await button(/进修升品/).scrollIntoViewIfNeeded();
  await snapshot('worker');
  await button(/进修升品/).click();
  assert.equal(await page.evaluate(() => (window as any).game.getState().workers[0].rarity), 'rare');
  const forge = page.locator('button[title*="打造海盗王弯刀"]');
  await forge.scrollIntoViewIfNeeded();
  assert.match((await forge.innerText()).replaceAll(',', ''), /1200[\s\S]*900/);
  await snapshot('forge');
  await close();
  await page.evaluate(() => {
    const s = (window as any).game.getState();
    s.selectAnimal(s.animals[0].id);
  });
  await button(/全岛投喂星辉饲料/).scrollIntoViewIfNeeded();
  await snapshot('feed');
  await button(/全岛投喂星辉饲料/).click();
  await button('关闭动物状态卡片').click();
  await page.evaluate(() => (window as any).game.getState().selectStructure({ islandId: 'island_meadow', key: '6,5' }));
  await snapshot('upgrade');
  await button('升级至 Lv.2').click();
  await snapshot('upgrade-level2');
  assert.ok(await page.locator('.structure-inspector').evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  await button('升级至 Lv.3').click();
  await page.waitForFunction(() => !!(window as any).renderer.getState().scene.getObjectByName('upgrade-badge-barn_shed-lv3'));
  await snapshot('max');
  await button('关闭设施卡片').click();
  await button('建造').click();
  await page.locator('.palette-item').filter({ hasText: '鎏金荣誉栅栏门' }).scrollIntoViewIfNeeded();
  await snapshot('build');
  await button('建造').click();
  await button('联机').click();
  await button('首次联机？创建账号').click();
  await page.getByLabel('岛主昵称', { exact: true }).fill('海港' + width);
  await page.getByLabel('账号', { exact: true }).fill('harbor' + width);
  await page.getByLabel('密码', { exact: true }).fill('phase5a-local-browser');
  let releaseProfile!: () => void;
  const profileGate = new Promise<void>(resolve => { releaseProfile = resolve; });
  await page.route('**/api/account/profile', async route => { await profileGate; await route.continue(); }, { times: 1 });
  await button('创建账号并载入云档').click();
  const avatar = page.locator('.p4-account-strip .p4-avatar');
  try { await avatar.getByLabel('正在加载岛主头像').waitFor(); }
  finally { releaseProfile(); }
  await avatar.locator('img').waitFor();
  await page.waitForFunction(() => (window as any).game.getState().onlineConnected);
  await close();
  await checkChatClearance(page);
  await page.locator('.hud-action.trade').click();
  await tab(/^每日委托/).click();
  await snapshot('missing');
  const order: DailyOrder = await page.evaluate(() => (window as any).game.getState().dailyOrders.orders[0]);
  const price = await supplyOrder(page, width, order);
  const missing = await page.locator('.order-item strong').first().innerText();
  await button('去市场采购').first().click();
  await page.waitForFunction(value => document.querySelector<HTMLInputElement>('[aria-label="搜索市场商品"]')?.value === value, missing);
  assert.equal(await tab('海港交易所').getAttribute('aria-selected'), 'true');
  await button('购买').waitFor();
  await snapshot('market');
  await button('购买').click();
  await page.getByText(/成交成功，支付/).waitFor();
  await close();
  await page.locator('.hud-action.trade').click();
  await tab(/^每日委托/).click();
  await page.locator('.order-card.basic').getByRole('button', { name: '交付委托' }).click();
  await page.locator('.order-card.basic.delivered').waitFor();
  await snapshot('online-delivered');
  await close();
  const sync = page.waitForResponse(res => res.url().endsWith('/api/save/sync') && res.request().method() === 'PUT');
  await button('保存进度').click();
  assert.equal((await sync).status(), 200);
  await page.getByText('海岛进度已同步到云端。').waitFor();
  const cloud = await page.evaluate(async () => {
    const { refreshOnlineSave } = await import('/src/engine/onlineApi.ts');
    const store = (window as any).game;
    await refreshOnlineSave(store.getState().marketIdentity);
    const s = store.getState();
    return { coins: s.coins, xp: s.xp, order: s.dailyOrders.orders[0], inventory: s.inventory };
  });
  assert.deepEqual(cloud.order, { ...order, completed: true });
  assert.equal(cloud.inventory[order.requirements[0].itemId], 0);
  assert.equal(cloud.inventory.fertilizer, 2);
  assert.equal(cloud.coins, 500 - price + order.rewardCoins);
  assert.equal(cloud.xp, order.rewardXp);
  trades[width] = { price, ...cloud };
}

await withTestDatabase('phase5a', async db => {
  const backend = createApp({ pool: db.pool, jwtSecret: 'phase5a-browser-isolated-test-secret', enableRateLimit: false });
  db.cleanup(() => backend.close());
  const url = await backend.listen({ host: '127.0.0.1', port: 0 });
  const vite = await createServer({ server: { host: '127.0.0.1', port: 0,
    proxy: { '/api': url, '/ws': { target: url.replace('http:', 'ws:'), ws: true } } }, clearScreen: false });
  db.cleanup(() => vite.close());
  await vite.listen();
  const address = vite.httpServer?.address();
  assert.ok(address && typeof address !== 'string');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  db.cleanup(() => browser.close());
  try {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 768 });
      page.setDefaultTimeout(15000);
      await page.addInitScript('window.__name = callback => callback');
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
      page.on('response', res => { if (res.status() >= 400) errors.push(res.status() + ' ' + res.url()); });
      page.on('requestfailed', req => { if (req.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(req.url()); });
      try {
        await page.goto('http://127.0.0.1:' + address.port, { waitUntil: 'networkidle' });
        await exercise(page, width);
      } catch (error) {
        await page.screenshot({ path: output + '/failure-' + width + '.png' });
        errors.push(String(error));
        throw error;
      } finally { await page.close(); }
    }
  } finally {
    await writeFile(output + '/report.json', JSON.stringify({ screenshots, errors, visuals, trades }, null, 2));
  }
  assert.deepEqual(errors, []);
  console.log('Phase 5A browser checks passed');
});
