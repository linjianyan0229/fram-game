import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { ASSETS, SPRITE_META } from '../config/assets';
import type { BuildableType, StructureState } from '../types/game';
import { ContactShadow } from './PixelSprite';
import { VoxelSprite } from './VoxelSprite';
import { NO_RAYCAST, popScale } from './sceneUtils';
import { Building3D } from './Buildings3D';
import { Tree3D } from './Trees3D';

type PropAsset = { path: string; size: number; canvasSize: number; padding: number };
function asset(path: string, meta: { scale: number; size: number; padding: number }): PropAsset {
  return { path, size: meta.scale, canvasSize: meta.size, padding: meta.padding };
}
export const BUILD_SPRITES: Record<BuildableType, PropAsset> = {
  fence: asset(ASSETS.props.fence, SPRITE_META.fence),
  fence_gate: asset(ASSETS.icons.fence_gate, SPRITE_META.fence),
  deco_golden_gate: { path: ASSETS.props.golden_gate, size: 1.35, padding: 8, canvasSize: 256 },
  deco_lighthouse_mini: { path: ASSETS.props.lighthouse_mini, size: 2.3, padding: 10, canvasSize: 384 },
  hay_trough: asset(ASSETS.props.trough, SPRITE_META.trough),
  barn_shed: asset(ASSETS.props.barn, SPRITE_META.barn),
  tree_oak: asset(ASSETS.props.oak, SPRITE_META.oak),
  tree_palm: asset(ASSETS.props.palm, SPRITE_META.palm),
  bush_flower: asset(ASSETS.props.flower, SPRITE_META.flower),
  rock_mossy: asset(ASSETS.props.rock, SPRITE_META.rock),
  smithy: asset(ASSETS.props.smithy, SPRITE_META.smithy),
  watchtower: asset(ASSETS.pirates.watchtower, SPRITE_META.pirate),
  ruin_damaged: { path: ASSETS.pirates.ruin, size: 1.6, canvasSize: 256, padding: 8 },
  tree_stump_damaged: { path: ASSETS.pirates.stump, size: 1.4, canvasSize: 256, padding: 8 },
};

type PropProps = {
  type: Exclude<BuildableType, 'fence' | 'fence_gate' | 'deco_golden_gate'>;
  position: [number, number, number];
  placedAt: number;
  level?: StructureState['level'];
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
};

export const PropBillboard = memo(function PropBillboard({ type, position, placedAt, level, onClick }: PropProps) {
  const sprite = BUILD_SPRITES[type];
  const group = useRef<Group>(null);
  useFrame(() => { if (group.current) group.current.scale.setScalar(popScale(placedAt)); });
  return (
    <group ref={group} position={position} name={`prop-${type}`} userData={{ propType: type, placedAt, phase3: true }}>
      {type === 'barn_shed' || type === 'smithy' || type === 'watchtower' || type === 'hay_trough' || type === 'deco_lighthouse_mini' ? <>
        <ContactShadow radius={type === 'deco_lighthouse_mini' ? .49 : sprite.size * 0.36} />
        <Building3D type={type} level={level} onClick={onClick} />
      </> : type === 'tree_oak' || type === 'tree_palm' || type === 'bush_flower' ?
        <Tree3D type={type} onClick={onClick} windPhase={position[0] * 0.73 + position[2] * 0.41} /> : <>
          <ContactShadow radius={sprite.size * 0.4} />
          <VoxelSprite path={sprite.path} size={sprite.size} padding={sprite.padding} canvasSize={sprite.canvasSize} onClick={onClick} />
        </>}
      {type === 'hay_trough' && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]} raycast={NO_RAYCAST}>
        <ringGeometry args={[1.8, 2.05, 32]} /><meshBasicMaterial color="#ffe498" transparent opacity={0.17} depthWrite={false} />
      </mesh>}
    </group>
  );
}, (a, b) => a.type === b.type && a.level === b.level && a.placedAt === b.placedAt && a.position.every((n, i) => n === b.position[i]) && a.onClick === b.onClick);
