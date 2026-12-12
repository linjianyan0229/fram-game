import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const pageErrors: string[] = [];
try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Vite did not bind a TCP port');
  browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.goto(`http://127.0.0.1:${address.port}/tests/fenceGate.browser.html`);
  await page.waitForFunction(() => (window as any).__fenceGateReady === true);
  await page.waitForFunction(() => (window as any).__fenceGate?.snapshot().exists === true);
  await page.waitForTimeout(400);

  const snapshot = async () => page.evaluate(() => (window as any).__fenceGate.snapshot());
  const setWorkers = async (workers: unknown[]) => page.evaluate(value => (window as any).__fenceGate.setWorkers(value), workers);
  const setLayout = async (layout: string) => page.evaluate(value => (window as any).__fenceGate.setLayout(value), layout);

  let initial = await snapshot();
  assert.equal(initial.rotation, 0, 'east/west neighboring rails orient the gate across X');
  assert.equal(initial.sharedWoodMaterial, true, 'frame reuses the fence wood material');
  assert.equal(initial.sharedWoodTexture, true, 'frame reuses the existing fence texture');

  const worker = { id: 'browser-worker', role: 'rancher', rarity: 'common', level: 1, exp: 0,
    islandId: 'island_meadow', x: 3.5, z: 2.5, targetX: 3.5, targetZ: 4, stamina: 100, maxStamina: 100, state: 'moving', equipment: {} };
  await setWorkers([worker]);
  await page.waitForFunction(() => Math.abs((window as any).__fenceGate.snapshot().angle) > 1.35);
  assert.equal((await snapshot()).open, true, 'nearby same-island employee opens the gate');

  await setWorkers([{ ...worker, islandId: 'island_flower' }]);
  await page.waitForFunction(() => Math.abs((window as any).__fenceGate.snapshot().angle) < 0.08);
  assert.equal((await snapshot()).open, false, 'other-island workers do not hold the gate open');

  await setLayout('vertical');
  await page.waitForFunction(() => Math.abs((window as any).__fenceGate.snapshot().rotation - Math.PI / 2) < 0.001);
  await setLayout('isolated');
  await page.waitForFunction(() => Math.abs((window as any).__fenceGate.snapshot().rotation) < 0.001);
  await page.waitForTimeout(300);
  const afterLayouts = await snapshot();
  assert.equal(afterLayouts.sharedWoodTexture, true);
  assert.equal(afterLayouts.textureCount, initial.textureCount, 'adding/orienting gates creates no GPU textures');
  assert.deepEqual(pageErrors, [], 'browser console/page should remain error-free');
  process.stdout.write('PASS fence gate browser: model, orientation, employee sensor, damping, shared material/texture, zero texture growth\n');
} finally {
  await browser?.close();
  await server.close();
}
