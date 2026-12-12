import type { PirateRaidState, PirateUnit } from '../types/game';

export const PIRATE_EXIT_MS = 450;
export const PIRATE_CLEANUP_MS = 600;

export function damagePirate(pirate: PirateUnit, damage: number, at: number) {
  if (pirate.hp <= 0) return;
  pirate.hp = Math.max(0, pirate.hp - Math.max(0, damage));
  if (pirate.hp === 0) pirate.deadAt = at;
}

export function pirateIsVisible(pirate: PirateUnit, phase: PirateRaidState['phase'], at: number) {
  return phase === 'raiding' && (pirate.hp > 0 || (pirate.deadAt !== undefined && at - pirate.deadAt < PIRATE_EXIT_MS));
}

/** Restoring a save safely withdraws an interrupted raid without charging a defeat. */
export function sanitizePirateRaidOnRestore(raid: PirateRaidState, at: number): PirateRaidState {
  const interrupted = raid.phase === 'warning' || raid.phase === 'raiding';
  return {
    ...raid, phase: interrupted ? 'peace' : raid.phase, pirates: [], shipProgress: 0,
    targetIslandId: null, warningEndsAt: 0, raidEndsAt: 0,
    combatTimer: 0, towerTimer: 0, lastAttackAt: undefined,
    nextEligibleAt: interrupted ? Math.max(raid.nextEligibleAt || 0, at + 45000) : raid.nextEligibleAt,
  };
}
