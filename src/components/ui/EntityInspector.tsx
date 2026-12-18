import { ITEM_NAMES } from '../../engine/items';
import type { AnimalState, FruitType, IslandState } from '../../types/game';
import { ASSETS, PRODUCE_ICON } from '../../config/assets';
import { ISLAND_CONFIG, SPECIES_CONFIG } from '../../config/gameConfig';
import { useGameStore } from '../../store/useGameStore';
import { animalQuote, clamp, duration, number, PixelImage, produceNames, useNow } from './uiShared';

import { getGoldenEnclosedCells, isFenceGate } from '../../engine/enclosure';
import { GoldenFeedButton } from './GoldenFeedButton';
import { StructureInspector } from './StructureInspector';
import './management.css';

// Only gates on this pen's boundary let a rancher in. An island can have several pens.
function hasPenGate(island: IslandState, cell: string) {
  const remaining = new Set(island.enclosedCells);
  const queue = [cell];
  remaining.delete(cell);
  for (const key of queue) {
    const [x, z] = key.split(',').map(Number);
    for (const neighbour of [x + 1 + ',' + z, x - 1 + ',' + z, x + ',' + (z + 1), x + ',' + (z - 1)]) {
      if (isFenceGate(island.structures[neighbour]?.type)) return true;
      if (remaining.delete(neighbour)) queue.push(neighbour);
    }
  }
  return false;
}

function productionEstimate(animal: AnimalState, island: IslandState) {
  const x = Math.floor(animal.x);
  const z = Math.floor(animal.z);
  const cell = x + ',' + z;
  const goldenPen = animal.inEnclosure && getGoldenEnclosedCells(island).includes(cell);
  const theme = ISLAND_CONFIG[island.id].theme;
  const config = SPECIES_CONFIG[animal.species];
  const near = (key: string, distance: number) => {
    const [gx, gz] = key.split(',').map(Number);
    return Math.abs(x - gx) <= distance && Math.abs(z - gz) <= distance;
  };
  const lighthouse = animal.inEnclosure && Object.entries(island.structures).some(([key, item]) => item.type === 'deco_lighthouse_mini' && near(key, 2));
  let speed = goldenPen ? 1.35 : animal.inEnclosure ? 1.25 : 1;
  if (animal.nearTrough) speed *= 1.2;
  if (animal.hunger < 30) speed *= 0.8;
  if (animal.mood >= 80) speed *= 1.2;
  if (animal.species === 'pig' && (Object.keys(island.orchardPlots).some(key => near(key, 1))
    || Object.entries(island.structures).some(([key, item]) => item.type === 'tree_oak' && near(key, 1)))) speed *= 1.3;
  if (theme === 'tropical') speed *= 1.15;
  if (theme === 'snow' && (animal.species === 'alpaca' || animal.species === 'deer')) speed *= 1.3;
  speed *= 1 + Math.floor(animal.bond / 100) * 0.05;
  return {
    rate: (animal.isAdult ? config.adultRate : config.babyRate) / speed,
    goldenPen, lighthouse, needsGate: animal.inEnclosure && !goldenPen && !hasPenGate(island, cell),
  };
}

