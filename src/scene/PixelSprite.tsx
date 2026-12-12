import { contactShadows } from './contactShadows';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { Billboard } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { DoubleSide, type Group } from 'three';
import { loadPixelTexture } from '../engine/textureLoader';
import { NO_RAYCAST } from './sceneUtils';

export interface PixelSpriteProps {
  path: string;
  size: number;
  padding?: number;
  canvasSize?: number;
  facing?: 1 | -1;
  opacity?: number;
  tint?: string;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}

/** Origin is the bottom opaque pixel, so locked vertical billboards remain grounded. */
export function PixelSprite({ path, size, padding = 0, canvasSize = 256, facing = 1, opacity = 1, tint = '#ffffff', onClick }: PixelSpriteProps) {
  const texture = useMemo(() => loadPixelTexture(path), [path]);
  return (
    <Billboard follow lockX lockZ>
      <mesh position={[0, size * (0.5 - padding / canvasSize), 0]} scale={[size * facing, size, 1]}
        onClick={onClick} raycast={onClick ? undefined : NO_RAYCAST}>
        <planeGeometry />
        <meshBasicMaterial map={texture} color={tint} transparent opacity={opacity} alphaTest={0.5}
          side={DoubleSide} forceSinglePass depthWrite={opacity === 1} toneMapped={false} />
      </mesh>
    </Billboard>
  );
}

export function ContactShadow({ radius = 0.42, opacity = 0.28 }: { radius?: number; opacity?: number }) {
  const anchor = useRef<Group>(null);
  useLayoutEffect(() => {
    const node = anchor.current;
    if (!node) return;
    contactShadows.set(node, { radius, opacity });
    return () => { contactShadows.delete(node); };
  }, [radius, opacity]);
  return <group ref={anchor} name="contact-shadow-anchor" />;
}
