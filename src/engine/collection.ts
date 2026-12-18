import type { GameState } from '../types/game';
import { EQUIPMENT_CONFIG, ORCHARD_CONFIG, SPECIES_CONFIG } from '../config/gameConfig';

export const MASTER_BLUEPRINTS = ['pirate_cutlass', 'captain_hat'];
const catalog = new Set([...Object.keys(SPECIES_CONFIG), ...Object.keys(ORCHARD_CONFIG), ...Object.keys(EQUIPMENT_CONFIG)]);

/** Collection records survive a lost island; discovering an entity needs no extra click. */
export function collectionFor(state: Partial<GameState>): NonNullable<GameState['collection']> {
  const previous = state.collection;
  const discovered = new Set(Array.isArray(previous?.discovered) ? previous.discovered : []);
  for (const animal of state.animals ?? []) discovered.add(animal.species);
  for (const island of Object.values(state.islands ?? {})) {
    for (const tree of Object.values(island.orchardPlots ?? {})) discovered.add(tree.treeType);
  }
  for (const equipment of state.equipmentBag ?? []) discovered.add(equipment.templateId);
  const blueprints = new Set(Array.isArray(previous?.blueprints) ? previous.blueprints.filter(id => MASTER_BLUEPRINTS.includes(id)) : []);
  if ((state.level ?? 1) >= 6 || previous?.unlockedPerks?.includes('blueprint_master_bundle')) for (const id of MASTER_BLUEPRINTS) blueprints.add(id);
  return {
    ...(previous?.claimedMilestones && { claimedMilestones: [...new Set(previous.claimedMilestones)] }),
    ...(previous?.unlockedPerks && { unlockedPerks: [...new Set(previous.unlockedPerks)] }),
    discovered: [...discovered].filter(id => catalog.has(id)),
    blueprints: [...blueprints],
    medals: Number.isFinite(previous?.medals) ? Math.max(0, Math.floor(previous!.medals)) : 0,
  };
}

export function hasCraftBlueprint(state: Pick<GameState, 'level' | 'collection'>, id: string) {
  return !MASTER_BLUEPRINTS.includes(id) || state.level >= 6 || state.collection?.blueprints.includes(id) === true;
}
