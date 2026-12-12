import { BufferGeometry, Float32BufferAttribute } from 'three';

export type SpriteGeometryMode = 'flat-extrude' | 'sculpt-rounded';

export interface SpriteRgbaData {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

export interface SpriteTo3DOptions {
  mode?: SpriteGeometryMode;
  /** Longest side of the sampled pixel grid. The source aspect ratio is preserved. */
  sampleSize?: number;
  /** Explicit sampled dimensions override sampleSize. */
  sampleWidth?: number;
  sampleHeight?: number;
  alphaThreshold?: number;
  /** Number of voxel layers for flat-extrude. */
  flatDepth?: number;
  /** Maximum half-depth for sculpt-rounded. */
  maxHalfDepth?: number;
  /** World-space size of one sampled pixel. */
  voxelSize?: number;
  /** Linear color multiplier applied to silhouette voxels. */
  aoFactor?: number;
  cache?: boolean;
}

interface NormalizedOptions {
  mode: SpriteGeometryMode;
  sampleWidth: number;
  sampleHeight: number;
  alphaThreshold: number;
  flatDepth: number;
  maxHalfDepth: number;
  voxelSize: number;
  aoFactor: number;
  cache: boolean;
}

interface Pixel {
  r: number;
  g: number;
  b: number;
  ao: number;
}

const DEFAULT_CACHE_CAPACITY = 64;
let cacheCapacity = DEFAULT_CACHE_CAPACITY;
const geometryCache = new Map<string, BufferGeometry>();

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return value;
}

function normalizeOptions(sprite: SpriteRgbaData, options: SpriteTo3DOptions): NormalizedOptions {
  positiveInteger(sprite.width, 'sprite.width');
  positiveInteger(sprite.height, 'sprite.height');
  if (sprite.data.length < sprite.width * sprite.height * 4) {
    throw new RangeError('sprite.data must contain width * height RGBA values');
  }

  const sampleSize = positiveInteger(options.sampleSize ?? 48, 'sampleSize');
  let sampleWidth = options.sampleWidth;
  let sampleHeight = options.sampleHeight;
  if (sampleWidth === undefined && sampleHeight === undefined) {
    const ratio = Math.min(1, sampleSize / Math.max(sprite.width, sprite.height));
    sampleWidth = Math.max(1, Math.round(sprite.width * ratio));
    sampleHeight = Math.max(1, Math.round(sprite.height * ratio));
  } else if (sampleWidth === undefined) {
    positiveInteger(sampleHeight!, 'sampleHeight');
    sampleWidth = Math.max(1, Math.round(sprite.width * (sampleHeight! / sprite.height)));
  } else if (sampleHeight === undefined) {
    positiveInteger(sampleWidth, 'sampleWidth');
    sampleHeight = Math.max(1, Math.round(sprite.height * (sampleWidth / sprite.width)));
  }
  if (sampleWidth === undefined || sampleHeight === undefined) {
    throw new RangeError('sample dimensions could not be resolved');
  }
  positiveInteger(sampleWidth, 'sampleWidth');
  positiveInteger(sampleHeight, 'sampleHeight');

  const alphaThreshold = options.alphaThreshold ?? 128;
  const flatDepth = positiveInteger(options.flatDepth ?? 2, 'flatDepth');
  const maxHalfDepth = positiveInteger(options.maxHalfDepth ?? 8, 'maxHalfDepth');
  const voxelSize = options.voxelSize ?? 1;
  const aoFactor = options.aoFactor ?? 0.92;
  if (!Number.isFinite(alphaThreshold) || alphaThreshold < 0 || alphaThreshold > 255) {
    throw new RangeError('alphaThreshold must be between 0 and 255');
  }
  if (!Number.isFinite(voxelSize) || voxelSize <= 0) throw new RangeError('voxelSize must be greater than 0');
  if (!Number.isFinite(aoFactor) || aoFactor < 0 || aoFactor > 1) {
    throw new RangeError('aoFactor must be between 0 and 1');
  }
  const mode = options.mode ?? 'sculpt-rounded';
  if (mode !== 'flat-extrude' && mode !== 'sculpt-rounded') {
    throw new RangeError(`Unsupported sprite geometry mode: ${String(mode)}`);
  }

  return {
    mode, sampleWidth, sampleHeight, alphaThreshold, flatDepth, maxHalfDepth, voxelSize, aoFactor,
    cache: options.cache !== false,
  };
}

function byteValue(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('RGBA values must be finite numbers');
  return Math.max(0, Math.min(255, Math.round(value)));
}

