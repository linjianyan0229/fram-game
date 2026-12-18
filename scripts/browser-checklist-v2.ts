import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { createApp } from '../server/src/app';
import type { LeaderboardResponse } from '../shared/protocol';
import { ITEM_IDS, ITEM_NAMES } from '../src/engine/items';
import { withTestDatabase } from './test-database';

// This acceptance run uses an isolated database, browser profile and adjustable server clock.
await withTestDatabase('checklist', async database => {
let clock = Date.now();
const backend = createApp({ pool: database.pool, jwtSecret: 'checklist-v2-browser-only-secret-32-plus', now: () => clock, enableRateLimit: false });
database.cleanup(() => backend.close());
const address = await backend.listen({ host: '127.0.0.1', port: 0 });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5190, strictPort: true, proxy: { '/api': address, '/ws': { target: address.replace('http:', 'ws:'), ws: true } } }, clearScreen: false });
database.cleanup(() => vite.close());
await vite.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
database.cleanup(() => browser.close());
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(10000);
const errors: string[] = [];
const failed: string[] = [];
const badResponses: string[] = [];
const report: Record<string, unknown> = { date: new Date().toISOString(), viewport: '1440x900 + 390x844' };
const root = 'artifacts/checklist-v2';
await mkdir(root, { recursive: true });
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('requestfailed', request => { if (request.failure()?.errorText !== 'net::ERR_ABORTED') failed.push(request.url() + ' ' + request.failure()?.errorText); });
page.on('response', response => { if (response.status() >= 400) badResponses.push(response.status() + ' ' + response.url()); });

async function attach(target: Page) {
  await target.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(entry => entry.name);
    (window as any).__store = (await import(urls.filter(url => url.includes('/src/store/useGameStore.ts')).at(-1)!)).useGameStore;
    (window as any).__renderer = (await import(urls.find(url => url.includes('@react-three_fiber'))!))._roots.get(document.querySelector('canvas')).store;
  });
}
async function close() {
  if (await page.getByRole('dialog').count()) { await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' }); }
}
async function screenshot(name: string) { await page.screenshot({ path: root + '/' + name + '.png', fullPage: true }); }

async function paletteLayout(kind: '畜牧' | '果园') {
  const group = page.getByRole('group', { name: '畜牧与果园切换' });
  await group.getByRole('button', { name: kind, exact: true }).click();
  await page.locator('.palette-scroll').evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await page.waitForTimeout(120);
  const layout = await page.locator('.palette').evaluate(element => {
    const rect = (node: Element) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
    const group = element.querySelector('.palette-mode-switch')!;
    const scroll = element.querySelector('.palette-scroll')!;
    const last = scroll.lastElementChild!;
    const collapse = element.querySelector('.palette-collapse')!;
    const buttons = Array.from(group.querySelectorAll('button')).map(button => ({ ...rect(button), scrollWidth: button.scrollWidth, clientWidth: button.clientWidth, pressed: button.getAttribute('aria-pressed'), background: getComputedStyle(button).backgroundColor }));
    return { viewport: innerWidth, palette: rect(element), group: rect(group), groupScroll: group.scrollWidth - group.clientWidth, scroll: rect(scroll), last: rect(last), collapse: rect(collapse), buttons, paddingRight: getComputedStyle(scroll).paddingRight, cards: scroll.children.length };
  });
  assert.equal(layout.groupScroll, 0);
  assert.ok(layout.buttons.every(button => button.scrollWidth <= button.clientWidth && button.left >= layout.group.left && button.right <= layout.group.right));
  assert.equal(layout.buttons.filter(button => button.pressed === 'true').length, 1);
  assert.notEqual(layout.buttons[0].background, layout.buttons[1].background);
  assert.ok(layout.group.right + 4 <= layout.scroll.left);
  assert.ok(layout.scroll.right + 4 <= layout.collapse.left);
  assert.ok(layout.last.right <= layout.scroll.right - 3);
  assert.ok(layout.palette.left >= 0 && layout.palette.right <= layout.viewport);
  assert.equal(layout.cards, kind === '果园' ? 4 : 6);
  return layout;
}

async function project(position: number[]) {
  return page.evaluate(position => {
    const { camera, gl } = (window as any).__renderer.getState();
    const point = camera.position.clone().set(...position).project(camera);
    const rect = gl.domElement.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) / 2 * rect.width, y: rect.top + (1 - point.y) / 2 * rect.height };
  }, position);
}

