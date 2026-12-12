import { ISLAND_CONFIG } from '../config/gameConfig';
import type { IslandId, IslandState } from '../types/game';

export const ISLAND_SURFACE_Y = 0.706;
export const OCEAN_Y = -0.18;
export const ISLAND_RISE_SECONDS = 1.2;
export const NO_RAYCAST = () => undefined;
export const gridKey = (x: number, z: number) => `${x},${z}`;
export const CARDINALS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export type SceneVfxKind = 'dust' | 'sparkle' | 'coin' | 'rise';
export interface SceneVfxEvent { kind: SceneVfxKind; position: [number, number, number] }
type SceneVfxListener = (event: SceneVfxEvent) => void;
const sceneVfxListeners = new Set<SceneVfxListener>();

export function emitSceneVfx(event: SceneVfxEvent) {
  for (const listener of sceneVfxListeners) listener(event);
}

export function subscribeSceneVfx(listener: SceneVfxListener) {
  sceneVfxListeners.add(listener);
  return () => sceneVfxListeners.delete(listener);
}

/** Grid coordinates stay anchored to the island's original lower-left corner as it expands. */
export function gridToLocal(x: number, z: number, gridSize: number, id?: IslandId): [number, number, number] {
  const baseSize = id ? ISLAND_CONFIG[id].gridSize : gridSize;
  return [x - baseSize / 2, ISLAND_SURFACE_Y, z - baseSize / 2];
}

/** Terrain grows toward positive grid coordinates while its original corner remains fixed. */
export function islandRenderOffset(gridSize: number, baseSize: number): [number, number] {
  const offset = (gridSize - baseSize) / 2;
  return [offset, offset];
}

export function gridToWorld(id: IslandId, gridSize: number, x: number, z: number): [number, number, number] {
  const center = ISLAND_CONFIG[id].center;
  const local = gridToLocal(x, z, gridSize, id);
  return [center[0] + local[0], center[1] + local[1], center[2] + local[2]];
}

/** Returns the rendered island center while preserving its original lower-left grid origin. */
export function islandWorldCenter(id: IslandId, gridSize: number): [number, number, number] {
  const config = ISLAND_CONFIG[id];
  const [offsetX, offsetZ] = islandRenderOffset(gridSize, config.gridSize);
  return [config.center[0] + offsetX, config.center[1], config.center[2] + offsetZ];
}

export function worldToCell(id: IslandId, gridSize: number, x: number, z: number): [number, number] | null {
  const center = ISLAND_CONFIG[id].center;
  const baseSize = ISLAND_CONFIG[id].gridSize;
  const gx = Math.floor(x - center[0] + baseSize / 2);
  const gz = Math.floor(z - center[2] + baseSize / 2);
  return gx >= 0 && gz >= 0 && gx < gridSize && gz < gridSize ? [gx, gz] : null;
}

export function islandRiseOffset(unlockedAt?: number, now = Date.now()): number {
  if (!unlockedAt) return 0;
  const t = Math.min(1, Math.max(0, (now - unlockedAt) / (ISLAND_RISE_SECONDS * 1000)));
  return -4 * (1 - t) ** 2 + Math.sin(t * Math.PI) * 0.22;
}

export function popScale(placedAt: number, now = Date.now()): number {
  const t = Math.min(1, Math.max(0, (now - placedAt) / 280));
  return t < 0.65 ? 0.2 + 0.95 * Math.sin((t / 0.65) * Math.PI / 2) : 1 + 0.15 * Math.cos(((t - 0.65) / 0.35) * Math.PI / 2);
}

/** Fill skipped pointer samples with a connected, four-neighbour staircase. */
export function cellsBetween(from: readonly [number, number], to: readonly [number, number]): Array<[number, number]> {
  let [x, z] = from;
  const cells: Array<[number, number]> = [];
  while (x !== to[0] || z !== to[1]) {
    if (Math.abs(to[0] - x) >= Math.abs(to[1] - z) && x !== to[0]) x += Math.sign(to[0] - x);
    else z += Math.sign(to[1] - z);
    cells.push([x, z]);
  }
  return cells;
}

export function canAnimalEnter(island: IslandState, x: number, z: number, enclosed: boolean): boolean {
  const gx = Math.floor(x);
  const gz = Math.floor(z);
  const key = gridKey(gx, gz);
  return gx >= 0 && gz >= 0 && gx < island.gridSize && gz < island.gridSize
    && !island.structures[key] && (!enclosed || island.enclosedCells.includes(key));
}
