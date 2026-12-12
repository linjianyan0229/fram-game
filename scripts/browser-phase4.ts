import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { createApp } from '../server/src/app';
import { withTestDatabase } from './test-database';

const output = 'artifacts/phase4';
await mkdir(output, { recursive: true });
const report: Record<string, any> = {
  startedAt: new Date().toISOString(),
  browser: 'Installed Google Chrome via Playwright',
  database: 'isolated random PostgreSQL schema',
  ports: {},
  offlineApiCalls: [],
  apiCalls: [],
  consoleErrors: [],
  atlasRequests: [],
  pageErrors: [],
  badResponses: [],
  requestFailures: [],
  screenshots: [],
};
const onlineReady = new WeakSet<Page>();

await withTestDatabase('phase4_browser', async database => {
  let serverClock = Date.now();
  const backend = createApp({
    pool: database.pool,
    jwtSecret: 'phase4-browser-isolated-acceptance-secret-32',
    now: () => serverClock,
    enableRateLimit: false,
  });
  database.cleanup(() => backend.close());
  const backendAddress = await backend.listen({ host: '127.0.0.1', port: 0 });
  const vite = await createServer({
    configFile: 'vite.config.ts',
    server: {
      host: '127.0.0.1', port: 0, strictPort: false,
      proxy: { '/api': backendAddress, '/ws': { target: backendAddress.replace('http:', 'ws:'), ws: true } },
    },
    clearScreen: false,
  });
  database.cleanup(() => vite.close());
  await vite.listen();
  const viteAddress = vite.httpServer?.address();
  if (!viteAddress || typeof viteAddress === 'string') throw new Error('Vite did not bind a TCP port');
  const baseUrl = `http://127.0.0.1:${(viteAddress as AddressInfo).port}`;
  report.ports = { backend: backendAddress, vite: baseUrl };

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  database.cleanup(() => browser.close());
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const guest = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const [alice, bob] = await Promise.all([desktop.newPage(), guest.newPage()]);
  for (const page of [alice, bob]) {
    page.setDefaultTimeout(15_000);
    await page.addInitScript('window.__name = (callback) => callback;');
    page.on('pageerror', error => report.pageErrors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') report.consoleErrors.push(message.text());
    });
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.pathname.startsWith('/api/')) report.apiCalls.push({ status: response.status(), method: response.request().method(), path: url.pathname });
      if (response.status() >= 400) report.badResponses.push({ status: response.status(), url: response.url() });
    });
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/') && !onlineReady.has(page)) report.offlineApiCalls.push(`${request.method()} ${url.pathname}`);
      if (/\/assets\/sprites\/anim\/(chicken|sheep|cow|pig|alpaca|deer|rancher|gardener|guard)\/atlas_(16dir|states)\.png$/.test(url.pathname)) report.atlasRequests.push(url.pathname);
    });
    page.on('requestfailed', request => {
      const failure = request.failure()?.errorText ?? 'unknown';
      if (failure !== 'net::ERR_ABORTED') report.requestFailures.push({ url: request.url(), failure });
    });
  }

  const snap = async (page: Page, name: string) => {
    const path = `${output}/${name}.png`;
    await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    report.screenshots.push(path);
  };
  const attachStore = async (page: Page) => page.evaluate(async () => {
    const module = await import('/src/store/useGameStore.ts');
    (window as any).__phase4Store = module.useGameStore;
    const urls = performance.getEntriesByType('resource').map(entry => entry.name);
    const fiberUrl = urls.find(url => url.includes('@react-three_fiber'));
    if (fiberUrl) {
      const fiber = await import(fiberUrl);
      (window as any).__phase4Renderer = fiber._roots.get(document.querySelector('canvas'))?.store;
    }
  });
  const openOnline = async (page: Page) => {
    await page.getByRole('button', { name: '联机', exact: true }).click();
    await page.getByRole('dialog').waitFor();
  };
  const register = async (page: Page, username: string, nickname: string) => {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await attachStore(page);
    await page.waitForSelector('canvas');
    const hudWidth = await page.locator('#game-hud').evaluate(node => node.getBoundingClientRect().width);
    if (report.hudDesktopWidth === undefined) report.hudDesktopWidth = hudWidth;
    await openOnline(page);
    await page.getByRole('button', { name: '首次联机？创建账号' }).click();
    await page.getByLabel('岛主昵称', { exact: true }).fill(nickname);
    await page.getByLabel('账号', { exact: true }).fill(username);
    await page.getByLabel('密码', { exact: true }).fill('phase4-browser-password');
    onlineReady.add(page);
    await page.getByRole('button', { name: '创建账号并载入云档' }).click();
    await page.waitForFunction(() => Boolean((window as any).__phase4Store?.getState().marketIdentity?.id));
    await page.waitForFunction(() => (window as any).__phase4Store.getState().onlineConnected === true);
    await page.getByRole('tab', { name: '社交与好友', exact: true }).waitFor();
    await page.waitForTimeout(250);
    return page.evaluate(() => (window as any).__phase4Store.getState().marketIdentity as { id: string; username: string; nickname: string });
  };

  try {
    await Promise.all([alice.goto(baseUrl, { waitUntil: 'networkidle' }), bob.goto(baseUrl, { waitUntil: 'networkidle' })]);
    // Both new guests must render and remain offline without touching authenticated APIs.
    await Promise.all([attachStore(alice), attachStore(bob)]);
    await Promise.all([alice.waitForSelector('canvas'), bob.waitForSelector('canvas')]);
    await alice.waitForTimeout(400);
    const beforeRegistration = report.apiCalls.length;
    report.offlineGuest = await Promise.all([alice, bob].map(page => page.evaluate(() => ({
      mode: (window as any).__phase4Store.getState().playMode,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: innerWidth,
    }))));
    assert.ok(report.offlineGuest.every((entry: any) => entry.mode === 'offline'));
    assert.equal(report.apiCalls.length, beforeRegistration, 'offline guest startup must not call online APIs');

    const [aliceIdentity, bobIdentity] = await Promise.all([
      register(alice, 'phase4_alice', '晨曦岛主'),
      register(bob, 'phase4_bob', '海风岛主'),
    ]);
    // Seed the isolated PostgreSQL fixture's legitimate balance before the
    // browser-only scene setup creates test animals/workers with store actions.
    await database.pool.query('UPDATE players SET coins = 100000, total_earned = 100000 WHERE id = ANY($1::text[])', [[aliceIdentity.id, bobIdentity.id]]);
    report.accounts = [aliceIdentity, bobIdentity].map(({ id, username, nickname }) => ({ id, username, nickname }));
    assert.deepEqual(report.offlineApiCalls, []);

    // Validate the desktop HUD, lobby tabs, account avatar controls and local icon assets.
    const hud = await alice.evaluate(() => {
      const root = document.getElementById('game-hud')!;
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('.hud-action')];
      const business = buttons.find(button => button.getAttribute('aria-label') === '经营中心')!;
      const online = buttons.find(button => button.getAttribute('aria-label') === '联机')!;
      const a = business.getBoundingClientRect(), b = online.getBoundingClientRect();
      return { width: root.getBoundingClientRect().width, documentWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth, businessX: a.x, onlineX: b.x, businessIndex: buttons.indexOf(business), onlineIndex: buttons.indexOf(online) };
    });
    report.hudDesktop = hud;
    assert.ok(hud.onlineIndex === hud.businessIndex + 1, 'online action sits immediately after business action');
    assert.ok(hud.documentWidth <= hud.viewportWidth, 'desktop layout must not overflow horizontally');

    await alice.getByRole('tab', { name: '账号与云档', exact: true }).click();
    await alice.locator('.p4-avatar-picker').waitFor();
    report.avatarPicker = await alice.locator('.p4-avatar-picker button').count();
    assert.equal(report.avatarPicker, 8, 'all eight allowed avatar choices render');
    const avatarImages = await alice.locator('.p4-avatar-picker img').evaluateAll(images => images.map(image => ({
      src: (image as HTMLImageElement).getAttribute('src'), loaded: (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0,
    })));
    assert.ok(avatarImages.length === 8 && avatarImages.every(item => item.loaded), JSON.stringify(avatarImages));
    await alice.locator('.p4-avatar-picker button').nth(1).click();
    await alice.locator('.p4-feedback.success').filter({ hasText: '头像已更换' }).waitFor();

    // Social interaction stays in the real browser UI and authenticates as each account.
    await alice.getByRole('tab', { name: '社交与好友', exact: true }).click();
    await alice.getByLabel('搜索岛主').fill(bobIdentity.nickname);
    await alice.getByRole('button', { name: '搜索岛主', exact: true }).click();
    const searchRow = alice.locator('.p4-person-row').filter({ hasText: bobIdentity.username });
    await searchRow.waitFor();
    await searchRow.getByRole('button', { name: /加好友/ }).click();
    await alice.getByRole('status').filter({ hasText: '发送好友申请' }).waitFor();

    await bob.getByRole('tab', { name: /^社交与好友/ }).click();
    const incoming = bob.locator('.p4-person-row').filter({ hasText: aliceIdentity.nickname });
    await incoming.getByRole('button', { name: '接受', exact: true }).waitFor();
    await incoming.getByRole('button', { name: '接受', exact: true }).click();
    await bob.getByRole('heading', { name: '我的好友' }).waitFor();
    const bobFriend = bob.locator('.p4-social-grid .p4-social-block').filter({ hasText: '我的好友' }).locator('.p4-person-row').filter({ hasText: aliceIdentity.nickname });
    await bobFriend.getByRole('button', { name: /私聊/ }).waitFor();
    report.friendship = { requestedBy: aliceIdentity.username, acceptedBy: bobIdentity.username };

    // World channel is delivered live to the other browser; friend-channel and DM are isolated to the pair.
    const aliceWorldHistory = alice.waitForResponse(response => response.url().includes('/api/chat/messages?channel=world') && response.status() === 200);
    const bobWorldHistory = bob.waitForResponse(response => response.url().includes('/api/chat/messages?channel=world') && response.status() === 200);
    await Promise.all([
      alice.getByRole('tab', { name: '港湾聊天', exact: true }).click(),
      bob.getByRole('tab', { name: '港湾聊天', exact: true }).click(),
      aliceWorldHistory, bobWorldHistory,
    ]);
    await alice.getByLabel('聊天消息', { exact: true }).fill('phase4-world-realtime-01');
    await alice.getByRole('button', { name: '发送', exact: true }).click();
    await bob.locator('.p4-message-list').getByText('phase4-world-realtime-01', { exact: true }).waitFor();

    const aliceFriendsHistory = alice.waitForResponse(response => response.url().includes('/api/chat/messages?channel=friends') && response.status() === 200);
    const bobFriendsHistory = bob.waitForResponse(response => response.url().includes('/api/chat/messages?channel=friends') && response.status() === 200);
    await Promise.all([
      alice.getByRole('button', { name: /好友频道/ }).click(),
      bob.getByRole('button', { name: /好友频道/ }).click(),
      aliceFriendsHistory, bobFriendsHistory,
    ]);
    await bob.getByLabel('聊天消息', { exact: true }).fill('phase4-friends-realtime-01');
    await bob.getByRole('button', { name: '发送', exact: true }).click();
    await alice.locator('.p4-message-list').getByText('phase4-friends-realtime-01', { exact: true }).waitFor();

    await Promise.all([
      alice.getByRole('button', { name: /世界频道/ }).click(),
      bob.getByRole('button', { name: /世界频道/ }).click(),
    ]);
    await alice.getByRole('tab', { name: '社交与好友', exact: true }).click();
    const aliceFriend = alice.locator('.p4-social-grid .p4-social-block').filter({ hasText: '我的好友' }).locator('.p4-person-row').filter({ hasText: bobIdentity.nickname });
    const aliceDmHistory = alice.waitForResponse(response => response.url().includes('/api/chat/messages?channel=dm') && response.status() === 200);
    await aliceFriend.getByRole('button', { name: /私聊/ }).click();
    await alice.getByLabel('聊天消息', { exact: true }).waitFor();
    await aliceDmHistory;
    await bob.getByRole('tab', { name: '社交与好友', exact: true }).click();
    const bobFriendRow = bob.locator('.p4-social-grid .p4-social-block').filter({ hasText: '我的好友' }).locator('.p4-person-row').filter({ hasText: aliceIdentity.nickname });
    const bobDmHistory = bob.waitForResponse(response => response.url().includes('/api/chat/messages?channel=dm') && response.status() === 200);
    await bobFriendRow.getByRole('button', { name: /私聊/ }).click();
    await bobDmHistory;
    await bob.getByLabel('聊天消息', { exact: true }).fill('phase4-dm-realtime-01');
    await bob.getByRole('button', { name: '发送', exact: true }).click();
    await alice.locator('.p4-message-list').getByText('phase4-dm-realtime-01', { exact: true }).waitFor();
    report.realtimeChat = { world: true, friends: true, dm: true };
    await snap(alice, 'desktop-live-dm');

    // Prepare a real rendered enclosure with one gate and sprites for all 11 atlas entities.
    await alice.evaluate(async () => {
      const store = (window as any).__phase4Store;
      const { getEnclosedCells } = await import('/src/engine/enclosure.ts');
      const { groundRoute } = await import('/src/engine/navigation.ts');
      let state = store.getState();
      store.setState({ coins: 100000, level: 8, activeModal: null, phase2Panel: null, tutorialDismissed: true,
        islands: { ...state.islands, island_meadow: { ...state.islands.island_meadow, unlocked: true, tier: 4 } },
        pirateRaid: { ...state.pirateRaid, phase: 'peace', pirates: [], nextEligibleAt: Date.now() + 3600000 } });
      for (const species of ['chicken', 'sheep', 'cow', 'pig', 'alpaca', 'deer']) {
        if (!store.getState().buyAnimal(species)) throw new Error('Failed to prepare ' + species);
      }
      for (const role of ['rancher', 'gardener', 'guard']) {
        if (!store.getState().recruitWorker(role)) throw new Error('Failed to prepare ' + role);
      }
      state = store.getState();
      const structures: Record<string, any> = {};
      for (let x = 1; x <= 6; x++) {
        structures[`${x},1`] = { type: x === 3 ? 'fence_gate' : 'fence', placedAt: 0 };
        structures[`${x},6`] = { type: 'fence', placedAt: 0 };
      }
      for (let z = 2; z < 6; z++) {
        structures[`1,${z}`] = { type: 'fence', placedAt: 0 };
        structures[`6,${z}`] = { type: 'fence', placedAt: 0 };
      }
      const enclosedCells = getEnclosedCells({ gridSize: 8, structures });
      const gatedIsland = { ...state.islands.island_meadow, structures, enclosedCells };
      const passable = groundRoute(gatedIsland, [3.5, .5], [3.5, 3.5], { passGates: true });
      const closed = groundRoute(gatedIsland, [3.5, .5], [3.5, 3.5], { passGates: false });
      if (!enclosedCells.includes('3,3') || !passable.length || closed.length) throw new Error('Fence-gate enclosure/pathing acceptance failed');
      const current = store.getState();
      store.setState({ activeIslandId: 'island_meadow', cameraFocusTarget: [0, 0, 0],
        islands: { ...current.islands, island_meadow: gatedIsland },
        animals: current.animals.map((animal: any, index: number) => ({ ...animal, islandId: 'island_meadow', x: 2.5 + (index % 3), z: 2.5 + Math.floor(index / 3), isAdult: true, ageSeconds: 9999, readyProduceCount: 1, inEnclosure: true, socialUntil: Date.now() + 60000 })),
        workers: current.workers.map((worker: any, index: number) => ({ ...worker, islandId: 'island_meadow', x: 3.5 + index * .12, z: .55, state: 'idle' })) });
    });
    await alice.waitForTimeout(1400);
    const visual = await alice.evaluate(() => {
      const canvas = document.querySelector('canvas')!;
      const urls = performance.getEntriesByType('resource').map(entry => entry.name);
      const store = (window as any).__phase4Store;
      const root = (window as any).__phase4Renderer?.getState();
      if (!root) throw new Error('React Three Fiber renderer root is unavailable');
      const { scene, gl } = root;
      const sprites: Record<string, any> = {};
      scene.traverse((node: any) => {
        if (node.name.startsWith('sprite-body-')) sprites[node.name.replace('sprite-body-', '')] = {
          visible: node.visible, mode: node.userData.spriteMode, atlasType: node.userData.atlasType,
          directions: node.userData.directions, assetPath: node.userData.assetPath,
          state: node.userData.state, dirIndex: node.userData.dirIndex, sector: node.userData.sector,
          texture: node.material.map?.image ? [node.material.map.image.width, node.material.map.image.height] : null,
        };
      });
      const gate = scene.getObjectByName('fence-gate-island_meadow-3,1');
      const gateLeaf = gate?.getObjectByName('gate-leaf-3,1');
      const tex = gl.info.memory.textures;
      return { canvas: [canvas.width, canvas.height], spriteCount: Object.keys(sprites).length, sprites,
        gatePositioned: Boolean(gate), gateLeaf: Boolean(gateLeaf), gateAngle: gateLeaf?.rotation.y ?? null, textures: tex,
        manifestAtlasRequests: urls.filter(url => /\/assets\/sprites\/anim\/(chicken|sheep|cow|pig|alpaca|deer|rancher|gardener|guard)\/atlas_(16dir|states)\.png/.test(new URL(url).pathname)).map(url => new URL(url).pathname),
        enclosure: store.getState().islands.island_meadow.enclosedCells.length };
    });
    // R3F exposes its root on the canvas. Resolve it after the React scene mounts.
    report.worldVisuals = visual;
    assert.ok(visual.spriteCount >= 9, JSON.stringify(visual.sprites));
    const renderedSprites = Object.values(visual.sprites) as any[];
    assert.ok(renderedSprites.every((sprite: any) => sprite.directions === 16),
      'every displayed entity must retain the 16-direction orientation model, including action-atlas frames');
    assert.ok(renderedSprites.every((sprite: any) => /\/atlas_(16dir|states)\.png$/.test(sprite.assetPath ?? '')),
      'each displayed entity must use its 16-direction or action-state atlas');
    assert.ok(renderedSprites.some((sprite: any) => sprite.assetPath?.endsWith('/atlas_16dir.png')),
      'at least one idle/moving entity must render from the 16-direction atlas');
    assert.ok(renderedSprites.some((sprite: any) => sprite.assetPath?.endsWith('/atlas_states.png')),
      'happy/resting entities must render from their action-state atlases');
    assert.equal(visual.gatePositioned, true);
    assert.equal(visual.gateLeaf, true);
    assert.ok(report.atlasRequests.some((path: string) => path.endsWith('/sheep/atlas_16dir.png')),
      'the sheep direction atlas must be requested as an island entity is mounted');
    assert.ok(visual.enclosure > 0);
    await alice.keyboard.press('F3');
    await alice.getByTestId('performance-panel').waitFor({ state: 'visible' });
    await alice.waitForFunction(() => Boolean((window as any).__phase4Renderer?.getState().scene.userData.performance));
    report.performance = await alice.evaluate(() => {
      const scene = (window as any).__phase4Renderer.getState().scene;
      return { ...scene.userData.performance, panel: document.querySelector('[data-testid="performance-panel"]')?.textContent };
    });
    assert.ok(report.performance.textures <= 45, JSON.stringify(report.performance));
    assert.match(report.performance.panel, /Textures\s+\d+\s*\/\s*45/);
    await alice.keyboard.press('F3');
    await snap(alice, 'desktop-gate-sprites');

    // 390×844 and compact 320×390 HUD/browser checks.
    await alice.getByRole('button', { name: '联机', exact: true }).click();
    await alice.getByRole('dialog').waitFor();
    await alice.getByRole('tab', { name: '港湾聊天', exact: true }).click();
    await alice.locator('.p4-chat-layout').waitFor();
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 390 }]) {
      await alice.setViewportSize(viewport);
      await alice.waitForTimeout(350);
      const dimensions = await alice.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth,
        hud: document.getElementById('game-hud')?.getBoundingClientRect().width ?? 0,
        dialog: document.querySelector<HTMLElement>('[role="dialog"]')?.getBoundingClientRect().width ?? null }));
      report.mobile ??= [];
      report.mobile.push({ ...viewport, ...dimensions });
      assert.ok(dimensions.document <= viewport.width, `horizontal overflow at ${viewport.width}px: ${JSON.stringify(dimensions)}`);
      const dialog = alice.getByRole('dialog');
      const bounds = await dialog.evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
      assert.ok(bounds.scroll <= bounds.width + 1, `lobby overflow at ${viewport.width}px: ${JSON.stringify(bounds)}`);
      const chat = await alice.locator('.p4-chat-layout').evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
      assert.ok(chat.scroll <= chat.width + 1, `chat overflow at ${viewport.width}px: ${JSON.stringify(chat)}`);
      await snap(alice, `mobile-${viewport.width}x${viewport.height}`);
    }

    assert.deepEqual(report.offlineApiCalls, []);
    assert.deepEqual(report.badResponses, [], JSON.stringify(report.badResponses));
    assert.deepEqual(report.consoleErrors, [], report.consoleErrors.join('\n'));
    assert.deepEqual(report.pageErrors, [], report.pageErrors.join('\n'));
    assert.deepEqual(report.requestFailures, [], JSON.stringify(report.requestFailures));
    report.passed = true;
    report.completedAt = new Date().toISOString();
    console.log('PASS Phase 4 browser acceptance: isolated PostgreSQL, dual-account social/chat, responsive HUD, gate/sprite scene and F3 textures ≤45.');
  } catch (error) {
    report.passed = false;
    report.error = error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : String(error);
    report.completedAt = new Date().toISOString();
    try { await snap(alice, 'failure'); } catch { /* Keep the primary failure. */ }
    throw error;
  } finally {
    report.completedAt ??= new Date().toISOString();
    await writeFile(`${output}/browser-report.json`, JSON.stringify(report, null, 2));
  }
});
