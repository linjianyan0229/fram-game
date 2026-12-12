import { contactShadows } from './contactShadows';
import { FOOT_DUST } from './footDust';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Billboard } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { CanvasTexture, Color, DoubleSide, Group, Object3D, NearestFilter, SRGBColorSpace, InstancedBufferAttribute, Matrix4, type InstancedMesh } from 'three';
import type { SceneVfxEvent } from './sceneUtils';
import { subscribeSceneVfx, NO_RAYCAST } from './sceneUtils';

interface LiveEffect extends SceneVfxEvent { id: number; startedAt: number }

function FloatingLabel({ text, color }: { text: string; color: string }) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas'); canvas.width = 192; canvas.height = 64;
    const context = canvas.getContext('2d');
    if (context) {
      context.font = 'bold 34px monospace'; context.textAlign = 'center'; context.textBaseline = 'middle';
      context.strokeStyle = '#573a22'; context.lineWidth = 7; context.strokeText(text, 96, 32);
      context.fillStyle = color; context.fillText(text, 96, 32);
    }
    const result = new CanvasTexture(canvas); result.colorSpace = SRGBColorSpace; result.magFilter = NearestFilter; result.minFilter = NearestFilter; result.generateMipmaps = false;
    return result;
  }, [color, text]);
  useEffect(() => () => texture.dispose(), [texture]);
  return <Billboard><mesh raycast={NO_RAYCAST}><planeGeometry args={[1.65, 0.55]} /><meshBasicMaterial map={texture} transparent alphaTest={0.05} depthWrite={false} toneMapped={false} /></mesh></Billboard>;
}

function Effect({ effect, remove }: { effect: LiveEffect; remove: (id: number) => void }) {
  const group = useRef<Group>(null);
  useFrame(() => {
    if (!group.current) return;
    const t = (performance.now() - effect.startedAt) / 1000;
    const duration = effect.kind === 'rise' ? 1.35 : 0.9;
    const progress = t / duration;
    if (progress >= 1) { remove(effect.id); return; }
    group.current.position.y = effect.position[1] + progress * (effect.kind === 'rise' ? 2.3 : 0.8);
    group.current.scale.setScalar(Math.sin(Math.min(1, progress * 1.5) * Math.PI / 2) * (1 - Math.max(0, progress - 0.7) / 0.3 * 0.3));
    group.current.rotation.y += 0.035;
  });
  const dust = effect.kind === 'dust';
  const label = effect.kind === 'sparkle' ? '+1 收获' : effect.kind === 'coin' ? '+金币' : effect.kind === 'rise' ? '新岛升起' : '';
  return (
    <group ref={group} position={effect.position}>
      {dust ? Array.from({ length: 5 }, (_, i) => <mesh key={i} position={[(i - 2) * 0.13, Math.abs(i - 2) * 0.04, 0]} scale={0.08 + (i % 2) * 0.04} raycast={NO_RAYCAST}>
        <boxGeometry /><meshBasicMaterial color="#c9945b" transparent opacity={0.8} depthWrite={false} />
      </mesh>) : <><Billboard>{Array.from({ length: effect.kind === 'rise' ? 14 : 7 }, (_, i) => {
        const angle = i / (effect.kind === 'rise' ? 14 : 7) * Math.PI * 2; const radius = effect.kind === 'rise' ? 1.2 : 0.45;
        return <mesh key={i} position={[Math.cos(angle) * radius, (i % 3) * 0.12, Math.sin(angle) * radius]} rotation={[0, 0, Math.PI / 4]} scale={0.11} raycast={NO_RAYCAST}>
          <octahedronGeometry args={[1, 0]} /><meshBasicMaterial color={effect.kind === 'rise' ? '#75e2e7' : '#ffe16a'} toneMapped={false} />
        </mesh>;
      })}</Billboard><FloatingLabel text={label} color={effect.kind === 'rise' ? '#67dce4' : '#ffe16a'} /></>}
    </group>
  );
}

