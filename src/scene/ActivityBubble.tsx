import { useMemo, useRef } from 'react';
import { Billboard } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { CanvasTexture, NearestFilter, SRGBColorSpace, type Group } from 'three';
import { useGameStore } from '../store/useGameStore';
import { NO_RAYCAST } from './sceneUtils';

const textures = new Map<string, CanvasTexture>();
function labelTexture(text: string) {
  const cached = textures.get(text);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 192; canvas.height = 72;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff5dc'; context.strokeStyle = '#a07844'; context.lineWidth = 5;
  context.beginPath(); context.roundRect(3, 3, 186, 60, 16); context.fill(); context.stroke();
  context.fillStyle = '#4d6739'; context.font = 'bold 30px "Microsoft YaHei", sans-serif';
  context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(text, 96, 34);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace; texture.magFilter = NearestFilter; texture.minFilter = NearestFilter;
  texture.generateMipmaps = false; textures.set(text, texture); return texture;
}

/** Small canvas labels stay inside WebGL, below all HTML dialogs. */
export function ActivityBubble({ text, height, until }: { text: string; height: number; until?: number }) {
  const group = useRef<Group>(null);
  const texture = useMemo(() => labelTexture(text), [text]);
  useFrame(({ clock }) => {
    if (!group.current) return;
    const state = useGameStore.getState();
    const at = Date.now() + (state.playMode === 'online' ? state.serverClockOffsetMs : 0);
    group.current.visible = until === undefined || until > at;
    group.current.position.y = height + Math.sin(clock.elapsedTime * 3) * 0.045;
  });
  return <group ref={group} position={[0, height, 0]}><Billboard><mesh raycast={NO_RAYCAST}>
    <planeGeometry args={[1.05, 0.4]} /><meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
  </mesh></Billboard></group>;
}
