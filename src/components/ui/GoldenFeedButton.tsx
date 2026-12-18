import { ASSETS } from '../../config/assets';
import { ISLAND_CONFIG } from '../../config/gameConfig';
import { useGameStore } from '../../store/useGameStore';
import type { IslandId } from '../../types/game';
import { number, PixelImage } from './uiShared';

export function GoldenFeedButton({ islandId }: { islandId: IslandId }) {
  const count = useGameStore(state => state.specialItems?.golden_feed_bag ?? 0);
  const active = useGameStore(state => state.activeIslandId === islandId);
  const hasAnimals = useGameStore(state => state.animals.some(animal => animal.islandId === islandId));
  if (!count) return null;
  const hint = !active ? '请先切换至' + ISLAND_CONFIG[islandId].name : !hasAnimals ? '本岛暂无动物'
    : '消耗 1 袋，本岛所有动物饱食和心情回满，下次必出黄金产物。';
  return <div className="p5-feed">
    <button type="button" className="wood-button" title={hint} disabled={!active || !hasAnimals}
      onClick={() => useGameStore.getState().useGoldenFeed()}>
      <PixelImage src={ASSETS.icons.golden_feed} size={26} />全岛投喂星辉饲料 <span>×{number(count)}</span>
    </button>
    <small>{hint}</small>
  </div>;
}
