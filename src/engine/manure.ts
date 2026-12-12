import type { ManureDropState } from '../types/game';

export const MAX_MANURE_DROPS = 6;
export const manureAmount = (drop: ManureDropState) => Math.max(1, Math.floor(drop.amount ?? 1));

/** Preserve every unit when importing old saves with too many markers. */
export function compactManure(drops: ManureDropState[]): ManureDropState[] {
  if (drops.length <= MAX_MANURE_DROPS) return drops;
  const kept = drops.slice(0, MAX_MANURE_DROPS);
  kept[MAX_MANURE_DROPS - 1] = { ...kept[MAX_MANURE_DROPS - 1],
    amount: drops.slice(MAX_MANURE_DROPS - 1).reduce((sum, drop) => sum + manureAmount(drop), 0) };
  return kept;
}
