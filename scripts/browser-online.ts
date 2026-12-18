import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { createApp } from '../server/src/app';
import { withTestDatabase } from './test-database';

// An isolated database and controllable server clock keep QA out of players' real saves.
await withTestDatabase('online', async database => {
let clock = Date.now();
const foundedAt = clock;
const backend = createApp({ pool: database.pool, jwtSecret: 'isolated-browser-acceptance-secret-32-plus', now: () => clock, enableRateLimit: false });
database.cleanup(() => backend.close());
const address = await backend.listen({ host: '127.0.0.1', port: 0 });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5189, strictPort: true, proxy: { '/api': address, '/ws': { target: address.replace('http:', 'ws:'), ws: true } } }, clearScreen: false });
database.cleanup(() => vite.close());
await vite.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
database.cleanup(() => browser.close());
const contexts = await Promise.all([browser.newContext({ viewport: { width: 1440, height: 900 } }), browser.newContext({ viewport: { width: 1440, height: 900 } })]);
const pages = await Promise.all(contexts.map(c => c.newPage()));
const errors: string[] = [];
const badAssets: string[] = [];
const events: Record<string, any[]> = { seller: [], buyer: [] };
const report: Record<string, unknown> = {};
let interruptingNetwork = false;
const expectedNetworkErrors: string[] = [];
await mkdir('artifacts', { recursive: true });

