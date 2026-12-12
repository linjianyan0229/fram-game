import { memo, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, Vector3, Vector4 } from 'three';
import type { ShaderMaterial } from 'three';
import { ISLAND_CONFIG } from '../config/gameConfig';
import { RENDER_QUALITY } from '../config/renderQuality';
import { loadSurfaceTexture, SURFACE_TEXTURES } from '../engine/surfaceTextures';
import type { IslandId } from '../types/game';
import { useGameStore } from '../store/useGameStore';
import { islandRiseOffset, islandWorldCenter, NO_RAYCAST, OCEAN_Y } from './sceneUtils';
import { ISLAND_SHORE } from './IslandTerrain';

const ISLAND_IDS = Object.keys(ISLAND_CONFIG) as IslandId[];
const vertexShader = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vWaveNormal;
  void gerstner(vec2 direction, float wavelength, float amplitude, float speed,
      vec2 base, inout vec3 p, inout vec3 tangent, inout vec3 binormal) {
    float k = 6.2831853 / wavelength;
    float phase = k * dot(direction, base) - uTime * speed;
    float s = sin(phase), c = cos(phase), steepness = 0.38;
    p.xz += direction * (amplitude * steepness * c);
    p.y += amplitude * s;
    tangent += vec3(-direction.x * direction.x * amplitude * steepness * k * s,
      direction.x * amplitude * k * c, -direction.x * direction.y * amplitude * steepness * k * s);
    binormal += vec3(-direction.x * direction.y * amplitude * steepness * k * s,
      direction.y * amplitude * k * c, -direction.y * direction.y * amplitude * steepness * k * s);
  }
  void main() {
    vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
    vec2 base = p.xz;
    vec3 tangent = vec3(1.0, 0.0, 0.0), binormal = vec3(0.0, 0.0, 1.0);
    gerstner(normalize(vec2(1.0, 0.38)), 18.0, 0.032, 0.72, base, p, tangent, binormal);
    gerstner(normalize(vec2(-0.62, 1.0)), 10.0, 0.021, 1.02, base, p, tangent, binormal);
    gerstner(normalize(vec2(0.24, -1.0)), 6.6, 0.013, 1.31, base, p, tangent, binormal);
    vWorld = p;
    vWaveNormal = normalize(cross(binormal, tangent));
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uCaustics;
  uniform vec4 uIslands[4];
  uniform vec4 uRipples[6];
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uShallow;
  uniform vec3 uHorizon;
  varying vec3 vWorld;
  varying vec3 vWaveNormal;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float shoreDistance(vec2 p) {
    float shore = 180.0;
    for (int i = 0; i < 4; i++) {
      if (uIslands[i].w > 0.001) {
        vec2 q = abs(p - uIslands[i].xy) - vec2(uIslands[i].z - 0.72);
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.72;
        shore = min(shore, d + (1.0 - uIslands[i].w) * 5.0);
      }
    }
    return shore;
  }
  void main() {
    vec2 p = vWorld.xz;
    float shore = shoreDistance(p);
    float depth = max(shore, 0.0);
    vec3 color = mix(uShallow, uMid, smoothstep(0.0, 2.2, depth));
    color = mix(color, uDeep, smoothstep(2.2, 12.0, depth));
    float caustics = 0.0;
    float foam = 0.0;
    float glintMask = 1.0;
    // Deep water skips both caustics texture fetches and both foam noise layers.
    if (depth < 5.0) {
    float coast = 1.0 - smoothstep(0.0, 4.5, depth);
    vec2 uvA = p * 0.18 + vec2(uTime * 0.014, -uTime * 0.011);
    vec2 uvB = mat2(0.8, -0.6, 0.6, 0.8) * p * 0.235 + vec2(-uTime * 0.012, uTime * 0.008);
    vec3 ca = texture2D(uCaustics, uvA).rgb;
    vec3 cb = texture2D(uCaustics, uvB).rgb;
    caustics = pow(clamp((dot(ca, vec3(0.2126, 0.7152, 0.0722))
      + dot(cb, vec3(0.2126, 0.7152, 0.0722))) * 0.85, 0.0, 1.0), 2.0);
    color = mix(color, vec3(0.62, 0.76, 0.49), coast * 0.1);
    color += vec3(0.25, 0.45, 0.31) * caustics * coast * 0.27;
    float organic = noise(p * 0.64 + vec2(uTime * 0.06, -uTime * 0.04));
    float fine = noise(p * 2.3 - uTime * 0.11);
    float disturbedShore = shore + (organic - 0.5) * 0.52;
    float tideA = fract(uTime * 0.15);
    float tideB = fract(uTime * 0.15 + 0.5);
    float bandA = 0.12 + (1.0 - tideA) * 1.75;
    float bandB = 0.12 + (1.0 - tideB) * 1.75;
    float foamA = (1.0 - smoothstep(0.045, 0.17, abs(disturbedShore - bandA))) * sin(tideA * 3.14159265);
    float foamB = (1.0 - smoothstep(0.035, 0.13, abs(disturbedShore - bandB))) * sin(tideB * 3.14159265);
    foam = max(foamA, foamB * 0.76) * smoothstep(-0.12, 0.06, shore)
      * smoothstep(0.19, 0.64, fine + organic * 0.2);
    glintMask = smoothstep(0.45, 0.85, fine);
    }
    float ripple = 0.0;
    for (int i = 0; i < 6; i++) {
      if (uRipples[i].w > 0.0) {
        vec2 q = p - uRipples[i].xy;
        // Hull ripples form elongated rings; the four small pile ripples stay round.
        q.x *= i == 0 || i == 5 ? 0.62 : 1.0;
        if (dot(q, q) < 12.0) {
        float d = length(q);
        float phase = d * 9.0 - uTime * 2.0 + float(i) * 1.7;
        float band = pow(0.5 + 0.5 * sin(phase), 10.0);
        ripple += band * exp(-max(d - uRipples[i].z, 0.0) * 1.6)
          * smoothstep(uRipples[i].z * 0.5, uRipples[i].z, d) * uRipples[i].w;
        }
      }
    }
    vec3 normal = normalize(vWaveNormal + vec3(
      sin(p.x * 4.3 + p.y * 3.7 - uTime * 1.8) * 0.052, 0.0,
      cos(p.y * 4.7 - p.x * 2.9 + uTime * 1.5) * 0.047));
    vec3 viewDir = normalize(cameraPosition - vWorld);
    // Perspective view direction also works when the camera is almost overhead.
    vec3 lightDir = normalize(vec3(10.0, 18.0, 8.0));
    vec3 halfway = normalize(lightDir + viewDir);
    float spec = pow(max(dot(normal, halfway), 0.0), 180.0);
    float glint = spec * glintMask * (0.55 + caustics * 0.45);
    float fresnel = 0.025 + 0.35 * pow(1.0 - max(dot(normal, viewDir), 0.0), 4.0);
    color = mix(color, uHorizon, fresnel);
    color += vec3(1.0, 0.88, 0.62) * glint * 0.8;
    color = mix(color, vec3(0.85, 0.98, 0.92), clamp(foam * 0.76 + ripple * 0.36, 0.0, 0.85));
    float fog = smoothstep(48.0, 105.0, distance(cameraPosition, vWorld));
    color = mix(color, uHorizon, fog);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const Ocean = memo(function Ocean() {
  const qualityTier = useGameStore((state) => state.qualityTier);
  const segments = RENDER_QUALITY[qualityTier].oceanSegments;
  const material = useRef<ShaderMaterial>(null);
  const shipPoint = useMemo(() => new Vector3(), []);
  const uniforms = useMemo(() => ({
    uTime: { value: 0 },
    uCaustics: { value: loadSurfaceTexture(SURFACE_TEXTURES.caustics) },
    uIslands: { value: ISLAND_IDS.map(() => new Vector4()) },
    uRipples: { value: Array.from({ length: 6 }, () => new Vector4()) },
    uDeep: { value: new Color('#155b99') },
    uMid: { value: new Color('#2799d4') },
    uShallow: { value: new Color('#58e0d0') },
    uHorizon: { value: new Color('#c2e3e9') },
  }), []);
  useFrame(({ clock, scene }) => {
    if (!material.current) return;
    const live = material.current.uniforms;
    const time = clock.elapsedTime;
    live.uTime.value = time;
    const state = useGameStore.getState();
    const now = Date.now();
    ISLAND_IDS.forEach((id, index) => {
      const island = state.islands[id];
      const center = islandWorldCenter(id, island.gridSize);
      const rise = islandRiseOffset(island.unlockedAt, now);
      const emerged = island.unlocked ? Math.max(0, Math.min(1, (rise + 0.65) / 0.65)) : 0;
      live.uIslands.value[index].set(center[0], center[2], island.gridSize / 2 + ISLAND_SHORE.margin, emerged);
    });
    const main = ISLAND_CONFIG.island_meadow;
    const dockX = main.center[0] + state.islands.island_meadow.gridSize - main.gridSize / 2 + 1.15;
    const dockZ = main.center[2] + 1.2;
    live.uRipples.value[0].set(dockX + 3.45, dockZ + 0.65, 0.95, 0.8);
    for (let index = 0; index < 4; index++) {
      live.uRipples.value[index + 1].set(dockX + (index < 2 ? 0.8 : -0.8),
        dockZ + (index % 2 === 0 ? -0.8 : 0.8), 0.12, 0.42);
    }
    const raid = state.pirateRaid;
    const pirateRipple = live.uRipples.value[5];
    const raidActive = raid.phase === 'warning' || (raid.phase === 'raiding' && raid.pirates.some((pirate) => pirate.hp > 0));
    // Prefer the live ship transform when the building agent supplies a stable name.
    const ship = raidActive ? (scene.getObjectByName('pirate-ship') ?? scene.getObjectByName('pirate-ship-3d')) : undefined;
    if (raidActive && ship) {
      ship.getWorldPosition(shipPoint); pirateRipple.set(shipPoint.x, shipPoint.z, 1.25, 0.7);
    } else if (raidActive && raid.targetIslandId) {
      const target = state.islands[raid.targetIslandId];
      const config = ISLAND_CONFIG[target.id];
      const progress = raid.phase === 'raiding' ? 1 : Math.max(0, Math.min(1, raid.shipProgress));
      pirateRipple.set(config.center[0] - config.gridSize / 2 + target.gridSize * 0.65,
        config.center[2] - config.gridSize / 2 - 3.4 - (1 - progress) * 8, 1.25, 0.65);
    } else pirateRipple.w = 0;
  });
  return <mesh name="ocean-surface" rotation={[-Math.PI / 2, 0, 0]} position={[0, OCEAN_Y, 0]}
    raycast={NO_RAYCAST} frustumCulled={false}
    userData={{ role: 'ocean', milestone: '3B', waveGroups: 3, shoreSdf: 'rounded-box', foamLayers: 2,
      texture: SURFACE_TEXTURES.caustics, rippleSources: 6, cloudShadows: false, subdivisions: segments, qualityTier }}>
    <planeGeometry name={'ocean-grid-' + segments} args={[220, 220, segments, segments]} />
    <shaderMaterial ref={material} name="ocean-gerstner-material" uniforms={uniforms}
      vertexShader={vertexShader} fragmentShader={fragmentShader} />
  </mesh>;
});
