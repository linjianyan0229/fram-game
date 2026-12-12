export type GroundPoint = readonly [number, number];
export type SpriteView = 'front' | 'back' | 'side';
export type Walkable = (x: number, z: number) => boolean;

export interface SpriteDirection16 {
  /** Row-major cell index reflected into the visible half of the 3×3 atlas. */
  dirIndex: number;
  /** Full signed sector -7..8, with both +/-180° represented by 8. */
  sector: number;
  flipX: 1 | -1;
}

export interface SpriteAtlasAsset extends SpriteAssetMetadata {
  id?: string;
  cols?: number;
  rows?: number;
  dirs?: number;
  mirrorSide?: boolean;
  /** Manifest JSON supplies strings. Layout validation happens while indexing. */
  atlasType?: string;
  states?: readonly string[];
}

export interface SpriteAtlases {
  direction16?: SpriteAtlasAsset;
  fourDirection?: SpriteAtlasAsset;
  states?: SpriteAtlasAsset;
}

const SPRITE_DIR_COUNT = 16;
const SPRITE_DIR_STEP = Math.PI * 2 / SPRITE_DIR_COUNT;
const SPRITE_DIR_HYSTERESIS = 4 * Math.PI / 180;

export interface AnimalSleepTracker {
  sleeping: boolean;
  /** Avoid repeated random rolls during one uninterrupted idle period. */
  decisionMade: boolean;
}

/**
 * Updates a persistent animal sleep pose. The probability is sampled at most
 * once per idle period; a chosen sleep pose remains until movement or another
 * explicit disturbance wakes the animal.
 */
export function updateAnimalSleepState(
  tracker: AnimalSleepTracker,
  conditions: { idleSeconds: number; hunger: number; moving: boolean; disturbed?: boolean },
  rng: () => number = Math.random,
): boolean {
  if (conditions.moving) {
    tracker.sleeping = false;
    tracker.decisionMade = false;
    return false;
  }
  if (conditions.disturbed) {
    tracker.sleeping = false;
    tracker.decisionMade = true;
    return false;
  }
  if (tracker.sleeping) return true;
  if (tracker.decisionMade || conditions.idleSeconds < 6 || conditions.hunger < 85) return false;
  tracker.decisionMade = true;
  tracker.sleeping = rng() < 0.28;
  return tracker.sleeping;
}

export type PirateSpriteState = 'idle' | 'walk' | 'attack' | 'loot' | 'hit' | 'defeat';

/** State priority for pirate visuals; combat poses only play during a raid. */
export function selectPirateSpriteState(input: {
  hp: number;
  stunUntil: number;
  targetType: string;
  stolenValue: number;
  raidPhase: string;
  moving: boolean;
  at: number;
  targetDistance: number;
  targetGuardFighting?: boolean;
  lastAttackAt?: number;
}, meleeRange = 1): PirateSpriteState {
  if (input.hp <= 0) return 'defeat';
  if (input.raidPhase !== 'raiding') return 'idle';
  if (input.stunUntil > input.at) return 'hit';
  if (input.moving) return 'walk';
  if (input.targetType === 'guard') {
    const recentlyAttacked = input.lastAttackAt !== undefined
      && input.at >= input.lastAttackAt && input.at - input.lastAttackAt <= 2200;
    return input.targetDistance <= meleeRange && (input.targetGuardFighting || recentlyAttacked) ? 'attack' : 'idle';
  }
  if (input.stolenValue > 0) return 'loot';
  if (input.targetDistance <= meleeRange) return input.targetType === 'hearth' ? 'attack' : 'loot';
  return 'idle';
}

/**
 * Selects one of the nine 0°..180° atlas cells and its horizontal mirror.
 * `prevDir` is the previous result's full signed `sector` (-7..8), including
 * its mirrored side. The hold band is 11.25° + 4° from that sector's center.
 * Angular distance wraps at +/-PI, keeping both the front and back seams stable.
 */
export function selectSpriteDir16(
  yaw: number,
  cameraAzimuth: number,
  prevDir: number | null = null,
): SpriteDirection16 {
  const angle = normalizeAngle(yaw - cameraAzimuth);
  const rounded = Math.round(angle / SPRITE_DIR_STEP);
  const candidate = rounded === -8 ? 8 : rounded === 0 ? 0 : rounded;
  const previous = prevDir !== null && Number.isInteger(prevDir) && prevDir >= -8 && prevDir <= 8
    ? prevDir === -8 ? 8 : prevDir
    : null;
  const previousAngle = previous === null ? 0 : previous * SPRITE_DIR_STEP;
  const angleFromPrevious = previous === null ? Infinity : Math.abs(normalizeAngle(angle - previousAngle));
  const sector = previous !== null && angleFromPrevious <= SPRITE_DIR_STEP / 2 + SPRITE_DIR_HYSTERESIS
    ? previous
    : candidate;
  return { dirIndex: Math.abs(sector), sector, flipX: sector < 0 ? -1 : 1 };
}

/** Index only complete, correctly sized atlases listed by the asset manifest. */
export function indexSpriteAtlases(assets: readonly SpriteAtlasAsset[]): Map<string, SpriteAtlases> {
  const indexed = new Map<string, SpriteAtlases>();
  for (const asset of assets) {
    const match = /^\/assets\/sprites\/anim\/([^/]+)\/atlas_(16dir|4x3|states)\.png$/.exec(asset.path);
    if (!match) continue;
    const entityId = match[1];
    const kind = match[2];
    const valid = kind === '16dir'
      ? asset.width === 768 && asset.height === 768 && (asset.cols ?? 3) === 3 && (asset.rows ?? 3) === 3 && (asset.dirs ?? 9) === 9
      : kind === '4x3'
        ? asset.width === 1024 && asset.height === 768 && (asset.cols ?? 4) === 4 && (asset.rows ?? 3) === 3
        : asset.width === 1024 && asset.height === 256 && (asset.cols ?? 4) === 4 && (asset.rows ?? 1) === 1
          && asset.states?.length === 4 && new Set(asset.states).size === 4 && asset.states.every(state => state.length > 0);
    if (!valid) continue;
    const atlases = indexed.get(entityId) ?? {};
    if (kind === '16dir') atlases.direction16 = asset;
    else if (kind === '4x3') atlases.fourDirection = asset;
    else atlases.states = asset;
    indexed.set(entityId, atlases);
  }
  return indexed;
}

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
