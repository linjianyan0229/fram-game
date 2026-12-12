import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearSpriteGeometryCache,
  getSpriteGeometryCacheKey,
  getSpriteGeometryCacheStats,
  setSpriteGeometryCacheCapacity,
  spriteTo3D,
  type SpriteRgbaData,
} from '../src/engine/spriteTo3D';

function sprite(width: number, height: number, pixels: Array<[number, number, number, number]>): SpriteRgbaData {
  return { width, height, data: Uint8Array.from(pixels.flat()) };
}

function whiteSprite(width: number, height: number): SpriteRgbaData {
  return sprite(width, height, Array.from({ length: width * height }, () => [255, 255, 255, 255]));
}

test('flat extrusion culls internal faces and produces centered grounded geometry', () => {
  clearSpriteGeometryCache();
  const geometry = spriteTo3D(whiteSprite(1, 1), { mode: 'flat-extrude', flatDepth: 2 });
  geometry.computeBoundingBox();

  assert.equal(geometry.getAttribute('position').count, 36);
  assert.deepEqual(geometry.boundingBox?.min.toArray(), [-0.5, 0, -1]);
  assert.deepEqual(geometry.boundingBox?.max.toArray(), [0.5, 1, 1]);
  assert.equal(geometry.getAttribute('normal').count, geometry.getAttribute('position').count);
  assert.equal(geometry.getAttribute('color').count, geometry.getAttribute('position').count);
  assert.ok([...geometry.getAttribute('normal').array].every(Number.isFinite));
});

test('greedy meshing merges coplanar faces across neighboring pixels', () => {
  clearSpriteGeometryCache();
  const geometry = spriteTo3D(whiteSprite(2, 2), { mode: 'flat-extrude', flatDepth: 2 });

  assert.equal(geometry.getAttribute('position').count, 36);
});

test('nearest-center alpha sampling applies the threshold and trims transparent margins', () => {
  clearSpriteGeometryCache();
  const source = sprite(4, 1, [
    [255, 0, 0, 0], [255, 0, 0, 127], [0, 255, 0, 128], [0, 0, 255, 255],
  ]);
  const geometry = spriteTo3D(source, {
    mode: 'flat-extrude', flatDepth: 2, sampleWidth: 2, sampleHeight: 1, alphaThreshold: 128,
  });
  geometry.computeBoundingBox();

  assert.deepEqual(geometry.boundingBox?.min.toArray(), [-0.5, 0, -1]);
  assert.deepEqual(geometry.boundingBox?.max.toArray(), [0.5, 1, 1]);
  assert.notEqual(getSpriteGeometryCacheKey(source, { sampleWidth: 2, sampleHeight: 1 }), getSpriteGeometryCacheKey(source, { sampleWidth: 4, sampleHeight: 1 }));
});

test('sculpt-rounded depth increases toward the interior using transparent-edge distance', () => {
  clearSpriteGeometryCache();
  const geometry = spriteTo3D(whiteSprite(5, 5), { mode: 'sculpt-rounded', maxHalfDepth: 5 });
  geometry.computeBoundingBox();

  assert.deepEqual(geometry.boundingBox?.min.toArray(), [-2.5, 0, -3.5]);
  assert.deepEqual(geometry.boundingBox?.max.toArray(), [2.5, 5, 3.5]);
  assert.ok(geometry.getAttribute('position').count < 5 * 5 * 6 * 6);
});

test('face colors carry silhouette ambient occlusion', () => {
  clearSpriteGeometryCache();
  const geometry = spriteTo3D(whiteSprite(1, 1), { mode: 'flat-extrude' });
  const colors = geometry.getAttribute('color').array;

  assert.ok([...colors].every((channel) => Math.abs(channel - 0.92) < 1e-6));
});

test('geometry cache uses content keys, refreshes hits, evicts least-recently-used entries, and disposes', () => {
  clearSpriteGeometryCache();
  setSpriteGeometryCacheCapacity(2);
  try {
    const a = whiteSprite(1, 1);
    const b = sprite(1, 1, [[220, 220, 220, 255]]);
    const c = sprite(1, 1, [[120, 120, 120, 255]]);
    assert.equal(getSpriteGeometryCacheKey(a), getSpriteGeometryCacheKey(whiteSprite(1, 1)));

    const geometryA = spriteTo3D(a, { mode: 'flat-extrude' });
    const geometryB = spriteTo3D(b, { mode: 'flat-extrude' });
    let bDisposed = false;
    geometryB.addEventListener('dispose', () => { bDisposed = true; });
    assert.equal(spriteTo3D(a, { mode: 'flat-extrude' }), geometryA);
    spriteTo3D(c, { mode: 'flat-extrude' });

    assert.equal(bDisposed, true);
    assert.equal(getSpriteGeometryCacheStats().size, 2);
    assert.deepEqual(getSpriteGeometryCacheStats().keys, [getSpriteGeometryCacheKey(a, { mode: 'flat-extrude' }), getSpriteGeometryCacheKey(c, { mode: 'flat-extrude' })]);
    let aDisposed = false;
    geometryA.addEventListener('dispose', () => { aDisposed = true; });
    clearSpriteGeometryCache();
    assert.equal(aDisposed, true);
    assert.equal(getSpriteGeometryCacheStats().size, 0);
  } finally {
    clearSpriteGeometryCache();
    setSpriteGeometryCacheCapacity(64);
  }
});
