import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = 'artifacts/performance';
await mkdir(root, { recursive: true });
const vite = await createServer({
  server: { host: '127.0.0.1', port: 5194, strictPort: true }, clearScreen: false,
});
await vite.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error' || /WebGL.*(ERROR|INVALID)|THREE.*(warn|error)/i.test(message.text())) errors.push(message.text()); });
page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
const report: Record<string, any> = { measuredAt: new Date().toISOString(), viewport: '1440x900', deviceScaleFactor: 1.5, quality: 'balanced', errors };
try {
  await page.addInitScript('window.__name = (fn) => fn;');
  await page.goto('http://127.0.0.1:5194/', { waitUntil: 'networkidle' });
  await page.waitForSelector('canvas');
  await page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(x => x.name);
    (window as any).__store = (await import(urls.filter(x => x.includes('/src/store/useGameStore.ts')).at(-1)!)).useGameStore;
    (window as any).__renderer = (await import(urls.find(x => x.includes('@react-three_fiber'))!))._roots.get(document.querySelector('canvas')).store;
    const store = (window as any).__store, s = store.getState();
    store.setState({ coins: 100000, level: 6, xp: 3600, tutorialDismissed: true, soundEnabled: false, activeModal: null, toasts: [],
      islands: { ...s.islands, island_flower: { ...s.islands.island_flower, unlocked: true } },
      pirateRaid: { ...s.pirateRaid, nextEligibleAt: Date.now() + 3600000 } });
    const fences: Record<string, any> = {};
    for (let x = 0; x < 6; x++) { fences[x + ',0'] = { type: 'fence', placedAt: 0 }; fences[x + ',5'] = { type: 'fence', placedAt: 0 }; }
    for (let z = 1; z < 5; z++) { fences['0,' + z] = { type: 'fence', placedAt: 0 }; fences['5,' + z] = { type: 'fence', placedAt: 0 }; }
    const buildings = { '1,1': { type: 'barn_shed', placedAt: 0 }, '1,3': { type: 'smithy', placedAt: 0 }, '3,1': { type: 'watchtower', placedAt: 0 }, '3,3': { type: 'hay_trough', placedAt: 0 } };
    const { getEnclosedCells } = await import('/src/engine/enclosure.ts');
    const structures = { ...fences, ...buildings };
    store.setState({ islands: { ...store.getState().islands, island_meadow: { ...store.getState().islands.island_meadow, structures, enclosedCells: getEnclosedCells({ gridSize: 8, structures }) } } });
    for (let i = 0; i < 8; i++) assertInPage(store.getState().buyAnimal(i % 2 ? 'cow' : 'sheep'));
    assertInPage(store.getState().recruitWorker('rancher')); store.getState().setActiveIsland('island_flower'); assertInPage(store.getState().recruitWorker('guard')); store.getState().setActiveIsland('island_meadow');
    store.setState({ animals: store.getState().animals.map((a: any, i: number) => ({ ...a, isAdult: true, ageSeconds: 1000, islandId: i < 4 ? 'island_meadow' : 'island_flower', readyProduceCount: 0 })) });
    // Exercise every real animal/worker atlas, not only the sheep/cow baseline.
    const at = Date.now();
    const additionalAnimals = ['chicken', 'pig', 'alpaca', 'deer'].map((species, index) => ({
      id: 'performance-' + species, species, islandId: 'island_meadow', x: 2.5 + (index % 2) * .45,
      z: 2.5 + Math.floor(index / 2) * .45, facing: 1, ageSeconds: 1000, isAdult: true,
      produceTimer: 0, readyProduceCount: 0, readyGoldenCount: 0, inEnclosure: false, nearTrough: false,
      createdAt: at, hunger: 85, mood: 80, cleanliness: 100, bond: 0, scaredUntil: at + 60_000,
    }));
    store.setState({ animals: [...store.getState().animals, ...additionalAnimals], workers: [...store.getState().workers, {
      id: 'performance-gardener', name: 'Perf Gardener', role: 'gardener', rarity: 'common', level: 1, exp: 0,
      islandId: 'island_meadow', x: 2.8, z: 3.2, stamina: 100, maxStamina: 100,
      state: 'working', actionEffect: 'water', actionEffectUntil: at + 60_000, equipment: {},
    }] });
    function assertInPage(ok: boolean) { if (!ok) throw new Error('Fixture action failed'); }
    const { camera, controls } = (window as any).__renderer.getState();
    controls.target.set(-4, 0, -1); camera.position.set(10, 19, 24); controls.update();
  });
  await page.waitForTimeout(5000);
  await page.evaluate(() => (window as any).__store.setState({ activeModal: null, levelUpNotice: null }));
  const fullEntityAtlases = await page.evaluate(() => {
    const scene = (window as any).__renderer.getState().scene;
    const ids = ['chicken', 'sheep', 'cow', 'pig', 'alpaca', 'deer', 'rancher', 'gardener', 'guard'];
    return ids.map(id => {
      const body = scene.getObjectByName('sprite-body-' + id);
      return { id, present: Boolean(body), atlasType: body?.userData.atlasType, path: body?.userData.assetPath,
        state: body?.userData.state, width: body?.material.map?.image?.width, height: body?.material.map?.image?.height };
    });
  });
  report.fullEntityAtlases = fullEntityAtlases;
  assert.ok(fullEntityAtlases.every((entry: any) => entry.present && entry.atlasType === '16dir'
    && /\/assets\/sprites\/anim\/(chicken|sheep|cow|pig|alpaca|deer|rancher|gardener|guard)\/atlas_(16dir|states)\.png$/.test(entry.path)
    && (/atlas_16dir\.png$/.test(entry.path) ? entry.width === 768 && entry.height === 768
      : entry.width === 1024 && entry.height === 256)),
    JSON.stringify(fullEntityAtlases));
  report.fullEntityTextureCount = await page.evaluate(() => (window as any).__renderer.getState().gl.info.memory.textures);
  assert.ok(report.fullEntityTextureCount <= 45, `Full entity fixture GPU textures ${report.fullEntityTextureCount}`);
  report.manifestAtlasCoverage = await page.evaluate(async () => {
    const manifest = (await import('/ASSET_MANIFEST.json')).default as any;
    const requirements: Record<string, string[]> = {
      chicken: ['eat', 'happy', 'scared', 'sleep'], sheep: ['eat', 'happy', 'scared', 'sleep'],
      cow: ['eat', 'happy', 'scared', 'sleep'], pig: ['dig', 'happy', 'scared', 'sleep'],
      alpaca: ['eat', 'happy', 'scared', 'sleep'], deer: ['eat', 'happy', 'scared', 'sleep'],
      rancher: ['work', 'harvest', 'cheer', 'rest'], gardener: ['water', 'fertilize', 'harvest', 'rest'],
      guard: ['fight', 'rally', 'patrol_safe', 'rest'], pirate: ['attack', 'loot', 'hit', 'defeat'],
      pirate_boss: ['attack', 'loot', 'hit', 'defeat'],
    };
    return Object.entries(requirements).map(([id, states]) => {
      const direction = manifest.assets.find((asset: any) => asset.path === `/assets/sprites/anim/${id}/atlas_16dir.png`);
      const action = manifest.assets.find((asset: any) => asset.path === `/assets/sprites/anim/${id}/atlas_states.png`);
      return { id, directionSize: direction ? [direction.width, direction.height] : null,
        statesSize: action ? [action.width, action.height] : null, states: action?.states ?? [], required: states };
    });
  });
  assert.ok(report.manifestAtlasCoverage.every((entry: any) => entry.directionSize?.[0] === 768 && entry.directionSize?.[1] === 768
    && entry.statesSize?.[0] === 1024 && entry.statesSize?.[1] === 256 && entry.states.length === 4
    && entry.required.every((state: string) => entry.states.includes(state))), JSON.stringify(report.manifestAtlasCoverage));
  // IslandActors intentionally keeps real actors mounted on every unlocked
  // island. Switching the active island therefore must reuse the same loaded
  // atlas set instead of accumulating new GPU textures per visit.
  report.islandSwitchTextures = [];
  for (const islandId of ['island_flower', 'island_meadow', 'island_flower', 'island_meadow', 'island_flower', 'island_meadow']) {
    await page.evaluate(id => (window as any).__store.setState({ activeIslandId: id }), islandId);
    await page.waitForTimeout(250);
    report.islandSwitchTextures.push(await page.evaluate(() => (window as any).__renderer.getState().gl.info.memory.textures));
  }
  assert.ok(report.islandSwitchTextures.every((count: number) => count <= 45), JSON.stringify(report.islandSwitchTextures));
  report.islandSwitchTextureGrowth = Math.max(...report.islandSwitchTextures) - report.fullEntityTextureCount;
  assert.equal(await page.getByTestId('performance-panel').isVisible(), false);
  await page.keyboard.press('F3');
  assert.ok(await page.getByTestId('performance-panel').isVisible());
  await page.evaluate(() => {
    const renderer = (window as any).__renderer.getState();
    const slowFrames: any[] = []; (window as any).__slowFrames = slowFrames;
    const originalTick = (window as any).__store.getState().tick;
    (window as any).__tickTimes = [];
    (window as any).__store.setState({ tick: (dt: number) => { const started = performance.now(); originalTick(dt); (window as any).__tickTimes.push({ at: started, duration: performance.now() - started, dt }); } });
    let previous = performance.now();
    const frame = () => { const at = performance.now(); if (at - previous > 35) slowFrames.push({ at, duration: at - previous }); previous = at; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    (window as any).__staticRefs = ['island-terrain-island_meadow', 'meadow-details-island_meadow', 'static-batches-barn', 'fence-batches-island_meadow'].map(name => renderer.scene.getObjectByName(name));
  });
  const texturesBefore = await page.evaluate(() => {
    const scene = (window as any).__renderer.getState().scene;
    return ['sheep', 'cow', 'rancher', 'guard'].map(id => {
      const body = scene.getObjectByName('sprite-body-' + id);
      return { id, materialUuid: body.material.uuid, version: body.material.version,
        mapUuid: body.material.map.uuid, source: body.material.map.source.uuid,
        atlasType: body.userData.atlasType, assetPath: body.userData.assetPath };
    });
  });
  // Assert actual 16-direction atlas selection first, then force one listed
  // visual-state pose and verify map/UV changes reuse the same mesh/material.
  await page.waitForFunction(() => /atlas_16dir\.png$/.test((window as any).__renderer.getState().scene
    .getObjectByName('sprite-body-sheep')?.userData.assetPath ?? ''), undefined, { timeout: 10_000 });
  const atlas16 = await page.evaluate(() => {
    const scene = (window as any).__renderer.getState().scene;
    const body = scene.getObjectByName('sprite-body-sheep');
    const uv = body.geometry.getAttribute('uv');
    return { materialUuid: body.material.uuid, version: body.material.version, mapUuid: body.material.map.uuid,
      path: body.userData.assetPath, atlasType: body.userData.atlasType, directions: body.userData.directions,
      width: body.material.map.image.width, height: body.material.map.image.height,
      uSpan: Math.abs(uv.getX(1) - uv.getX(0)), vSpan: Math.abs(uv.getY(2) - uv.getY(0)) };
  });
  report.atlas16 = atlas16;
  assert.equal(atlas16.atlasType, '16dir');
  assert.equal(atlas16.directions, 16);
  assert.match(atlas16.path, /\/assets\/sprites\/anim\/sheep\/atlas_16dir\.png$/);
  assert.deepEqual([atlas16.width, atlas16.height], [768, 768]);
  assert.ok(Math.abs(atlas16.uSpan - 1 / 3) < 1e-6 && Math.abs(atlas16.vSpan - 1 / 3) < 1e-6);
  const statePose = await page.evaluate(async () => {
    const store = (window as any).__store;
    const animal = store.getState().animals.find((a: any) => a.species === 'sheep');
    if (!animal) throw new Error('Missing sheep state-atlas fixture');
    store.setState({ animals: store.getState().animals.map((a: any) => a.id === animal.id ? { ...a, scaredUntil: Date.now() + 15_000 } : a) });
    const manifest = (await import('/ASSET_MANIFEST.json')).default as any;
    const states = manifest.assets.find((asset: any) => asset.path === '/assets/sprites/anim/sheep/atlas_states.png');
    return { animalId: animal.id, states: states?.states ?? [] };
  });
  assert.ok(statePose.states.includes('scared'), 'sheep manifest must list scared state');
  await page.waitForFunction(() => {
    const body = (window as any).__renderer.getState().scene.getObjectByName('sprite-body-sheep');
    return body?.userData.state === 'scared' && body.material.map?.image?.width === 1024;
  }, undefined, { timeout: 10_000 });
  const stateAtlasSnapshot = await page.evaluate(() => {
    const body = (window as any).__renderer.getState().scene.getObjectByName('sprite-body-sheep');
    const uv = body.geometry.getAttribute('uv');
    return { materialUuid: body.material.uuid, version: body.material.version, mapUuid: body.material.map.uuid,
      path: body.userData.assetPath, state: body.userData.state, frame: body.userData.uvFrame,
      width: body.material.map.image.width, height: body.material.map.image.height,
      uSpan: Math.abs(uv.getX(1) - uv.getX(0)), vSpan: Math.abs(uv.getY(2) - uv.getY(0)) };
  });
  report.stateAtlas = stateAtlasSnapshot;
  assert.equal(stateAtlasSnapshot.state, 'scared');
  assert.match(stateAtlasSnapshot.path, /\/assets\/sprites\/anim\/sheep\/atlas_states\.png$/);
  assert.deepEqual([stateAtlasSnapshot.width, stateAtlasSnapshot.height], [1024, 256]);
  assert.deepEqual([stateAtlasSnapshot.uSpan, stateAtlasSnapshot.vSpan], [.25, 1]);
  assert.equal(stateAtlasSnapshot.frame, statePose.states.indexOf('scared'));
  assert.equal(stateAtlasSnapshot.materialUuid, atlas16.materialUuid, 'state pose must reuse material instance');
  assert.equal(stateAtlasSnapshot.version, atlas16.version, 'state pose must not reconstruct/update material');
  assert.notEqual(stateAtlasSnapshot.mapUuid, atlas16.mapUuid, 'state atlas should select its listed state map');
  await page.evaluate(() => {
    const store = (window as any).__store;
    store.setState({ animals: store.getState().animals.map((a: any) => a.species === 'sheep' ? { ...a, scaredUntil: 0 } : a) });
  });
  await page.waitForFunction(() => {
    const body = (window as any).__renderer.getState().scene.getObjectByName('sprite-body-sheep');
    return body?.userData.atlasType === '16dir' && /atlas_16dir\.png$/.test(body.userData.assetPath);
  });
  const samples: any[] = [];
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(1000);
    samples.push(await page.evaluate(() => ({ ...(window as any).__renderer.getState().scene.userData.performance })));
  }
  report.samples = samples;
  report.summary = { minFps: Math.min(...samples.map(s => s.fps)), maxCalls: Math.max(...samples.map(s => s.calls)), maxTextures: Math.max(...samples.map(s => s.textures)), maxFrameMs: Math.max(...samples.map(s => s.maxFrameMs)) };
  report.hardware = await page.evaluate(() => {
    const { gl } = (window as any).__renderer.getState();
    const ctx = gl.getContext(), debug = ctx.getExtension('WEBGL_debug_renderer_info');
    return { renderer: debug ? ctx.getParameter(debug.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER), userAgent: navigator.userAgent, dpr: gl.getPixelRatio() };
  });
  report.atlases = await page.evaluate(before => {
    const scene = (window as any).__renderer.getState().scene;
    return before.map(entry => {
      const body = scene.getObjectByName('sprite-body-' + entry.id);
      const uv = body.geometry.getAttribute('uv');
      return { id: entry.id, atlasType: body.userData.atlasType, path: body.userData.assetPath,
        stableMap: body.material.map.uuid === entry.mapUuid, stableMaterial: body.material.uuid === entry.materialUuid && body.material.version === entry.version,
        materialUuid: body.material.uuid,
        width: body.material.map.image.width, height: body.material.map.image.height,
        uSpan: Math.abs(uv.getX(1) - uv.getX(0)), vSpan: Math.abs(uv.getY(2) - uv.getY(0)) };
    });
  }, texturesBefore);
  assert.ok(report.atlases.every((a: any) => {
    if (!a.stableMaterial || !a.path) return false;
    // Dynamic entities may be posing from their state atlas at sample time;
    // map identity is allowed to switch, material identity/version is not.
    if (/\/atlas_16dir\.png$/.test(a.path)) return a.width === 768 && a.height === 768
      && Math.abs(a.uSpan - 1 / 3) < 1e-6 && Math.abs(a.vSpan - 1 / 3) < 1e-6;
    if (/\/atlas_states\.png$/.test(a.path)) return a.width === 1024 && a.height === 256
      && Math.abs(a.uSpan - .25) < 1e-6 && Math.abs(a.vSpan - 1) < 1e-6;
    if (/\/atlas_4x3\.png$/.test(a.path)) return a.width === 1024 && a.height === 768
      && Math.abs(a.uSpan - .25) < 1e-6 && Math.abs(a.vSpan - 1 / 3) < 1e-6;
    return false;
  }), JSON.stringify(report.atlases));
  // Include raid-only atlas residency and real PirateEntity poses in the
  // budget, not just the peace-time animal/worker fixture above.
  const piratePoseFixture = await page.evaluate(() => {
    const store = (window as any).__store;
    const state = store.getState();
    (window as any).__performanceOriginalTick = state.tick;
    const at = Date.now();
    const raider = { id: 'performance-raider', kind: 'raider', islandId: 'island_meadow', x: 4.5, z: 4.5,
      hp: 90, maxHp: 90, attack: 10, targetType: 'structure', stolenValue: 5, stunUntil: 0 };
    const boss = { id: 'performance-boss', kind: 'boss', islandId: 'island_meadow', x: 5.5, z: 4.5,
      hp: 300, maxHp: 300, attack: 20, targetType: 'hearth', stolenValue: 0, stunUntil: at + 15_000 };
    const guard = { id: 'performance-guard', name: 'Perf Guard', role: 'guard', rarity: 'common', level: 1, exp: 0,
      islandId: 'island_meadow', x: 4.5, z: 4.8, stamina: 100, maxStamina: 100, hp: 100, maxHp: 100,
      state: 'fighting', equipment: {} };
    store.setState({ tick: () => {}, workers: [...state.workers, guard], pirateRaid: { ...state.pirateRaid,
      phase: 'raiding', targetIslandId: 'island_meadow', warningEndsAt: at - 1, raidEndsAt: at + 60_000,
      pirates: [raider, boss] } });
    return { raider: raider.id, boss: boss.id, guard: guard.id };
  });
  await page.waitForFunction(() => {
    const scene = (window as any).__renderer.getState().scene;
    return scene.getObjectByName('sprite-body-pirate')?.userData.state === 'loot'
      && scene.getObjectByName('sprite-body-pirate_boss')?.userData.state === 'hit';
  }, undefined, { timeout: 10_000 });
  report.pirateStates = await page.evaluate(() => {
    const scene = (window as any).__renderer.getState().scene;
    return ['pirate', 'pirate_boss'].map(id => {
      const body = scene.getObjectByName('sprite-body-' + id);
      return { id, state: body.userData.state, path: body.userData.assetPath, materialUuid: body.material.uuid,
        width: body.material.map.image.width, height: body.material.map.image.height,
        uvFrame: body.userData.uvFrame };
    });
  });
  assert.ok(report.pirateStates.every((entry: any) => entry.state === (entry.id === 'pirate' ? 'loot' : 'hit')
    && /\/atlas_states\.png$/.test(entry.path) && entry.width === 1024 && entry.height === 256));
  const pirateManifest = await page.evaluate(async () => {
    const manifest = (await import('/ASSET_MANIFEST.json')).default as any;
    return ['pirate', 'pirate_boss'].map(id => ({ id,
      states: manifest.assets.find((asset: any) => asset.path === `/assets/sprites/anim/${id}/atlas_states.png`)?.states ?? [] }));
  });
  report.pirateStateManifest = pirateManifest;
  assert.ok(pirateManifest.every((entry: any) => ['attack', 'loot', 'hit', 'defeat'].every(state => entry.states.includes(state))));
  await page.evaluate(() => {
    const store = (window as any).__store;
    store.setState({ pirateRaid: { ...store.getState().pirateRaid,
      pirates: store.getState().pirateRaid.pirates.map((pirate: any) => pirate.id === 'performance-raider'
        ? { ...pirate, targetType: 'guard', stolenValue: 0 } : pirate) } });
  });
  await page.waitForFunction(() => (window as any).__renderer.getState().scene
    .getObjectByName('sprite-body-pirate')?.userData.state === 'attack', undefined, { timeout: 5000 });
  await page.evaluate(() => {
    const store = (window as any).__store;
    const now = Date.now();
    store.setState({ pirateRaid: { ...store.getState().pirateRaid,
      pirates: store.getState().pirateRaid.pirates.map((pirate: any) => pirate.id === 'performance-boss'
        ? { ...pirate, hp: 0, deadAt: now, stunUntil: 0 } : pirate) } });
  });
  await page.waitForFunction(() => (window as any).__renderer.getState().scene
    .getObjectByName('sprite-body-pirate_boss')?.userData.state === 'defeat', undefined, { timeout: 5000 });
  report.raidTextureCount = await page.evaluate(() => (window as any).__renderer.getState().gl.info.memory.textures);
  report.summary.maxTextures = Math.max(report.summary.maxTextures, report.raidTextureCount);
  assert.ok(report.raidTextureCount <= 45, `Raid GPU textures ${report.raidTextureCount}`);
  await page.evaluate(() => {
    const store = (window as any).__store;
    store.setState({ tick: (window as any).__performanceOriginalTick,
      workers: store.getState().workers.filter((worker: any) => worker.id !== 'performance-guard'),
      pirateRaid: { ...store.getState().pirateRaid, phase: 'peace', targetIslandId: null, pirates: [] } });
  });
  report.textureSharing = await page.evaluate(async () => {
    const { loadPixelTexture } = await import('/src/engine/textureLoader.ts');
    const first = loadPixelTexture('/assets/textures/tile_wood_plank.png', [2, 2]);
    const second = loadPixelTexture('/assets/textures/tile_wood_plank.png', [1, .5]);
    return { sameSource: first.source === second.source, independentTransforms: first.repeat.x !== second.repeat.x, sameImage: first.image === second.image };
  });
  assert.deepEqual(report.textureSharing, { sameSource: true, independentTransforms: true, sameImage: true });
  report.ticks = await page.evaluate(() => (window as any).__tickTimes);
  report.slowFrames = await page.evaluate(() => (window as any).__slowFrames);
  report.staticSceneStable = await page.evaluate(() => {
    const scene = (window as any).__renderer.getState().scene;
    return ['island-terrain-island_meadow', 'meadow-details-island_meadow', 'static-batches-barn', 'fence-batches-island_meadow'].every((name, i) => scene.getObjectByName(name) === (window as any).__staticRefs[i]);
  });
  report.scene = await page.evaluate(() => {
    const { scene, gl } = (window as any).__renderer.getState();
    const meshes: any[] = []; scene.traverse((n: any) => { if (n.isMesh) meshes.push({ name: n.name, visible: n.visible, shadow: n.castShadow, count: n.count }); });
    const ctx = gl.getContext(), debug = ctx.getExtension('WEBGL_debug_renderer_info');
    return { meshes, renderer: debug ? ctx.getParameter(debug.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER), pipeline: scene.userData.renderPipeline, dpr: gl.getPixelRatio(), info: gl.info.memory };
  });
  await page.screenshot({ path: root + '/balanced-f3.png' });
  console.log(JSON.stringify(report.summary));
  assert.equal(report.staticSceneStable, true);
  assert.ok(report.ticks.length >= 28 && report.ticks.every((tick: any) => tick.dt > .4 && tick.dt < .65));
  // Exercise real UI controls and reattach renderer after an antialias context change.
  const attachRenderer = async () => page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(x => x.name);
    (window as any).__renderer = (await import(urls.find(x => x.includes('@react-three_fiber'))!))._roots.get(document.querySelector('canvas')).store;
  });
  await page.evaluate(() => (window as any).__store.getState().openPhase2Panel('settings'));
  report.qualityTiers = [];
  for (const [tier, label, segments, aa, shadowSize, shadowType, grassCap, lights] of [
    ['high', '高清', 96, true, 2048, 2, 80, true],
    ['low', '流畅', 48, false, 512, 1, 24, false],
    ['balanced', '均衡', 64, true, 1024, 1, 56, false],
  ] as const) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.waitForTimeout(1500); await attachRenderer();
    const actual = await page.evaluate(() => {
      const { scene, gl } = (window as any).__renderer.getState();
      const ocean = scene.getObjectByName('ocean-surface');
      const sun = scene.getObjectByName('sun-key-light');
      return { tier: (window as any).__store.getState().qualityTier, segments: ocean.geometry.parameters.widthSegments,
        aa: gl.getContext().getContextAttributes().antialias, shadowSize: sun.shadow.mapSize.x, shadowType: gl.shadowMap.type,
        grassCap: scene.getObjectByName('meadow-details-island_flower').userData.maxClumps,
        lights: !!scene.getObjectByName('lighthouse-lantern-light'), pipeline: scene.userData.renderPipeline };
    });
    assert.deepEqual([actual.tier, actual.segments, actual.aa, actual.shadowSize, actual.shadowType, actual.grassCap, actual.lights], [tier, segments, aa, shadowSize, shadowType, grassCap, lights]);
    report.qualityTiers.push(actual);
  }
  await page.evaluate(() => { const store = (window as any).__store; (window as any).__cooldownTick = store.getState().tick; store.setState({ tick: () => {}, pirateRaid: { ...store.getState().pirateRaid, nextEligibleAt: Date.now() + 2300 } }); store.getState().openPhase2Panel('pirates'); });
  const raidButton = page.getByRole('button', { name: /测试袭击/ });
  assert.ok(await raidButton.isDisabled());
  const firstCountdown = await raidButton.textContent();
  await page.waitForTimeout(1100);
  assert.notEqual(await raidButton.textContent(), firstCountdown);
  await page.waitForTimeout(2400); assert.ok(await raidButton.isEnabled(), await raidButton.getAttribute('title') ?? 'button stayed disabled');
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ tick: (window as any).__cooldownTick, pirateRaid: { ...store.getState().pirateRaid, nextEligibleAt: Date.now() + 3600000 } }); });
  const combatStart = await page.evaluate(() => {
    const store = (window as any).__store; store.setState({ pirateRaid: { ...store.getState().pirateRaid, nextEligibleAt: Date.now() - 1 } });
    return { started: store.getState().startPirateRaid(), previous: (window as any).__tickTimes.length };
  });
  assert.equal(combatStart.started, true); await page.waitForTimeout(1100);
  const combatTicks = await page.evaluate(previous => (window as any).__tickTimes.slice(previous).map((t: any) => t.dt), combatStart.previous);
  assert.ok(combatTicks.filter((dt: number) => dt > .2 && dt < .35).length >= 3);
  report.combatTicks = combatTicks;
  await page.evaluate(() => { const store = (window as any).__store; store.setState({ pirateRaid: { ...store.getState().pirateRaid, phase: 'peace', pirates: [], nextEligibleAt: Date.now() + 3600000 } }); });
  report.cooldown = { countdownChanges: true, enablesAtZero: true };
  await page.screenshot({ path: root + '/pirate-cooldown.png' });
  await page.evaluate(async () => {
    const store = (window as any).__store, s = store.getState();
    const { simulateGame } = await import('/src/engine/simulation.ts');
    const fixture = { ...s, level: 1, workers: [], animals: s.animals.map((a: any) => ({ ...a, isAdult: true, manureTimer: 0, socialUntil: 0 })),
      pirateRaid: { ...s.pirateRaid, phase: 'peace', pirates: [], nextEligibleAt: Date.now() + 3600000 },
      islands: Object.fromEntries(Object.entries(s.islands).map(([id, island]: any) => [id, { ...island, manureDrops: [] }])) };
    const settled = simulateGame(fixture, 1800, Date.now(), () => .99, true);
    store.setState({ islands: settled.islands, workers: [], animals: [], activeModal: null, levelUpNotice: null });
  });
  const manure = await page.evaluate(() => {
    const store = (window as any).__store, s = store.getState();
    return { before: s.inventory.fertilizer ?? 0, expected: Object.values(s.islands).reduce((sum: number, island: any) => sum + island.manureDrops.reduce((n: number, d: any) => n + (d.amount ?? 1), 0), 0), counts: Object.values(s.islands).map((island: any) => island.manureDrops.length) };
  });
  assert.ok(manure.counts.every(count => count <= 6));
  await page.getByRole('button', { name: /一键收获/ }).click();
  assert.equal(await page.evaluate(() => (window as any).__store.getState().inventory.fertilizer), manure.before + manure.expected);
  assert.equal(await page.evaluate(() => Object.values((window as any).__store.getState().islands).reduce((n: number, i: any) => n + i.manureDrops.length, 0)), 0);
  report.manure = manure;
  await page.evaluate(() => (window as any).__store.getState().openPhase2Panel('settings'));
  await page.getByRole('button', { name: '高清', exact: true }).click();
  await page.reload({ waitUntil: 'networkidle' }); await attachRenderer();
  await page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(x => x.name);
    (window as any).__store = (await import(urls.filter(x => x.includes('/src/store/useGameStore.ts')).at(-1)!)).useGameStore;
  });
  assert.equal(await page.evaluate(() => (window as any).__store.getState().qualityTier), 'high');
  report.qualityPersisted = true;
  assert.equal(errors.length, 0, errors.join('\n'));
  assert.ok(report.summary.maxCalls <= 120, 'DrawCalls ' + report.summary.maxCalls);
  assert.ok(report.summary.maxTextures <= 45, 'Textures ' + report.summary.maxTextures);
  assert.ok(report.summary.minFps >= 55, 'FPS ' + report.summary.minFps);
  report.passed = true;
  console.log('PASS rendering performance, quality controls, cooldown and manure acceptance.');
} catch (error) {
  report.passed = false; report.error = String(error); throw error;
} finally {
  await writeFile(root + '/report.json', JSON.stringify(report, null, 2));
  await browser.close(); await vite.close();
}
