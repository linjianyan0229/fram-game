import { useEffect, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import type { BufferGeometry } from 'three';
import { loadVoxelGeometry } from '../engine/voxelLoader';
import type { SpriteGeometryMode } from '../engine/spriteTo3D';
import { useGameStore } from '../store/useGameStore';
import { PixelSprite } from './PixelSprite';

export interface VoxelSpriteProps {
  path: string;
  size: number;
  padding?: number;
  canvasSize?: number;
  sampleSize?: number;
  mode?: SpriteGeometryMode;
  facing?: 1 | -1;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}

export function VoxelSprite({ path, size, padding = 0, canvasSize = 256, sampleSize = 40, mode = 'sculpt-rounded', facing = 1, onClick }: VoxelSpriteProps) {
  const renderMode = useGameStore((state) => state.renderMode);
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadVoxelGeometry(path, { mode, sampleSize }).then((loaded) => {
      if (alive) setGeometry(loaded);
    }).catch(() => {
      if (alive) setFailed(true);
    });
    return () => { alive = false; };
  }, [path, mode, sampleSize]);

  if (renderMode === 'billboard2d' || !geometry || failed) {
    return <PixelSprite path={path} size={size} padding={padding} canvasSize={canvasSize} facing={facing} onClick={onClick} />;
  }

  const scale = size / sampleSize * facing;
  return <mesh dispose={null} geometry={geometry} scale={[scale, size / sampleSize, size / sampleSize]} castShadow receiveShadow onClick={onClick}>
    <meshStandardMaterial vertexColors roughness={0.88} metalness={0} />
  </mesh>;
}
