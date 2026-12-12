import { useMemo, useRef, useState } from 'react';
import { Billboard } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { Group, MeshBasicMaterial } from 'three';
import { EQUIPMENT_CONFIG } from '../config/gameConfig';
import { ASSETS, SPRITE_META } from '../config/assets';
import { stepLocomotion } from '../engine/locomotion';
import { groundRoute } from '../engine/navigation';
import { useGameStore } from '../store/useGameStore';
import type { EquipmentInstance, EquipRarity, IslandState, WorkerState } from '../types/game';
import { MultiViewSprite, type SpriteMotion } from './MultiViewSprite';
import { ContactShadow, PixelSprite } from './PixelSprite';
import { ActivityBubble } from './ActivityBubble';
import { gridToLocal, NO_RAYCAST } from './sceneUtils';

const RARITY_COLORS: Record<EquipRarity, string> = {
  common: '#d6c19a', uncommon: '#69c8a0', rare: '#63a7ed', epic: '#d27cf0',
};
const RARITY_ORDER: EquipRarity[] = ['common', 'uncommon', 'rare', 'epic'];

function EquipmentVisuals({ worker, equipment, showBadges }: { worker: WorkerState; equipment: EquipmentInstance[]; showBadges: boolean }) {
  const ring = useRef<MeshBasicMaterial>(null);
  const worn = useMemo(() => Object.values(worker.equipment)
    .map(uid => equipment.find(item => item.uid === uid))
    .filter((item): item is EquipmentInstance => Boolean(item)), [equipment, worker.equipment]);
  const rarity = worn.reduce<EquipRarity>((best, item) => RARITY_ORDER.indexOf(item.rarity) > RARITY_ORDER.indexOf(best) ? item.rarity : best, 'common');
  useFrame(({ clock }) => {
    if (ring.current) ring.current.opacity = 0.13 + Math.sin(clock.elapsedTime * 2) * 0.035;
  });
  if (!worn.length) return null;
  return <group name={'equipment-' + worker.id} userData={{ rarity, badgesVisible: showBadges }}>
    <mesh position={[0, 0.024, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[1, 0.64, 1]} raycast={NO_RAYCAST}>
      <ringGeometry args={[0.39, 0.405, 48]} />
      <meshBasicMaterial ref={ring} color={RARITY_COLORS[rarity]} transparent opacity={0.13} depthWrite={false} toneMapped={false} />
    </mesh>
    {showBadges && <Billboard follow lockX lockZ position={[0, SPRITE_META.worker.scale + 0.18, 0]}>
      {worn.map((item, index) => {
        const icon = item.slot === 'hat' ? ASSETS.icons.hat : item.slot === 'accessory' ? ASSETS.icons.shield
          : worker.role === 'guard' ? ASSETS.icons.sword : worker.role === 'gardener' ? ASSETS.icons.watercan : ASSETS.icons.crook;
        return <group key={item.uid} position={[(index - (worn.length - 1) / 2) * 0.31, 0, 0]}
          userData={{ equipment: EQUIPMENT_CONFIG[item.templateId]?.name ?? item.templateId, rarity: item.rarity }}>
          <mesh rotation={[0, 0, Math.PI / 4]} raycast={NO_RAYCAST}>
            <planeGeometry args={[0.24, 0.24]} />
            <meshBasicMaterial color={RARITY_COLORS[item.rarity]} transparent opacity={0.55} depthWrite={false} toneMapped={false} />
          </mesh>
          <group position={[0, -0.115, 0.012]}><PixelSprite path={icon} size={0.23} canvasSize={128} /></group>
        </group>;
      })}
    </Billboard>}
  </group>;
}

export function WorkerEntity({ worker, island }: { worker: WorkerState; island: IslandState }) {
  const group = useRef<Group>(null);
  const position = useRef<[number, number]>([worker.x, worker.z]);
  const motion = useRef<SpriteMotion>({ yaw: 0, moving: false, speed: 0, distance: 0, action: false });
  const getMotion = useMemo(() => () => motion.current, []);
  const [hovered, setHovered] = useState(false);
  const equipment = useGameStore((state) => state.equipmentBag);
  const selected = useGameStore(state => state.activeModal === 'phase2' && state.phase2Panel === 'workers' && state.activeIslandId === island.id);

  useFrame((_, delta) => {
    const node = group.current;
    const state = useGameStore.getState();
    const current = state.workers.find(item => item.id === worker.id);
    if (!node || !current || current.islandId !== island.id) return;
    const dt = Math.min(delta, 0.05);
    const sample = motion.current;
    if (Math.hypot(current.x - position.current[0], current.z - position.current[1]) > 2) {
      position.current = [current.x, current.z];
      sample.speed = 0; sample.moving = false;
    } else {
      const from = position.current;
      const currentIsland = state.islands[current.islandId];
      const goal: [number, number] = [current.x, current.z];
      const route = groundRoute(currentIsland, from, goal, { passGates: true });
      const waypoint = route[0];
      if (!waypoint) {
        position.current = from;
        sample.speed = 0; sample.moving = false; sample.action = false; sample.state = 'rest';
        const local = gridToLocal(from[0], from[1], island.gridSize, island.id);
        node.position.set(local[0], 0.72, local[2]);
        node.userData.moving = false;
        node.userData.distance = sample.distance;
        return;
      }
      const movement = stepLocomotion(from, waypoint, sample.speed ?? 0, dt,
        current.state === 'moving' ? 2.6 : 3.2, 0.38);
      position.current = movement.position;
      sample.distance = (sample.distance ?? 0) + movement.distance;
      sample.speed = movement.speed;
      sample.moving = movement.distance > 0.000001;
      if (sample.moving) sample.yaw = Math.atan2(movement.position[0] - from[0], movement.position[1] - from[1]);
    }
    if (!sample.moving) {
      const lookX = (current.targetX ?? current.x) - position.current[0];
      const lookZ = (current.targetZ ?? current.z) - position.current[1];
      if (Math.hypot(lookX, lookZ) > 0.02) sample.yaw = Math.atan2(lookX, lookZ);
    }
    sample.action = current.state === 'working' || current.state === 'fighting';
    sample.state = workerVisualState(current.role, current.state, current.actionEffect, sample.moving);
    const local = gridToLocal(position.current[0], position.current[1], island.gridSize, island.id);
    node.position.set(local[0], 0.72, local[2]);
    node.userData.moving = sample.moving;
    node.userData.distance = sample.distance;
  });

  const fallback = useMemo(() => ({ idle: ASSETS.workers[worker.role],
    action: '/assets/sprites/workers/' + worker.role + '_action.png', padding: 8, canvasSize: 256,
  }), [worker.role]);
  const local = gridToLocal(position.current[0], position.current[1], island.gridSize, island.id);
  const workerScale = SPRITE_META.worker.scale;
  return <group ref={group} name={'worker-' + worker.id} position={[local[0], 0.72, local[2]]}
    onPointerOver={() => setHovered(true)}
    onPointerOut={event => {
      const inside = event.intersections.some(({ object }) => {
        let node = object;
        while (node) { if (node === group.current) return true; node = node.parent!; }
        return false;
      });
      if (!inside) setHovered(false);
    }}>
    <MultiViewSprite entityId={worker.role} size={workerScale} fallback={fallback} getMotion={getMotion}
      onClick={event => {
        const state = useGameStore.getState();
        if (state.toolMode !== 'interact') return;
        event.stopPropagation(); state.setActiveIsland(island.id); state.openPhase2Panel('workers');
      }} />
    <EquipmentVisuals worker={worker} equipment={equipment} showBadges={hovered || selected} />
    {worker.actionEffect && <ActivityBubble height={workerScale + 0.4} until={worker.actionEffectUntil} text={{ groom: '○ 刷毛', feed: '喂草', calm: '♡ 安抚', harvest: '☆ 收获', water: '滴 浇水', fertilize: '施肥', safe: '海域平安', rally: '⚔ 集结', rest: 'Zzz' }[worker.actionEffect]} />}
    <ContactShadow radius={0.42} opacity={0.25} />
    {worker.stamina < worker.maxStamina * 0.25 && <Billboard position={[0, 1.55, 0]}><mesh raycast={NO_RAYCAST}>
      <circleGeometry args={[0.12, 12]} /><meshBasicMaterial color="#f0c758" />
    </mesh></Billboard>}
  </group>;
}

function workerVisualState(role: WorkerState['role'], state: WorkerState['state'], effect: WorkerState['actionEffect'], moving: boolean): SpriteMotion['state'] {
  if (effect === 'rally') return role === 'guard' ? 'rally' : moving ? 'walk' : 'cheer';
  if (state === 'fighting') return 'fight';
  if (state === 'resting' || effect === 'rest') return 'rest';
  if (moving || state === 'moving') return 'walk';
  if (state !== 'working') return effect === 'safe' && role === 'guard' ? 'patrol_safe' : 'idle';
  if (role === 'gardener') {
    if (effect === 'water') return 'water';
    if (effect === 'fertilize') return 'fertilize';
    return effect === 'harvest' ? 'harvest' : 'work';
  }
  if (role === 'guard') return 'fight';
  if (effect === 'harvest') return 'harvest';
  return 'work';
}