async function attach(page: Page) {
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map(x => x.name);
    const storeUrl = resources.find(x => x.includes('/src/store/useGameStore.ts'))!;
    (window as any).__store = (await import(storeUrl)).useGameStore;
    const apiUrl = resources.find(x => x.includes('/src/engine/onlineApi.ts'))!;
    (window as any).__online = await import(apiUrl);
    (window as any).__marketEvents = [];
    window.addEventListener('online-market-event', (event) => (window as any).__marketEvents.push((event as CustomEvent).detail));
  });
}
async function data(page: Page) {
  return page.evaluate(() => { const s = (window as any).__store.getState(); return { coins: s.coins, inventory: s.inventory, mode: s.playMode, id: s.marketIdentity?.id, level: s.level, xp: s.xp, survival: s.survival, pirateMode: s.serverPirateMode }; });
}
async function register(page: Page, username: string, nickname: string) {
  await page.addInitScript('window.__name = (fn) => fn');
  await page.goto('http://127.0.0.1:5189/', { waitUntil: 'networkidle' });
  await attach(page);
  await page.evaluate(() => { const s=(window as any).__store; s.setState({ coins: 1234, tutorialDismissed: true }); });
  await page.getByRole('button', { name: '联机', exact: true }).click();
  await page.getByRole('button', { name: '首次联机？创建账号' }).click();
  await page.getByLabel('岛主昵称', { exact: true }).fill(nickname);
  await page.getByLabel('账号', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill('island-browser-pass');
  await page.getByRole('button', { name: '创建账号并载入云档' }).click();
  await page.waitForFunction(() => (window as any).__store.getState().marketIdentity?.id);
  assert.equal((await data(page)).coins, 500, 'offline coins must never enter the independent online save');
  await page.waitForTimeout(250);
}
async function market(page: Page) { await page.getByRole('tab', { name: '海港交易所', exact: true }).click(); }
async function publish(page: Page, itemName: string, quantity: number, unitPrice: number) {
  await page.locator('.p4-publish-button').click();
  const drawer = page.locator('.p4-listing-drawer');
  // Match the exact catalog name, not a substring that also selects golden wool.
  await drawer.locator('.p4-choice-grid button').filter({ has: page.getByText(itemName, { exact: true }) }).click();
  await drawer.getByLabel('数量', { exact: true }).fill(String(quantity));
  await drawer.getByLabel('单价', { exact: true }).fill(String(unitPrice));
  await drawer.getByRole('button', { name: '确认发布挂单', exact: true }).click();
  await drawer.waitFor({ state: 'detached' });
  await page.locator('.p4-listing-card').waitFor();
}
async function save(page: Page) { return page.evaluate(async () => { const s=(window as any).__store.getState(); return (window as any).__online.syncOnlineSave(s.marketIdentity); }); }

try {
  for (const page of pages) {
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) { if(interruptingNetwork && /WebSocket|ERR_|network|fetch/i.test(m.text())) expectedNetworkErrors.push(m.text()); else errors.push(m.text()); } });
    page.on('response', r => { if (r.status() >= 400 && new URL(r.url()).pathname.startsWith('/assets/')) badAssets.push(r.url()); });
  }
  const [seller, buyer] = pages;
  await register(seller, 'browser_seller', '晨曦岛主');
  await register(buyer, 'browser_buyer', '海风岛主');
  report.modeIsolationOnLogin = { seller: await data(seller), buyer: await data(buyer) };
  // Produce preparation uses the real purchase and simulation code; the game UI handles all market actions.
  await seller.evaluate(() => { const store=(window as any).__store; assertLocal(store.getState().buyAnimal('sheep')); const s=store.getState(); store.setState({ animals:s.animals.map((a:any)=>({...a,readyProduceCount:2})), pirateRaid:{...s.pirateRaid,nextEligibleAt:Date.now()+3600000} }); store.getState().harvestAll(); function assertLocal(ok:boolean){if(!ok)throw new Error('Cannot prepare seller sheep');} });
  await market(seller);
  await publish(seller, '羊毛', 2, 25);
  assert.equal((await data(seller)).inventory.wool ?? 0, 0);
  await market(buyer);
  await buyer.locator('.p4-listing-card').waitFor();
  await buyer.getByRole('textbox', { name: '搜索市场商品' }).fill('不存在');
  assert.equal(await buyer.locator('.p4-listing-card').count(), 0);
  await buyer.getByRole('textbox', { name: '搜索市场商品' }).fill('羊毛');
  await buyer.getByRole('combobox', { name: '市场排序' }).selectOption('price_desc');
  await buyer.locator('.p4-listing-card').getByRole('button', { name: '购买', exact: true }).click();
  await buyer.waitForFunction(() => (window as any).__store.getState().inventory.wool === 2);
  assert.equal((await data(buyer)).coins, 450);
  await seller.waitForFunction(() => (window as any).__marketEvents.some((e:any)=>e.type==='mail_arrived'));
  await seller.getByRole('tab', { name: /^港湾邮箱/ }).click();
  await seller.locator('.p4-mail-card').getByRole('button', { name: '领取附件', exact: true }).click();
  await seller.waitForFunction(() => (window as any).__store.getState().coins === 468);
  assert.equal((await data(seller)).coins, 468); // 500 - 80 + (50 - floor(50*5%))
  report.trade = { gross: 50, tax: 2, net: 48, seller: await data(seller), buyer: await data(buyer) };
  report.websocketMailOnlyToSeller = await buyer.evaluate(() => !(window as any).__marketEvents.some((e:any)=>e.type==='mail_arrived'));
  assert.equal(report.websocketMailOnlyToSeller, true);
  // Listing cancellation must restore the exact stock.
  await publish(buyer, '羊毛', 1, 25);
  await buyer.locator('.p4-listing-card').getByRole('button', { name: '撤单', exact: true }).click();
  await buyer.waitForFunction(() => (window as any).__store.getState().inventory.wool === 2);
  report.cancelRestoredStock = true;
  // Keep a real browser offline while making a purchase, then reload with sync blocked.
  interruptingNetwork = true;
  await buyer.route('**/api/save/sync', route => route.abort('internetdisconnected'));
  await contexts[1].setOffline(true);
  const offlinePurchase = await buyer.evaluate(()=>{const store=(window as any).__store;const before=store.getState().coins;const bought=store.getState().buyAnimal('sheep');(window as any).__online.cacheOnlineProgress();const id=store.getState().marketIdentity.id;const cached=JSON.parse(localStorage.getItem('create-world-online-pending-v1:'+id)!);return {bought,before,after:store.getState().coins,pending:cached.state.coins};});
  assert.equal(offlinePurchase.bought,true);assert.equal(offlinePurchase.pending,370);
  await contexts[1].setOffline(false);
  await buyer.reload({waitUntil:'networkidle'});
  await attach(buyer);
  await buyer.waitForFunction(()=>(window as any).__store.getState().marketIdentity?.id && (window as any).__store.getState().coins===370);
  assert.equal((await data(buyer)).inventory.wool,2);
  await buyer.unroute('**/api/save/sync');
  await save(buyer);
  const persisted=await buyer.evaluate(async()=>{const s=(window as any).__store.getState();const r=await fetch('/api/save',{headers:{Authorization:'Bearer '+s.marketIdentity.token}});return r.json();});
  assert.equal((persisted.save.state??persisted.save).coins,370);
  report.disconnectedRecovery={...offlinePurchase,cloudCoins:370,reloaded:true};
  await buyer.waitForTimeout(300);
  interruptingNetwork = false;
  // Verify every board through the actual UI, including the expected cash ordering.
  await seller.getByRole('tab',{name:'海域榜单',exact:true}).click();
  const boardUI: Record<string,string[]>={};
  for(const label of ['现持金币','累计收益','岛主等级','当前存活','历史最长']){
    await seller.getByRole('tab',{name:label,exact:true}).click();
    await seller.waitForTimeout(250);
    boardUI[label]=await seller.locator('.p4-podium-card,.p4-board-row').allTextContents();
    assert.equal(boardUI[label].length,2);
  }
  await seller.getByRole('tab',{name:'现持金币',exact:true}).click();
  await seller.waitForTimeout(250);
  assert.match(await seller.locator('.p4-podium-card.place-1').innerText(), /晨曦岛主/);
  report.boardUI=boardUI;
  // Server time, rather than browser Date.now, controls pirate stage and rank.
  report.stages = [];
  for (const [days, stage] of [[3,'cozy'],[10,'normal'],[35,'danger']] as const) {
    clock = foundedAt + days * 86400000;
    await save(seller);
    const state = await data(seller);
    assert.equal(state.pirateMode, stage);
    const board = await seller.evaluate(async () => { const s=(window as any).__store.getState(); return (window as any).__online.getOnlineLeaderboard(s.marketIdentity,'survival','current'); });
    assert.equal(board.entries.find((e:any)=>e.playerId===state.id).survivalSeconds, days*86400);
    (report.stages as any[]).push({ days, stage: state.pirateMode, authoritativeSeconds: days*86400 });
  }
  // Refreshing a market tab must not overwrite unsynchronized play; explicit sync is serialized.
  await seller.evaluate(() => { const s=(window as any).__store; s.setState({ xp: 900, level:4, survival:{...s.getState().survival,fallen:true,hearthHp:0} }); s.getState().openPhase2Panel('pirates'); });
  await save(seller);
  await seller.getByRole('button', { name: '扬帆重建', exact: true }).click();
  await seller.waitForFunction(() => !(window as any).__store.getState().survival.fallen && (window as any).__store.getState().coins===500);
  const rebuilt=await data(seller);
  assert.equal(rebuilt.level,4); assert.equal(rebuilt.xp,900); assert.equal(rebuilt.survival.fallsCount,1); assert.equal(rebuilt.survival.bestSurvivalSeconds,35*86400); assert.equal(rebuilt.pirateMode,'cozy');
  const fresh=await seller.evaluate(async()=>{const s=(window as any).__store.getState();return (window as any).__online.loadOnlineSave(s.marketIdentity);});
  assert.equal((fresh.save.state ?? fresh.save).survival.fallen,false);
  assert.equal((fresh.save.state ?? fresh.save).animals.length,0);
  report.rebuild={...rebuilt,persistedFreshWorld:true};
  // Signing out restores the original offline snapshot, not a copy of the cloud economy.
  // Rebuilding leaves the business panel open; reopen the independent lobby.
  await seller.keyboard.press('Escape');
  await seller.getByRole('dialog').waitFor({ state: 'detached' });
  await seller.getByRole('button', { name: '联机', exact:true }).click();
  await seller.getByRole('tab', { name: '账号与云档', exact:true }).click();
  await seller.getByRole('button', { name: '退出联机并返回单机', exact:true }).click();
  await seller.waitForFunction(()=>(window as any).__store.getState().playMode==='offline');
  assert.equal((await data(seller)).coins,1234);
  report.offlineRestored=true;
  await seller.getByRole('button',{name:'联机',exact:true}).click();
  const loginSwitch = seller.locator('.p4-auth-card').getByRole('button', { name: '已有账号？登录', exact: true });
  if (await loginSwitch.isVisible()) await loginSwitch.click();
  await seller.getByLabel('账号',{exact:true}).fill('browser_seller');
  await seller.getByLabel('密码',{exact:true}).fill('island-browser-pass');
  await seller.getByRole('button',{name:'登录并载入云档',exact:true}).click();
  await seller.waitForFunction(()=>(window as any).__store.getState().marketIdentity?.id);
  assert.equal((await data(seller)).coins,500);
  report.loginRestored=true;
  // A stale browser receives the canonical cloud save and keeps its retry snapshot as a backup.
  const conflict=await seller.evaluate(async()=>{const store=(window as any).__store,identity=store.getState().marketIdentity,key='create-world-online-revision-v1:'+identity.id;localStorage.setItem(key,String(Number(localStorage.getItem(key))-1));store.setState({coins:501});let error='';try{await (window as any).__online.syncOnlineSave(identity);}catch(e){error=String(e);}return {error,coins:store.getState().coins,backup:Object.keys(localStorage).some(k=>k.startsWith('create-world-online-pending-v1:'+identity.id+':conflict:'))};});
  assert.match(conflict.error,/其他窗口/);assert.equal(conflict.coins,500);assert.equal(conflict.backup,true);report.revisionConflict=conflict;
  const racingContext=await browser.newContext({viewport:{width:1440,height:900}});const racer=await racingContext.newPage();
  racer.on('pageerror',e=>errors.push(e.message));
  await register(racer,'browser_racer','星河岛主');
  await seller.evaluate(()=>{const store=(window as any).__store;store.getState().buyAnimal('sheep');store.setState({animals:store.getState().animals.map((a:any)=>({...a,readyProduceCount:1}))});store.getState().harvestAll();});
  const listing=await seller.evaluate(async()=>{const s=(window as any).__store.getState();return (window as any).__online.createMarketListing(s.marketIdentity,{category:'produce',itemId:'wool',quantity:1,unitPrice:25});});
  const race=await Promise.all([buyer,racer].map(page=>page.evaluate(async id=>{const s=(window as any).__store.getState();try{await (window as any).__online.buyMarketListing(s.marketIdentity,id);return {won:true};}catch(error){return {won:false,error:String(error)};}},listing.listing.id)));
  assert.equal(race.filter(r=>r.won).length,1);assert.equal(race.filter(r=>!r.won).length,1);
  const buyerAfter=await data(buyer),racerAfter=await data(racer);
  assert.equal(buyerAfter.inventory.wool+racerAfter.inventory.wool,3);assert.equal(buyerAfter.coins+racerAfter.coins,845);
  const payouts=await seller.evaluate(async()=>{const s=(window as any).__store.getState();return (window as any).__online.getOnlineMail(s.marketIdentity);});
  assert.equal(payouts.mail.filter((m:any)=>!m.claimed).length,1);
  report.concurrentBrowserPurchase={outcomes:race,stockTotal:3,coinsTotal:845,sellerMail:1};
  await seller.screenshot({path:'artifacts/browser-online-seller.png',fullPage:true});
  await buyer.screenshot({path:'artifacts/browser-online-buyer.png',fullPage:true});
  events.seller=await seller.evaluate(()=>(window as any).__marketEvents);
  events.buyer=await buyer.evaluate(()=>(window as any).__marketEvents);
  // Account failures must always leave the original local island playable.
  async function assertOffline(page: Page, login: boolean) {
    await page.waitForFunction(() => (window as any).__store.getState().playMode === 'offline');
    assert.equal(await page.evaluate(() => localStorage.getItem('create-world-online-auth-v1')), null);
    assert.equal((await data(page)).coins, 1234);
    await page.locator('.p4-mini-chat, .p4-dock-bubble').waitFor({ state: 'detached' });
    if (login) {
      await page.getByRole('button', { name: '登录并载入云档' }).waitFor();
      await page.locator('.p4-auth-card [role=alert]').filter({ hasText: '请重新登录' }).waitFor();
    } else {
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.getByText(/云端同步失败，已强制退出联机/).waitFor();
    }
  }
  await seller.getByRole('tab', { name: '账号与云档' }).click();
  await seller.route('**/api/save/sync', route => route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } }));
  await seller.getByRole('button', { name: '退出联机并返回单机' }).click();
  await assertOffline(seller, false);
  await buyer.route('**/api/account/profile', route => route.fulfill({ status: 404, json: { error: { code: 'PLAYER_NOT_FOUND' } } }));
  await buyer.getByRole('tab', { name: '账号与云档' }).click();
  await assertOffline(buyer, true);
  await seller.evaluate(() => {
    localStorage.setItem('create-world-online-auth-v1', JSON.stringify({ id: 'expired-player', token: 'expired-test-session' }));
    localStorage.setItem('create-world-last-play-mode', 'online');
  });
  await seller.reload({ waitUntil: 'networkidle' });
  await attach(seller);
  await assertOffline(seller, true);
  report.sessionRecovery = { sync401: true, profile404: true, expiredOnStartup: true };
  report.events=events;report.expectedNetworkErrors=expectedNetworkErrors;report.consoleErrors=errors;report.assetErrors=badAssets;
  assert.equal(errors.length,0,errors.join('\n'));assert.equal(badAssets.length,0,badAssets.join('\n'));
  await writeFile('artifacts/browser-online-report.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} catch(error) {
  await pages[0].screenshot({path:'artifacts/browser-online-failure.png',fullPage:true}).catch(()=>{});
  console.error(error);process.exitCode=1;
}
});
