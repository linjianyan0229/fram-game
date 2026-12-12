import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('artifacts', { recursive: true });
const baseUrl = process.env.GAME_URL || 'http://127.0.0.1:5175/';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
const failed = [];
const canceledRequests = [];
const badResponses = [];
page.on('console', async (message) => { if (message.type() === 'error') errors.push({ text: message.text(), location: message.location(), args: await Promise.all(message.args().map((arg) => arg.jsonValue().catch(() => null))) }); });
page.on('pageerror', (error) => errors.push({ message: error.message, stack: error.stack }));
page.on('requestfailed', (request) => {
  const failure = `${request.url()} ${request.failure()?.errorText ?? ''}`;
  if (request.failure()?.errorText === 'net::ERR_ABORTED') canceledRequests.push(failure);
  else failed.push(failure);
});
page.on('response', (response) => { if (response.status() >= 400) badResponses.push({ status: response.status(), url: response.url() }); });
async function attachGameStore(target) {
  await target.evaluate(async () => {
    const storeUrl = performance.getEntriesByType('resource').map((entry) => entry.name).filter((url) => url.includes('/src/store/useGameStore.ts')).at(-1);
    if (!storeUrl) throw new Error('Game store module was not loaded by the page');
    window.__createWorldStore = (await import(storeUrl)).useGameStore;
    const rendererUrl = performance.getEntriesByType('resource').map((entry) => entry.name).find((url) => url.includes('@react-three_fiber'));
    window.__rendererStore = (await import(rendererUrl))._roots.get(document.querySelector('canvas')).store;
  });
}
async function cellPoint(target, gx, gz) {
  return target.evaluate(async ({ gx, gz }) => {
    const state = window.__createWorldStore.getState();
    const renderer = window.__rendererStore.getState();
    const island = state.islands[state.activeIslandId];
    const { gridToWorld, islandRiseOffset } = await import('/src/scene/sceneUtils.ts');
    const position = gridToWorld(island.id, island.gridSize, gx + 0.5, gz + 0.5);
    position[1] += islandRiseOffset(island.unlockedAt);
    const point = renderer.camera.position.clone().set(...position).project(renderer.camera);
    const rect = renderer.gl.domElement.getBoundingClientRect();
    return {
      x: rect.left + (point.x + 1) / 2 * rect.width,
      y: rect.top + (1 - point.y) / 2 * rect.height,
      ndc: [point.x, point.y],
      camera: renderer.camera.position.toArray(),
    };
  }, { gx, gz });
}
async function placeWithUI(target, name, gx, gz) {
  await target.evaluate(() => window.__createWorldStore.setState({ toasts: [] }));
  await target.locator('.dock-button').filter({ hasText: '建造' }).click();
  await target.getByRole('button', { name }).click();
  const point = await cellPoint(target, gx, gz);
  await target.mouse.click(point.x, point.y);
  await target.waitForTimeout(150);
  const result = await target.evaluate(({ gx, gz }) => {
    const s = window.__createWorldStore.getState();
    return { placed: s.islands[s.activeIslandId].structures[gx + ',' + gz]?.type, mode: s.toolMode, selected: s.selectedBuildItem, coins: s.coins, active: s.activeIslandId };
  }, { gx, gz });
  if (!result.placed) { await target.screenshot({ path: 'artifacts/placement-failure.png' }); throw new Error('UI placement failed: ' + JSON.stringify({ point, gx, gz, result })); }
}
await page.addInitScript(() => { if (!sessionStorage.getItem('create-world-smoke-started')) { localStorage.removeItem('create-world-save-v1'); sessionStorage.setItem('create-world-smoke-started', '1'); } });
const response = await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(1200);
await attachGameStore(page);
await page.getByRole('button', { name: /收购商船/ }).click();
await page.getByRole('dialog', { name: /老船长的收购商船/ }).waitFor();
await page.getByRole('button', { name: /关闭老船长的收购商船/ }).click();
await page.locator('.dock-button').filter({ hasText: '建造' }).click();
await page.getByRole('button', { name: /木栅栏/ }).click();
const firstFence = await cellPoint(page, 6, 6);
await page.mouse.click(firstFence.x, firstFence.y);
await page.waitForTimeout(150);
const placed = await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  const state = useGameStore.getState();
  return { coins: state.coins, structures: Object.keys(state.islands.island_meadow.structures).length };
});
if (placed.coins !== 490 || placed.structures !== 1) throw new Error('Fence placement failed: ' + JSON.stringify(placed));
await page.evaluate(() => window.__createWorldStore.setState({ toasts: [] }));
const ring = [[1,1],[2,1],[3,1],[4,1],[4,2],[4,3],[4,4],[3,4],[2,4],[1,4],[1,3],[1,2],[1,1]];
const ringPoints = await Promise.all(ring.map(([gx, gz]) => cellPoint(page, gx, gz)));
if (ringPoints.some(({ ndc, x, y }) => !ndc.every(Number.isFinite) || Math.abs(ndc[0]) >= 1 || Math.abs(ndc[1]) >= 1 || x < 0 || y < 0 || x > 1440 || y > 900)) {
  throw new Error('Fence ring target is outside the visible camera frustum: ' + JSON.stringify(ringPoints));
}
await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  window.__fencePointerEvents = [];
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    canvas.addEventListener(type, (event) => window.__fencePointerEvents.push({ type: event.type, x: event.clientX, y: event.clientY, button: event.button, buttons: event.buttons }), true);
  }
  const camera = window.__rendererStore.getState().camera;
  window.__fenceCameraBefore = { position: camera.position.toArray(), quaternion: camera.quaternion.toArray() };
});
const startRing = ringPoints[0];
await page.mouse.move(startRing.x, startRing.y);
await page.mouse.down();
for (const point of ringPoints.slice(1)) {
  await page.mouse.move(point.x, point.y, { steps: 5 });
}
await page.mouse.up();
const enclosure = await page.evaluate(() => {
  const s = window.__createWorldStore.getState();
  const camera = window.__rendererStore.getState().camera;
  return {
    cells: s.islands.island_meadow.enclosedCells.slice().sort(),
    fenceKeys: Object.entries(s.islands.island_meadow.structures).filter(([, item]) => item.type === 'fence').map(([key]) => key).sort(),
    built: s.stats.hasBuiltEnclosure,
    fences: s.stats.fencesBuilt,
    coins: s.coins,
    pointerEvents: window.__fencePointerEvents,
    cameraBefore: window.__fenceCameraBefore,
    cameraAfter: { position: camera.position.toArray(), quaternion: camera.quaternion.toArray() },
  };
});
const expectedFenceKeys = [...new Set([...ring.slice(0, -1).map(([x, z]) => x + ',' + z), '6,6'])].sort();
const expectedEnclosedCells = ['2,2', '2,3', '3,2', '3,3'];
const pointerDown = enclosure.pointerEvents.some((event) => event.type === 'pointerdown' && event.button === 0 && (event.buttons & 1) === 1);
const pointerDrag = enclosure.pointerEvents.some((event) => event.type === 'pointermove' && (event.buttons & 1) === 1);
const pointerUp = enclosure.pointerEvents.some((event) => event.type === 'pointerup' && (event.buttons & 1) === 0);
const cameraMoved = enclosure.cameraAfter.position.some((value, index) => Math.abs(value - enclosure.cameraBefore?.position?.[index]) > 0.02)
  || enclosure.cameraAfter.quaternion.some((value, index) => Math.abs(value - enclosure.cameraBefore?.quaternion?.[index]) > 0.002);
