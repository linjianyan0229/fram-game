import { memo, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { ACESFilmicToneMapping, MOUSE, SRGBColorSpace, TOUCH, PerspectiveCamera, Vector3 } from 'three';
import { ISLAND_CONFIG } from '../config/gameConfig';
import { useGameStore } from '../store/useGameStore';
import { InterIslandBridge } from './InterIslandBridge';
import { IslandMesh } from './IslandMesh';
import { MerchantShip } from './MerchantShip';
import { Ocean } from './Ocean';
import { RaidEffects } from './RaidEffects';
import { SkyAtmosphere } from './SkyAtmosphere';
import { VfxOverlay3D } from './VfxOverlay3D';
import { RENDER_QUALITY } from '../config/renderQuality';
import type { IslandId } from '../types/game';
import { PerformanceMonitor } from './PerformanceMonitor';

const ISLAND_IDS = Object.keys(ISLAND_CONFIG) as IslandId[];
const IslandSlot = memo(function IslandSlot({ id }: { id: IslandId }) {
  const island = useGameStore(state => state.islands[id]);
  const active = useGameStore(state => state.activeIslandId === id);
  return <IslandMesh island={island} active={active} />;
});

function SceneCameraController({ controls }: { controls: RefObject<OrbitControlsImpl | null> }) {
  const { camera, size } = useThree();
  const focus = useGameStore((state) => state.cameraFocusTarget);
  const desired = useRef(new Vector3(...focus));
  const previous = useRef(new Vector3(...focus));
  const transitioning = useRef(true);
  useEffect(() => { desired.current.set(...focus); transitioning.current = true; }, [focus]);
  useEffect(() => {
    if (camera instanceof PerspectiveCamera) {
      camera.fov = size.width < 700 ? 55 : 38;
      camera.updateProjectionMatrix();
    }
  }, [camera, size.width]);
  useFrame((_, delta) => {
    const control = controls.current;
    if (!control || !transitioning.current) return;
    const amount = 1 - Math.exp(-Math.min(delta, 0.1) * 3.2);
    previous.current.copy(control.target);
    control.target.lerp(desired.current, amount);
    camera.position.add(control.target.clone().sub(previous.current));
    control.update();
    if (control.target.distanceToSquared(desired.current) < 0.00001) transitioning.current = false;
  });
  return null;
}

function RenderSettings() {
  const tier = useGameStore(state => state.qualityTier);
  const gl = useThree(state => state.gl), scene = useThree(state => state.scene);
  useEffect(() => {
    const quality = RENDER_QUALITY[tier];
    gl.shadowMap.type = quality.shadowMapType; gl.shadowMap.needsUpdate = true;
    scene.traverse(node => {
      const material = (node as import('three').Mesh).material;
      if (material) for (const entry of Array.isArray(material) ? material : [material]) entry.needsUpdate = true;
    });
    scene.userData.renderPipeline = { antialias: gl.getContext().getContextAttributes()?.antialias,
      dprRange: quality.dpr, toneMapping: 'ACESFilmicToneMapping', shadows: quality.shadowMapType, qualityTier: tier };
  }, [gl, scene, tier]);
  return null;
}

function SceneContents() {
  const controls = useRef<OrbitControlsImpl>(null);
  const mode = useGameStore((state) => state.toolMode);
  const selectedBuildItem = useGameStore((state) => state.selectedBuildItem);

  useEffect(() => {
    const control = controls.current;
    if (!control) return;
    control.mouseButtons.LEFT = mode === 'build' && selectedBuildItem === 'fence' ? MOUSE.PAN : MOUSE.ROTATE;
    control.mouseButtons.RIGHT = mode === 'build' ? MOUSE.ROTATE : MOUSE.PAN;
    control.touches.ONE = mode === 'build' && selectedBuildItem === 'fence' ? TOUCH.PAN : TOUCH.ROTATE;
  }, [mode, selectedBuildItem]);

  return (
    <>
      <RenderSettings />
      <SkyAtmosphere />
      <Ocean />
      {ISLAND_IDS.map(id => <IslandSlot key={id} id={id} />)}
      <InterIslandBridge />
      <MerchantShip />
      <VfxOverlay3D />
      <RaidEffects />
      <PerformanceMonitor />
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08}
        minDistance={9} maxDistance={42} minPolarAngle={0.18} maxPolarAngle={Math.PI / 2.08}
        rotateSpeed={0.58} zoomSpeed={0.75} enablePan={!(mode === 'build' && selectedBuildItem === 'fence')} target={ISLAND_CONFIG.island_meadow.center} />
      <SceneCameraController controls={controls} />
    </>
  );
}

export function WorldCanvas() {
  const tier = useGameStore(state => state.qualityTier);
  const quality = RENDER_QUALITY[tier];
  return (
    <Canvas key={quality.antialias ? 'antialiased' : 'unaliased'} shadows={{ type: quality.shadowMapType }} dpr={quality.dpr}
      gl={{ antialias: quality.antialias, powerPreference: 'high-performance', toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
      onCreated={({ gl, scene }) => {
        gl.toneMapping = ACESFilmicToneMapping;
        gl.outputColorSpace = SRGBColorSpace;
        gl.shadowMap.type = quality.shadowMapType;
        scene.name = 'create-world-scene';
        scene.userData.renderPipeline = {
          antialias: gl.getContext().getContextAttributes()?.antialias, dprRange: quality.dpr,
          toneMapping: 'ACESFilmicToneMapping', shadows: quality.shadowMapType, qualityTier: tier,
        };
      }}
      camera={{ position: [13, 15, 19], fov: 38, near: 0.1, far: 240 }}
      style={{ position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%' }}>
      <SceneContents />
    </Canvas>
  );
}
