import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Object3D } from 'three';
import type { InstancedMesh, MeshStandardMaterial } from 'three';
import { ISLAND_CONFIG } from '../config/gameConfig';
import { RENDER_QUALITY } from '../config/renderQuality';
import { ASSETS } from '../config/assets';
import { loadPixelTexture } from '../engine/textureLoader';
import { loadSurfaceTexture, SURFACE_TEXTURES } from '../engine/surfaceTextures';
import type { IslandState } from '../types/game';
import { useGameStore } from '../store/useGameStore';
import { gridToLocal, islandRenderOffset, ISLAND_SURFACE_Y, NO_RAYCAST, OCEAN_Y } from './sceneUtils';

export interface IslandTerrainProps { island: IslandState }
// Shared by the water SDF and the terrain's waterline ring.
export const ISLAND_SHORE = { margin: 0.5, radius: 0.72 } as const;
type Ring = { half: number; y: number; radius: number; irregularity?: number };

function roundedRing({ half, y, radius, irregularity = 0 }: Ring) {
  const points: Array<[number, number, number]> = [];
  for (let corner = 0; corner < 4; corner++) {
    const angle = corner * Math.PI / 2;
    const cx = (corner === 0 || corner === 3 ? 1 : -1) * (half - radius);
    const cz = (corner < 2 ? 1 : -1) * (half - radius);
    for (let step = 0; step <= 8; step++) {
      const a = angle + step / 8 * Math.PI / 2;
      const ripple = irregularity * (Math.sin(a * 7 + corner) + Math.cos(a * 11) * 0.35);
      points.push([cx + Math.cos(a) * (radius + ripple), y, cz + Math.sin(a) * (radius + ripple)]);
    }
  }
  return points;
}

function terrainGeometry(rings: Ring[], cap = false) {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const contours = rings.map(roundedRing);
  const count = contours[0].length;
  for (const contour of contours) {
    let distance = 0;
    for (let i = 0; i <= count; i++) {
      const p = contour[i % count];
      if (i > 0) {
        const prev = contour[(i - 1) % count];
        distance += Math.hypot(p[0] - prev[0], p[2] - prev[2]);
      }
      positions.push(...p);
      uvs.push(distance / 2.6, p[1] * 1.5);
    }
  }
  for (let band = 0; band < rings.length - 1; band++) {
    for (let i = 0; i < count; i++) {
      const bottom = band * (count + 1) + i, top = bottom + count + 1;
      indices.push(bottom, top, bottom + 1, bottom + 1, top, top + 1);
    }
  }
  if (cap) {
    const contour = contours[contours.length - 1];
    const center = positions.length / 3;
    positions.push(0, rings[rings.length - 1].y, 0); uvs.push(0, 0);
    for (const p of contour) { positions.push(...p); uvs.push(p[0] / 2, -p[2] / 2); }
    for (let i = 0; i < count; i++) indices.push(center, center + 1 + (i + 1) % count, center + 1 + i);
  }
  const geometry = new BufferGeometry();
  geometry.userData = { role: 'terrain-ring', contourPoints: count, rings: rings.length, outwardWinding: true, cap };
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  geometry.name = 'rounded-beveled-terrain';
  return geometry;
}

