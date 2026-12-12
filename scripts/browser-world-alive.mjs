import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
try {
  await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5175/', { waitUntil: 'networkidle' });
  const effects = await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const store = (await import(resources.find(name => name.includes('/src/store/useGameStore.ts')))).useGameStore;
    const { simulateGame } = await import(resources.find(name => name.includes('/src/engine/simulation.ts')));
    window.__aliveStore = store;
    store.getState().resetGame();
    store.setState({ coins: 20000, level: 6, xp: 3600, tutorialDismissed: true, toasts: [] });
    for (const species of ['sheep', 'cow', 'pig']) store.getState().buyAnimal(species);
    store.getState().plantOrchard('apple_tree', 5, 2);
    const s = store.getState(), at = Date.now();
    const positions = [[2.5, 3.5], [3.1, 3.5], [5.5, 3.5]];
    const source = { ...s, animals: s.animals.map((animal, index) => ({ ...animal, x: positions[index][0], z: positions[index][1], createdAt: at - 60000, lastSocialAt: 0, lastDigAt: 0, mood: 65, careEffectUntil: 0 })), pirateRaid: { ...s.pirateRaid, nextEligibleAt: at + 3600000 } };
    const next = simulateGame(source, 0.1, at, () => 0);
    // Keep the inspected frame visible long enough to review its actual WebGL rendering.
    next.animals = next.animals.map(animal => ({ ...animal, careEffectUntil: at + 30000, socialUntil: at + 30000 }));
    store.setState(next);
    return { social: next.animals.slice(0, 2).map(animal => ({ effect: animal.careEffect, mood: animal.mood })), pig: next.animals[2].careEffect, fertilizer: next.inventory.fertilizer };
  });
  assert.deepEqual(effects.social.map(animal => animal.effect), ['music', 'music']);
  assert.ok(effects.social.every(animal => animal.mood > 67));
  assert.equal(effects.pig, 'dig');
  assert.equal(effects.fertilizer, 1);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'artifacts/browser-world-alive.png', fullPage: true });
  await page.evaluate(() => window.__aliveStore.getState().openPhase2Panel('inventory'));
  const heading = page.getByRole('heading', { name: /海岛图鉴 · 护岛勋章/ });
  await heading.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'artifacts/browser-phase2-collection.png', fullPage: true });
  assert.equal(await page.getByText('已获大师图纸：海盗王弯刀、航海船长帽。图鉴、图纸与勋章在扬帆重建后保留。').count(), 1);
  const records = await page.evaluate(() => window.__aliveStore.getState().collection);
  assert.deepEqual(records.blueprints, ['pirate_cutlass', 'captain_hat']);
  const report = { effects, collection: records, consoleErrors: errors };
  await writeFile('artifacts/browser-world-alive-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
