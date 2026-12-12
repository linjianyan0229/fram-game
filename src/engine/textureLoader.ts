import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const cache = new Map<string, THREE.Texture>();
const sources = new Map<string, THREE.Texture>();
const retained = new Map<string, number>();
const persistent = new Set<string>();

export function configurePixelTexture(texture: THREE.Texture, repeat?: [number, number]) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat[0], repeat[1]);
  }
  // TextureLoader marks the texture for upload after its image has loaded.
  // Marking it here runs before image data exists and warns on every frame.
  return texture;
}

export function loadPixelTexture(path: string, repeat?: [number, number]) {
  persistent.add(path);
  return cachedPixelTexture(path, repeat);
}

/** Shared sprite atlases are owned by their mounted entities. */
export function retainPixelTexture(path: string) {
  const texture = cachedPixelTexture(path);
  retained.set(path, (retained.get(path) ?? 0) + 1);
  return texture;
}

export function releasePixelTexture(path: string) {
  const count = retained.get(path);
  if (count === undefined) return;
  if (count > 1) { retained.set(path, count - 1); return; }
  retained.delete(path);
  if (persistent.has(path)) return;
  const source = sources.get(path);
  for (const [key, texture] of cache) {
    if (texture.source !== source?.source) continue;
    texture.dispose();
    cache.delete(key);
  }
  sources.delete(path);
}

function cachedPixelTexture(path: string, repeat?: [number, number]) {
  const key = `${path}:${repeat?.join('x') ?? ''}`;
  const existing = cache.get(key);
  if (existing) return existing;
  let base = sources.get(path);
  if (!base) {
    base = configurePixelTexture(loader.load(path, loaded => {
      for (const variant of cache.values()) if (variant !== loaded && variant.source === loaded.source) variant.needsUpdate = true;
    }));
    // Repeat is a UV transform, not a sampler change: use the same GPU cache key.
    base.wrapS = base.wrapT = THREE.RepeatWrapping;
    sources.set(path, base);
  }
  const texture = repeat ? configurePixelTexture(base.clone(), repeat) : base;
  // clone() increments version even before ImageLoader has supplied pixel data.
  if (!base.image) texture.version = 0;
  texture.name = path;
  cache.set(key, texture);
  return texture;
}
