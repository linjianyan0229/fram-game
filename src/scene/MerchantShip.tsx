import { StaticGeometry } from './StaticGeometry';
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import * as THREE from 'three';
import { ASSETS } from '../config/assets';
import { ISLAND_CONFIG } from '../config/gameConfig';
import { useGameStore } from '../store/useGameStore';
import { loadPixelTexture } from '../engine/textureLoader';
import type { Group } from 'three';
import { SailingShip3D, ShipWake3D } from './Buildings3D';
import { NO_RAYCAST, OCEAN_Y } from './sceneUtils';

const bonusLabelTextures = new Map<string, THREE.CanvasTexture>();

function getBonusLabelTexture(multiplier: number) {
  const label = '×' + multiplier.toFixed(1);
  const cached = bonusLabelTextures.get(label);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  if (!context) return null;

  context.fillStyle = '#704523';
  context.beginPath();
  context.roundRect(3, 3, 250, 90, 20);
  context.fill();
  context.fillStyle = '#f5bd35';
  context.beginPath();
  context.roundRect(9, 9, 238, 78, 15);
  context.fill();
  context.fillStyle = '#603a20';
  context.font = 'bold 56px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, 128, 49);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  bonusLabelTextures.set(label, texture);
  return texture;
}

export function MerchantShip() {
  const ship = useRef<Group>(null);
  const bonusBadge = useRef<THREE.Mesh>(null);
  const bonus = useGameStore((state) => state.marketBonus);
  const mainIsland = ISLAND_CONFIG.island_meadow;
  const mainIslandGridSize = useGameStore((state) => state.islands.island_meadow.gridSize);
  const icon = useMemo(() => loadPixelTexture(ASSETS.icons.coin), []);
  const dockTexture = useMemo(() => loadPixelTexture(ASSETS.textures.wood, [2, 2]), []);
  const bonusTexture = useMemo(() => getBonusLabelTexture(bonus.multiplier), [bonus.multiplier]);

  useFrame(({ clock }) => {
    if (ship.current) {
      ship.current.position.y = OCEAN_Y + 0.14 + Math.sin(clock.elapsedTime * 1.6) * 0.045;
      ship.current.rotation.z = Math.sin(clock.elapsedTime * 1.1) * 0.012;
      ship.current.userData.animationTime = clock.elapsedTime;
    }
    if (bonusBadge.current) {
      const active = bonus.expiresAt > Date.now();
      bonusBadge.current.visible = active;
      bonusBadge.current.raycast = active ? THREE.Mesh.prototype.raycast : NO_RAYCAST;
    }
  });

  const open = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    useGameStore.getState().setModal('merchant');
  };

  return (
    <>
    <group name="merchant-harbor" position={[mainIsland.center[0] + mainIslandGridSize - mainIsland.gridSize / 2 + 1.15, 0, mainIsland.center[2] + 1.2]} userData={{ phase3: true, eastShoreClearance: 3.9 }}>
      <StaticGeometry cacheKey="merchant-dock"><group name="merchant-dock" position={[0, 0.68, 0]} rotation={[0, -Math.PI / 2, 0]} raycast={NO_RAYCAST}>
        <mesh name="merchant-dock-planks" position={[0, 0, 0]} castShadow receiveShadow raycast={NO_RAYCAST}>
          <boxGeometry args={[1.9, 0.12, 2.3]} />
          <meshStandardMaterial map={dockTexture} color="#ffffff" roughness={1} />
        </mesh>
        {Array.from({ length: 7 }, (_, index) => <mesh key={index} position={[-0.9 + index * 0.3, 0.08, 0]} raycast={NO_RAYCAST}>
          <boxGeometry args={[0.025, 0.015, 2.3]} />
          <meshStandardMaterial color="#e3ba7c" />
        </mesh>)}
        {[[-0.8, -0.8], [-0.8, 0.8], [0.8, -0.8], [0.8, 0.8]].map(([x, z], index) => <mesh key={index} name={`merchant-dock-pile-${index}`} position={[x, -0.45, z]} raycast={NO_RAYCAST} castShadow>
          <cylinderGeometry args={[0.075, 0.09, 1.12, 7]} />
          <meshStandardMaterial map={dockTexture} color="#93714e" roughness={1} />
        </mesh>)}
      </group>
      <mesh name="merchant-gangplank" position={[1.98, 0.65, 0.45]} rotation={[0, 0, -0.065]} raycast={NO_RAYCAST} castShadow receiveShadow>
        <boxGeometry args={[1.85, 0.08, 0.54]} /><meshStandardMaterial map={dockTexture} color="#d6b382" roughness={1} />
      </mesh>

      </StaticGeometry>
      <mesh name="merchant-water-shadow" position={[3.45, OCEAN_Y + 0.02, 0.65]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.65, 1.7, 1]} raycast={NO_RAYCAST}>
        <circleGeometry args={[1, 32]} />
        <meshBasicMaterial color="#173c52" transparent opacity={0.25} depthWrite={false} />
      </mesh>

      <group ref={ship} name="merchant-ship" position={[3.45, OCEAN_Y + 0.14, 0.65]} userData={{ phase3: true, animation: 'ship-bob', interaction: 'merchant', hitTarget: 'ship-body' }} onClick={open} onPointerOver={() => { document.body.style.cursor = 'pointer'; }} onPointerOut={() => { document.body.style.cursor = ''; }}>
        <group rotation={[0, Math.PI / 2, 0]}><SailingShip3D onClick={open} /></group>
        <Billboard position={[0, 3.65, 0]}>
          <group name="merchant-badges" onClick={open}>
            <mesh name="merchant-coin-hit-target" raycast={undefined} onClick={open} userData={{ interaction: 'merchant', hitTarget: 'coin' }}>
              <circleGeometry args={[0.34, 24]} />
              <meshBasicMaterial color="#fff8e7" side={THREE.DoubleSide} />
            </mesh>
            <mesh name="merchant-coin-icon" position={[0, 0, 0.02]} onClick={open}>
              <planeGeometry args={[0.44, 0.44]} />
              <meshBasicMaterial map={icon} transparent alphaTest={0.1} toneMapped={false} />
            </mesh>
            {bonusTexture && <mesh ref={bonusBadge} name="merchant-bonus-hit-target" position={[0.66, 0, 0]} onClick={open} raycast={bonus.expiresAt > Date.now() ? undefined : NO_RAYCAST} visible={bonus.expiresAt > Date.now()} userData={{ interaction: 'merchant', hitTarget: 'multiplier', expiresAt: bonus.expiresAt }}>
              <planeGeometry args={[0.72, 0.27]} />
              <meshBasicMaterial map={bonusTexture} transparent toneMapped={false} side={THREE.DoubleSide} />
            </mesh>}
          </group>
        </Billboard>
      </group>
    </group>
    <PirateShip />
    </>
  );
}

