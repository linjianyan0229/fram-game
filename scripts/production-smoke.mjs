import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

await mkdir('artifacts', { recursive: true });
const baseUrl = process.env.PRODUCTION_URL || 'http://127.0.0.1:4173/';
// A legacy-shaped snapshot makes this check independent of other QA scripts.
const legacyIsland=(id,unlocked,gridSize=8)=>({id,unlocked,gridSize,structures:{},enclosedCells:[]});
const fixture={version:1,state:{coins:5000,level:4,xp:900,activeIslandId:'island_meadow',cameraFocusTarget:[0,0,0],inventory:{wool:2,milk:2},barnInventory:{wool:0,milk:0},animals:[],islands:{island_meadow:legacyIsland('island_meadow',true),island_flower:legacyIsland('island_flower',true),island_tropical:legacyIsland('island_tropical',true,10)},marketBonus:{target:'wool',multiplier:1.3,headline:'验收热销',expiresAt:Date.now()+3600000},tutorialDismissed:true,soundEnabled:false,lastSavedAt:Date.now()}};
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = []; const warnings = []; const failures = []; const badResponses = [];
const connect = (page) => {
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); if (message.type() === 'warning') warnings.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => { if (request.failure()?.errorText !== 'net::ERR_ABORTED') failures.push({ url: request.url(), error: request.failure()?.errorText }); });
  page.on('response', (response) => { if (response.status() >= 400) badResponses.push({ url: response.url(), status: response.status() }); });
};
const balance = (page) => page.locator('#hud-coin-target').getAttribute('aria-label').then((text) => Number(text.replace(/[^0-9]/g, '')));
const parseCoinQuote = (text) => {
  const match = text.match(/([0-9,]+)\s*金币/);
  assert.ok(match, `无法从报价文本解析金币金额：${text}`);
  return Number(match[1].replaceAll(',', ''));
};
const parseAllSaleQuote = (text) => {
  const match = text.match(/全部可卖\s*([0-9,]+)\s*金币/);
  return match ? Number(match[1].replaceAll(',', '')) : parseCoinQuote(text);
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  connect(page);
  await page.addInitScript(() => {
    const NativeAudioContext = window.AudioContext;
    window.__toneStarts = 0;
    window.AudioContext = class extends NativeAudioContext {
      createOscillator() { const oscillator = super.createOscillator(); const start = oscillator.start.bind(oscillator); oscillator.start = (...args) => { window.__toneStarts += 1; return start(...args); }; return oscillator; }
    };
  });
  const response = await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  assert.equal(response.status(), 200);
  assert.equal(await balance(page), 500);
  assert.equal(await page.locator('canvas').count(), 1);
  await page.locator('.dock-button').filter({ hasText: '建造' }).click();
  await page.getByRole('button', { name: /木栅栏/ }).click();
  await page.mouse.click(710, 475);
  assert.equal(await balance(page), 490);
  await page.locator('.dock-button').filter({ hasText: '互动' }).click();
  await page.locator('.dock-button').filter({ hasText: '养殖' }).click();
  await page.getByRole('button', { name: /购买绵羊/ }).click();
  await page.getByRole('button', { name: /购买奶牛/ }).click();
  assert.equal(await balance(page), 260);
  const soundStarts = await page.evaluate(() => window.__toneStarts);
  assert.ok(soundStarts > 0);
  await page.getByRole('button', { name: '关闭音效', exact: true }).click();
  const soundBeforeMutedAction = await page.evaluate(() => window.__toneStarts);
  await page.getByRole('button', { name: /收购商船/ }).click();
  await page.getByRole('tab', { name: /出售活畜/ }).click();
  const firstAnimal = page.locator('.trade-row').first();
  const quoteText = await firstAnimal.locator('.trade-copy small').last().innerText();
  const quoted = parseCoinQuote(quoteText);
  await firstAnimal.getByRole('button', { name: '出售此只' }).click();
  assert.equal(await balance(page), 260 + quoted);
  assert.equal(await page.evaluate(() => window.__toneStarts), soundBeforeMutedAction);
  await page.getByRole('button', { name: /关闭老船长的收购商船/ }).click();
  await page.locator('.dock-button').filter({ hasText: '互动' }).click();
  await page.getByRole('button', { name: '关闭新手任务' }).click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('.tutorial').count(), 0);
  assert.equal(await page.getByRole('button', { name: '开启音效', exact: true }).count(), 1);
  await page.screenshot({ path: 'artifacts/production-desktop.png', fullPage: true });
  const migrated=await page.evaluate(()=>JSON.parse(localStorage.getItem('create-world-save-v2')));assert.equal(migrated.version,2);assert.equal(await page.locator('.dock-button').count(),6);
  const freshPlay = { saveVersion:2,sixTools:true,placedFence: true, boughtBothSpecies: true, livestockQuote: quoted, soundStarts, mutedAction: true, dismissalPersisted: true, coins: await balance(page) };

  const advanced = await browser.newPage({ viewport: { width: 1440, height: 900 } }); connect(advanced);
  await advanced.addInitScript((save) => { if (!sessionStorage.getItem('fixture-loaded')) { save.state.lastSavedAt = Date.now(); localStorage.setItem('create-world-save-v1', JSON.stringify(save)); sessionStorage.setItem('fixture-loaded', '1'); } }, fixture);
  await advanced.goto(baseUrl, { waitUntil: 'networkidle' });
  await advanced.getByRole('button', { name: '海图与切换岛屿' }).click();
  assert.equal(await advanced.locator('.island-row').count(), 4);
  assert.equal(await advanced.locator('.island-row').filter({hasText:'雪松冰原岛'}).getByRole('button').isDisabled(), true);
  await advanced.locator('.island-row').filter({ hasText: '椰风热岛' }).getByRole('button', { name: '前往此岛' }).click();
  await advanced.waitForTimeout(1900);
  await advanced.screenshot({ path: 'artifacts/production-tropical.png', fullPage: true });
  await advanced.getByRole('button', { name: /收购商船/ }).click();
  const milk = advanced.locator('.trade-row').filter({ hasText: '牛奶' });
  const produceQuote = parseAllSaleQuote(await milk.locator('.trade-copy small').first().innerText());
  const beforeProduceSale = await balance(advanced);
  await milk.getByRole('button', { name: '全部', exact: true }).click();
  assert.equal(await balance(advanced) - beforeProduceSale, produceQuote);
  await advanced.screenshot({ path: 'artifacts/production-merchant.png', fullPage: true });
  await advanced.getByRole('button', { name: /关闭老船长的收购商船/ }).click();
  await advanced.getByRole('button', { name: '重置存档', exact: true }).click();
  const resetDialog = advanced.getByRole('dialog');
  const resetButtons = await resetDialog.getByRole('button').allTextContents();
  await advanced.keyboard.press('Escape');
  assert.equal(await advanced.getByRole('dialog').count(), 0);
  const advancedPlay = { legacyThreeIslandsRestored: true, fourthIslandAvailable: true, tropicalRendered: true, produceQuote, exactPayout: true, resetCanCancel: true, resetButtons };

  await advanced.getByRole('button',{name:'经营中心'}).click();
  await advanced.getByRole('tab',{name:'设置',exact:true}).click();
  await advanced.getByRole('button',{name:'HD-2D 高清',exact:true}).click();
  assert.equal(await advanced.getByRole('button',{name:'HD-2D 高清',exact:true}).getAttribute('aria-pressed'),'true');
  await advanced.getByRole('button',{name:'经典体素',exact:true}).click();
  assert.equal(await advanced.getByRole('button',{name:'经典体素',exact:true}).getAttribute('aria-pressed'),'true');
  await advanced.keyboard.press('Escape');
  const sizes = [];
  for (const width of [320, 390, 768]) {
    const mobile = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true }); connect(mobile);
    await mobile.goto(baseUrl, { waitUntil: 'networkidle' });
    const dock=await mobile.locator('.dock-button').evaluateAll(buttons=>buttons.map(b=>({left:b.getBoundingClientRect().left,right:b.getBoundingClientRect().right,top:b.getBoundingClientRect().top})));assert.equal(dock.length,6);assert.ok(dock.every(b=>b.left>=0&&b.right<=width));
    await mobile.getByRole('button', { name: /收购商船/ }).click();
    await mobile.getByRole('dialog').waitFor();
    const box = await mobile.getByRole('dialog').evaluate((element) => ({ left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, doc: document.documentElement.scrollWidth, viewport: innerWidth }));
    assert.ok(box.doc <= box.viewport && box.scrollWidth <= box.clientWidth + 1, JSON.stringify(box));
    await mobile.getByRole('button', { name: /关闭老船长的收购商船/ }).click();
    await mobile.locator('.dock-button').filter({ hasText: '建造' }).click();
    const paletteHeight = await mobile.locator('.palette').evaluate((element) => element.getBoundingClientRect().height);
    assert.ok(paletteHeight <= 160);
    const collapse=mobile.getByRole('button',{name:'收起物品栏并返回互动模式'});const before=await collapse.boundingBox();await mobile.locator('.palette-scroll').evaluate(e=>e.scrollLeft=e.scrollWidth);const after=await collapse.boundingBox();assert.ok(before.x>=0&&after.x+after.width<=width&&Math.abs(before.x-after.x)<1);await collapse.click();
    await mobile.screenshot({ path: 'artifacts/production-mobile-' + width + '.png', fullPage: true });
    sizes.push({ width, modalNoOverflow: true, paletteHeight });
    await mobile.close();
  }
  const report = { baseUrl, title: await page.title(), status: response.status(), freshPlay, advancedPlay, sizes, errors, warnings, failures, badResponses };
  await writeFile('artifacts/production-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.equal(errors.length + failures.length + badResponses.length, 0);
} finally { await browser.close(); }
