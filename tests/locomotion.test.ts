import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import {
  dampAngle, indexMultiViewFrames, isSafePosition, isSafeSegment, normalizeAngle, pickWanderTarget,
  selectSpriteView, stepLocomotion, strideFrame, strideLandings,
  type GroundPoint, type SpriteAssetMetadata,
} from '../src/engine/locomotion';

test('camera-relative views cover a full turn, mirroring only the left side', () => {
  assert.deepEqual(selectSpriteView(0, 0), { view: 'front', flipX: 1 });
  assert.equal(selectSpriteView(Math.PI, 0).view, 'back');
  assert.deepEqual(selectSpriteView(Math.PI / 2, 0), { view: 'side', flipX: 1 });
  assert.deepEqual(selectSpriteView(-Math.PI / 2, 0), { view: 'side', flipX: -1 });
  assert.equal(selectSpriteView(0, Math.PI).view, 'back');
  assert.equal(selectSpriteView(Math.PI * 4, Math.PI * 2).view, 'front');
  for (let angle = -3; angle <= 3; angle += 0.1) {
    assert.equal(selectSpriteView(angle + 0.7, angle).view, 'front');
  }
});

test('direction damping crosses the +/- PI seam along the shortest arc and is frame-rate independent', () => {
  const start = Math.PI - 0.05;
  const target = -Math.PI + 0.05;
  const result = dampAngle(start, target, 0.18);
  assert.ok(normalizeAngle(result - start) > 0);
  assert.ok(Math.abs(normalizeAngle(target - result)) < 0.05);
  assert.equal(dampAngle(start, target, 0), start);
  let smallSteps = start;
  for (let i = 0; i < 60; i++) smallSteps = dampAngle(smallSteps, target, 1 / 60);
  assert.ok(Math.abs(normalizeAngle(smallSteps - dampAngle(start, target, 1))) < 1e-10);
});

test('four gait frames and landing contacts advance with distance, including skipped contacts', () => {
  assert.deepEqual([0, 0.25, 0.5, 0.75, 1].map(distance => strideFrame(distance, 1)), [0, 1, 2, 3, 0]);
  assert.equal(strideLandings(0.125, 0.125, 1), 0);
  assert.equal(strideLandings(0, 0.25, 1), 1);
  assert.equal(strideLandings(0.25, 0.5, 1), 0);
  assert.equal(strideLandings(0, 2, 1), 4);
  assert.equal(strideLandings(2, 0, 1), 0);
});

test('diagonal locomotion accelerates, brakes, arrives without overshoot, and counts actual travel', () => {
  const start: GroundPoint = [1.5, 1.5];
  const target: GroundPoint = [3.5, 3.5];
  let position = start;
  let speed = 0;
  let distance = 0;
  let maxSpeed = 0;
  let firstSpeed = 0;
  let nearSpeed = 0;
  let arrived = false;
  for (let i = 0; i < 1200; i++) {
    const movement = stepLocomotion(position, target, speed, 1 / 60);
    assert.ok(movement.position[0] >= position[0] && movement.position[0] <= target[0]);
    assert.ok(Math.abs(movement.position[0] - movement.position[1]) < 1e-10);
    assert.ok(Math.abs(movement.distance - Math.hypot(movement.position[0] - position[0], movement.position[1] - position[1])) < 1e-10);
    if (i === 0) firstSpeed = movement.speed;
    if (Math.hypot(target[0] - position[0], target[1] - position[1]) < 0.1 && !movement.arrived) nearSpeed = movement.speed;
    maxSpeed = Math.max(maxSpeed, movement.speed);
    position = movement.position; speed = movement.speed; distance += movement.distance;
    if (movement.arrived) { arrived = true; break; }
  }
  assert.ok(arrived);
  assert.deepEqual(position, target);
  assert.equal(speed, 0);
  assert.ok(firstSpeed < maxSpeed / 3);
  assert.ok(nearSpeed < maxSpeed * 0.8);
  assert.ok(Math.abs(distance - Math.hypot(2, 2)) < 1e-9);
  assert.deepEqual(stepLocomotion(target, target, 0, 1 / 60), { position: target, speed: 0, distance: 0, arrived: true });
  assert.deepEqual(stepLocomotion(start, target, 0, 0).position, start);
});