function contentHash(sprite: SpriteRgbaData): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  const count = sprite.width * sprite.height * 4;
  for (let i = 0; i < count; i += 1) {
    const value = byteValue(sprite.data[i]);
    first = Math.imul(first ^ value, 0x01000193);
    second = Math.imul(second ^ (value + i), 0x85ebca6b);
    second ^= second >>> 13;
  }
  return `${(first >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
}

function geometryKey(sprite: SpriteRgbaData, options: NormalizedOptions): string {
  const settings = [
    options.mode, options.sampleWidth, options.sampleHeight, options.alphaThreshold, options.flatDepth,
    options.maxHalfDepth, options.voxelSize, options.aoFactor,
  ].join(':');
  return `${sprite.width}x${sprite.height}:${settings}:${contentHash(sprite)}`;
}

/** Returns the stable content-and-options key used by the shared geometry cache. */
export function getSpriteGeometryCacheKey(sprite: SpriteRgbaData, options: SpriteTo3DOptions = {}): string {
  return geometryKey(sprite, normalizeOptions(sprite, options));
}

function edt1d(values: Float64Array): Float64Array {
  const length = values.length;
  const sites = new Int32Array(length);
  const boundaries = new Float64Array(length + 1);
  const output = new Float64Array(length);
  let top = 0;
  sites[0] = 0;
  boundaries[0] = Number.NEGATIVE_INFINITY;
  boundaries[1] = Number.POSITIVE_INFINITY;

  for (let q = 1; q < length; q += 1) {
    let intersection = ((values[q] + q * q) - (values[sites[top]] + sites[top] * sites[top]))
      / (2 * q - 2 * sites[top]);
    while (intersection <= boundaries[top]) {
      top -= 1;
      intersection = ((values[q] + q * q) - (values[sites[top]] + sites[top] * sites[top]))
        / (2 * q - 2 * sites[top]);
    }
    top += 1;
    sites[top] = q;
    boundaries[top] = intersection;
    boundaries[top + 1] = Number.POSITIVE_INFINITY;
  }

  top = 0;
  for (let q = 0; q < length; q += 1) {
    while (boundaries[top + 1] < q) top += 1;
    const delta = q - sites[top];
    output[q] = delta * delta + values[sites[top]];
  }
  return output;
}

function distanceToTransparent(opaque: Uint8Array, width: number, height: number): Float32Array {
  const paddedWidth = width + 2;
  const paddedHeight = height + 2;
  const infinity = 1e20;
  const field = new Float64Array(paddedWidth * paddedHeight);
  for (let y = 0; y < paddedHeight; y += 1) {
    for (let x = 0; x < paddedWidth; x += 1) {
      const isBorder = x === 0 || y === 0 || x === paddedWidth - 1 || y === paddedHeight - 1;
      const isOpaque = !isBorder && opaque[(y - 1) * width + x - 1] !== 0;
      field[y * paddedWidth + x] = isOpaque ? infinity : 0;
    }
  }

  for (let y = 0; y < paddedHeight; y += 1) {
    const row = new Float64Array(paddedWidth);
    row.set(field.subarray(y * paddedWidth, (y + 1) * paddedWidth));
    field.set(edt1d(row), y * paddedWidth);
  }
  for (let x = 0; x < paddedWidth; x += 1) {
    const column = new Float64Array(paddedHeight);
    for (let y = 0; y < paddedHeight; y += 1) column[y] = field[y * paddedWidth + x];
    const transformed = edt1d(column);
    for (let y = 0; y < paddedHeight; y += 1) field[y * paddedWidth + x] = transformed[y];
  }

  const result = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      result[y * width + x] = Math.sqrt(field[(y + 1) * paddedWidth + x + 1]);
    }
  }
  return result;
}

function srgbToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function sampledPixels(sprite: SpriteRgbaData, options: NormalizedOptions): {
  pixels: Array<Pixel | null>;
  opaque: Uint8Array;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} | null {
  const { sampleWidth: width, sampleHeight: height } = options;
  const pixels: Array<Pixel | null> = new Array(width * height).fill(null);
  const opaque = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(sprite.height - 1, Math.floor((y + 0.5) * sprite.height / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(sprite.width - 1, Math.floor((x + 0.5) * sprite.width / width));
      const sourceIndex = (sourceY * sprite.width + sourceX) * 4;
      const alpha = byteValue(sprite.data[sourceIndex + 3]);
      if (alpha < options.alphaThreshold) continue;
      const index = y * width + x;
      opaque[index] = 1;
      pixels[index] = {
        r: srgbToLinear(byteValue(sprite.data[sourceIndex])),
        g: srgbToLinear(byteValue(sprite.data[sourceIndex + 1])),
        b: srgbToLinear(byteValue(sprite.data[sourceIndex + 2])),
        ao: 1,
      };
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? null : { pixels, opaque, minX, minY, maxX, maxY };
}

function colorKey(pixel: Pixel): string {
  const r = Math.round(pixel.r * pixel.ao * 65535);
  const g = Math.round(pixel.g * pixel.ao * 65535);
  const b = Math.round(pixel.b * pixel.ao * 65535);
  return `${r},${g},${b}`;
}

function pushQuad(
  positions: number[],
  normals: number[],
  colors: number[],
  axis: number,
  plane: number,
  u: number,
  v: number,
  width: number,
  height: number,
  sign: -1 | 1,
  pixel: Pixel,
  gridWidth: number,
  zOffset: number,
  voxelSize: number,
): void {
  const uAxis = (axis + 1) % 3;
  const vAxis = (axis + 2) % 3;
  const boundary = (dimension: number, coordinate: number): number => {
    if (dimension === 0) return (coordinate - gridWidth / 2) * voxelSize;
    if (dimension === 1) return coordinate * voxelSize;
    return (coordinate + zOffset - 0.5) * voxelSize;
  };
  const makePoint = (uCoord: number, vCoord: number): [number, number, number] => {
    const point: [number, number, number] = [0, 0, 0];
    point[axis] = boundary(axis, plane);
    point[uAxis] = boundary(uAxis, uCoord);
    point[vAxis] = boundary(vAxis, vCoord);
    return point;
  };
  const corners = sign > 0
    ? [makePoint(u, v), makePoint(u + width, v), makePoint(u + width, v + height), makePoint(u, v + height)]
    : [makePoint(u, v), makePoint(u, v + height), makePoint(u + width, v + height), makePoint(u + width, v)];
  const normal: [number, number, number] = [0, 0, 0];
  normal[axis] = sign;
  const order = [0, 1, 2, 0, 2, 3];
  for (const cornerIndex of order) {
    positions.push(...corners[cornerIndex]);
    normals.push(...normal);
    colors.push(pixel.r * pixel.ao, pixel.g * pixel.ao, pixel.b * pixel.ao);
  }
}

function meshVoxels(
  voxels: Array<Pixel | null>,
  width: number,
  height: number,
  depth: number,
  zOffset: number,
  voxelSize: number,
): BufferGeometry {
  const dimensions = [width, height, depth];
  const indexOf = (x: number, y: number, z: number): number => (y * depth + z) * width + x;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  for (let axis = 0; axis < 3; axis += 1) {
    const uAxis = (axis + 1) % 3;
    const vAxis = (axis + 2) % 3;
    const maskWidth = dimensions[uAxis];
    const maskHeight = dimensions[vAxis];
    const mask = new Array<{ pixel: Pixel; key: string; sign: -1 | 1 } | null>(maskWidth * maskHeight);
    const coords = [0, 0, 0];

    for (let slice = -1; slice < dimensions[axis]; slice += 1) {
      mask.fill(null);
      for (let v = 0; v < maskHeight; v += 1) {
        coords[vAxis] = v;
        for (let u = 0; u < maskWidth; u += 1) {
          coords[uAxis] = u;
          coords[axis] = slice;
          const lower = slice >= 0 ? voxels[indexOf(coords[0], coords[1], coords[2])] : null;
          coords[axis] = slice + 1;
          const upper = slice + 1 < dimensions[axis] ? voxels[indexOf(coords[0], coords[1], coords[2])] : null;
          if (Boolean(lower) === Boolean(upper)) continue;
          const sign: -1 | 1 = lower ? 1 : -1;
          const pixel = (lower ?? upper)!;
          mask[v * maskWidth + u] = { pixel, key: colorKey(pixel), sign };
        }
      }

      for (let v = 0; v < maskHeight; v += 1) {
        for (let u = 0; u < maskWidth; ) {
          const face = mask[v * maskWidth + u];
          if (!face) { u += 1; continue; }
          let rectangleWidth = 1;
          while (u + rectangleWidth < maskWidth) {
            const next = mask[v * maskWidth + u + rectangleWidth];
            if (!next || next.key !== face.key || next.sign !== face.sign) break;
            rectangleWidth += 1;
          }
          let rectangleHeight = 1;
          outer: while (v + rectangleHeight < maskHeight) {
            for (let dx = 0; dx < rectangleWidth; dx += 1) {
              const next = mask[(v + rectangleHeight) * maskWidth + u + dx];
              if (!next || next.key !== face.key || next.sign !== face.sign) break outer;
            }
            rectangleHeight += 1;
          }
          for (let dy = 0; dy < rectangleHeight; dy += 1) {
            for (let dx = 0; dx < rectangleWidth; dx += 1) mask[(v + dy) * maskWidth + u + dx] = null;
          }
          const plane = slice + 1;
          pushQuad(positions, normals, colors, axis, plane, u, v, rectangleWidth, rectangleHeight, face.sign, face.pixel, width, zOffset, voxelSize);
          u += rectangleWidth;
        }
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildGeometry(sprite: SpriteRgbaData, options: NormalizedOptions): BufferGeometry {
  const sampled = sampledPixels(sprite, options);
  if (!sampled) return new BufferGeometry();

  const sampledWidth = options.sampleWidth;
  const bboxWidth = sampled.maxX - sampled.minX + 1;
  const bboxHeight = sampled.maxY - sampled.minY + 1;
  const silhouetteDistances = distanceToTransparent(sampled.opaque, sampledWidth, options.sampleHeight);
  const depth = options.mode === 'flat-extrude' ? options.flatDepth : options.maxHalfDepth * 2 + 1;
  const zOffset = options.mode === 'flat-extrude' ? -(depth - 1) / 2 : -options.maxHalfDepth;
  const voxels: Array<Pixel | null> = new Array(bboxWidth * bboxHeight * depth).fill(null);
  const at = (x: number, y: number, z: number): number => (y * depth + z) * bboxWidth + x;

  for (let y = sampled.minY; y <= sampled.maxY; y += 1) {
    for (let x = sampled.minX; x <= sampled.maxX; x += 1) {
      const sourceIndex = y * sampledWidth + x;
      const basePixel = sampled.pixels[sourceIndex];
      if (!basePixel) continue;
      const distance = silhouetteDistances[sourceIndex];
      const edge = distance <= 1.00001;
      const pixel: Pixel = { ...basePixel, ao: edge ? options.aoFactor : 1 };
      const localX = x - sampled.minX;
      const localY = sampled.maxY - y;

      if (options.mode === 'flat-extrude') {
        for (let z = 0; z < depth; z += 1) voxels[at(localX, localY, z)] = pixel;
      } else {
        const halfDepth = Math.min(options.maxHalfDepth, 1 + Math.floor(distance * 0.85));
        for (let z = options.maxHalfDepth - halfDepth; z <= options.maxHalfDepth + halfDepth; z += 1) {
          voxels[at(localX, localY, z)] = pixel;
        }
      }
    }
  }

  return meshVoxels(voxels, bboxWidth, bboxHeight, depth, zOffset, options.voxelSize);
}

function touchCache(key: string, geometry: BufferGeometry): void {
  geometryCache.delete(key);
  geometryCache.set(key, geometry);
  while (geometryCache.size > cacheCapacity) {
    const oldestKey = geometryCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    const oldest = geometryCache.get(oldestKey);
    geometryCache.delete(oldestKey);
    oldest?.dispose();
  }
}

/**
 * Converts RGBA sprite pixels to a centered, grounded, greedily meshed voxel geometry.
 * Cached geometries are shared and must not be disposed by callers. With cache:false,
 * the returned geometry is caller-owned and should be disposed when no longer used.
 */
export function spriteTo3D(sprite: SpriteRgbaData, options: SpriteTo3DOptions = {}): BufferGeometry {
  const normalized = normalizeOptions(sprite, options);
  if (!normalized.cache || cacheCapacity === 0) return buildGeometry(sprite, normalized);
  const key = geometryKey(sprite, normalized);
  const cached = geometryCache.get(key);
  if (cached) {
    geometryCache.delete(key);
    geometryCache.set(key, cached);
    return cached;
  }
  const geometry = buildGeometry(sprite, normalized);
  touchCache(key, geometry);
  return geometry;
}

export const createSpriteGeometry = spriteTo3D;

/** Changes the shared LRU capacity and immediately disposes entries evicted by shrinking it. */
export function setSpriteGeometryCacheCapacity(capacity: number): void {
  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError('cache capacity must be a non-negative safe integer');
  }
  cacheCapacity = capacity;
  while (geometryCache.size > cacheCapacity) {
    const oldestKey = geometryCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    const geometry = geometryCache.get(oldestKey);
    geometryCache.delete(oldestKey);
    geometry?.dispose();
  }
}

/** Clears all cached geometries; disposal defaults to true to release their GPU buffers. */
export function clearSpriteGeometryCache(dispose = true): void {
  if (dispose) for (const geometry of geometryCache.values()) geometry.dispose();
  geometryCache.clear();
}

export const cleanupSpriteGeometryCache = clearSpriteGeometryCache;

export function getSpriteGeometryCacheStats(): { size: number; capacity: number; keys: string[] } {
  return { size: geometryCache.size, capacity: cacheCapacity, keys: [...geometryCache.keys()] };
}
