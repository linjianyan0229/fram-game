import { buildingLevel, BUILD_CONFIG, BUILDING_UPGRADE_CONFIG, type CoreBuilding } from '../config/gameConfig';
import type { GameState, IslandState, ProduceType, StructureState } from '../types/game';
import { ITEM_NAMES } from './items';
import { goldenCount } from './progression';

export { buildingLevel };

export function craftPrice(island: IslandState, basePrice: number) {
  return Math.round(basePrice * [1, 1, .85, .75][buildingLevel(island, 'smithy')]);
}

export function structureRefund(structure: StructureState) {
  const steps = BUILDING_UPGRADE_CONFIG[structure.type as CoreBuilding];
  const level = structure.level ?? 1;
  const invested = steps ? (level >= 2 ? steps[2].coins : 0) + (level >= 3 ? steps[3].coins : 0) : 0;
  return Math.round(BUILD_CONFIG[structure.type].refund + invested / 2);
}

export function buildingUpgrade(state: GameState, structure: StructureState) {
  const steps = BUILDING_UPGRADE_CONFIG[structure.type as CoreBuilding];
  if (!steps || structure.level === 3) return null;
  const nextLevel: 2 | 3 = structure.level === 2 ? 3 : 2;
  const cost = steps[nextLevel];
  const check = (name: string, current: number, required: number) => ({
    label: name + ' ' + current + ' / ' + required, met: current >= required,
  });
  const requirements = [check('玩家等级', state.level, cost.level), check('金币', state.coins, cost.coins)];
  for (const [key, amount] of Object.entries(cost.items)) {
    requirements.push(check(ITEM_NAMES[key as ProduceType], state.inventory[key] ?? 0, amount));
  }
  if (cost.goldenItems) requirements.push(check('任意黄金产物', goldenCount(state), cost.goldenItems));
  if (cost.medals) requirements.push(check('护岛勋章', state.collection?.medals ?? 0, cost.medals));
  return { nextLevel, requirements, ...cost };
}
