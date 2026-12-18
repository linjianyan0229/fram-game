import { islandCapacity } from '../../engine/progression';
import { ASSETS } from '../../config/assets';
import { BUILD_CONFIG, ISLAND_CONFIG, ORCHARD_CONFIG, SPECIES_CONFIG } from '../../config/gameConfig';
import { ITEM_NAMES } from '../../engine/items';
import { canReplaceFence, isFenceGate } from '../../engine/enclosure';
import { useGameStore } from '../../store/useGameStore';
import type { Species } from '../../types/game';
import { buildDescriptions, buildItems, Coin, duration, PixelImage } from './uiShared';

export function BuildSubPalette() {
  const mode = useGameStore((state) => state.toolMode);
  const selected = useGameStore((state) => state.selectedBuildItem);
  const perks = useGameStore((state) => state.collection?.unlockedPerks);
  const selectedSpecies = useGameStore((state) => state.selectedSpecies);
  const level = useGameStore((state) => state.level);
  const coins = useGameStore((state) => state.coins);
  const island = useGameStore((state) => state.islands[state.activeIslandId]);
  const animals = useGameStore((state) => state.animals);
  const selectOrchard = useGameStore((state) => state.selectOrchard);
  const selectedOrchard = useGameStore((state) => state.selectedOrchardType);
  const modal = useGameStore((state) => state.activeModal);
  if ((mode !== 'build' && mode !== 'livestock' && mode !== 'orchard') || modal) return null;
  const population = animals.filter((animal) => animal.islandId === island.id).length;
  const capacity = islandCapacity(island).animals;
  const hasBarn = Object.values(island.structures).some((item) => item.type === 'barn_shed');
  return <div className="dock-wrap" style={{ height: 78, pointerEvents: 'none' }}>
    <section className="palette" aria-label={mode === 'build' ? '选择建造物品' : mode === 'orchard' ? '选择果树' : '购买畜牧'} style={{ pointerEvents: 'auto' }} onWheel={(event) => event.stopPropagation()}>
      {mode !== 'build' && <div className="palette-mode-switch" role="group" aria-label="畜牧与果园切换"><button type="button" aria-pressed={mode === 'livestock'} onClick={() => useGameStore.getState().setMode('livestock')}>畜牧</button><button type="button" aria-pressed={mode === 'orchard'} onClick={() => useGameStore.getState().setMode('orchard')}>果园</button></div>}
      <div className="palette-scroll">
        {mode === 'build' ? buildItems.map((key) => {
          if (key.startsWith('deco_') && !perks?.includes(key)) return null;
          const config = BUILD_CONFIG[key];
          let minimumPrice = config.price;
          let replacement = '';
          if (isFenceGate(key)) {
            for (const [cell, { type }] of Object.entries(island.structures)) {
              if (!island.damagedCells[cell] && canReplaceFence(key, type)) {
                minimumPrice = Math.min(minimumPrice, config.price - BUILD_CONFIG[type].refund);
              }
            }
            const fenceCost = config.price - BUILD_CONFIG.fence.refund;
            replacement = key === 'deco_golden_gate'
              ? '换栅栏 ' + fenceCost + ' 金 · 木门 ' + (config.price - BUILD_CONFIG.fence_gate.refund) + ' 金'
              : '替换木栅栏 ' + fenceCost + ' 金币';
          }
          const reason = level < config.level ? 'Lv.' + config.level + ' 解锁' : key === 'barn_shed' && hasBarn ? '本岛已有谷仓' : coins < minimumPrice ? '金币不足' : '';
          const instruction = replacement ? '点击空地建门，或点击原设施替换（' + replacement + '）' : '选择后点击岛上空地放置';
          return <button key={key} type="button" className={'palette-item' + (selected === key ? ' selected' : '') + (reason ? ' locked' : '')} disabled={!!reason && selected !== key} aria-pressed={selected === key} title={config.name + '：' + buildDescriptions[key] + '；' + (reason || instruction)} onClick={() => useGameStore.getState().selectBuildItem(selected === key ? null : key)}>
            <PixelImage src={config.icon} size={43} />
            <span className="palette-copy"><strong>{config.name}</strong><small>{reason || buildDescriptions[key]}</small><small>{replacement || (selected === key ? instruction : '建造 +' + config.xp + ' XP')}</small></span>
            <Coin value={config.price} />
          </button>;
        }) : mode === 'orchard' ? (Object.keys(ORCHARD_CONFIG) as Array<keyof typeof ORCHARD_CONFIG>).map((key) => {
          const config = ORCHARD_CONFIG[key]; const selectedTree = selectedOrchard === key;
          const reason = level < config.level ? 'Lv.' + config.level + ' 解锁' : coins < config.price ? '金币不足' : '';
          return <button key={key} type="button" className={'palette-item' + (selectedTree ? ' selected' : '')} disabled={!!reason && !selectedTree} aria-pressed={selectedTree} title={reason || '选择后点击岛上空地种植'} onClick={() => selectOrchard(selectedTree ? null : key)}>
            <PixelImage src={ASSETS.orchard[key]} size={43} /><span className="palette-copy"><strong>{config.name}</strong><small>{reason || '成长 ' + duration(config.growthSeconds) + ' · ' + config.salePrice + ' 金/果'}</small><small>{selectedTree ? '已选中 · 点击岛上空地' : '挂果可采'}</small></span><Coin value={config.price} />
          </button>;
        }) : Object.keys(SPECIES_CONFIG).map((key) => {
          const species = key as Species;
          const config = SPECIES_CONFIG[species];
          const reason = population >= capacity ? '本岛畜牧已满' : level < config.level ? '需 Lv.' + config.level : coins < config.price ? '金币不足' : '';
          return <button key={key} type="button" className={'palette-item' + (selectedSpecies === species ? ' selected' : '') + (reason ? ' locked' : '')} disabled={!!reason} title={reason || '购买一只' + config.name + '，自动安置在当前岛屿空地'} onClick={() => {
            const state = useGameStore.getState();
            state.selectSpecies(species);
            if (state.buyAnimal(species)) state.addToast(config.name + '幼崽已来到' + ISLAND_CONFIG[state.activeIslandId].name + '。', 'success');
            else state.addToast('购买失败：请检查金币、岛屿容量和可用空地。', 'warning');
          }}>
            <PixelImage src={ASSETS.animals[species].babyIdle} size={43} />
            <span className="palette-copy"><strong>购买{config.name}</strong><small>{reason || duration(config.growthSeconds) + '长大 · 产' + ITEM_NAMES[config.produce]}</small><small>本岛 {population}/{capacity} 只 · 点击即购买</small></span>
            <Coin value={config.price} />
          </button>;
        })}
      </div>
      <button type="button" className="wood-button palette-collapse" aria-label="收起物品栏并返回互动模式" onClick={() => { useGameStore.getState().selectOrchard(null); useGameStore.getState().setMode('interact'); }}>收起</button>
    </section>
  </div>;
}
