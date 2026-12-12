import { useMemo, useRef } from 'react';
import { Billboard } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import type { Group, MeshBasicMaterial } from 'three';
import { ASSETS } from '../config/assets';
import { PIRATE_EXIT_MS } from '../engine/pirates';
import { selectPirateSpriteState, stepLocomotion } from '../engine/locomotion';
import { groundRoute } from '../engine/navigation';
import { useGameStore } from '../store/useGameStore';
import type { IslandState, PirateUnit } from '../types/game';
import { MultiViewSprite, type SpriteMotion } from './MultiViewSprite';
import { gridToLocal, NO_RAYCAST } from './sceneUtils';

export function PirateEntity({ pirate, island, presentationOnly = false }: { pirate: PirateUnit; island: IslandState; presentationOnly?: boolean }) {
  const group = useRef<Group>(null);
  const visual = useRef<Group>(null);
  const position = useRef<[number, number]>([pirate.x, pirate.z]);
  const motion = useRef<SpriteMotion>({ yaw: 0, moving: false, speed: 0, distance: 0 });
  const getMotion = useMemo(() => () => motion.current, []);
  const [x, , z] = gridToLocal(pirate.x, pirate.z, island.gridSize, island.id);
  const size = pirate.kind === 'boss' ? 2.35 : 1.8;
  useFrame((_, delta) => {
    if (!group.current || !visual.current) return;
    const state = useGameStore.getState();
    const at = Date.now() + (state.playMode === 'online' ? state.serverClockOffsetMs : 0);
    const livePirate = state.pirateRaid.pirates.find(item => item.id === pirate.id) ?? pirate;
    const dead = livePirate.hp <= 0;
    const progress = dead ? Math.min(1, Math.max(0, (at - (livePirate.deadAt ?? at)) / PIRATE_EXIT_MS)) : 0;
    group.current.visible = (presentationOnly || state.pirateRaid.phase === 'raiding') && (!dead || progress < 1);
    if (!group.current.visible) return;
    const sample = motion.current;
    sample.tint = undefined;
    sample.opacity = 1 - progress;
    if (!dead) {
      const from = position.current;
      const target: [number, number] = [livePirate.x, livePirate.z];
      if (Math.hypot(target[0] - from[0], target[1] - from[1]) > 3) {
        position.current = target; sample.speed = 0; sample.moving = false;
      } else {
        // Pirates do not pass gates. An unreachable target means stop, never
        // substitute the blocked destination and visually walk through walls.
        const waypoint = groundRoute(island, from, target, { passGates: false })[0];
        if (waypoint) {
          const move = stepLocomotion(from, waypoint, sample.speed ?? 0, Math.min(delta, .05), 3.2, .32);
          if (move.distance > 1e-6) sample.yaw = Math.atan2(move.position[0] - from[0], move.position[1] - from[1]);
          position.current = move.position;
          sample.speed = move.speed; sample.moving = move.distance > 1e-6;
          sample.distance = (sample.distance ?? 0) + move.distance;
        } else {
          sample.speed = 0; sample.moving = false;
        }
      }
    } else { sample.moving = false; sample.speed = 0; }
    const nearestGuard = livePirate.targetType === 'guard'
      ? state.workers.filter(worker => worker.role === 'guard' && worker.islandId === livePirate.islandId && (worker.hp ?? 1) > 0)
        .sort((a, b) => Math.hypot(a.x - position.current[0], a.z - position.current[1]) - Math.hypot(b.x - position.current[0], b.z - position.current[1]))[0]
      : undefined;
    const islandCenter = island.gridSize / 2;
    const targetDistance = nearestGuard
      ? Math.hypot(nearestGuard.x - position.current[0], nearestGuard.z - position.current[1])
      : livePirate.targetType === 'hearth' ? Math.hypot(islandCenter - position.current[0], islandCenter - position.current[1]) : Infinity;
    sample.state = selectPirateSpriteState({
      hp: livePirate.hp, stunUntil: livePirate.stunUntil, targetType: livePirate.targetType,
      stolenValue: livePirate.stolenValue, raidPhase: state.pirateRaid.phase, moving: sample.moving,
      at, targetDistance, targetGuardFighting: nearestGuard?.state === 'fighting',
      lastAttackAt: state.pirateRaid.lastAttackAt,
    });
    if (!dead && livePirate.stunUntil > at) sample.tint = '#fff4ce';
    const local = gridToLocal(...position.current, island.gridSize, island.id);
    group.current.position.set(local[0], .72, local[2]);
    const hitPulse = !dead && livePirate.stunUntil > at ? .07 : 0;
    visual.current.position.set(-Math.sin(sample.yaw) * progress * .4, Math.sin(progress * Math.PI) * .5,
      -Math.cos(sample.yaw) * progress * .4 + hitPulse);
    visual.current.rotation.z = progress * -.85 + hitPulse * 0.8;
    visual.current.scale.setScalar(1 - progress * .9);
    visual.current.traverse(object => {
      const material = (object as unknown as { material?: MeshBasicMaterial }).material;
      if (material?.isMeshBasicMaterial && material.map) {
        material.opacity = 1 - progress; material.depthWrite = !dead;
        material.alphaTest = dead ? .01 : .5;
      }
    });
    group.current.userData.exitProgress = progress;
  });
  const attack = (event: ThreeEvent<MouseEvent>) => {
    const latest = useGameStore.getState().pirateRaid.pirates.find(item => item.id === pirate.id) ?? pirate;
    if (latest.hp <= 0) return;
    event.stopPropagation();
    useGameStore.getState().playerAttack(pirate.id);
  };
  return <group ref={group} name={'pirate-' + pirate.id} userData={{ pirateId: pirate.id }} position={[x, .72, z]}>
    <group ref={visual}>
      <MultiViewSprite entityId={pirate.kind === 'boss' ? 'pirate_boss' : 'pirate'} size={size}
        fallback={{ idle: pirate.kind === 'boss' ? ASSETS.pirates.boss : ASSETS.pirates.raider, canvasSize: 512, padding: 8 }}
        getMotion={getMotion} onClick={pirate.hp > 0 ? attack : undefined} />
    </group>
    {pirate.hp > 0 && <Billboard position={[0, size * .9, 0]}>
      <group onClick={attack}>
        <mesh><planeGeometry args={[1.25, .14]} /><meshBasicMaterial color='#4a2825' /></mesh>
        <mesh position={[-(1 - pirate.hp / pirate.maxHp) * .625, 0, .012]} scale={[Math.max(.001, pirate.hp / pirate.maxHp), 1, 1]}>
          <planeGeometry args={[1.2, .09]} /><meshBasicMaterial color='#dc5549' />
        </mesh>
      </group>
    </Billboard>}
    <Billboard position={[0, size * .46, 0]}>
      <mesh onClick={pirate.hp > 0 ? attack : undefined} raycast={pirate.hp > 0 ? undefined : NO_RAYCAST}>
        <planeGeometry args={[size * .75, size]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </Billboard>
  </group>;
}
