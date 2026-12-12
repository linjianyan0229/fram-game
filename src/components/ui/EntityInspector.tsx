import { ITEM_NAMES } from '../../engine/items';
import type { FruitType } from '../../types/game';
import { ASSETS, PRODUCE_ICON } from '../../config/assets';
import { BUILD_CONFIG, ISLAND_CONFIG, SPECIES_CONFIG } from '../../config/gameConfig';
import { useGameStore } from '../../store/useGameStore';
import { animalQuote, buildDescriptions, clamp, duration, number, PixelImage, produceNames, useNow } from './uiShared';

export function EntityInspector() {
  const animal = useGameStore((state) => state.animals.find((item) => item.id === state.selectedAnimalId));
  const selectAnimal = useGameStore((state) => state.selectAnimal);
  const selection = useGameStore((state) => state.selectedStructure);
  const structure = useGameStore((state) => selection ? state.islands[selection.islandId]?.structures[selection.key] : undefined);
  const island = useGameStore((state) => animal ? state.islands[animal.islandId] : undefined);
  const selectStructure = useGameStore((state) => state.selectStructure);
  const inventory = useGameStore((state) => state.inventory);
  const modal = useGameStore((state) => state.activeModal);
  const now = useNow(!!animal && !modal);
  if (modal) return null;
  if (!animal && selection && structure) {
    const config = BUILD_CONFIG[structure.type];
    const island = ISLAND_CONFIG[selection.islandId];
    const [gx, gz] = selection.key.split(',').map(Number);
    const demolish = () => {
      const store = useGameStore.getState();
      if (Number.isInteger(gx) && Number.isInteger(gz)) {
        store.setActiveIsland(selection.islandId);
        store.demolishStructure(gx, gz);
      }
      useGameStore.getState().selectStructure(null);
    };
    return <aside className="inspector wood-panel structure-inspector" aria-label={config.name + '设施信息'}>
      <div className="inspector-head">
        <strong className="inspector-title">{config.name}</strong>
        <button type="button" className="modal-close" aria-label="关闭设施卡片" onClick={() => selectStructure(null)}>×</button>
      </div>
      <div className="inspector-animal">
        <PixelImage src={config.icon} alt={config.name} size={65} />
        <div className="inspector-stats">
          <span>{island.name}</span>
          <span>{buildDescriptions[structure.type]}</span>
        </div>
      </div>
      <div className="inspector-stats"><strong>拆除退款：{number(config.refund)} 金币</strong></div>
      <div className="inspector-actions">
        {structure.type === 'ruin_damaged' || structure.type === 'tree_stump_damaged' ? <button type="button" className="wood-button" onClick={() => useGameStore.getState().openPhase2Panel('pirates')}>维修与清理</button> : <button type="button" className="wood-button danger" title={'拆除' + config.name + '并退还 ' + number(config.refund) + ' 金币'} onClick={demolish}>拆除并退款</button>}
        <button type="button" className="wood-button" onClick={() => selectStructure(null)}>关闭</button>
      </div>
    </aside>;
  }
  if (!animal) return null;
  const config = SPECIES_CONFIG[animal.species];
  const rate = (animal.isAdult ? config.adultRate : config.babyRate) / (animal.inEnclosure ? 1.25 : 1) / (animal.nearTrough ? 1.2 : 1) / (ISLAND_CONFIG[animal.islandId].theme === 'tropical' ? 1.15 : 1);
  const progress = animal.readyProduceCount > 0 ? 1 : clamp(animal.produceTimer / rate);
  const quote = animalQuote(useGameStore.getState(), animal, now);
  const icon = PRODUCE_ICON[config.produce];
  const image = ASSETS.animals[animal.species][animal.isAdult ? 'adultIdle' : 'babyIdle'];
  const petCooldown = Math.max(0, Math.ceil((15000 - now + (animal.lastPetAt ?? 0)) / 1000));
  const groomCooldown = Math.max(0, Math.ceil((15000 - now + (animal.lastGroomAt ?? 0)) / 1000));
  return <aside className="inspector wood-panel" aria-label={animal.isAdult ? '成年' + config.name + '状态' : config.name + '幼崽状态'}>
    <div className="inspector-head">
      <strong className="inspector-title">{animal.isAdult ? '成年' : '幼年'}{config.name}</strong>
      <button type="button" className="modal-close" aria-label="关闭动物状态卡片" onClick={() => selectAnimal(null)}>×</button>
    </div>
    <div className="inspector-animal">
      <PixelImage src={image} alt={animal.isAdult ? '成年' + config.name : config.name + '幼崽'} size={65} />
      <div className="inspector-stats">
        <span>{ISLAND_CONFIG[animal.islandId].name}</span>
        <span>{animal.isAdult ? '已经长大' : '成长中 · ' + duration(Math.max(0, config.growthSeconds - animal.ageSeconds))}</span>
        <span>待收 {animal.readyProduceCount} 份{ITEM_NAMES[config.produce]}</span>
      </div>
    </div>
    <div className="inspector-stats">
      <span className="muted">下一份{animal.readyProduceCount > 0 ? '已可收获' : '预计约 ' + duration(rate - animal.produceTimer)}</span>
      <div className="inspector-progress" role="progressbar" aria-label="产物进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><span style={{ width: progress * 100 + '%' }} /></div>
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {animal.inEnclosure && <span className="market-tag">围栏 +25%</span>}
        {animal.nearTrough && <span className="market-tag">饲料槽加速</span>}
        {ISLAND_CONFIG[animal.islandId].theme === 'tropical' && <span className="market-tag">热带 +15%</span>}
      </span>
    </div>
    {animal.inEnclosure && island && !Object.values(island.structures).some(item => item.type === 'fence_gate')
      && <p className="muted" role="note">围栏已闭合：安装「木栅栏门」后，牧工即可进圈自动收获与照料。</p>}
    <div className="p2-stat-grid">{([['饱食', animal.hunger], ['心情', animal.mood], ['清洁', animal.cleanliness], ['亲密', animal.bond / 5]] as Array<[string,number]>).map(([label,value])=><div className="p2-stat" key={label}><span>{label} {Math.round(value)}/100</span><div><i style={{width:Math.min(100,value)+'%'}} /></div></div>)}</div>
    <div className="inspector-care"><button type="button" className="wood-button" disabled={petCooldown>0} onClick={()=>useGameStore.getState().petAnimal(animal.id)}>抚摸{petCooldown>0?' '+petCooldown+'s':''}</button><button type="button" className="wood-button" disabled={groomCooldown>0} onClick={()=>useGameStore.getState().groomAnimal(animal.id)}>刷毛{groomCooldown>0?' '+groomCooldown+'s':''}</button><button type="button" className="wood-button" onClick={()=>{const s=useGameStore.getState();s.herdAnimal(animal.id);s.selectAnimal(null);}}>吹哨牵引</button></div>
    <div className="inspector-care">{(['apple','orange','coconut','peach'] as FruitType[]).filter(fruit=>(inventory[fruit]??0)>0).map(fruit=><button type="button" className="wood-button" key={fruit} title={fruit===config.favoriteFruit?'最爱水果：下一次黄金品质':'水果恢复饱食与心情'} onClick={()=>useGameStore.getState().feedAnimalFruit(animal.id,fruit)}><PixelImage src={PRODUCE_ICON[fruit]} size={18} />{fruit===config.favoriteFruit?'★':''}{inventory[fruit]}</button>)}</div>
    <div className="inspector-actions">
      <button type="button" className="wood-button primary" disabled={animal.readyProduceCount <= 0} onClick={() => useGameStore.getState().harvestAnimal(animal.id)} title={animal.readyProduceCount > 0 ? '收获一份' + produceNames[config.produce] : '等待产物成熟'}><PixelImage src={icon} size={19} /> 收获</button>
      <button type="button" className="wood-button danger" title={'卖给商船，可获得约 ' + number(quote.coins) + ' 金币'} onClick={() => { selectAnimal(null); useGameStore.getState().sellAnimal(animal.id); }}>卖 {number(quote.coins)}</button>
    </div>
  </aside>;
}
