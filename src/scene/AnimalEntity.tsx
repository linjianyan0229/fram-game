import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import { loadPixelTexture } from '../engine/textureLoader';
import { ASSETS, SPRITE_META, PRODUCE_ICON } from '../config/assets';
import { SPECIES_CONFIG } from '../config/gameConfig';
import { playTone } from '../engine/audio';
import { isSafeSegment, pickWanderTarget, stepLocomotion, updateAnimalSleepState } from '../engine/locomotion';
import { useGameStore } from '../store/useGameStore';
import { ActivityBubble } from './ActivityBubble';
import type { AnimalState, IslandState } from '../types/game';
import { ContactShadow } from './PixelSprite';
import { MultiViewSprite, type SpriteMotion } from './MultiViewSprite';
import { canAnimalEnter, emitSceneVfx, gridToLocal, gridToWorld, NO_RAYCAST } from './sceneUtils';
import { DoubleSide, Shape } from 'three';
import type { Group, MeshBasicMaterial } from 'three';

type Mood = 'idle' | 'walk' | 'eat';
interface AnimalEntityProps { animal: AnimalState; island: IslandState }

export function AnimalEntity({ animal, island }: AnimalEntityProps) {
  const group = useRef<Group>(null);
  const visual = useRef<Group>(null);
  const growthStars = useRef<Group>(null);
  const bubbleMaterial = useRef<MeshBasicMaterial>(null);
  const target = useRef<[number, number] | null>(null);
  const movingPosition = useRef<[number, number] | null>(null);
  const harvestHoverActive = useRef(false);
  const squashStarted = useRef<number | null>(null);
  const growthStarsStarted = useRef(0);
  const wasAdult = useRef(animal.isAdult);
  const clock = useRef(0);
  const idleSeconds = useRef(0);
  const sleep = useRef({ sleeping: false, decisionMade: false });
  const [mood, setMood] = useState<Mood>('idle');
  const motion = useRef<SpriteMotion>({ yaw: Math.atan2(animal.facing, 0), moving: false, speed: 0, distance: 0, action: false });
  const getMotion = useMemo(() => () => motion.current, []);
  const committedPosition = useRef<[number, number]>([animal.x, animal.z]);
  const [showHeart, setShowHeart] = useState(false);
  const [showGrowthStars, setShowGrowthStars] = useState(false);
  const selected = useGameStore((state) => state.selectedAnimalId === animal.id);
  const mode = useGameStore((state) => state.toolMode);
  const config = SPECIES_CONFIG[animal.species];
  const meta = SPRITE_META[animal.species];
  const elapsed = animal.ageSeconds;
  const growth = Math.min(1, elapsed / config.growthSeconds);
  const adultBlend = animal.isAdult ? 1 : growth;
  const animalScale = meta.scale * (0.72 + adultBlend * 0.28);
  const produceTexture = useMemo(() => loadPixelTexture(PRODUCE_ICON[(animal.readyGoldenCount ?? 0)>0 ? config.goldenProduce : config.produce]), [animal.species,animal.readyGoldenCount]);
  const heartShape = useMemo(() => {
    const shape = new Shape();
    shape.moveTo(0, -0.34);
    shape.bezierCurveTo(-0.78, 0.12, -0.52, 0.66, 0, 0.34);
    shape.bezierCurveTo(0.52, 0.66, 0.78, 0.12, 0, -0.34);
    return shape;
  }, []);
  const spriteFallback = useMemo(() => ({
    idle: animal.isAdult ? ASSETS.animals[animal.species].adultIdle : ASSETS.animals[animal.species].babyIdle,
    walk: animal.isAdult ? undefined : ASSETS.animals[animal.species].babyWalk,
    action: animal.isAdult ? ASSETS.animals[animal.species].adultEat : undefined,
    padding: meta.padding, canvasSize: meta.size,
  }), [animal.isAdult, animal.species, meta]);
  useEffect(() => {
    clock.current = 1.5 + Math.random() * 2;
  }, [animal.id]);

  useEffect(() => {
    if (!animal.isAdult || wasAdult.current) return;
    wasAdult.current = true;
    growthStarsStarted.current = performance.now();
    setShowGrowthStars(true);
    const timeout = window.setTimeout(() => setShowGrowthStars(false), 750);
    return () => window.clearTimeout(timeout);
  }, [animal.isAdult]);

  useFrame((_, delta) => {
    if (!group.current) return;
    const dt = Math.min(delta, 0.05);
    clock.current -= dt;
    if (visual.current && squashStarted.current !== null) {
      const progress = (performance.now() - squashStarted.current) / 420;
      if (progress >= 1) {
        visual.current.scale.set(1, 1, 1);
        squashStarted.current = null;
      } else {
        const pulse = Math.sin(progress * Math.PI * 3) * Math.exp(-progress * 5);
        visual.current.scale.set(1 + pulse * 0.14, 1 - pulse * 0.12, 1);
      }
    }
    if (growthStars.current) {
      const progress = Math.min(1, (performance.now() - growthStarsStarted.current) / 750);
      growthStars.current.position.y = animalScale + 0.18 + progress * 0.62;
      growthStars.current.scale.setScalar(1 - progress * 0.5);
      growthStars.current.rotation.y += dt * 2.8;
    }
    if (bubbleMaterial.current) {
      const shimmer = (Math.sin(performance.now() / 115) + 1) / 2;
      if (animal.readyProduceCount >= 3) bubbleMaterial.current.color.setRGB(1, 0.58 + shimmer * 0.34, 0.08 + shimmer * 0.2);
      else bubbleMaterial.current.color.setRGB(1, 0.97, 0.9);
    }
    const state = useGameStore.getState();
    const currentAnimal = state.animals.find((item) => item.id === animal.id);
    if (!currentAnimal) return;
    const currentIsland = state.islands[currentAnimal.islandId];
    const currentAt = Date.now() + (state.playMode === 'online' ? state.serverClockOffsetMs : 0);
    const sample = motion.current;
    sample.state = undefined;
    const stop = () => { sample.moving = false; sample.speed = 0; sample.action = false; };
    const resetToState = () => {
      movingPosition.current = [currentAnimal.x, currentAnimal.z];
      committedPosition.current = [currentAnimal.x, currentAnimal.z];
      target.current = null;
      stop();
      idleSeconds.current = 0;
      sleep.current.sleeping = false;
      sleep.current.decisionMade = false;
      if (mood !== 'idle') setMood('idle');
    };
    // Herding, social actions, or online restores can move the authoritative animal.
    if (currentAnimal.x !== committedPosition.current[0] || currentAnimal.z !== committedPosition.current[1]) resetToState();
    movingPosition.current ??= [currentAnimal.x, currentAnimal.z];
    const place = (social = false) => {
      const [x, z] = movingPosition.current!;
      const local = gridToLocal(x, z, currentIsland.gridSize, currentIsland.id);
      group.current!.position.set(local[0], 0.72 + (social ? Math.abs(Math.sin(currentAt / 170)) * 0.07 : 0), local[2]);
    };
    if (state.activeIslandId !== currentAnimal.islandId) {
      resetToState(); sample.state = animalVisualState(currentAnimal, mood, currentAt, false, false); place(); return;
    }
    if ((currentAnimal.socialUntil ?? 0) > currentAt) {
      resetToState();
      updateAnimalSleepState(sleep.current, { idleSeconds: idleSeconds.current, hunger: currentAnimal.hunger, moving: false, disturbed: true });
      sample.yaw = Math.atan2(currentAnimal.facing, 0);
      sample.state = animalVisualState(currentAnimal, mood, currentAt, false, false); place(true); return;
    }
    const walkable = (x: number, z: number) => canAnimalEnter(currentIsland, x, z, currentAnimal.inEnclosure)
      && !currentIsland.orchardPlots[Math.floor(x) + ',' + Math.floor(z)];
    if (target.current) {
      const from = movingPosition.current;
      const destination = target.current;
      const movement = stepLocomotion(from, destination, sample.speed ?? 0, dt, currentAnimal.isAdult ? 0.72 : 0.82);
      // Revalidate after fences, orchard plots, or enclosures change.
      if (!isSafeSegment(from, destination, walkable)) {
        state.moveAnimal(animal.id, from[0], from[1], currentAnimal.facing);
        const committed = useGameStore.getState().animals.find(item => item.id === animal.id);
        if (committed) {
          committedPosition.current = [committed.x, committed.z];
          movingPosition.current = [committed.x, committed.z];
        }
        target.current = null; stop(); setMood('idle');
        clock.current = 0.5 + Math.random() * 0.8;
        place(); return;
      }
      const [x, z] = movement.position;
      const dx = x - from[0];
      const dz = z - from[1];
      const facing = dx < -0.0001 ? -1 : dx > 0.0001 ? 1 : currentAnimal.facing;
      const crossedCell = Math.floor(x) !== Math.floor(currentAnimal.x) || Math.floor(z) !== Math.floor(currentAnimal.z);
      if (crossedCell || movement.arrived || facing !== currentAnimal.facing) {
        state.moveAnimal(animal.id, x, z, facing);
        const committed = useGameStore.getState().animals.find(item => item.id === animal.id);
        if (!committed || Math.abs(committed.x - x) > 0.0001 || Math.abs(committed.z - z) > 0.0001) {
          resetToState(); clock.current = 0.8; place(); return;
        }
        committedPosition.current = [x, z];
      }
      movingPosition.current = movement.position;
      sample.distance = (sample.distance ?? 0) + movement.distance;
      sample.speed = movement.speed;
      sample.moving = movement.distance > 0.000001;
      sample.action = false;
      idleSeconds.current = 0;
      if (movement.distance > 0.000001) sample.yaw = Math.atan2(dx, dz);
      if (movement.arrived) {
        target.current = null; stop(); setMood('idle');
        clock.current = 2 + Math.random() * 2.5;
      }
    } else {
      stop(); sample.action = mood === 'eat';
      idleSeconds.current += dt;
      if (clock.current <= 0) {
        if (mood === 'eat') {
          setMood('idle'); sample.action = false; clock.current = 1 + Math.random();
        } else if (currentAnimal.isAdult && Math.random() < 0.35) {
          setMood('eat'); sample.action = true; clock.current = 2.5;
        } else {
          target.current = pickWanderTarget(movingPosition.current, walkable);
          if (target.current) setMood('walk');
          else clock.current = 2 + Math.random() * 2;
        }
      }
    }
    const careActive = (currentAnimal.careEffectUntil ?? 0) > currentAt && Boolean(currentAnimal.careEffect);
    const scared = currentAnimal.scaredUntil > currentAt;
    const sleeping = updateAnimalSleepState(sleep.current, {
      idleSeconds: idleSeconds.current,
      hunger: currentAnimal.hunger,
      moving: sample.moving,
      disturbed: scared || careActive || Boolean(sample.action) || Boolean(target.current),
    });
    sample.state = animalVisualState(currentAnimal, mood, currentAt, sample.moving, sleeping);
    if (sample.state === 'scared') {
      const shake = Math.sin(currentAt * 0.045) * 0.035;
      visual.current?.position.set(shake, 0, shake * 0.35);
    } else {
      visual.current?.position.set(0, 0, 0);
    }
    place();
  });

  const harvest = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    squashStarted.current = performance.now();
    if (animal.readyProduceCount <= 0) return;
    useGameStore.getState().harvestAnimal(animal.id);
    const [x, y, z] = gridToWorld(island.id, island.gridSize, animal.x, animal.z);
    emitSceneVfx({ kind: 'sparkle', position: [x, y + 0.45, z] });
    playTone(animal.species === 'sheep' ? 720 : 560, 0.12, 'sine');
  };

  const harvestOnPointerOver = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    if (mode !== 'harvest' || harvestHoverActive.current || animal.readyProduceCount <= 0) return;
    harvestHoverActive.current = true;
    harvest(event);
  };

  const releaseHarvestHover = (event: { stopPropagation: () => void; intersections: Array<{ object: Group }> }) => {
    event.stopPropagation();
    const stillOverAnimal = event.intersections.some(({ object }) => {
      let current: Group | null = object;
      while (current) {
        if (current === group.current) return true;
        current = current.parent as Group | null;
      }
      return false;
    });
    if (!stillOverAnimal) harvestHoverActive.current = false;
  };

  const inspect = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    squashStarted.current = performance.now();
    useGameStore.getState().selectAnimal(animal.id);
    if (animal.readyProduceCount > 0) {
      const [x, y, z] = gridToWorld(island.id, island.gridSize, animal.x, animal.z);
      emitSceneVfx({ kind: 'sparkle', position: [x, y + 0.45, z] });
    }
    playTone(440, 0.08, 'sine');
    setShowHeart(true); window.setTimeout(() => setShowHeart(false), 900);
  };

  return (
    <group ref={group} name={"animal-" + animal.id} userData={{ entityId: animal.id, species: animal.species, isAdult: animal.isAdult }} onPointerOver={harvestOnPointerOver} onPointerOut={releaseHarvestHover}>
      <ContactShadow radius={animalScale * 0.43} />
      {animal.careEffect && <ActivityBubble height={animalScale + 0.55} until={animal.careEffectUntil} text={{ heart: '♡ 开心', bubbles: '○ ○ ○', harvest: '☆ 收获', music: '♪ ♫ ♪', dig: '拱土发现！' }[animal.careEffect]} />}
      {animal.bond >= 500 && <ActivityBubble height={animalScale + 0.95} text="♛ 亲密 Lv.5" />}
      {animal.cleanliness < 35 && <ActivityBubble height={animalScale + 0.2} text="· 泥点 ·" />}
      {selected && <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[animalScale * 0.42, animalScale * 0.27, 1]} raycast={NO_RAYCAST}>
        <circleGeometry args={[1, 32]} /><meshBasicMaterial color="#ffe28a" transparent opacity={0.55} depthWrite={false} />
      </mesh>}
      <group ref={visual} onClick={inspect}>
        <MultiViewSprite entityId={animal.isAdult ? animal.species : animal.species + '_baby'} size={animalScale}
          fallback={spriteFallback} getMotion={getMotion} onClick={inspect} />
      </group>
      {animal.readyProduceCount > 0 && (
        <Billboard follow position={[0.82, animalScale * 0.87, 0]}>
          <group onClick={harvest}>
            <mesh onClick={harvest}>
              <circleGeometry args={[0.22, 24]} /><meshBasicMaterial ref={bubbleMaterial} color="#fff8e7" />
            </mesh>
            <mesh position={[0, 0, 0.015]} onClick={harvest}>
              <planeGeometry args={[0.23, 0.23]} /><meshBasicMaterial map={produceTexture} transparent alphaTest={0.2} toneMapped={false} />
            </mesh>
          </group>
        </Billboard>
      )}
      {showHeart && <Billboard position={[0, animalScale + 0.35, 0]}><mesh raycast={NO_RAYCAST}><shapeGeometry args={[heartShape]} /><meshBasicMaterial color="#f07883" transparent opacity={0.92} side={DoubleSide} /></mesh></Billboard>}
      {showGrowthStars && <Billboard position={[0, animalScale + 0.18, 0]}><group ref={growthStars}>
        {[0, 1, 2, 3].map((index) => {
          const angle = index * Math.PI / 2 + Math.PI / 4;
          return <mesh key={index} position={[Math.cos(angle) * 0.42, Math.sin(angle) * 0.2, 0]} scale={0.13} raycast={NO_RAYCAST}>
            <octahedronGeometry args={[1, 0]} /><meshBasicMaterial color={index % 2 ? '#fff19a' : '#ffd34f'} toneMapped={false} />
          </mesh>;
        })}
      </group></Billboard>}
      {mode === 'harvest' && animal.readyProduceCount > 0 && <mesh position={[0, animalScale + 0.55, 0]} onClick={harvest}><sphereGeometry args={[0.2]} /><meshBasicMaterial color="#ffd35a" transparent opacity={0.7} /></mesh>}
    </group>
  );
}

export function animalVisualState(animal: AnimalState, mood: Mood, at: number, moving: boolean, sleeping: boolean): SpriteMotion['state'] {
  if (animal.scaredUntil > at) return 'scared';
  if ((animal.careEffectUntil ?? 0) > at && animal.careEffect === 'dig') return 'dig';
  if ((animal.careEffectUntil ?? 0) > at && ['heart', 'music', 'bubbles'].includes(animal.careEffect ?? '')) return 'happy';
  if (mood === 'eat') return animal.species === 'pig' ? 'dig' : 'eat';
  if (moving) return 'walk';
  if (sleeping) return 'sleep';
  return 'idle';
}