function ContactShadowPool() {
  const mesh = useRef<InstancedMesh>(null);
  const data = useMemo(() => ({ matrix: new Matrix4(), local: new Object3D(), opacity: new InstancedBufferAttribute(new Float32Array(256), 1) }), []);
  useFrame(() => {
    if (!mesh.current) return;
    let count = 0;
    for (const [anchor, shadow] of contactShadows) {
      if (count >= 256) break;
      let visible = true;
      for (let parent = anchor.parent; parent; parent = parent.parent) if (!parent.visible) { visible = false; break; }
      if (!visible) continue;
      anchor.updateWorldMatrix(true, false);
      data.local.position.set(0, .015, 0); data.local.rotation.set(-Math.PI / 2, 0, 0);
      data.local.scale.set(shadow.radius, shadow.radius * .6, 1); data.local.updateMatrix();
      data.matrix.multiplyMatrices(anchor.matrixWorld, data.local.matrix);
      mesh.current.setMatrixAt(count, data.matrix); data.opacity.setX(count++, shadow.opacity);
    }
    mesh.current.count = count; mesh.current.instanceMatrix.needsUpdate = true; data.opacity.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} name="global-contact-shadows" args={[undefined, undefined, 256]} frustumCulled={false} raycast={NO_RAYCAST}>
    <circleGeometry args={[1, 24]}><primitive attach="attributes-contactOpacity" object={data.opacity} /></circleGeometry>
    <meshBasicMaterial color="#1e3a1e" transparent depthWrite={false} onBeforeCompile={shader => {
      shader.vertexShader = 'attribute float contactOpacity; varying float vContactOpacity;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvContactOpacity = contactOpacity;');
      shader.fragmentShader = 'varying float vContactOpacity;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vContactOpacity;');
    }} customProgramCacheKey={() => 'contact-shadow-pool-v1'} />
  </instancedMesh>;
}

function FootDustPool() {
  const mesh = useRef<InstancedMesh>(null);
  const data = useMemo(() => ({ dummy: new Object3D(), color: new Color() }), []);
  useFrame(() => {
    if (!mesh.current) return;
    const now = performance.now(); let count = 0;
    for (const particle of FOOT_DUST) {
      const t = (now - particle.startedAt) / 380;
      if (t < 0 || t >= 1) continue;
      data.dummy.position.copy(particle.position);
      data.dummy.position.x += particle.dx * t; data.dummy.position.z += particle.dz * t;
      data.dummy.position.y += .018 + Math.sin(t * Math.PI) * .07;
      data.dummy.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
      data.dummy.scale.setScalar(particle.size * (1 - t)); data.dummy.updateMatrix();
      mesh.current.setMatrixAt(count, data.dummy.matrix);
      mesh.current.setColorAt(count++, data.color.set(particle.color));
    }
    mesh.current.count = count;
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} name="global-foot-dust" args={[undefined, undefined, 48]} frustumCulled={false} raycast={NO_RAYCAST}>
    <planeGeometry /><meshBasicMaterial transparent opacity={.24} depthWrite={false} side={DoubleSide} forceSinglePass toneMapped={false} />
  </instancedMesh>;
}

export function VfxOverlay3D() {
  const [effects, setEffects] = useState<LiveEffect[]>([]);
  const sequence = useRef(0);
  useEffect(() => {
    const unsubscribe = subscribeSceneVfx((event) => {
      const effect: LiveEffect = { ...event, id: ++sequence.current, startedAt: performance.now() };
      setEffects((current) => [...current, effect]);
    });
    return () => { unsubscribe(); };
  }, []);
  const remove = (id: number) => setEffects((current) => current.filter((effect) => effect.id !== id));
  return <group><FootDustPool /><ContactShadowPool />{effects.map((effect) => <Effect key={effect.id} effect={effect} remove={remove} />)}</group>;
}
