import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import {
  dampAngle, indexMultiViewFrames, isSafePosition, isSafeSegment, normalizeAngle, pickWanderTarget,
  selectPirateSpriteState, selectSpriteDir16, selectSpriteView, stepLocomotion, strideFrame, strideLandings, updateAnimalSleepState,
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

const radians = (degrees: number) => degrees * Math.PI / 180;
const signedSector = (sector: number) => ((sector + 7) % 16 + 16) % 16 - 7;

test('16dir covers all sixteen signed sectors and nine mirrored atlas cells', () => {
  const cells = new Set<number>();
  const sectors = new Set<number>();
  for (let sector = -7; sector <= 8; sector++) {
    const direction = selectSpriteDir16(radians(sector * 22.5), 0);
    assert.deepEqual(direction, { dirIndex: Math.abs(sector), sector, flipX: sector < 0 ? -1 : 1 });
    cells.add(direction.dirIndex);
    sectors.add(direction.sector);
  }
  assert.equal(sectors.size, 16);
  assert.deepEqual([...cells].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  for (let sector = 1; sector < 8; sector++) {
    const right = selectSpriteDir16(radians(sector * 22.5), 0);
    const left = selectSpriteDir16(radians(-sector * 22.5), 0);
    assert.equal(right.dirIndex, left.dirIndex);
    assert.equal(right.flipX, 1);
    assert.equal(left.flipX, -1);
  }
});

test('16dir is camera relative and invariant under full rotations', () => {
  for (let sector = -7; sector <= 8; sector++) {
    const expected = selectSpriteDir16(radians(sector * 22.5), 0);
    for (const camera of [-11.4, -Math.PI, -0.5, 0, 0.7, Math.PI, 14.2]) {
      for (const turns of [-3, 0, 4]) {
        assert.deepEqual(selectSpriteDir16(camera + radians(sector * 22.5) + turns * 2 * Math.PI, camera), expected);
      }
    }
  }
});

test('16dir holds four-degree hysteresis on both sides of every boundary', () => {
  for (let sector = -7; sector <= 8; sector++) {
    for (const sign of [-1, 1]) {
      const neighbor = signedSector(sector + sign);
      // The boundary is 11.25 degrees from the old center. A further four
      // degrees must be crossed before the previous signed sector is released.
      const heldAngle = radians(sector * 22.5 + sign * (11.25 + 3.999));
      const crossedAngle = radians(sector * 22.5 + sign * (11.25 + 4.001));
      assert.equal(selectSpriteDir16(heldAngle, 0, sector).sector, sector, `hold ${sector} -> ${neighbor}`);
      assert.equal(selectSpriteDir16(crossedAngle, 0, sector).sector, neighbor, `release ${sector} -> ${neighbor}`);
      // On reversal, the new sector holds its own mirrored side until the
      // opposite edge of the hysteresis band is crossed.
      const reverseHeld = radians(sector * 22.5 + sign * (11.25 - 3.999));
      const reverseCrossed = radians(sector * 22.5 + sign * (11.25 - 4.001));
      assert.equal(selectSpriteDir16(reverseHeld, 0, neighbor).sector, neighbor);
      assert.equal(selectSpriteDir16(reverseCrossed, 0, neighbor).sector, sector);
    }
  }
});

test('16dir previous signed side survives boundary jitter and the +/- PI seam', () => {
  for (const degrees of [-180.001, -180, -179.999, 179.999, 180, 180.001, 540]) {
    assert.deepEqual(selectSpriteDir16(radians(degrees), 0, 8), { dirIndex: 8, sector: 8, flipX: 1 });
    assert.deepEqual(selectSpriteDir16(radians(degrees), 0, -8), { dirIndex: 8, sector: 8, flipX: 1 });
  }
  for (const degrees of [-0.001, 0, 0.001]) {
    assert.deepEqual(selectSpriteDir16(radians(degrees), 0, 0), { dirIndex: 0, sector: 0, flipX: 1 });
  }
  for (const sector of [-7, -4, -1, 1, 4, 7]) {
    for (const jitter of [-0.2, 0.2, -0.1, 0.1]) {
      const angle = radians(sector * 22.5 + 11.25 + jitter);
      const direction = selectSpriteDir16(angle, 0, sector);
      assert.equal(direction.sector, sector);
      assert.equal(direction.flipX, sector < 0 ? -1 : 1);
    }
  }
});

test('16dir ignores invalid previous sectors and selects jumps without stepping through neighbors', () => {
  for (const previous of [null, 9, -9, 0.5, NaN, Infinity]) {
    assert.deepEqual(selectSpriteDir16(radians(-90), 0, previous), { dirIndex: 4, sector: -4, flipX: -1 });
  }
  assert.equal(selectSpriteDir16(radians(135), 0, -1).sector, 6);
  assert.equal(selectSpriteDir16(radians(-135), 0, 1).sector, -6);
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

test('animal sleep is rolled once per idle period and persists until disturbed or moving', () => {
  const sleep = { sleeping: false, decisionMade: false };
  let rolls = 0;
  const succeeds = () => { rolls++; return 0.1; };
  assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 5.99, hunger: 100, moving: false }, succeeds), false);
  assert.equal(rolls, 0);
  assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 6, hunger: 100, moving: false }, succeeds), true);
  assert.equal(rolls, 1);
  // The chosen pose persists; later frames never re-roll it.
  for (let frame = 0; frame < 120; frame++) {
    assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 6 + frame / 60, hunger: 100, moving: false }, () => {
      rolls++;
      return 0.99;
    }), true);
  }
  assert.equal(rolls, 1);
  assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 8, hunger: 100, moving: false, disturbed: true }, succeeds), false);
  assert.equal(sleep.sleeping, false);
  // A disturbance wakes the animal without rolling again during that idle period.
  assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 9, hunger: 100, moving: false }, succeeds), false);
  assert.equal(rolls, 1);
  // Movement begins a fresh idle period and allows a later independent decision.
  assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 9, hunger: 100, moving: true }, succeeds), false);
  assert.equal(sleep.decisionMade, false);
  assert.equal(updateAnimalSleepState(sleep, { idleSeconds: 6, hunger: 100, moving: false }, succeeds), true);
  assert.equal(rolls, 2);
});