/** Mount inside IslandMesh's positioned/rising group; keep its interactive grass plane. */
export const IslandTerrain = memo(function IslandTerrain({ island }: IslandTerrainProps) {
  const theme = ISLAND_CONFIG[island.id].theme;
  const [x, z] = islandRenderOffset(island.gridSize, ISLAND_CONFIG[island.id].gridSize);
  const sand = useMemo(() => loadSurfaceTexture(SURFACE_TEXTURES.sand), []);
  const cliff = useMemo(() => loadSurfaceTexture(SURFACE_TEXTURES.cliff), []);
  const grass = useMemo(() => loadPixelTexture(theme === 'snow' ? ASSETS.textures.snow : ASSETS.textures.grass, [1, 1]), [theme]);
  const half = island.gridSize / 2;
  // The owning effect releases all three geometries on tier changes and unmount.
  const geometry = useMemo(() => ({
    cliff: terrainGeometry([
      { half: half + 0.14, y: -0.95, radius: 0.9, irregularity: 0.035 },
      { half: half + 0.53, y: -0.53, radius: 0.85, irregularity: 0.025 },
      { half: half + ISLAND_SHORE.margin, y: OCEAN_Y, radius: ISLAND_SHORE.radius },
      { half: half + 0.4, y: 0.04, radius: 0.65 },
    ]),
    sand: terrainGeometry([
      { half: half + 0.4, y: 0.04, radius: 0.65 },
      { half: half + 0.31, y: 0.19, radius: 0.5, irregularity: 0.012 },
      { half: half + 0.17, y: 0.43, radius: 0.28 },
      { half: half + 0.06, y: 0.59, radius: 0.12 },
    ]),
    turf: terrainGeometry([
      { half: half + 0.06, y: 0.59, radius: 0.12 },
      { half: half + 0.015, y: ISLAND_SURFACE_Y - 0.006, radius: 0.025 },
    ], true),
  }), [half]);
  useLayoutEffect(() => () => { Object.values(geometry).forEach((g) => g.dispose()); }, [geometry]);
  return <group name={'island-terrain-' + island.id} position={[x, 0, z]}
    userData={{ role: 'island-terrain', islandId: island.id, localToIsland: true, rounded: true, shoreHalfSize: half + ISLAND_SHORE.margin }}>
    <mesh name={'island-cliff-' + island.id} geometry={geometry.cliff} castShadow receiveShadow raycast={NO_RAYCAST}>
      <meshStandardMaterial name="coastal-cliff-material" map={cliff} color={theme === 'snow' ? '#b4c6c9' : '#c5ad94'} roughness={0.96} />
    </mesh>
    <mesh name={'island-sand-' + island.id} geometry={geometry.sand} castShadow receiveShadow raycast={NO_RAYCAST}>
      <meshStandardMaterial name="coastal-sand-material" map={sand} color={theme === 'snow' ? '#e6ebe5' : '#fff2d2'} roughness={0.94} />
    </mesh>
    <mesh name={'island-turf-' + island.id} geometry={geometry.turf} castShadow receiveShadow raycast={NO_RAYCAST}>
      <meshStandardMaterial name="coastal-turf-material" map={grass} color={theme === 'snow' ? '#c2d4d8' : '#71a658'} roughness={1} />
    </mesh>
  </group>;
}, (previous, next) => previous.island.id === next.island.id && previous.island.gridSize === next.island.gridSize);

