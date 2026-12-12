import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { createApp } from '../server/src/app';
import manifest from '../ASSET_MANIFEST.json';
import { withTestDatabase } from './test-database';

await withTestDatabase('phase3', async database => {
let clock = Date.now();
const backend = createApp({ pool: database.pool, jwtSecret: 'phase3-isolated-acceptance-secret-32-plus', now: () => clock, enableRateLimit: false });
database.cleanup(() => backend.close());
const address = await backend.listen({ host: '127.0.0.1', port: 0 });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5191, strictPort: true, proxy: { '/api': address, '/ws': { target: address.replace('http:', 'ws:'), ws: true } } }, clearScreen: false });
database.cleanup(() => vite.close());
await vite.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
database.cleanup(() => browser.close());
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const root = 'artifacts/phase3';
await mkdir(root, { recursive: true });
const errors: string[] = [], badResponses: string[] = [], failed: string[] = [];
const report: Record<string, any> = { date: new Date().toISOString(), browser: 'Installed Google Chrome / real WebGL', viewport: '1440x900 + 390x844', errors, badResponses, failed };
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('response', response => { if (response.status() >= 400) badResponses.push(response.status() + ' ' + response.url()); });
page.on('requestfailed', request => { if (request.failure()?.errorText !== 'net::ERR_ABORTED') failed.push(request.url() + ' ' + request.failure()?.errorText); });
async function attach(target: Page) {
  await target.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(x => x.name);
    (window as any).__store = (await import(urls.filter(x => x.includes('/src/store/useGameStore.ts')).at(-1)!)).useGameStore;
    (window as any).__renderer = (await import(urls.find(x => x.includes('@react-three_fiber'))!))._roots.get(document.querySelector('canvas')).store;
  });
}
async function snap(name: string) { await page.screenshot({ path: root + '/' + name + '.png', fullPage: true }); }
async function closeDialog() { if (await page.getByRole('dialog').count()) { await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' }); } }
async function namedPosition(name: string, lift = 0) {
  return page.evaluate(({ name, lift }) => {
    const { scene, camera, gl } = (window as any).__renderer.getState();
    const target = scene.getObjectByName(name); if (!target) throw new Error('Missing scene object: ' + name);
    const point = target.getWorldPosition(camera.position.clone()); point.y += lift; point.project(camera);
    const rect = gl.domElement.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
  }, { name, lift });
}
async function sceneCount() { return page.evaluate(() => { const { scene } = (window as any).__renderer.getState(); let count = 0; scene.traverse((node: any) => { if (node.name.startsWith('pirate-') && node.userData.pirateId && node.visible) count++; }); return count; }); }
async function prepareRaid(phase: 'warning' | 'raiding') {
  await page.evaluate(phase => {
    const store = (window as any).__store, s = store.getState(), at = Date.now();
    store.setState({ activeModal: null, phase2Panel: null, onlineBusy: false, toolMode: 'interact', selectedAnimalId: null, workers: [],
      pirateRaid: { ...s.pirateRaid, phase, effectiveMode: 'cozy', targetIslandId: 'island_meadow', warningEndsAt: at + 30000, raidEndsAt: at + 75000, nextEligibleAt: at, shipProgress: .75, lastAttackAt: 0,
        pirates: [0, 1].map(i => ({ id: 'qa-raider-' + i, kind: 'raider', islandId: 'island_meadow', x: 5.5 + i * 2, z: 6.5, hp: 10, maxHp: 90, attack: 10, targetType: 'hearth', stolenValue: 0, stunUntil: 0 })) } });
  }, phase);
  await page.waitForTimeout(150);
}
try {
  await page.addInitScript('window.__name = (fn) => fn; window.__wsOpen = false; const NativeWebSocket = window.WebSocket; window.WebSocket = class extends NativeWebSocket { constructor(...args) { super(...args); this.addEventListener("open", () => { window.__wsOpen = true; }); } };');
  await page.goto('http://127.0.0.1:5191/', { waitUntil: 'networkidle' });
  await page.waitForSelector('canvas'); await attach(page);
  await page.evaluate(() => { const store = (window as any).__store; (window as any).__tick = store.getState().tick; store.setState({ tick: () => {} }); store.setState({ tutorialDismissed: true, soundEnabled: false, onlineBusy: false, toasts: [] }); });
  assert.equal(await page.evaluate(() => (window as any).__store.getState().renderMode), 'billboard2d');
  report.pipeline = await page.evaluate(() => { const { gl, scene } = (window as any).__renderer.getState(); return { ...scene.userData.renderPipeline, actualAntialias: gl.getContext().getContextAttributes().antialias, toneMapping: gl.toneMapping, shadowType: gl.shadowMap.type, pixelRatio: gl.getPixelRatio(), cssImageRendering: getComputedStyle(gl.domElement).imageRendering, webgl: gl.getContext().getParameter(gl.getContext().VERSION) }; });
  assert.equal(report.pipeline.actualAntialias, true); assert.equal(report.pipeline.toneMapping, 4); assert.equal(report.pipeline.shadowType, 1); assert.notEqual(report.pipeline.cssImageRendering, 'pixelated');
  await snap('fresh-island');

  await prepareRaid('warning'); assert.equal(await sceneCount(), 0);
  assert.ok(await page.evaluate(() => Boolean((window as any).__renderer.getState().scene.getObjectByName('pirate-ship-model-3d'))));
  await snap('pirate-warning-no-units');
  await prepareRaid('raiding'); assert.equal(await sceneCount(), 2);
  const hit = await namedPosition('pirate-qa-raider-0', .8); await page.mouse.click(hit.x, hit.y);
  const killed = await page.evaluate(() => { const p = (window as any).__store.getState().pirateRaid.pirates[0]; return { hp: p.hp, deadAt: p.deadAt }; });
  assert.equal(killed.hp, 0); assert.ok(killed.deadAt);
  await page.waitForTimeout(90);
  report.singleExit = await page.evaluate(() => { const node = (window as any).__renderer.getState().scene.getObjectByName('pirate-qa-raider-0'); return { visible: node?.visible, progress: node?.userData.exitProgress, scale: node?.children[0].scale.x, opacity: node?.getObjectByName('sprite-body-pirate')?.material.opacity }; });
  assert.ok(report.singleExit.progress > 0 && report.singleExit.progress < 1);
  assert.ok(report.singleExit.scale < 1 && report.singleExit.opacity < 1);
  await snap('pirate-death-exit');
  await page.waitForTimeout(650); assert.equal(await sceneCount(), 1);
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ onlineBusy: false }); (window as any).__tick(.7); store.setState({ onlineBusy: false }); });
  assert.equal(await page.evaluate(() => (window as any).__store.getState().pirateRaid.pirates.length), 1);
  const finalHit = await namedPosition('pirate-qa-raider-1', .8); await page.mouse.click(finalHit.x, finalHit.y);
  report.victory = await page.evaluate(() => { const s = (window as any).__store.getState(); return { phase: s.pirateRaid.phase, units: s.pirateRaid.pirates.length, shipProgress: s.pirateRaid.shipProgress, report: s.pirateRaid.lastRaidReport }; });
  assert.equal(report.victory.phase, 'victory'); assert.equal(report.victory.units, 0); assert.equal(report.victory.shipProgress, 0);
  await page.waitForTimeout(600); assert.equal(await sceneCount(), 0);
  assert.equal(await page.evaluate(() => Boolean((window as any).__renderer.getState().scene.getObjectByName('pirate-ship'))), false);
  await snap('victory-cleared');
  await prepareRaid('raiding');
  report.defeat = await page.evaluate(async () => {
    const store = (window as any).__store;
    const url = performance.getEntriesByType('resource').map(x => x.name).find(x => x.includes('/src/engine/simulation.ts'))!;
    store.setState((await import(url)).settleRaid(store.getState(), 'defeated', Date.now(), () => .99));
    const s = store.getState(); return { phase: s.pirateRaid.phase, units: s.pirateRaid.pirates.length, shipProgress: s.pirateRaid.shipProgress };
  });
  assert.deepEqual(report.defeat, { phase: 'defeated', units: 0, shipProgress: 0 });
  await page.waitForTimeout(100); assert.equal(await sceneCount(), 0);

  // Real account UI and isolated API: offline raid snapshot must survive 120 seconds without losses.
  await prepareRaid('raiding');
  report.modeBefore = await page.evaluate(() => { const s = (window as any).__store.getState(); return { coins: s.coins, hp: s.survival.hearthHp, falls: s.survival.fallsCount, wins: s.stats.piratesDefeated }; });
  await page.getByRole('button', { name: '联机', exact: true }).click();
  await page.getByRole('button', { name: '首次联机？创建账号' }).click();
  await page.getByLabel('岛主昵称', { exact: true }).fill('海风验收');
  await page.getByLabel('账号', { exact: true }).fill('phase3_qa');
  await page.getByLabel('密码', { exact: true }).fill('phase3-browser-pass');
  await page.getByRole('button', { name: '创建账号并载入云档' }).click();
  await page.waitForFunction(() => Boolean((window as any).__store.getState().marketIdentity?.id));
  await page.locator('.p4-account-strip .p4-connection.is-online').filter({ hasText: 'WebSocket 已连接' }).waitFor();
  await page.waitForFunction(() => (window as any).__wsOpen === true);
  await page.waitForTimeout(600);
  clock += 120000;
  await page.evaluate(() => { const nativeNow = Date.now.bind(Date); (window as any).__restoreClock = () => { Date.now = nativeNow; }; Date.now = () => nativeNow() + 120000; });
  await page.getByRole('tab', { name: '账号与云档', exact: true }).click();
  await page.getByRole('button', { name: '退出联机并返回单机', exact: true }).click();
  await page.waitForFunction(() => (window as any).__store.getState().playMode === 'offline');
  report.modeAfter = await page.evaluate(() => { const s = (window as any).__store.getState(); return { coins: s.coins, hp: s.survival.hearthHp, falls: s.survival.fallsCount, wins: s.stats.piratesDefeated, phase: s.pirateRaid.phase, units: s.pirateRaid.pirates.length, shipProgress: s.pirateRaid.shipProgress, cooldown: s.pirateRaid.nextEligibleAt - Date.now(), target: s.pirateRaid.targetIslandId, notice: s.toasts.some((t: any) => t.message.includes('退回外海')) }; });
  for (const key of ['coins', 'hp', 'falls', 'wins']) assert.equal(report.modeAfter[key], report.modeBefore[key]);
  assert.equal(report.modeAfter.phase, 'peace'); assert.equal(report.modeAfter.units, 0); assert.equal(report.modeAfter.shipProgress, 0); assert.equal(report.modeAfter.target, null); assert.ok(report.modeAfter.cooldown > 44000); assert.equal(report.modeAfter.notice, true);
  await page.evaluate(() => { (window as any).__restoreClock(); const store = (window as any).__store; store.setState({ onlineBusy: false, toasts: [], pirateRaid: { ...store.getState().pirateRaid, nextEligibleAt: Date.now() + 3600000 } }); });
  await closeDialog(); await page.waitForTimeout(200); assert.equal(await sceneCount(), 0); await snap('mode-roundtrip-cleared');

  // Prepare a broad gameplay scene using the real purchase/build/plant/recruit actions.
  await page.evaluate(() => {
    const store = (window as any).__store; let s = store.getState();
    store.setState({ coins: 100000, level: 8, xp: 10000, onlineBusy: false, animals: [], workers: [], activeModal: null, selectedAnimalId: null, toasts: [],
      islands: { ...s.islands, island_meadow: { ...s.islands.island_meadow, tier: 4, gridSize: 12, structures: {}, orchardPlots: {}, damagedCells: {} } },
      pirateRaid: { ...s.pirateRaid, phase: 'peace', pirates: [], shipProgress: 0, nextEligibleAt: Date.now() + 3600000 } });
    for (const [type, x, z] of [['barn_shed', 1, 8], ['smithy', 4, 9], ['watchtower', 9, 2], ['hay_trough', 7, 8]] as const) {
      store.getState().selectBuildItem(type); if (!store.getState().placeStructure(x, z)) throw new Error('Cannot build ' + type);
    }
    for (const [type, x, z] of [['apple_tree', 1, 5], ['orange_tree', 4, 6], ['coconut_tree', 9, 6], ['golden_peach_tree', 9, 9]] as const) {
      if (!store.getState().plantOrchard(type, x, z)) throw new Error('Cannot plant ' + type);
    }
    for (const species of ['sheep', 'cow', 'chicken', 'pig', 'alpaca', 'deer']) if (!store.getState().buyAnimal(species)) throw new Error('Cannot buy ' + species);
    for (const role of ['rancher', 'guard', 'gardener']) if (!store.getState().recruitWorker(role)) throw new Error('Cannot recruit ' + role);
    s = store.getState();
    const island = s.islands.island_meadow;
    store.setState({ toolMode: 'interact', selectedBuildItem: null, selectedSpecies: null, selectedOrchardType: null,
      animals: s.animals.map((a: any, i: number) => ({ ...a, x: 1.5 + i * 1.5, z: 2.5 + (i % 2), ageSeconds: 999, isAdult: true, readyProduceCount: 1, socialUntil: Date.now() + 60000, facing: 1 })),
      workers: s.workers.map((w: any, i: number) => ({ ...w, x: 2.5 + i * 2, z: 7.5, state: 'idle' })),
      islands: { ...s.islands, island_meadow: { ...island, orchardPlots: Object.fromEntries(Object.entries(island.orchardPlots).map(([key, p]: [string, any]) => [key, { ...p, stage: 'fruiting', growthSeconds: 999, hasMatured: true, readyFruits: 3, readyGoldenFruits: 1 }])) } },
      cameraFocusTarget: [2, 0, 2] });
  });
  await page.evaluate(() => { const store = (window as any).__store, s = store.getState(); store.setState({ inventory: { ...s.inventory, wool: 20, milk: 20 } }); if (!store.getState().craftEquipment('oak_crook')) throw new Error('Cannot craft crook'); if (!store.getState().craftEquipment('iron_sword')) throw new Error('Cannot craft sword'); for (const [role, templateId] of [['rancher','oak_crook'], ['guard','iron_sword']]) { const current = store.getState(); if (!current.equipItem(current.workers.find((w: any) => w.role === role).id, current.equipmentBag.find((e: any) => e.templateId === templateId).uid)) throw new Error('Cannot equip'); } });
  await page.waitForTimeout(1500);
  report.scene = await page.evaluate(() => {
    const { scene, gl } = (window as any).__renderer.getState();
    const required = ['building-barn_shed-3d', 'building-smithy-3d', 'building-watchtower-3d', 'building-hay_trough-3d', 'building-lighthouse-3d', 'merchant-ship-model-3d', 'tree-apple_tree-3d', 'tree-orange_tree-3d', 'tree-coconut_tree-3d', 'tree-golden_peach_tree-3d', 'island-sand-island_meadow', 'island-cliff-island_meadow', 'cloud-clusters', 'seagull-flock'];
    const objects = Object.fromEntries(required.map(name => [name, Boolean(scene.getObjectByName(name))]));
    const ocean = scene.getObjectByName('ocean-surface'); let fruits = 0, crowns = 0;
    scene.traverse((node: any) => { if (node.name.startsWith('tree-fruit-sphere')) fruits++; if (node.name === 'tree-wind-crown') crowns++; });
    return { objects, fruits, crowns, grass: scene.getObjectByName('meadow-grass-island_meadow').count, ocean: { ...ocean.userData, time: ocean.material.uniforms.uTime.value, geometry: ocean.geometry.parameters, texture: ocean.material.uniforms.uCaustics.value.image?.width, minFilter: ocean.material.uniforms.uCaustics.value.minFilter, mipmaps: ocean.material.uniforms.uCaustics.value.generateMipmaps }, programs: gl.info.programs.map((p: any) => ({ name: p.name, runnable: p.diagnostics?.runnable })), drawCalls: gl.info.render.calls, triangles: gl.info.render.triangles };
  });
  assert.ok(Object.values(report.scene.objects).every(Boolean), JSON.stringify(report.scene.objects)); assert.ok(report.scene.fruits >= 12); assert.ok(report.scene.crowns >= 5);
  assert.ok(report.scene.grass > 0 && report.scene.grass <= 56); assert.equal(report.scene.ocean.geometry.widthSegments, 64); assert.equal(report.scene.ocean.texture, 512); assert.equal(report.scene.ocean.minFilter, 1008); assert.equal(report.scene.ocean.mipmaps, true); assert.ok(report.scene.programs.every((p: any) => p.runnable !== false));
  const animateBefore = await page.evaluate(() => { const scene = (window as any).__renderer.getState().scene; return { time: scene.getObjectByName('ocean-surface').material.uniforms.uTime.value, light: scene.getObjectByName('lighthouse-rotating-light').rotation.y, wind: scene.getObjectByName('tree-wind-crown').rotation.z, fire: scene.getObjectByName('smithy-forge-fire').scale.y }; });
  await page.waitForTimeout(450);
  report.animation = await page.evaluate(before => { const scene = (window as any).__renderer.getState().scene; const after = { time: scene.getObjectByName('ocean-surface').material.uniforms.uTime.value, light: scene.getObjectByName('lighthouse-rotating-light').rotation.y, wind: scene.getObjectByName('tree-wind-crown').rotation.z, fire: scene.getObjectByName('smithy-forge-fire').scale.y }; return { before, after }; }, animateBefore);
  for (const key of ['time', 'light', 'wind', 'fire']) assert.notEqual(report.animation.before[key], report.animation.after[key]);
  report.angles = [];
  for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    await page.evaluate(angle => { const { camera, controls } = (window as any).__renderer.getState(); controls.target.set(2, 0, 2); camera.position.set(2 + Math.sin(angle) * 22, 20, 2 + Math.cos(angle) * 22); controls.update(); }, angle);
    await page.waitForTimeout(350); await snap('world-angle-' + report.angles.length); report.angles.push(angle);
  }

  // Camera-relative front/back/side plus mirrored left use actual loaded frame maps.
  report.spriteViews = [];
  for (const offset of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
    await page.evaluate(offset => { const { scene, camera, controls } = (window as any).__renderer.getState(); const body = scene.getObjectByName('multiview-sprite-sheep'); const point = body.getWorldPosition(camera.position.clone()); const angle = body.userData.targetYaw + offset; controls.target.copy(point); camera.position.set(point.x + Math.sin(angle) * 12, point.y + 10, point.z + Math.cos(angle) * 12); controls.update(); }, offset);
    await page.waitForTimeout(350);
    report.spriteViews.push(await page.evaluate(() => { const sprite = (window as any).__renderer.getState().scene.getObjectByName('sprite-body-sheep'); return { ...sprite.userData, magFilter: sprite.material.map.magFilter, alphaTest: sprite.material.alphaTest }; }));
  }
  assert.deepEqual(report.spriteViews.map((x: any) => x.view), ['front', 'back', 'side', 'side']); assert.ok(report.spriteViews[2].flipX !== report.spriteViews[3].flipX); assert.ok(report.spriteViews.every((x: any) => x.spriteMode === 'multiview' && x.magFilter === 1003 && x.alphaTest === .5 && x.frame === 0));
  report.fallbacks = await page.evaluate(() => ['chicken', 'pig', 'alpaca', 'deer', 'gardener'].map(id => ({ id, ...((window as any).__renderer.getState().scene.getObjectByName('multiview-sprite-' + id)?.userData ?? {}) })));
  assert.ok(report.fallbacks.every((x: any) => x.spriteMode === 'multiview' && x.atlasType === '16dir' && x.directions === 16 && /\/atlas_16dir\.png$/.test(x.assetPath ?? '')));
  // Let the real locomotion run; collect stride data from browser animation frames.
  await page.evaluate(() => { const store = (window as any).__store; Math.random = () => .6; store.setState({ animals: store.getState().animals.map((a: any) => ({ ...a, socialUntil: 0 })) }); });
  report.gait = await page.evaluate(async () => {
    const samples: any[] = []; const start = performance.now();
    while (performance.now() - start < 7000) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const sprite = (window as any).__renderer.getState().scene.getObjectByName('sprite-body-sheep');
      samples.push({ frame: sprite.userData.frame, moving: sprite.userData.moving, distance: sprite.userData.distance });
    }
    return { frames: [...new Set(samples.filter(s => s.moving).map(s => s.frame))].sort(), travelled: Math.max(...samples.map(s => s.distance)) - Math.min(...samples.map(s => s.distance)), idleFrames: [...new Set(samples.filter(s => !s.moving).map(s => s.frame))] };
  });
  assert.deepEqual(report.gait.frames, [0, 1, 2, 3]); assert.ok(report.gait.travelled > .5); assert.deepEqual(report.gait.idleFrames, [0]);
  // Staff and cattle use the same actual displacement contract as sheep.
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ workers: store.getState().workers.map((w: any) => ({ ...w, x: w.x + 1.8, state: 'moving' })) }); });
  report.additionalGaits = await page.evaluate(async () => {
    const ids = ['cow', 'rancher', 'guard']; const samples: Record<string, any[]> = Object.fromEntries(ids.map(id => [id, []])); const start = performance.now();
    while (performance.now() - start < 4000) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      for (const id of ids) { const data = (window as any).__renderer.getState().scene.getObjectByName('sprite-body-' + id).userData; samples[id].push({ frame: data.frame, moving: data.moving, distance: data.distance }); }
    }
    return Object.fromEntries(ids.map(id => [id, { frames: [...new Set(samples[id].filter(x => x.moving).map(x => x.frame))].sort(), travelled: Math.max(...samples[id].map(x => x.distance)) - Math.min(...samples[id].map(x => x.distance)) }]));
  });
  for (const value of Object.values(report.additionalGaits) as any[]) { assert.deepEqual(value.frames, [0, 1, 2, 3]); assert.ok(value.travelled > .5); }
  const equipped = await page.evaluate(() => { const s = (window as any).__store.getState(); const scene = (window as any).__renderer.getState().scene; const result = s.workers.filter((w: any) => Object.keys(w.equipment).length).map((w: any) => ({ role: w.role, ...scene.getObjectByName('equipment-' + w.id).userData })); s.openPhase2Panel('workers'); return result; });
  assert.ok(equipped.every((item: any) => item.badgesVisible === false));
  await page.waitForTimeout(200);
  report.equipment = await page.evaluate(() => { const s = (window as any).__store.getState(); const scene = (window as any).__renderer.getState().scene; return s.workers.filter((w: any) => Object.keys(w.equipment).length).map((w: any) => ({ role: w.role, ...scene.getObjectByName('equipment-' + w.id).userData })); });
  assert.equal(report.equipment.length, 2); assert.ok(report.equipment.every((item: any) => item.badgesVisible === true)); await closeDialog();
  report.tier1 = await page.evaluate(() => {
    const scene = (window as any).__renderer.getState().scene;
    const sprites: any[] = [];
    scene.traverse((node: any) => {
      if (node.name.startsWith('sprite-body-') && node.visible) sprites.push({ id: node.name.slice('sprite-body-'.length), ...node.userData });
    });
    return { sprites, invalidAtlases: sprites.filter(sprite => !/\/atlas_(16dir|states)\.png$/.test(sprite.assetPath ?? '')),
      unlistedPirateAtlases: sprites.filter(sprite => ['pirate','pirate_boss'].includes(sprite.id)) };
  });
  assert.ok(report.tier1.sprites.length >= 9); assert.equal(report.tier1.invalidAtlases.length, 0);
  assert.equal(report.tier1.unlistedPirateAtlases.length, 0, 'island scenes must not retain absent pirate atlas textures');

  report.grid = [];
  for (const mode of ['interact', 'build', 'orchard', 'demolish', 'herd', 'interact']) {
    await page.evaluate(mode => (window as any).__store.setState({ toolMode: mode }), mode); await page.waitForTimeout(550);
    const opacity = await page.evaluate(() => (window as any).__renderer.getState().scene.getObjectByName('build-grid-island_meadow').material.opacity);
    report.grid.push({ mode, opacity }); assert.ok(mode === 'interact' ? opacity < .003 : opacity > .2);
  }
  await page.evaluate(() => { const { camera, controls } = (window as any).__renderer.getState(); controls.target.set(2, 0, 2); camera.position.set(15, 17, 23); controls.update(); const store = (window as any).__store; store.setState({ animals: store.getState().animals.map((a: any) => ({ ...a, socialUntil: Date.now() + 60000 })) }); });
  await page.waitForTimeout(400);
  const animalName = await page.evaluate(() => 'animal-' + (window as any).__store.getState().animals[0].id);
  const animalClick = await namedPosition(animalName, .7); await page.mouse.click(animalClick.x, animalClick.y);
  assert.ok(await page.evaluate(() => Boolean((window as any).__store.getState().selectedAnimalId)));
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ selectedAnimalId: null }); });
  const harvestBefore = await page.evaluate(() => (window as any).__store.getState().inventory.wool);
  await page.getByRole('button', { name: /一键收获/ }).click();
  assert.ok(await page.evaluate(before => (window as any).__store.getState().inventory.wool > before, harvestBefore));
  const merchantPoint = await namedPosition('merchant-coin-hit-target'); await page.mouse.click(merchantPoint.x, merchantPoint.y);
  await page.getByRole('dialog').waitFor(); await closeDialog();
  report.interaction = { canvasAnimalInspection: true, harvestAll: true, merchantCanvasClick: true, realBuildPlantRecruit: true };
  report.performance = await page.evaluate(async () => { const frames: number[] = []; let last = performance.now(); const start = last; while (performance.now() - start < 2000) { await new Promise<void>(r => requestAnimationFrame(() => r())); const at = performance.now(); frames.push(at - last); last = at; } return { duration: last - start, frames: frames.length, fps: frames.length / (last - start) * 1000, frameP95: frames.sort((a,b) => a-b)[Math.floor(frames.length * .95)] }; });
  await snap('accepted-desktop');
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(350);
  report.mobile = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, canvas: document.querySelector('canvas')!.getBoundingClientRect().width }));
  assert.ok(report.mobile.document <= report.mobile.viewport);
  await page.getByRole('button', { name: /收购商船，可售/ }).click(); await page.getByRole('dialog').waitFor();
  report.mobile.dialog = await page.getByRole('dialog').evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
  assert.ok(report.mobile.dialog.scroll <= report.mobile.dialog.width + 1); await closeDialog(); await snap('accepted-mobile');
  assert.equal(errors.length, 0, errors.join(String.fromCharCode(10))); assert.equal(badResponses.length, 0, badResponses.join(String.fromCharCode(10))); assert.equal(failed.length, 0, failed.join(String.fromCharCode(10)));
  report.passed = true;
  console.log('PASS Phase 3 real Chrome acceptance: rendering, 16-direction atlases, camera views, locomotion, interactions and mobile.');
} catch (error) { report.passed = false; report.error = String(error); await snap('failure'); throw error; }
finally { await writeFile(root + '/report.json', JSON.stringify(report, null, 2)); }
});
