import { spriteTo3D } from './spriteTo3D';
import type { SpriteGeometryMode, SpriteRgbaData, SpriteTo3DOptions } from './spriteTo3D';
import type { BufferGeometry } from 'three';

export interface VoxelLoadOptions extends SpriteTo3DOptions {
  mode?: SpriteGeometryMode;
}

const IMAGE_CACHE_LIMIT = 96;
const imageCache = new Map<string, Promise<SpriteRgbaData>>();
const geometryRequests = new Map<string, Promise<BufferGeometry>>();

function loadSpritePixels(path: string): Promise<SpriteRgbaData> {
  const cached = imageCache.get(path);
  if (cached) {
    imageCache.delete(path);
    imageCache.set(path, cached);
    return cached;
  }

  const request = new Promise<SpriteRgbaData>((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Could not create a sprite sampling canvas');
        context.imageSmoothingEnabled = false;
        context.drawImage(image, 0, 0);
        const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
        resolve({ width, height, data });
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error(`Failed to load voxel sprite: ${path}`));
    image.src = path;
  });

  imageCache.set(path, request);
  while (imageCache.size > IMAGE_CACHE_LIMIT) {
    const oldest = imageCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    imageCache.delete(oldest);
  }
  request.catch(() => {
    if (imageCache.get(path) === request) imageCache.delete(path);
  });
  return request;
}

/** Loads a same-origin pixel image and asynchronously compiles its shared voxel geometry. */
export function loadVoxelGeometry(path: string, options: VoxelLoadOptions = {}): Promise<BufferGeometry> {
  const settings: VoxelLoadOptions = { mode: 'sculpt-rounded', sampleSize: 40, ...options };
  const key = `${path}:${JSON.stringify(settings)}`;
  const cached = geometryRequests.get(key);
  if (cached) {
    geometryRequests.delete(key);
    geometryRequests.set(key, cached);
    return cached;
  }

  const request = loadSpritePixels(path).then((pixels) => new Promise<BufferGeometry>((resolve, reject) => {
    const compile = () => { try { resolve(spriteTo3D(pixels, settings)); } catch(error) { reject(error); } };
    if ('requestIdleCallback' in window) window.requestIdleCallback(compile, { timeout: 200 });
    else setTimeout(compile, 0);
  }));
  geometryRequests.set(key, request);
  request.then(() => {
    if (geometryRequests.get(key) === request) geometryRequests.delete(key);
  }, () => {
    if (geometryRequests.get(key) === request) geometryRequests.delete(key);
  });
  return request;
}

export function clearVoxelImageCache(): void {
  imageCache.clear();
}

export function getVoxelLoaderCacheStats(): { images: number; geometries: number } {
  return { images: imageCache.size, geometries: geometryRequests.size };
}