if (!enclosure.built || JSON.stringify(enclosure.cells) !== JSON.stringify(expectedEnclosedCells)
  || JSON.stringify(enclosure.fenceKeys) !== JSON.stringify(expectedFenceKeys) || enclosure.fences !== 13 || enclosure.coins !== 370
  || !pointerDown || !pointerDrag || !pointerUp || cameraMoved) {
  await page.screenshot({ path: 'artifacts/drag-failure.png' });
  throw new Error('Fence drag failed: ' + JSON.stringify({ enclosure, expectedFenceKeys, expectedEnclosedCells, pointerDown, pointerDrag, pointerUp, cameraBefore: await page.evaluate(() => window.__fenceCameraBefore), cameraMoved, ringPoints }));
}
const fenceDrag = {
  targetCells: ring,
  projectedPoints: ringPoints.map(({ x, y, ndc }) => ({ x, y, ndc })),
  pointer: {
    down: enclosure.pointerEvents.find((event) => event.type === 'pointerdown'),
    heldMoves: enclosure.pointerEvents.filter((event) => event.type === 'pointermove' && (event.buttons & 1) === 1).length,
    up: enclosure.pointerEvents.findLast((event) => event.type === 'pointerup'),
  },
  cameraBefore: await page.evaluate(() => window.__fenceCameraBefore),
  cameraAfter: enclosure.cameraAfter,
  placedFenceKeys: enclosure.fenceKeys,
  enclosedCells: enclosure.cells,
  coins: enclosure.coins,
};
console.log('Fence drag verified: ' + JSON.stringify({
  pointerDown,
  heldMoves: fenceDrag.pointer.heldMoves,
  pointerUp,
  cameraBefore: fenceDrag.cameraBefore,
  cameraAfter: fenceDrag.cameraAfter,
  placedFenceKeys: fenceDrag.placedFenceKeys,
  enclosedCells: fenceDrag.enclosedCells,
  coins: fenceDrag.coins,
}));
await page.locator('.dock-button').filter({ hasText: '互动' }).click();
await page.locator('.dock-button').filter({ hasText: '养殖' }).click();
await page.getByRole('button', { name: /购买绵羊/ }).click();
const livestock = await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  useGameStore.setState({ animals: useGameStore.getState().animals.map((animal) => ({ ...animal, mood: 70 })) });
  useGameStore.getState().tick(1.5);
  const id = useGameStore.getState().animals[0]?.id;
  for (let index = 0; index < 12; index += 1) useGameStore.getState().tick(1.5);
  useGameStore.setState({ marketBonus: { target: 'wool', multiplier: 1.3, headline: '测试热销', expiresAt: Date.now() + 60000 } });
  return { id, ready: useGameStore.getState().animals[0]?.readyProduceCount };
});
if (!livestock.id || !livestock.ready) throw new Error('Animal production failed: ' + JSON.stringify(livestock));
await page.locator('.collect-all').click();
const collectedWool = await page.evaluate(() => window.__createWorldStore.getState().inventory.wool);
if (collectedWool < 1) throw new Error('Collect-all interaction failed to add wool: ' + collectedWool);
await page.getByRole('button', { name: /收购商船/ }).click();
const woolRow = page.locator('.trade-row').filter({ has: page.locator('img[alt="羊毛"]') });
await woolRow.getByRole('button', { name: '全部' }).click();
await page.getByRole('button', { name: /关闭老船长的收购商船/ }).click();
const savedState = await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  const state = useGameStore.getState();
  return { coins: state.coins, wool: state.inventory.wool, sheep: state.animals.length, structures: Object.keys(state.islands.island_meadow.structures).length, soldProduce: state.stats.totalSoldProduce };
});
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(700);
await attachGameStore(page);
const restored = await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  const state = useGameStore.getState();
  return { coins: state.coins, wool: state.inventory.wool, sheep: state.animals.length, structures: Object.keys(state.islands.island_meadow.structures).length, soldProduce: state.stats.totalSoldProduce };
});
if (JSON.stringify(savedState) !== JSON.stringify(restored)) throw new Error('Save restore mismatch: ' + JSON.stringify({ savedState, restored }));
const offline = await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  const storage = JSON.parse(localStorage.getItem('create-world-save-v1'));
  storage.state.lastSavedAt = Date.now() - 120_000;
  localStorage.setItem('create-world-save-v1', JSON.stringify(storage));
  localStorage.setItem('create-world-save-v2', JSON.stringify(storage));
  const before = useGameStore.getState().animals[0].ageSeconds;
  await useGameStore.persist.rehydrate();
  const afterOfflineRestore = useGameStore.getState().animals[0].ageSeconds;
  useGameStore.setState({ pirateRaid: { ...useGameStore.getState().pirateRaid, phase: 'peace', pirates: [], nextEligibleAt: Date.now() + 600_000 } });
  for (let index = 0; index < 80; index += 1) useGameStore.getState().tick(1.5);
  const state = useGameStore.getState();
  return { offlineAgeDelta: afterOfflineRestore - before, totalAgeDelta: state.animals[0].ageSeconds - before, ready: state.animals[0].readyProduceCount, welcome: state.toasts.some((toast) => toast.message.includes('离开期间')) };
});
if (offline.offlineAgeDelta < 120 || offline.offlineAgeDelta > 150 || offline.totalAgeDelta <= offline.offlineAgeDelta || offline.ready < 1 || !offline.welcome) throw new Error('Offline progress failed: ' + JSON.stringify(offline));
await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  useGameStore.setState({ xp: 119, level: 1, coins: 1000, inventory: { ...useGameStore.getState().inventory, wool: 0, milk: 1 }, activeModal: null });
  useGameStore.getState().sellProduce('milk', 1);
});
await page.getByRole('dialog', { name: /恭喜升级/ }).waitFor();
await page.getByRole('button', { name: '继续经营' }).click();
const meadowUpgrade = await page.evaluate(() => {
  const store = window.__createWorldStore;
  const before = store.getState().islands.island_meadow.gridSize;
  store.setState({ coins: 5000, inventory: { ...store.getState().inventory, wool: 15, milk: 10, egg: 12 }, stats: { ...store.getState().stats, totalSoldProduce: 25 } });
  const upgraded = store.getState().upgradeIsland('island_meadow');
  const state = store.getState();
  return { upgraded, before, after: state.islands.island_meadow.gridSize, tier: state.islands.island_meadow.tier, retainedFences: Object.values(state.islands.island_meadow.structures).filter((item) => item.type === 'fence').length };
});
if (!meadowUpgrade.upgraded || meadowUpgrade.tier !== 2 || meadowUpgrade.after !== meadowUpgrade.before + 1 || meadowUpgrade.retainedFences !== 13) throw new Error('Meadow upgrade failed: ' + JSON.stringify(meadowUpgrade));
await page.getByRole('button', { name: '海图与切换岛屿' }).click();
const map = page.getByRole('dialog', { name: /群岛海图/ });
await map.waitFor();
await map.locator('.island-row').filter({ hasText: '繁花副岛' }).getByRole('button', { name: '购岛并前往' }).click();
await map.waitFor({ state: 'detached' });
const expansion = await page.evaluate(async () => {
  const useGameStore = window.__createWorldStore;
  const state = useGameStore.getState();
  return { unlocked: state.islands.island_flower.unlocked, active: state.activeIslandId, camera: state.cameraFocusTarget, flowerProps: Object.values(state.islands.island_flower.structures).filter((item) => item.type === 'bush_flower').length };
});
if (!expansion.unlocked || expansion.active !== 'island_flower' || expansion.flowerProps !== 3) throw new Error('Island expansion failed: ' + JSON.stringify(expansion));
await page.waitForTimeout(2200);
await placeWithUI(page, /干草饲料槽/, 3, 3);
await page.locator('.dock-button').filter({ hasText: '互动' }).click();
await page.locator('.dock-button').filter({ hasText: '养殖' }).click();
await page.getByRole('button', { name: /购买绵羊/ }).click();
const trough = await page.evaluate(() => {
  const store = window.__createWorldStore;
  const cow = store.getState().animals.find((animal) => animal.islandId === 'island_flower');
  store.getState().moveAnimal(cow.id, 4.5, 3.5, 1);
  const ageBefore = store.getState().animals.find((animal) => animal.id === cow.id).ageSeconds;
  store.getState().tick(1);
  const current = store.getState().animals.find((animal) => animal.id === cow.id);
  return { built: store.getState().islands.island_flower.structures['3,3']?.type, nearTrough: current.nearTrough, growth: current.ageSeconds - ageBefore };
});
if (trough.built !== 'hay_trough' || !trough.nearTrough || Math.abs(trough.growth - 1.68) > 0.0001) throw new Error('Trough bonus failed: ' + JSON.stringify(trough));
await page.locator('.dock-button').filter({ hasText: '互动' }).click();
await page.evaluate(() => {
  const store = window.__createWorldStore;
  store.setState({ inventory: { ...store.getState().inventory, milk: 20, wool: 0 }, xp: 180, level: 2, activeModal: null });
  store.getState().sellProduce('milk', 20);
});
await page.getByRole('dialog', { name: /恭喜升级/ }).waitFor();
await page.getByRole('button', { name: '继续经营' }).click();
const flowerUpgrade = await page.evaluate(() => {
  const store = window.__createWorldStore;
  store.getState().selectBuildItem('fence');
  const ring = [];
  for (let x = 0; x <= 2; x += 1) { ring.push([x, 3], [x, 5]); }
  ring.push([0, 4], [2, 4]);
  const built = ring.every(([x, z]) => store.getState().placeStructure(x, z));
  store.getState().selectBuildItem(null);
  store.setState({ coins: 7000, inventory: { ...store.getState().inventory, wool: 15, milk: 10, egg: 12 } });
  const before = store.getState().islands.island_flower.gridSize;
  const upgraded = store.getState().upgradeIsland('island_flower');
  const state = store.getState();
  return { ringBuilt: built, enclosed: state.islands.island_flower.enclosedCells.length > 0, upgraded, before, after: state.islands.island_flower.gridSize, tier: state.islands.island_flower.tier };
});
if (!flowerUpgrade.ringBuilt || !flowerUpgrade.enclosed || !flowerUpgrade.upgraded || flowerUpgrade.tier !== 2 || flowerUpgrade.after !== flowerUpgrade.before + 1) throw new Error('Flower upgrade failed: ' + JSON.stringify(flowerUpgrade));
await page.evaluate(() => {
  const store = window.__createWorldStore;
  store.setState({ coins: 7000, inventory: { ...store.getState().inventory, apple: 15, orange: 15 }, stats: { ...store.getState().stats, piratesDefeated: 2 } });
});
await page.getByRole('button', { name: '海图与切换岛屿' }).click();
await page.getByRole('dialog', { name: /群岛海图/ }).locator('.island-row').filter({ hasText: '椰风热岛' }).getByRole('button', { name: '购岛并前往' }).click();
await page.waitForTimeout(2400);
await placeWithUI(page, /海岛木谷仓/, 4, 4);
await page.locator('.dock-button').filter({ hasText: '互动' }).click();
await page.locator('.dock-button').filter({ hasText: '养殖' }).click();
await page.getByRole('button', { name: /购买奶牛/ }).click();
const barn = await page.evaluate(() => {
  const store = window.__createWorldStore;
  const cow = store.getState().animals.find((animal) => animal.islandId === 'island_tropical');
  const xpBefore = store.getState().xp;
  store.setState({ animals: store.getState().animals.map((animal) => animal.id === cow.id ? { ...animal, readyProduceCount: 2 } : animal), barnTimer: 7 });
  store.getState().tick(1);
  const state = store.getState();
  return { built: state.islands.island_tropical.structures['4,4']?.type, milk: state.inventory.milk, bonusMilk: state.barnInventory.milk, xpGain: state.xp - xpBefore, palms: Object.values(state.islands.island_tropical.structures).filter((item) => item.type === 'tree_palm').length };
});
if (barn.built !== 'barn_shed' || barn.milk !== 2 || barn.bonusMilk !== 2 || barn.xpGain !== 20 || barn.palms !== 3) throw new Error('Tropical barn failed: ' + JSON.stringify(barn));
const lateSnapshot = await page.evaluate(() => {
  const s = window.__createWorldStore.getState();
  return { coins: s.coins, xp: s.xp, level: s.level, active: s.activeIslandId, structures: Object.fromEntries(Object.entries(s.islands).map(([id, island]) => [id, island.structures])), inventory: s.inventory, barnInventory: s.barnInventory, animals: s.animals.map((animal) => ({ id: animal.id, species: animal.species, islandId: animal.islandId })) };
});
await page.waitForLoadState('networkidle');
await page.reload({ waitUntil: 'networkidle' });
await attachGameStore(page);
const lateRestored = await page.evaluate(() => {
  const s = window.__createWorldStore.getState();
  return { coins: s.coins, xp: s.xp, level: s.level, active: s.activeIslandId, structures: Object.fromEntries(Object.entries(s.islands).map(([id, island]) => [id, island.structures])), inventory: s.inventory, barnInventory: s.barnInventory, animals: s.animals.map((animal) => ({ id: animal.id, species: animal.species, islandId: animal.islandId })) };
});
if (JSON.stringify(lateSnapshot) !== JSON.stringify(lateRestored)) throw new Error('Late game restore mismatch: ' + JSON.stringify({ lateSnapshot, lateRestored }));
await page.waitForTimeout(1700);
await page.evaluate(() => {
  const store = window.__createWorldStore;
  store.getState().setActiveIsland('island_meadow');
  store.getState().selectAnimal(null);
  store.setState({ toasts: [], tutorialDismissed: true });
});
await page.waitForTimeout(2000);
await writeFile('artifacts/save-fixture.json', await page.evaluate(() => localStorage.getItem('create-world-save-v1')));
const cameraChecks = await page.evaluate(() => {
  const s = window.__rendererStore.getState();
  return { position: s.camera.position.toArray(), target: s.controls.target.toArray(), minDistance: s.controls.minDistance, maxDistance: s.controls.maxDistance, maxPolarAngle: s.controls.maxPolarAngle };
});
const manifest = JSON.parse(await readFile('ASSET_MANIFEST.json', 'utf8'));
const assetLoad = await page.evaluate(async (assets) => {
  const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
  const textureUrl = urls.filter((url) => url.includes('/src/engine/textureLoader.ts')).at(-1);
  const { loadPixelTexture } = await import(textureUrl);
  await Promise.all(assets.map((asset) => new Promise((resolve, reject) => { const image = new Image(); image.onload = resolve; image.onerror = () => reject(new Error(asset.path)); image.src = asset.path; })));
  return assets.map((asset) => { const texture = loadPixelTexture(asset.path); return { path: asset.path, mag: texture.magFilter, min: texture.minFilter, mipmaps: texture.generateMipmaps, colorSpace: texture.colorSpace }; });
}, manifest.assets);
if (assetLoad.some((item) => item.mag !== 1003 || item.min !== 1003 || item.mipmaps || item.colorSpace !== 'srgb')) throw new Error('Pixel texture settings invalid');
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await mobile.addInitScript(() => { if (!sessionStorage.getItem('create-world-smoke-started')) { localStorage.removeItem('create-world-save-v1'); sessionStorage.setItem('create-world-smoke-started', '1'); } });
mobile.on('console', (message) => { if (message.type() === 'error') errors.push({ text: message.text(), location: message.location() }); });
mobile.on('pageerror', (error) => errors.push({ message: error.message, stack: error.stack }));
mobile.on('response', (item) => { if (item.status() >= 400) badResponses.push({ status: item.status(), url: item.url() }); });
await mobile.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30000 });
await mobile.waitForTimeout(300);
const mobileLayout = await mobile.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth, canvas: !!document.querySelector('canvas'), hud: !!document.querySelector('#game-hud'), dock: !!document.querySelector('.dock') }));
const mobileBoxes = await mobile.evaluate(() => {
  const box = (selector) => { const element = document.querySelector(selector); if (!element) return null; const rect = element.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height, width: rect.width }; };
  return { tutorial: box('.tutorial'), toast: box('.toast-feed'), hud: box('#game-hud'), dock: box('.dock') };
});
if (mobileBoxes.tutorial && mobileBoxes.toast && mobileBoxes.toast.top < mobileBoxes.tutorial.bottom + 6) throw new Error('Mobile tutorial and toast overlap: ' + JSON.stringify(mobileBoxes));
await mobile.screenshot({ path: 'artifacts/browser-mobile.png', fullPage: true });
await mobile.getByRole('button', { name: /收购商船/ }).click();
await mobile.getByRole('dialog', { name: /老船长的收购商船/ }).waitFor();
const mobileModal = await mobile.getByRole('dialog').evaluate((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
if (mobileModal.scrollWidth > mobileModal.clientWidth + 1) throw new Error('Mobile merchant overflow');
await mobile.screenshot({ path: 'artifacts/browser-mobile-merchant.png', fullPage: true });
await mobile.getByRole('button', { name: /关闭老船长的收购商船/ }).click();
await mobile.locator('.dock-button').filter({ hasText: '建造' }).click();
const paletteLayout = await mobile.locator('.palette').evaluate((element) => ({ height: element.getBoundingClientRect().height, width: element.getBoundingClientRect().width }));
await mobile.screenshot({ path: 'artifacts/browser-mobile-build.png', fullPage: true });
if (paletteLayout.height > 160) throw new Error('Mobile palette too tall: ' + JSON.stringify(paletteLayout));
await mobile.close();
const output = {
  status: response?.status(),
  title: await page.title(),
  bodyText: (await page.locator('body').innerText()).slice(0, 500),
  canvasCount: await page.locator('canvas').count(),
  hudCount: await page.locator('#game-hud').count(),
  placed,
  enclosure,
  fenceDrag,
  livestock,
  savedState,
  restored,
  offline,
  expansion,
  trough,
  barn,
  lateSaveRestored: JSON.stringify(lateSnapshot) === JSON.stringify(lateRestored),
  cameraChecks,
  pixelTexturesVerified: assetLoad.length,
  mobileLayout,
  mobileBoxes,
  mobileModal,
  paletteLayout,
  errors,
  failed,
  canceledRequests,
  badResponses,
};
console.log(JSON.stringify(output, null, 2));
await writeFile('artifacts/browser-report.json', JSON.stringify(output, null, 2));
await page.screenshot({ path: 'artifacts/browser-desktop.png', fullPage: true });
await browser.close();
if (errors.length || failed.length || badResponses.length || !output.canvasCount || !output.hudCount || !mobileLayout.canvas || !mobileLayout.hud || !mobileLayout.dock || mobileLayout.documentWidth > mobileLayout.width) process.exitCode = 1;
