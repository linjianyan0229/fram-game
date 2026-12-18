import { ISLAND_CONFIG } from '../src/config/gameConfig';
import { collectionFor } from '../src/engine/collection';
import type { GameState, IslandId, IslandState } from '../src/types/game';

/** The same fresh-world rules are used by local and server-authoritative rebuilds. */
export function rebuildWorld(state: Partial<GameState>, at: number): Partial<GameState> {
  const islands = Object.fromEntries((Object.keys(ISLAND_CONFIG) as IslandId[]).map((id) => [id, {
    id, unlocked: id === 'island_meadow', tier: 1, gridSize: ISLAND_CONFIG[id].gridSize,
    structures: {}, enclosedCells: [], orchardPlots: {}, manureDrops: [], damagedCells: {}, memorials: [], securityRating: 0,
  }])) as unknown as Record<IslandId, IslandState>;
  const collection = collectionFor(state);
  const hearthMaxHp = collection.unlockedPerks?.includes('hearth_blessing') ? 250 : 200;
  return {
    coins: 500, islands, animals: [], workers: [], inventory: { wool: 0, milk: 0 }, barnInventory: { wool: 0, milk: 0 }, barnTimer: 0,
    bondPremiumInventory: {}, barnPremiumInventory: {},
    collection,
    equipmentBag: (state.equipmentBag ?? []).map((item) => ({ ...item, equippedByWorkerId: null })),
    activeIslandId: 'island_meadow', cameraFocusTarget: [0, 0, 0], selectedAnimalId: null, selectedStructure: null,
    selectedOrchardKey: null, selectedBuildItem: null, selectedSpecies: null, herdAnimalId: null, toolMode: 'interact',
    survival: { islandFoundedAt: at, hearthHp: hearthMaxHp, hearthMaxHp, currentSurvivalSeconds: 0,
      bestSurvivalSeconds: Math.max(state.survival?.bestSurvivalSeconds ?? 0, state.survival?.currentSurvivalSeconds ?? 0),
      fallsCount: (state.survival?.fallsCount ?? 0) + 1, fallen: false },
    pirateRaid: { phase: 'peace', effectiveMode: state.playMode === 'online' ? 'cozy' : state.offlinePirateMode ?? 'cozy',
      targetIslandId: null, pirates: [], warningEndsAt: 0, raidEndsAt: 0, nextEligibleAt: at + 360000, shipProgress: 0, difficultyTier: 1 },
    lastSavedAt: at,
  };
}
