export type GroundPoint = readonly [number, number];
export type SpriteView = 'front' | 'back' | 'side';
export type Walkable = (x: number, z: number) => boolean;

export function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Exponential angular damping takes the shortest arc, including across +/- PI. */
export function dampAngle(current: number, target: number, dt: number, response = 0.18): number {
  return normalizeAngle(current + normalizeAngle(target - current) * (1 - Math.exp(-Math.max(0, dt) / Math.max(0.001, response))));
}

export function selectSpriteView(yaw: number, cameraAzimuth: number): { view: SpriteView; flipX: 1 | -1 } {
  const relative = normalizeAngle(yaw - cameraAzimuth);
  const angle = Math.abs(relative);
  return { view: angle <= Math.PI / 4 ? 'front' : angle >= Math.PI * 3 / 4 ? 'back' : 'side', flipX: relative < 0 ? -1 : 1 };
}

export function smoothstep01(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export function strideFrame(distance: number, strideLength = 0.85): 0 | 1 | 2 | 3 {
  return (Math.floor(Math.max(0, distance) / Math.max(0.001, strideLength) * 4 + 1e-9) % 4) as 0 | 1 | 2 | 3;
}

/** Count contact crossings, even when a slow display skips over a contact frame. */
export function strideLandings(from: number, to: number, strideLength = 0.85): number {
  const unit = Math.max(0.001, strideLength) / 4;
  const first = Math.floor(Math.max(0, from) / unit + 1e-9);
  const last = Math.floor(Math.max(0, to) / unit + 1e-9);
  return Math.max(0, Math.floor((last + 1) / 2) - Math.floor((first + 1) / 2));
}

export interface LocomotionStep { position: [number, number]; speed: number; distance: number; arrived: boolean }

/** Smooth start and smoothstep braking, always capped by the remaining distance. */
export function stepLocomotion(
  from: GroundPoint, target: GroundPoint, currentSpeed: number, dt: number,
  maxSpeed = 0.75, brakingDistance = 0.55,
): LocomotionStep {
  const dx = target[0] - from[0];
  const dz = target[1] - from[1];
  const remaining = Math.hypot(dx, dz);
  if (dt <= 0 || maxSpeed <= 0) return { position: [from[0], from[1]], speed: Math.max(0, currentSpeed), distance: 0, arrived: remaining === 0 };
  if (remaining < 0.012) return { position: [target[0], target[1]], speed: 0, distance: remaining, arrived: true };
  // The fourth root keeps braking finite near the destination, without a minimum walking speed.
  const desired = maxSpeed * smoothstep01((remaining / Math.max(0.01, brakingDistance)) ** 0.25);
  const speed = Math.min(maxSpeed, Math.max(0, currentSpeed) + (desired - Math.max(0, currentSpeed)) * (1 - Math.exp(-dt / 0.16)));
  const travel = Math.min(remaining, speed * dt);
  return { position: [from[0] + dx / remaining * travel, from[1] + dz / remaining * travel], speed: travel >= remaining ? 0 : speed, distance: travel, arrived: travel >= remaining };
}

export function isSafePosition(point: GroundPoint, walkable: Walkable, clearance = 0.25): boolean {
  const margin = Math.max(0, clearance) - 1e-8;
  for (let x = Math.floor(point[0] - margin); x <= Math.floor(point[0] + margin); x++) {
    for (let z = Math.floor(point[1] - margin); z <= Math.floor(point[1] + margin); z++) {
      if (!walkable(x + 0.5, z + 0.5)) return false;
    }
  }
  return true;
}

function intersectsBox(from: GroundPoint, to: GroundPoint, minX: number, maxX: number, minZ: number, maxZ: number): boolean {
  let enter = 0;
  let exit = 1;
  for (const [start, delta, min, max] of [[from[0], to[0] - from[0], minX, maxX], [from[1], to[1] - from[1], minZ, maxZ]]) {
    if (Math.abs(delta) < 1e-10) {
      if (start <= min || start >= max) return false;
    } else {
      const a = (min - start) / delta;
      const b = (max - start) / delta;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (enter >= exit) return false;
    }
  }
  return true;
}

/** Sweep a footprint against expanded blocked cells; diagonal corners cannot be cut. */
export function isSafeSegment(from: GroundPoint, to: GroundPoint, walkable: Walkable, clearance = 0.25): boolean {
  if (!isSafePosition(from, walkable, clearance) || !isSafePosition(to, walkable, clearance)) return false;
  const margin = Math.max(0, clearance) - 1e-8;
  for (let x = Math.floor(Math.min(from[0], to[0]) - margin); x <= Math.floor(Math.max(from[0], to[0]) + margin); x++) {
    for (let z = Math.floor(Math.min(from[1], to[1]) - margin); z <= Math.floor(Math.max(from[1], to[1]) + margin); z++) {
      if (!walkable(x + 0.5, z + 0.5) && intersectsBox(from, to, x - margin, x + 1 + margin, z - margin, z + 1 + margin)) return false;
    }
  }
  return true;
}

export function pickWanderTarget(from: GroundPoint, walkable: Walkable, rng: () => number = Math.random): [number, number] | null {
  for (let attempt = 0; attempt < 24; attempt++) {
    const angle = rng() * Math.PI * 2;
    const radius = attempt < 16 ? 0.65 + rng() * 1.65 : 0.28 + rng() * 0.6;
    const target: [number, number] = [from[0] + Math.sin(angle) * radius, from[1] + Math.cos(angle) * radius];
    if (isSafeSegment(from, target, walkable)) return target;
  }
  return null;
}

export interface SpriteAssetMetadata { path: string; width: number; height: number; bottomPaddingPx?: number | null }
export type MultiViewFrames = Record<SpriteView, readonly SpriteAssetMetadata[]>;

/** Index metadata only: an incomplete or unlisted animation never produces a URL to probe. */
export function indexMultiViewFrames(assets: readonly SpriteAssetMetadata[]): Map<string, MultiViewFrames> {
  const partial = new Map<string, Record<SpriteView, SpriteAssetMetadata[]>>();
  for (const asset of assets) {
    const match = /^\/assets\/sprites\/anim\/([^/]+)\/(front|back|side)_walk_([0-3])\.png$/.exec(asset.path);
    if (!match) continue;
    const frames = partial.get(match[1]) ?? { front: [], back: [], side: [] };
    frames[match[2] as SpriteView][Number(match[3])] = asset;
    partial.set(match[1], frames);
  }
  const complete = new Map<string, MultiViewFrames>();
  for (const [id, frames] of partial) {
    if ((['front', 'back', 'side'] as const).every(view => [0, 1, 2, 3].every(frame => Boolean(frames[view][frame])))) complete.set(id, frames);
  }
  return complete;
}