try {
  const legacy = { version: 1, state: { coins: 5000, level: 3, xp: 350, tutorialDismissed: true, soundEnabled: false, lastSavedAt: Date.now(), animals: [{ id: 'v1-ready-sheep', species: 'sheep', islandId: 'island_meadow', x: 3.5, z: 3.5, facing: 1, ageSeconds: 0, isAdult: false, produceTimer: 0, readyProduceCount: 1, inEnclosure: false, nearTrough: false, createdAt: Date.now() }] } };
  await page.addInitScript(legacy => {
    (window as any).__name = (fn: unknown) => fn;
    if (!sessionStorage.getItem('v2-qa-started')) {
      localStorage.clear(); localStorage.setItem('create-world-save-v1', JSON.stringify(legacy)); sessionStorage.setItem('v2-qa-started', '1');
    }
  }, legacy);
  await page.goto('http://127.0.0.1:5190/', { waitUntil: 'networkidle' });
  await page.waitForSelector('canvas');
  await attach(page);
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ toasts: [], pirateRaid: { ...store.getState().pirateRaid, phase: 'peace', pirates: [], nextEligibleAt: Date.now() + 3600000 } }); });
  const before = await page.evaluate(() => { const s = (window as any).__store.getState(); return { level: s.level, xp: s.xp }; });
  assert.deepEqual(before, { level: 3, xp: 380 });
  await page.getByRole('button', { name: /一键收获/ }).click();
  const firstHarvest = await page.evaluate(() => { const s = (window as any).__store.getState(); return { level: s.level, xp: s.xp, modal: s.activeModal, notice: s.levelUpNotice, wool: s.inventory.wool }; });
  assert.deepEqual(firstHarvest, { level: 3, xp: 386, modal: null, notice: null, wool: 1 });
  report.legacyFirstHarvest = { before, after: firstHarvest };
  await screenshot('legacy-first-harvest');

  await page.evaluate(ids => { const store = (window as any).__store; const s = store.getState(); store.setState({ level: 8, xp: 10000, coins: 50000, animals: [], inventory: Object.fromEntries(ids.map(id => [id, 2])), pirateRaid: { ...s.pirateRaid, phase: 'peace', pirates: [], nextEligibleAt: Date.now() + 3600000 } }); }, ITEM_IDS);
  await page.getByRole('button', { name: /建造/, exact: true }).click();
  const buildNames = await page.locator('.palette-item strong').allTextContents();
  assert.equal(buildNames.length, 10);
  assert.equal(buildNames.indexOf('木栅栏门'), buildNames.indexOf('木栅栏') + 1, '木栅栏门 must sit immediately beside 木栅栏');
  assert.ok(buildNames.every(name => !/废墟|焦黑树桩/.test(name)));
  assert.ok(!/废墟|焦黑树桩/.test(await page.locator('.xp-block').getAttribute('title') ?? ''));
  await screenshot('build-catalog');
  await page.evaluate(() => (window as any).__store.setState({ activeModal: 'level', levelUpNotice: 1 }));
  assert.ok(!/废墟|焦黑树桩/.test(await page.getByRole('dialog').innerText()));
  await close();
  report.buildCatalog = { names: buildNames, upgradePreviewFiltered: true };

  await page.getByRole('button', { name: /收购商船，可售/ }).click();
  const merchantNames = (await page.locator('.trade-copy > strong').allTextContents()).map(text => text.split(' · 库存')[0]);
  assert.deepEqual(merchantNames, ITEM_IDS.map(id => ITEM_NAMES[id]));
  assert.equal(new Set(merchantNames).size, 21);
  await page.locator('.trade-row').filter({ has: page.getByAltText('羊毛', { exact: true }) }).getByRole('button', { name: '卖 1 份', exact: true }).click();
  await page.locator('.toast').filter({ hasText: /售出 羊毛 1 份/ }).waitFor();
  const toast = await page.locator('.toast').filter({ hasText: /售出 羊毛 1 份/ }).innerText();
  assert.ok(!/wool|milk/.test(toast));
  await page.locator('.trade-row').filter({ has: page.getByAltText('黄金仙桃', { exact: true }) }).scrollIntoViewIfNeeded();
  await screenshot('merchant-peach-names');
  await close();
  await page.getByRole('button', { name: '经营中心' }).click();
  await page.getByRole('tab', { name: '仓库与图鉴', exact: true }).click();
  await page.getByRole('tab', { name: '库存清单', exact: true }).click();
  const warehouse = (await page.locator('.p2-storage-item > span').allTextContents()).filter(text => Object.values(ITEM_NAMES).includes(text));
  assert.equal(warehouse.length, 21);
  assert.deepEqual([...warehouse].sort(), [...merchantNames].sort());
  await screenshot('warehouse-names');
  await close();
  report.localizedNames = { merchant: merchantNames, warehouse, toast };

  await page.getByRole('button', { name: '养殖与果园', exact: true }).click();
  const palettes = [];
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    palettes.push({ viewport, livestock: await paletteLayout('畜牧'), orchard: await paletteLayout('果园') });
    await screenshot('orchard-palette-' + viewport.width);
  }
  report.palettes = palettes;
  await page.getByRole('button', { name: '收起物品栏并返回互动模式' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ pirateRaid: { ...store.getState().pirateRaid, lastRaidReport: { outcome: 'defeated', coinsDelta: -12345, destroyedStructures: 4, killedAnimals: 3, killedWorkers: 2, hearthDamage: 100 } } }); store.getState().openPhase2Panel('pirates'); });
  const raidLayouts = [];
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.locator('.p2-report-grid').scrollIntoViewIfNeeded();
    const layout = await page.locator('.p2-report-grid').evaluate(grid => ({ gap: getComputedStyle(grid).gap, width: grid.clientWidth, scrollWidth: grid.scrollWidth, cells: Array.from(grid.children).map(cell => ({ width: cell.clientWidth, scrollWidth: cell.scrollWidth, background: getComputedStyle(cell).backgroundColor, border: getComputedStyle(cell).borderWidth })) }));
    assert.equal(layout.gap, '8px 14px');
    assert.equal(layout.cells.length, 5);
    assert.ok(layout.scrollWidth <= layout.width && layout.cells.every(cell => cell.scrollWidth <= cell.width && cell.background !== 'rgba(0, 0, 0, 0)'));
    raidLayouts.push({ viewport, ...layout });
    await screenshot('raid-report-' + viewport.width);
  }
  report.raidLayouts = raidLayouts;
  await close();
  await page.setViewportSize({ width: 1440, height: 900 });

  // Use actual projected canvas clicks at the eastern boundary in both render modes.
  const shore = [];
  for (const mode of ['voxel3d', 'billboard2d']) {
    for (const species of ['sheep', 'cow']) {
      await page.evaluate(({ mode, species }) => {
        const store = (window as any).__store;
        store.setState({ animals: [], renderMode: mode, activeModal: null, selectedAnimalId: null });
        if (!store.getState().buyAnimal(species)) throw new Error('Cannot prepare eastern animal');
        store.setState({ animals: store.getState().animals.map((animal: any) => ({ ...animal, x: 7.5, z: 5.5, isAdult: true, ageSeconds: 200, readyProduceCount: 0, socialUntil: Date.now() + 60000 })) });
      }, { mode, species });
      await page.waitForTimeout(450);
      const point = await project([3.5, 1.2, 1.5]);
      await page.mouse.click(point.x, point.y);
      const selected = await page.evaluate(() => { const s = (window as any).__store.getState(); return { selected: s.selectedAnimalId, expected: s.animals[0].id, modal: s.activeModal }; });
      assert.equal(selected.selected, selected.expected, JSON.stringify({ mode, species, point, selected }));
      assert.equal(selected.modal, null);
      await page.locator('.inspector').waitFor();
      shore.push({ mode, species, point, ...selected });
      await screenshot('east-shore-' + mode + '-' + species);
    }
  }
  report.eastShore = shore;
  // The ship body, coin and multiplier keep independent, usable hit targets.
  await page.evaluate(() => (window as any).__store.setState({ renderMode: 'voxel3d', selectedAnimalId: null, animals: [] }));
  await page.waitForTimeout(350);
  const shipTargets: Array<{ name: string; position: number[]; point: { x: number; y: number }; modal: string | null }> = [];
  report.shipTargets = shipTargets;
  for (const name of ['body', 'coin', 'multiplier']) {
    const position = await page.evaluate(name => {
      const { scene, camera } = (window as any).__renderer.getState();
      let target = scene.getObjectByName(name === 'body' ? 'merchant-ship-hull' : name === 'coin' ? 'merchant-coin-hit-target' : 'merchant-bonus-hit-target');
      if (!target && name === 'body') {
        let hullPoint: number[] | undefined;
        scene.getObjectByName('merchant-ship-model-3d')?.traverse((node: any) => {
          const part = node.userData.parts?.find((part: any) => part.name === 'merchant-ship-hull');
          if (!part) return;
          const positions = node.geometry.getAttribute('position');
          const point = camera.position.clone().set(0, 0, 0);
          for (let index = part.firstFace * 3; index < (part.firstFace + part.faceCount) * 3; index++) {
            point.x += positions.getX(index); point.y += positions.getY(index); point.z += positions.getZ(index);
          }
          point.divideScalar(part.faceCount * 3);
          hullPoint = node.localToWorld(point).toArray();
        });
        if (!hullPoint) throw new Error('Ship hull missing from merged geometry');
        return hullPoint;
      }
      if (!target) throw new Error('Ship target missing: ' + name);
      return target.getWorldPosition(camera.position.clone()).toArray();
    }, name);
    const point = await project(position);
    await page.mouse.click(point.x, point.y);
    shipTargets.push({ name, position, point, modal: await page.evaluate(() => (window as any).__store.getState().activeModal) });
    await page.getByRole('dialog', { name: '老船长的收购商船' }).waitFor({ timeout: 4000 });
    await close();
  }
  report.shipTargets = shipTargets;

  // Register against the isolated real backend, then verify both survival boards at exact boundaries.
  await page.getByRole('button', { name: '联机', exact: true }).click();
  const riskGuide = await page.locator('.p4-risk-guide').innerText();
  assert.match(riskGuide, /0–7 天[\s\S]*治愈[\s\S]*7–30 天[\s\S]*普通[\s\S]*30 天后[\s\S]*危险/);
  await page.getByRole('button', { name: '首次联机？创建账号' }).click();
  await page.getByLabel('岛主昵称', { exact: true }).fill('巡检岛主');
  await page.getByLabel('账号', { exact: true }).fill('checklist_v2');
  await page.getByLabel('密码', { exact: true }).fill('checklist-v2-pass');
  await page.getByRole('button', { name: '创建账号并载入云档' }).click();
  await page.waitForFunction(() => (window as any).__store.getState().marketIdentity?.id);
  const foundedAt = clock;
  await page.getByRole('tab', { name: '港湾总览', exact: true }).click();
  await page.locator('.p4-progress-labels').waitFor();
  const milestones = await page.locator('.p4-progress-labels span').allTextContents();
  assert.deepEqual(milestones, ['0 天', '7 天', '30 天']);
  await page.getByRole('tab', { name: '海域榜单', exact: true }).click();
  const boards = [];
  for (const [age, stage] of [[0, '治愈'], [7 * 86400000 - 1000, '治愈'], [7 * 86400000, '普通'], [30 * 86400000 - 1000, '普通'], [30 * 86400000, '危险']] as const) {
    clock = foundedAt + age;
    // The new hall exposes the server stage in its account strip, not a row icon.
    // Synchronize after advancing the isolated server clock before reading it.
    const synced = page.waitForResponse(response => new URL(response.url()).pathname === '/api/save/sync' && response.request().method() === 'PUT' && response.ok());
    await page.getByRole('button', { name: '同步云档', exact: true }).click();
    await synced;
    const stageChip = page.locator('.p4-account-strip .p4-stage-chip').filter({ hasText: stage + '海域' });
    await stageChip.waitFor();
    for (const label of ['当前存活', '历史最长']) {
      const tab = label === '当前存活' ? 'current' : 'best';
      const response = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/leaderboard/survival' && url.searchParams.get('tab') === tab && response.ok();
      });
      await page.getByRole('tab', { name: label, exact: true }).click();
      const result = await (await response).json() as LeaderboardResponse;
      const ownEntry = result.entries.find(entry => entry.nickname === '巡检岛主');
      assert.ok(ownEntry, 'the authenticated islander must remain on both survival boards');
      assert.equal(ownEntry.survivalSeconds, Math.floor(age / 1000));
      assert.equal(ownEntry.pirateStage, { 治愈: 'cozy', 普通: 'normal', 危险: 'danger' }[stage]);
      await page.locator('.p4-podium-card,.p4-board-row').filter({ hasText: '巡检岛主' }).waitFor();
      const chip = await stageChip.innerText();
      assert.match(chip, new RegExp(stage + '海域'));
      boards.push({ ageMs: age, board: label, guide: riskGuide, milestones, stage: chip, serverStage: ownEntry.pirateStage });
      if (age === 30 * 86400000) await screenshot('survival-' + (label === '当前存活' ? 'current' : 'best'));
    }
  }
  report.survivalBoards = boards;
  // Marketplace labels use the same catalog without submitting synthetic inventory to the server.
  await page.evaluate(ids => { const store = (window as any).__store; store.setState({ inventory: Object.fromEntries(ids.map(id => [id, 1])) }); }, ITEM_IDS);
  await page.getByRole('tab', { name: '海港交易所', exact: true }).click();
  await page.locator('.p4-publish-button').click();
  const drawer = page.locator('.p4-listing-drawer');
  await drawer.waitFor();
  await drawer.locator('.p4-choice-categories').getByRole('button', { name: '全部', exact: true }).click();
  const marketNames = await drawer.locator('.p4-choice-grid button > span:not(.item-icon-badge)').allTextContents();
  assert.deepEqual(marketNames, merchantNames);
  report.marketNames = marketNames;
  await screenshot('market-catalog');
  assert.deepEqual(errors, []); assert.deepEqual(failed, []); assert.deepEqual(badResponses, []);
  report.passed = true;
} catch (error) {
  report.passed = false; report.failure = String(error);
  await screenshot('failure').catch(() => undefined);
  console.error(error); process.exitCode = 1;
} finally {
  report.consoleErrors = errors; report.failedRequests = failed; report.httpErrors = badResponses;
  await writeFile(root + '/report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, failure: report.failure, shipTargets: report.shipTargets, boards: report.survivalBoards, consoleErrors: errors, failedRequests: failed, httpErrors: badResponses, report: root + '/report.json' }, null, 2));
}
});
