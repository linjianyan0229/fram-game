import {
  LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, TextureLoader,
} from 'three';
import type { Texture } from 'three';

// Separate ownership: never mutate textures from the pixel/sprite texture cache.
const loader = new TextureLoader();
const cache = new Map<string, Texture>();
export const SURFACE_TEXTURES = {
  caustics: '/assets/textures/tile_water_caustics.png',
  sand: '/assets/textures/tile_sand_shore.png',
  cliff: '/assets/textures/tile_cliff_rock.png',
} as const;

export function loadSurfaceTexture(url: string): Texture {
  const existing = cache.get(url);
  if (existing) return existing;
  const texture = loader.load(url);
  texture.name = 'surface:' + url;
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.userData = { surfaceTexture: true, filtering: 'linear-mipmap', source: url };
  // TextureLoader requests the upload when the image is ready.
  cache.set(url, texture);
  return texture;
}