test('walkable footprint keeps a quarter tile from shore, fences, and orchard cells', () => {
  const open = (x: number, z: number) => x >= 0 && z >= 0 && x < 6 && z < 6;
  assert.ok(isSafePosition([0.25, 0.25], open));
  assert.equal(isSafePosition([0.249, 2], open), false);
  assert.equal(isSafePosition([5.751, 2], open), false);
  const blocked = (x: number, z: number) => open(x, z) && !(Math.floor(x) === 2 && Math.floor(z) === 2);
  assert.ok(isSafePosition([1.75, 2.5], blocked));
  assert.equal(isSafePosition([1.751, 2.5], blocked), false);
  assert.equal(isSafeSegment([1.5, 2.5], [3.5, 2.5], blocked), false);
  assert.ok(isSafeSegment([1.5, 1.5], [3.5, 1.5], blocked));
});

test('swept footprint rejects diagonal corner cutting and changed enclosure boundaries', () => {
  const blocked = (x: number, z: number) => x >= 0 && z >= 0 && x < 5 && z < 5
    && !(Math.floor(x) === 2 && Math.floor(z) === 1);
  assert.equal(isSafeSegment([1.5, 1.5], [2.5, 2.5], blocked), false);
  const enclosed = (x: number, z: number) => x >= 1 && z >= 1 && x < 4 && z < 4;
  assert.ok(isSafeSegment([1.5, 1.5], [3.5, 3.5], enclosed));
  assert.equal(isSafeSegment([1.5, 1.5], [4.5, 3.5], enclosed), false);
  assert.equal(isSafeSegment([1.5, 1.5], [3.5, 3.5], (x, z) => enclosed(x, z) && Math.floor(x) !== 2), false);
});

test('wander targets are continuous diagonal points and stay inside the safe region', () => {
  const walkable = (x: number, z: number) => x >= 1 && z >= 1 && x < 5 && z < 5;
  let seed = 1741;
  const rng = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 50; i++) {
    const target = pickWanderTarget([2.5, 2.5], walkable, rng);
    assert.ok(target);
    assert.ok(isSafeSegment([2.5, 2.5], target, walkable));
    assert.ok(target[0] !== 2.5 && target[1] !== 2.5);
  }
  assert.equal(pickWanderTarget([2.5, 2.5], () => false, rng), null);
});

test('manifest animation discovery only exposes complete existing sets and upgrades newly registered sets', () => {
  const manifest = JSON.parse(readFileSync(new URL('../ASSET_MANIFEST.json', import.meta.url), 'utf8')) as { assets: SpriteAssetMetadata[] };
  const sets = indexMultiViewFrames(manifest.assets);
  for (const id of ['sheep', 'cow', 'rancher', 'guard']) assert.ok(sets.has(id));
  for (const frames of sets.values()) for (const frame of Object.values(frames).flat()) {
    assert.ok(existsSync(new URL('../public' + frame.path, import.meta.url)), frame.path);
  }
  const added = (['front', 'back', 'side'] as const).flatMap(view => [0, 1, 2, 3].map(frame => ({
    path: '/assets/sprites/anim/future_animal/' + view + '_walk_' + frame + '.png', width: 256, height: 256,
  })));
  assert.equal(indexMultiViewFrames([...manifest.assets, ...added.slice(0, 11)]).has('future_animal'), false);
  assert.ok(indexMultiViewFrames([...manifest.assets, ...added]).has('future_animal'));
  assert.equal(sets.has('sheep_baby'), false);
});