function grassGeometry(flowers = false) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const addTriangle = (points: number[], color: [number, number, number]) => {
    const start = positions.length / 3;
    positions.push(...points); colors.push(...color, ...color, ...color); indices.push(start, start + 1, start + 2);
  };
  for (let blade = 0; blade < 3; blade++) {
    const a = blade * Math.PI / 3, dx = Math.cos(a), dz = Math.sin(a);
    const height = flowers ? 0.19 : 0.17 + blade * 0.025;
    addTriangle([-dx * 0.035, 0, -dz * 0.035, dx * 0.035, 0, dz * 0.035, dx * 0.04, height, dz * 0.04], [0.48, 0.73, 0.25]);
  }
  if (flowers) {
    for (let petal = 0; petal < 5; petal++) {
      const a = petal / 5 * Math.PI * 2;
      addTriangle([0, 0.205, 0, Math.cos(a - 0.38) * 0.065, 0.19, Math.sin(a - 0.38) * 0.065,
        Math.cos(a + 0.38) * 0.065, 0.19, Math.sin(a + 0.38) * 0.065], [1, 0.96, 0.88]);
    }
    addTriangle([-0.016, 0.209, -0.012, 0.017, 0.209, -0.012, 0, 0.209, 0.02], [1, 0.65, 0.08]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  geometry.name = flowers ? 'wildflower-petals' : 'three-blade-grass-clump';
  return geometry;
}

function hash(value: number) { const n = Math.sin(value * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); }

/** Two instanced draws, no raycasts or shadow-map draws; all positions are island-local. */
export const MeadowDetails = memo(function MeadowDetails({ island }: IslandTerrainProps) {
  const qualityTier = useGameStore((state) => state.qualityTier);
  const maxClumps = RENDER_QUALITY[qualityTier].grassClumps;
  const grass = useRef<InstancedMesh>(null), flowers = useRef<InstancedMesh>(null);
  const wind = useMemo(() => ({ value: 0 }), []);
  const geometry = useMemo(() => ({ grass: grassGeometry(), flowers: grassGeometry(true) }), []);
  useLayoutEffect(() => () => { geometry.grass.dispose(); geometry.flowers.dispose(); }, [geometry]);
  const placements = useMemo(() => {
    const occupied = [...Object.keys(island.structures), ...Object.keys(island.orchardPlots)].map((key) => {
      const [x, z] = key.split(',').map(Number); return [x + 0.5, z + 0.5];
    });
    const seed = Object.keys(ISLAND_CONFIG).indexOf(island.id) * 97;
    const spots: Array<{ x: number; z: number; yaw: number; scale: number; flower: boolean; color: string }> = [];
    for (let z = 0; z < island.gridSize; z++) for (let x = 0; x < island.gridSize; x++) {
      const key = x + z * 37 + seed, px = x + 0.2 + hash(key + 1) * 0.6, pz = z + 0.2 + hash(key + 9) * 0.6;
      if (occupied.some(([ox, oz]) => Math.hypot(px - ox, pz - oz) < 0.9)
        || (pz < 1.2 && Math.abs(px - 3.5) < 1.5)
        || island.memorials.some((m) => Math.hypot(m.x - px, m.z - pz) < 0.55)) continue;
      const local = gridToLocal(px, pz, island.gridSize, island.id);
      spots.push({ x: local[0], z: local[2], yaw: hash(key + 13) * Math.PI * 2, scale: 0.65 + hash(key + 17) * 0.65,
        flower: hash(key + 23) > (island.id === 'island_flower' ? 0.57 : 0.82),
        color: ['#ffffff', '#ffe3aa', '#ffc5d0', '#d7d6ff'][Math.floor(hash(key + 29) * 4)] });
    }
    // Stable cell hashing keeps patches in place when an island expands.
    return spots.sort((a, b) => hash(a.x * 7 + a.z * 31) - hash(b.x * 7 + b.z * 31)).slice(0, maxClumps);
  }, [island.id, island.gridSize, island.structures, island.orchardPlots, island.memorials, maxClumps]);
  useLayoutEffect(() => {
    const dummy = new Object3D(), color = new Color();
    for (const [mesh, flower] of [[grass.current, false], [flowers.current, true]] as const) {
      if (!mesh) continue;
      let count = 0;
      for (const spot of placements) {
        if (flower && !spot.flower) continue;
        dummy.position.set(spot.x, ISLAND_SURFACE_Y + 0.008, spot.z);
        dummy.rotation.set(0, spot.yaw, 0); dummy.scale.setScalar(spot.scale); dummy.updateMatrix();
        mesh.setMatrixAt(count, dummy.matrix);
        mesh.setColorAt(count, color.set(flower ? spot.color : '#d5efb3')); count++;
      }
      mesh.count = count; mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }, [placements]);
  const bend = useMemo<MeshStandardMaterial['onBeforeCompile']>(() => (shader) => {
    shader.uniforms.uMeadowTime = wind;
    shader.vertexShader = 'uniform float uMeadowTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\n' +
      'float phase = uMeadowTime * 1.65 + instanceMatrix[3].x * 0.71 + instanceMatrix[3].z * 0.49;\n' +
      'float tip = position.y * position.y;\n' +
      'transformed.x += sin(phase) * tip * 0.7; transformed.z += cos(phase * 0.83) * tip * 0.42;\n#endif');
  }, [wind]);
  useFrame(({ clock }) => { wind.value = clock.elapsedTime; });
  if (ISLAND_CONFIG[island.id].theme === 'snow') return null;
  return <group name={'meadow-details-' + island.id} userData={{ role: 'meadow-details', islandId: island.id, maxClumps, qualityTier, wind: 'vertex-shader' }}>
    <instancedMesh name={'meadow-grass-' + island.id} ref={grass} args={[geometry.grass, undefined, maxClumps]} receiveShadow raycast={NO_RAYCAST}>
      <meshStandardMaterial name="wind-grass-material" side={DoubleSide} vertexColors roughness={1} onBeforeCompile={bend} customProgramCacheKey={() => 'meadow-wind-v3'} />
    </instancedMesh>
    <instancedMesh name={'meadow-flowers-' + island.id} ref={flowers} args={[geometry.flowers, undefined, maxClumps]} receiveShadow raycast={NO_RAYCAST}>
      <meshStandardMaterial name="wind-flower-material" side={DoubleSide} vertexColors roughness={0.9} onBeforeCompile={bend} customProgramCacheKey={() => 'meadow-wind-v3'} />
    </instancedMesh>
  </group>;
}, (previous, next) => {
  const a = previous.island, b = next.island;
  return a.id === b.id && a.gridSize === b.gridSize
    && sameOccupiedCells(a.structures, b.structures) && sameOccupiedCells(a.orchardPlots, b.orchardPlots)
    && (a.memorials === b.memorials || a.memorials.length === b.memorials.length
      && a.memorials.every((memorial, index) => memorial.x === b.memorials[index].x && memorial.z === b.memorials[index].z));
});

// Growth, durability and harvest counters do not change which cells block grass.
function sameOccupiedCells(a: object, b: object) {
  if (a === b) return true;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key));
}
