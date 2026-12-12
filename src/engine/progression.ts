import { BUILD_CONFIG, ISLAND_CONFIG, ISLAND_TIER_REQUIREMENTS, ISLAND_UNLOCK_REQUIREMENTS } from '../config/gameConfig';
import type { GameState, IslandId, IslandState, ProduceType } from '../types/game';
import { ITEM_NAMES } from './items';
export interface ChecklistItem { label: string; current: number; required: number; met: boolean }
const check = (label: string, current: number, required: number): ChecklistItem => ({ label, current, required, met: current >= required });
export const goldenCount = (s: GameState) => Object.entries(s.inventory).filter(([id]) => id.startsWith('golden_')).reduce((n, [, value]) => n + value, 0);
export function islandCapacity(island: IslandState) {
  const big = ISLAND_CONFIG[island.id].gridSize === 10;
  return { animals: (big ? [14, 18, 24, 30] : [10, 14, 18, 24])[island.tier - 1], orchards: (big ? [6, 9, 14, 20] : [4, 7, 10, 15])[island.tier - 1], workers: [1, 2, 4, 6][island.tier - 1] };
}
export const islandCostMultiplier = (id: IslandId) => id === 'island_meadow' ? 1 : id === 'island_flower' ? 1.4 : id === 'island_tropical' ? 1.7 : 2;
export function upgradeCost(s: GameState, id: IslandId) { const tier = s.islands[id].tier + 1; const req = ISLAND_TIER_REQUIREMENTS[tier as 2 | 3 | 4]; return req ? Math.ceil(req.coins * islandCostMultiplier(id)) : 0; }
export function islandUpgradeChecklist(s: GameState, id: IslandId): ChecklistItem[] {
  const island = s.islands[id]; const req = ISLAND_TIER_REQUIREMENTS[(island.tier + 1) as 2 | 3 | 4];
  if (!req) return [];
  const rows = [check('岛屿已解锁', Number(island.unlocked), 1), check('玩家等级', s.level, req.level), check('金币', s.coins, upgradeCost(s, id))];
  for (const [key, count] of Object.entries(req.items)) rows.push(check(ITEM_NAMES[key as ProduceType], s.inventory[key] ?? 0, count));
  if (island.tier === 1) rows.push(check('本岛闭合围栏', Number(island.enclosedCells.length > 0), 1));
  if (req.workers) rows.push(check('本岛人员', s.workers.filter(w => w.islandId === id).length, req.workers));
  if (req.pirates) rows.push(check('累计击退海盗', s.stats.piratesDefeated, req.pirates));
  if ('goldenItems' in req) rows.push(check('任意黄金产物', goldenCount(s), req.goldenItems));
  for (const building of req.buildings) rows.push(check(BUILD_CONFIG[building as keyof typeof BUILD_CONFIG].name, Number(Object.values(island.structures).some(v => v.type === building)), 1));
  return rows;
}
export function islandUnlockChecklist(s: GameState, id: IslandId): ChecklistItem[] {
  if (id === 'island_meadow') return [];
  const req = ISLAND_UNLOCK_REQUIREMENTS[id];
  const rows = [check('玩家等级', s.level, req.level), check('金币', s.coins, req.coins)];
  if (req.prerequisite) rows.push(check(ISLAND_CONFIG[req.prerequisite].name + '阶数', s.islands[req.prerequisite].unlocked ? s.islands[req.prerequisite].tier : 0, req.prerequisiteTier));
  if (req.soldProduce) rows.push(check('累计售出产物', s.stats.totalSoldProduce, req.soldProduce));
  if (req.pirates) rows.push(check('累计击退海盗', s.stats.piratesDefeated, req.pirates));
  if (req.goldenItems) rows.push(check('任意黄金产物', goldenCount(s), req.goldenItems));
  for (const [key, count] of Object.entries(req.items ?? {})) rows.push(check(ITEM_NAMES[key as ProduceType], s.inventory[key] ?? 0, count));
  return rows;
}
export function consumeGolden(inventory: GameState['inventory'], amount: number) {
  const next = { ...inventory }; let left = amount;
  for (const key of Object.keys(next).filter(k => k.startsWith('golden_'))) { const n = Math.min(next[key], left); next[key] -= n; left -= n; }
  return next;
}