export function EntityInspector() {
  const animal = useGameStore((state) => state.animals.find((item) => item.id === state.selectedAnimalId));
  const selectAnimal = useGameStore((state) => state.selectAnimal);
  const selection = useGameStore((state) => state.selectedStructure);
  const island = useGameStore((state) => animal ? state.islands[animal.islandId] : undefined);
  const inventory = useGameStore((state) => state.inventory);
  const modal = useGameStore((state) => state.activeModal);
  const now = useNow(!!animal && !modal);
  if (modal) return null;
  if (!animal && selection) return <StructureInspector key={selection.islandId + selection.key} islandId={selection.islandId} cell={selection.key} />;
  if (!animal || !island) return null;
  const config = SPECIES_CONFIG[animal.species];
  const { rate, goldenPen, lighthouse, needsGate } = productionEstimate(animal, island);
  const progress = animal.readyProduceCount > 0 ? 1 : clamp(animal.produceTimer / rate);
  const quote = animalQuote(useGameStore.getState(), animal, now);
  const icon = PRODUCE_ICON[config.produce];
  const image = ASSETS.animals[animal.species][animal.isAdult ? 'adultIdle' : 'babyIdle'];
  const petCooldown = Math.max(0, Math.ceil((15000 - now + (animal.lastPetAt ?? 0)) / 1000));
  const groomCooldown = Math.max(0, Math.ceil((15000 - now + (animal.lastGroomAt ?? 0)) / 1000));
  return <aside key={animal.id} className="inspector wood-panel p5-inspector" aria-label={animal.isAdult ? '成年' + config.name + '状态' : config.name + '幼崽状态'}>
    <div className="inspector-head">
      <strong className="inspector-title">{animal.isAdult ? '成年' : '幼年'}{config.name}</strong>
      <button type="button" className="modal-close" aria-label="关闭动物状态卡片" onClick={() => selectAnimal(null)}>×</button>
    </div>
    <div className="inspector-animal">
      <PixelImage src={image} alt={animal.isAdult ? '成年' + config.name : config.name + '幼崽'} size={65} />
      <div className="inspector-stats">
        <span>{ISLAND_CONFIG[animal.islandId].name}</span>
        <span>{animal.isAdult ? '已经长大' : '成长中 · ' + duration(Math.max(0, config.growthSeconds - animal.ageSeconds))}</span>
        <span>待收 {animal.readyProduceCount} 份{ITEM_NAMES[config.produce]}{(animal.readyGoldenCount ?? 0) > 0 && ' · 黄金 ×' + animal.readyGoldenCount}</span>
      </div>
    </div>
    <div className="inspector-stats">
      <span className="muted">下一份{animal.readyProduceCount > 0 ? '已可收获' : '预计约 ' + duration(rate - animal.produceTimer)}</span>
      <div className="inspector-progress" role="progressbar" aria-label="产物进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><span style={{ width: progress * 100 + '%' }} /></div>
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {animal.goldenNextProduce && <span className="market-tag">下次必出黄金</span>}
        {animal.inEnclosure && <span className="market-tag">{goldenPen ? '鎏金门围栏 +35%（1.35×）' : '围栏 +25%'}</span>}
        {lighthouse && <span className="market-tag">迷你灯塔 · 心情恢复 +50%</span>}
        {animal.nearTrough && <span className="market-tag">饲料槽加速</span>}
        {ISLAND_CONFIG[animal.islandId].theme === 'tropical' && <span className="market-tag">热带 +15%</span>}
      </span>
    </div>
    {needsGate && <p className="muted" role="note">这处围栏已闭合。装上木栅栏门或鎏金荣誉栅栏门，牧工就能进圈收获与照料。</p>}
    <div className="p2-stat-grid">{([['饱食', animal.hunger], ['心情', animal.mood], ['清洁', animal.cleanliness], ['亲密', animal.bond / 5]] as Array<[string,number]>).map(([label,value])=><div className="p2-stat" key={label}><span>{label} {Math.round(value)}/100</span><div><i style={{width:Math.min(100,value)+'%'}} /></div></div>)}</div>
    <div className="inspector-care"><button type="button" className="wood-button" disabled={petCooldown>0} onClick={()=>useGameStore.getState().petAnimal(animal.id)}>抚摸{petCooldown>0?' '+petCooldown+'s':''}</button><button type="button" className="wood-button" disabled={groomCooldown>0} onClick={()=>useGameStore.getState().groomAnimal(animal.id)}>刷毛{groomCooldown>0?' '+groomCooldown+'s':''}</button><button type="button" className="wood-button" onClick={()=>{const s=useGameStore.getState();s.herdAnimal(animal.id);s.selectAnimal(null);}}>吹哨牵引</button></div>
    <div className="inspector-care">{(['apple','orange','coconut','peach'] as FruitType[]).filter(fruit=>(inventory[fruit]??0)>0).map(fruit=><button type="button" className="wood-button" key={fruit} title={fruit===config.favoriteFruit?'最爱水果：下一次黄金品质':'水果恢复饱食与心情'} onClick={()=>useGameStore.getState().feedAnimalFruit(animal.id,fruit)}><PixelImage src={PRODUCE_ICON[fruit]} size={18} />{fruit===config.favoriteFruit?'★':''}{inventory[fruit]}</button>)}</div>
    <GoldenFeedButton islandId={animal.islandId} />
    <div className="inspector-actions">
      <button type="button" className="wood-button primary" disabled={animal.readyProduceCount <= 0} onClick={() => useGameStore.getState().harvestAnimal(animal.id)} title={animal.readyProduceCount > 0 ? '收获一份' + produceNames[config.produce] : '等待产物成熟'}><PixelImage src={icon} size={19} /> 收获</button>
      <button type="button" className="wood-button danger" title={'卖给商船，可获得约 ' + number(quote.coins) + ' 金币'} onClick={() => { selectAnimal(null); useGameStore.getState().sellAnimal(animal.id); }}>卖 {number(quote.coins)}</button>
    </div>
  </aside>;
}