test('pirate poses follow raid/combat priority and never attack outside melee', () => {
  const base = { hp: 90, stunUntil: 0, targetType: 'guard', stolenValue: 0, raidPhase: 'raiding', moving: false, at: 10_000, targetDistance: 0.8 };
  assert.equal(selectPirateSpriteState({ ...base, raidPhase: 'warning', targetGuardFighting: true }), 'idle');
  assert.equal(selectPirateSpriteState({ ...base, targetGuardFighting: true }), 'attack');
  assert.equal(selectPirateSpriteState({ ...base, targetDistance: 1.01, targetGuardFighting: true }), 'idle');
  assert.equal(selectPirateSpriteState({ ...base, moving: true, targetGuardFighting: true }), 'walk');
  assert.equal(selectPirateSpriteState({ ...base, stunUntil: 10_001, moving: true, targetGuardFighting: true }), 'hit');
  assert.equal(selectPirateSpriteState({ ...base, hp: 0, stunUntil: 20_000, moving: true }), 'defeat');
  assert.equal(selectPirateSpriteState({ ...base, targetType: 'structure', targetDistance: 0.5 }), 'loot');
  assert.equal(selectPirateSpriteState({ ...base, targetType: 'hearth', targetDistance: 0.5 }), 'attack');
  assert.equal(selectPirateSpriteState({ ...base, targetType: 'hearth', targetDistance: 2, stolenValue: 12 }), 'loot');
  assert.equal(selectPirateSpriteState({ ...base, lastAttackAt: 7_800 }), 'attack');
  assert.equal(selectPirateSpriteState({ ...base, lastAttackAt: 7_799 }), 'idle');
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
