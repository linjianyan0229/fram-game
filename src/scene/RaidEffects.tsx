import { useEffect, useRef, useState } from 'react';
import { ISLAND_CONFIG } from '../config/gameConfig';
import { useGameStore } from '../store/useGameStore';
import type { IslandState, PirateUnit } from '../types/game';
import { PirateEntity } from './PirateEntity';
import { emitSceneVfx, gridToWorld } from './sceneUtils';

/** Transient presentation can finish a final death even after authoritative settlement clears units. */
export function RaidEffects() {
  const [exits, setExits] = useState<Array<{ pirate: PirateUnit; island: IslandState }>>([]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.playMode !== previous.playMode) { setExits([]); return; }
      if (previous.pirateRaid.phase !== 'raiding') return;
      const ended = state.pirateRaid.phase === 'victory' || state.pirateRaid.phase === 'defeated';
      const at = Date.now() + (state.playMode === 'online' ? state.serverClockOffsetMs : 0);
      const finalDeaths: Array<{ pirate: PirateUnit; island: IslandState }> = [];
      for (const old of previous.pirateRaid.pirates) {
        const pirate = state.pirateRaid.pirates.find(unit => unit.id === old.id);
        if (old.hp <= 0 || !(pirate?.deadAt !== undefined || (!pirate && state.pirateRaid.phase === 'victory'))) continue;
        const island = state.islands[old.islandId];
        const [x, y, z] = gridToWorld(old.islandId, island.gridSize, old.x, old.z);
        emitSceneVfx({ kind: 'dust', position: [x, y + .4, z] });
        if (!pirate) finalDeaths.push({ pirate: { ...old, hp: 0, deadAt: at }, island });
      }
      if (finalDeaths.length) {
        setExits(current => [...current, ...finalDeaths]);
        const ids = new Set(finalDeaths.map(exit => exit.pirate.id));
        timers.current.push(setTimeout(() => setExits(current => current.filter(exit => !ids.has(exit.pirate.id))), 460));
      }
      if (ended) {
        const id = previous.pirateRaid.targetIslandId ?? state.activeIslandId;
        const island = state.islands[id];
        emitSceneVfx({ kind: state.pirateRaid.phase === 'victory' ? 'coin' : 'dust', position: gridToWorld(id, island.gridSize, island.gridSize / 2, .5) });
      }
    });
    return () => { unsubscribe(); timers.current.forEach(clearTimeout); };
  }, []);
  return <group name='raid-exit-effects'>{exits.map(({ pirate, island }) => <group key={pirate.id} position={ISLAND_CONFIG[island.id].center as [number, number, number]}>
    <PirateEntity pirate={pirate} island={island} presentationOnly />
  </group>)}</group>;
}