/** Mounted once by MerchantShip. Does not render units or retain dead raiders. */
export function PirateShip() {
  const raid = useGameStore((state) => state.pirateRaid);
  const island = useGameStore((state) => raid.targetIslandId ? state.islands[raid.targetIslandId] : null);
  const vessel = useRef<Group>(null);
  const bob = useRef<Group>(null);
  const arrivalOrigin = useMemo<[number, number, number]>(() => {
    if (!island) return [0, OCEAN_Y + 0.14, 0];
    const current = useGameStore.getState().pirateRaid;
    const config = ISLAND_CONFIG[island.id];
    const progress = current.phase === 'raiding' ? 1 : THREE.MathUtils.clamp(current.shipProgress, 0, 1);
    return [config.center[0] - config.gridSize / 2 + island.gridSize * 0.65, OCEAN_Y + 0.14, config.center[2] - config.gridSize / 2 - 3.4 - (1 - progress) * 8];
  }, [island?.id, raid.warningEndsAt]);
  useFrame(({ clock }, delta) => {
    if (bob.current) {
      bob.current.position.y = Math.sin(clock.elapsedTime * 1.45 + 1.7) * 0.065;
      bob.current.rotation.z = Math.sin(clock.elapsedTime * 1.2) * 0.025;
      bob.current.userData.animationTime = clock.elapsedTime;
    }
    if (vessel.current && island) {
      const config = ISLAND_CONFIG[island.id];
      const progress = raid.phase === 'raiding' ? 1 : THREE.MathUtils.clamp(raid.shipProgress, 0, 1);
      const targetX = config.center[0] - config.gridSize / 2 + island.gridSize * 0.65;
      const targetZ = config.center[2] - config.gridSize / 2 - 3.4 - (1 - progress) * 8;
      vessel.current.position.x = THREE.MathUtils.damp(vessel.current.position.x, targetX, 2, delta);
      vessel.current.position.z = THREE.MathUtils.damp(vessel.current.position.z, targetZ, 2, delta);
    }
  });
  if (!island || !island.unlocked || (raid.phase !== 'warning' && raid.phase !== 'raiding')) return null;
  if (raid.phase === 'raiding' && !raid.pirates.some((pirate) => pirate.hp > 0)) return null;
  // Land from the north, away from the merchant's east-coast interaction lane.
  const open = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    useGameStore.getState().openPhase2Panel('pirates');
  };
  return <group key={island.id} ref={vessel} name="pirate-ship" position={arrivalOrigin} userData={{ phase3: true, raidPhase: raid.phase, targetIslandId: island.id, shipProgress: raid.shipProgress, livingPirates: raid.pirates.filter((pirate) => pirate.hp > 0).length }}>
    <group position={[0, -0.11, 0]}><ShipWake3D name="pirate-ship-wake" length={1.15} width={1.2} /></group>
    <group ref={bob} name="pirate-ship-bob" userData={{ animation: 'ship-bob' }} onClick={open} onPointerOver={() => { document.body.style.cursor = 'pointer'; }} onPointerOut={() => { document.body.style.cursor = ''; }}>
      <SailingShip3D pirate onClick={open} />
    </group>
  </group>;
}

export { PirateShip as PirateVessel };
