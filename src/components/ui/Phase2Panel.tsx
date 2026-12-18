import { useState } from 'react';
import { Apple, AlertTriangle, Check, Droplets, Hammer, Heart, Leaf, LockKeyhole, PackageOpen, PawPrint, Scissors, Settings, Shield, Sprout, Swords, Trash2, Users } from 'lucide-react';
import { ASSETS, EQUIPMENT_ICON, PRODUCE_ICON } from '../../config/assets';
import { BUILD_CONFIG, BUILDING_UPGRADE_CONFIG, EQUIPMENT_CONFIG, ISLAND_CONFIG, ORCHARD_CONFIG, PIRATE_MODE_CONFIG, SPECIES_CONFIG, WORKER_CONFIG, WORKER_RARITY_NAMES as rarityName } from '../../config/gameConfig';
import { ITEM_NAMES } from '../../engine/items';
import { buildingLevel, craftPrice } from '../../engine/buildings';
import { hasCraftBlueprint } from '../../engine/collection';
import { cacheOnlineProgress, rebuildOnlineIsland, syncOnlineSave } from '../../engine/onlineApi';
import { islandCapacity, islandUnlockChecklist, islandUpgradeChecklist } from '../../engine/progression';
import { useGameStore } from '../../store/useGameStore';
import type { EquipSlot, FruitType, IslandId, OrchardTreeType, Phase2Panel as PanelTab, PirateDifficultyMode, Species, WorkerRarity, WorkerRole } from '../../types/game';
import { Coin, ModalFrame, number, PixelImage, useNow } from './uiShared';
import { MedalBalance, WarehousePanel, type WarehousePage } from './WarehousePanel';
import { GoldenFeedButton } from './GoldenFeedButton';
import '../../phase2.css';
import './management.css';

type CheckItem = { label: string; current: string | number; required: string | number; met: boolean };
const tabs: Array<{ id: Exclude<PanelTab, null>; label: string; icon: typeof PawPrint }> = [
  { id: 'inventory', label: '仓库与图鉴', icon: PackageOpen }, { id: 'animals', label: '畜牧', icon: PawPrint }, { id: 'orchard', label: '果园', icon: Sprout },
  { id: 'workers', label: '人员', icon: Users }, { id: 'island', label: '岛屿', icon: Shield },
  { id: 'pirates', label: '海盗', icon: Swords }, { id: 'settings', label: '设置', icon: Settings },
];
const speciesList: Species[] = ['chicken', 'sheep', 'cow', 'pig', 'alpaca', 'deer'];
const treeList: OrchardTreeType[] = ['apple_tree', 'orange_tree', 'coconut_tree', 'golden_peach_tree'];
const roles: WorkerRole[] = ['rancher', 'gardener', 'guard'];
const fruits: FruitType[] = ['apple', 'orange', 'coconut', 'peach'];
const fruitName = ITEM_NAMES;
const slotName: Record<EquipSlot, string> = { weapon: '工具 / 武器', hat: '帽饰', accessory: '护符 / 护具' };
const activityName: Record<string, string> = { idle: '待命', moving: '移动中', working: '工作中', fighting: '迎战中', resting: '休息中' };
const phaseName: Record<string, string> = { seedling: '树苗', growing: '生长中', blooming: '开花中', fruiting: '挂果可采' };
const pirateModeName: Record<PirateDifficultyMode, string> = { cozy: '治愈', normal: '普通', danger: '危险' };
const rarityLabel: Record<string, string> = { common: '普通', uncommon: '精良', rare: '稀有', epic: '史诗' };
const nameOf = (id: string) => (ITEM_NAMES as Record<string, string>)[id] ?? id;
const iconOf = (id: string) => (PRODUCE_ICON as Record<string, string>)[id] ?? ASSETS.icons.chest;
const fmt = (value: string | number) => typeof value === 'number' ? number(value) : value;
const elapsed = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds));
  return value >= 86400 ? Math.floor(value / 86400) + '天 ' + Math.floor(value % 86400 / 3600) + '小时'
    : value >= 3600 ? Math.floor(value / 3600) + '小时 ' + Math.floor(value % 3600 / 60) + '分'
      : Math.floor(value / 60) + '分 ' + value % 60 + '秒';
};
function closePanel() {
  const state = useGameStore.getState();
  state.openPhase2Panel(null);
  if (state.activeModal === 'phase2') state.setModal(null);
}
function feedback(ok: boolean, success: string, failure: string) {
  useGameStore.getState().addToast(ok ? success : failure, ok ? 'success' : 'warning');
}
const missingChecklist = (items: CheckItem[]) => items.filter((item) => !item.met).map((item) => item.label + ' ' + fmt(item.current) + '/' + fmt(item.required)).join('；');

function Checklist({ title, items }: { title: string; items: CheckItem[] }) {
  return <section className="p2-checklist"><h3>{title}</h3>{items.length ? items.map((item, index) => <div className="p2-check-row" data-met={item.met} key={title + index}>
    <span className="p2-check-icon" aria-label={item.met ? '已满足' : '未满足'}>{item.met ? <Check size={14} /> : <LockKeyhole size={13} />}</span><span>{item.label}</span><strong>{fmt(item.current)} / {fmt(item.required)}</strong>
  </div>) : <p className="p2-muted">没有待完成条件。</p>}</section>;
}

function AnimalPanel() {
  const animals = useGameStore((state) => state.animals); const inventory = useGameStore((state) => state.inventory);
  const interactionNow=useNow(true);
  const level = useGameStore((state) => state.level); const coins = useGameStore((state) => state.coins);
  const island = useGameStore((state) => state.islands[state.activeIslandId]); const selectedId = useGameStore((state) => state.selectedAnimalId);
  const capacity = islandCapacity(island); const localAnimals = animals.filter((animal) => animal.islandId === island.id);
  return <div className="p2-content">
    <div className="p2-section-head"><div><h3>六种畜牧</h3><p>照料状态可提升产速、亲密度与黄金品质机会。</p></div><span className="p2-count">本岛 {localAnimals.length} / {capacity.animals}</span></div>
    <GoldenFeedButton islandId={island.id} />
    <div className="p2-animal-catalog">{speciesList.map((species) => { const config = SPECIES_CONFIG[species]; const count = animals.filter((animal) => animal.species === species).length; const locked = level < config.level; const room = localAnimals.length < capacity.animals; const speciesRoom = count < config.maxAnimals; const reason = locked ? '需 Lv.' + config.level : !room ? '本岛容量已满' : !speciesRoom ? config.name + '已达上限 ' + config.maxAnimals : coins < config.price ? '金币不足 ' + number(config.price - coins) : '';
      return <article className="p2-animal-card" key={species}><PixelImage src={ASSETS.animals[species].babyIdle} alt={config.name} size={55} /><div className="p2-card-copy"><strong>{config.name}</strong><small>Lv.{config.level} · 成长 {config.growthSeconds}s · 成年产速 {config.adultRate}s</small><small>{nameOf(config.produce)} · 最爱 {fruitName[config.favoriteFruit]}</small></div><div className="p2-card-foot"><small>已有 {count} / {config.maxAnimals}</small><button type="button" className="wood-button primary" disabled={!!reason} title={reason || '购买 ' + config.name} onClick={() => feedback(useGameStore.getState().buyAnimal(species), '已购入' + config.name, reason || '购买失败：请检查金币与畜牧容量。')}>{reason || <Coin value={config.price} />}</button></div></article>;
    })}</div>
    <section className="p2-owned"><h3>本岛动物</h3>{localAnimals.length ? localAnimals.map((animal) => { const config = SPECIES_CONFIG[animal.species]; const selected = selectedId === animal.id; return <article className={'p2-owned-animal' + (selected ? ' selected' : '')} key={animal.id}>
      <button type="button" className="p2-animal-select" aria-pressed={selected} onClick={() => useGameStore.getState().selectAnimal(selected ? null : animal.id)}><PixelImage src={ASSETS.animals[animal.species][animal.isAdult ? 'adultIdle' : 'babyIdle']} alt="" size={40} /><span><strong>{animal.isAdult ? '成年' : '幼年'}{config.name}</strong><small>{animal.isAdult ? '生产中' : '成长中'} · 待收 {animal.readyProduceCount} · 亲密 Lv.{Math.floor(animal.bond / 100)}{animal.goldenNextProduce && <b className="market-tag">下次必出黄金</b>}</small></span></button>
      {selected && <><div className="p2-stat-grid">{([['饱食', animal.hunger], ['心情', animal.mood], ['清洁', animal.cleanliness], ['亲密', Math.min(100, animal.bond / 5)]] as Array<[string, number]>).map(([label, value]) => <div className="p2-stat" key={label}><span>{label} {label === '亲密' ? number(animal.bond) + '/500' : Math.round(value) + '/100'}</span><div><i style={{ width: Math.max(0, Math.min(100, label === '亲密' ? animal.bond / 5 : value)) + '%' }} /></div></div>)}</div>
        <div className="p2-animal-actions"><button type="button" className="wood-button" disabled={interactionNow-(animal.lastPetAt??0)<15000} title="抚摸：心情 +18、亲密 +8，解除受惊" onClick={() => useGameStore.getState().petAnimal(animal.id)}><Heart size={15} />抚摸</button><div className="p2-fruit-actions">{fruits.filter((fruit) => (inventory[fruit] ?? 0) > 0).map((fruit) => <button type="button" className="wood-button" key={fruit} title={'投喂 ' + fruitName[fruit] + (fruit === config.favoriteFruit ? '（最爱水果：亲密 +25，保证下次黄金产出）' : '')} onClick={() => feedback(useGameStore.getState().feedAnimalFruit(animal.id, fruit), '已喂食' + fruitName[fruit], '投喂失败：请确认库存。')}><PixelImage src={iconOf(fruit)} size={18} />{fruit === config.favoriteFruit ? '★' : ''}</button>)}</div><button type="button" className="wood-button" disabled={interactionNow-(animal.lastGroomAt??0)<15000} title="清洁度回满、获得有机肥与亲密度" onClick={() => useGameStore.getState().groomAnimal(animal.id)}><Scissors size={15} />刷毛</button><button type="button" className="wood-button blue" title="吹哨后关闭面板，再点击本岛合法空地牵引动物" onClick={() => { useGameStore.getState().herdAnimal(animal.id); closePanel(); }}>吹哨赶入围栏</button><button type="button" className="wood-button primary" disabled={animal.readyProduceCount < 1} onClick={() => useGameStore.getState().harvestAnimal(animal.id)}>收获 {animal.readyProduceCount}</button></div></>}
    </article>; }) : <p className="p2-empty">本岛暂无动物。选择上方畜牧即可购入。</p>}</section>
    <div className="p2-inventory-strip"><PackageOpen size={16} />产物库存{speciesList.map((species) => { const id = SPECIES_CONFIG[species].produce; return <span key={id}><PixelImage src={iconOf(id)} size={18} />{nameOf(id)} {number(inventory[id] ?? 0)}</span>; })}</div>
  </div>;
}

function OrchardPanel() {
  const level = useGameStore((state) => state.level); const coins = useGameStore((state) => state.coins); const inventory = useGameStore((state) => state.inventory);
  const island = useGameStore((state) => state.islands[state.activeIslandId]); const selectedType = useGameStore((state) => state.selectedOrchardType);
  const plots = Object.values(island.orchardPlots); const capacity = islandCapacity(island);
  return <div className="p2-content"><div className="p2-section-head"><div><h3>果园</h3><p>选取树苗后点击岛上地面种植。浇水加速 50%，有机肥提升下次收成。</p></div><span className="p2-count">{plots.length} / {capacity.orchards} 棵</span></div>
    <div className="p2-tree-catalog">{treeList.map((tree) => { const config = ORCHARD_CONFIG[tree]; const selected = selectedType === tree; const reason = level < config.level ? '需 Lv.' + config.level : plots.length >= capacity.orchards ? '果园容量已满' : coins < config.price ? '金币不足' : '';
      return <article className={'p2-tree-card' + (selected ? ' selected' : '')} key={tree}><PixelImage src={ASSETS.orchard[tree]} alt={config.name} size={52} /><div className="p2-card-copy"><strong>{config.name}</strong><small>成熟 {config.growthSeconds}s · 挂果周期 {config.cycleSeconds}s</small><small>{fruitName[config.fruit]} · 收购 {config.salePrice} 金币 · 采摘 +{config.harvestXp} XP</small></div><button type="button" className={'wood-button' + (selected ? ' primary' : '')} disabled={!selected && !!reason} aria-pressed={selected} title={reason || '选取后点击空地种植'} onClick={() => useGameStore.getState().selectOrchard(selected ? null : tree)}>{selected ? '取消选取' : reason || <Coin value={config.price} />}</button></article>;
    })}</div>
    <div className="p2-tool-note"><Sprout size={16} />{selectedType ? '已选 ' + ORCHARD_CONFIG[selectedType].name + '，点击场景中的合法空地种植。' : '选择树苗后点击场景空地，或启用种植工具。'}<button type="button" className="wood-button" aria-pressed={useGameStore.getState().toolMode === 'orchard'} onClick={() => useGameStore.getState().setMode('orchard')}>种植工具</button>{selectedType && <button type="button" className="wood-button primary" onClick={closePanel}>回到岛上</button>}<span>有机肥 ×{number(inventory.fertilizer ?? 0)}</span></div>
    <section className="p2-plot-list"><h3>已种植果树</h3>{plots.length ? plots.map((plot) => { const config = ORCHARD_CONFIG[plot.treeType]; const image = plot.stage === 'seedling' ? ASSETS.orchard.sapling : plot.stage === 'growing' ? ASSETS.orchard.growing : plot.stage === 'blooming' ? ASSETS.orchard.blooming : ASSETS.orchard[plot.treeType]; return <article className="p2-plot-row" key={plot.key}><PixelImage src={image} alt="" size={40} /><div className="p2-card-copy"><strong>{config.name} · {phaseName[plot.stage]}</strong><small>地块 {plot.key} · 可采 {plot.readyFruits}{plot.wateredUntil > Date.now() ? ' · 湿润中' : ''}{plot.fertilized ? ' · 已施肥' : ''}</small></div><div className="p2-inline-actions"><button type="button" className="icon-button" aria-label="浇水" title="浇水 60 秒，生长速度 +50%" onClick={() => useGameStore.getState().waterOrchard(plot.key)}><Droplets size={16} /></button><button type="button" className="icon-button" aria-label="施有机肥" title="消耗一份有机肥" disabled={(inventory.fertilizer ?? 0) < 1 || plot.fertilized} onClick={() => useGameStore.getState().fertilizeOrchard(plot.key)}><Leaf size={16} /></button><button type="button" className="wood-button primary" disabled={plot.readyFruits < 1} onClick={() => useGameStore.getState().harvestOrchard(plot.key)}>采摘 {plot.readyFruits}</button></div></article>; }) : <p className="p2-empty">尚未种植果树。</p>}</section>
  </div>;
}

function Forge() {
  const island = useGameStore(state => state.islands[state.activeIslandId]);
  const smithy = buildingLevel(island, 'smithy');
  const inventory = useGameStore(state => state.inventory);
  const equipment = useGameStore(state => state.equipmentBag);
  const level = useGameStore(state => state.level);
  const collection = useGameStore(state => state.collection);
  const coins = useGameStore(state => state.coins);
  return <section className="p2-forge">
    <div className="p2-section-head">
      <div>
        <h3><Hammer size={16} />铁匠工坊{smithy > 0 && ' Lv.' + smithy} · 十种装备</h3>
        <p>{!smithy ? '需先在当前岛建造铁匠工坊。' : smithy === 1 ? '在岛上点击工坊可升级，降低锻造费用。'
          : <>锻造费 −{smithy === 2 ? 15 : 25}% · 20% 概率返还 1 份主材料{smithy === 3 && ' · 本岛雇员攻防、效率与体力上限 +8%'}</>}</p>
      </div>
      <span className="p2-count">{number(coins)} 金币</span>
    </div>
    <div className="p2-equipment-list">{Object.entries(EQUIPMENT_CONFIG).map(([id, item]) => {
      const cost = craftPrice(island, item.price);
      const materials = Object.entries(item.materials);
      const missing = materials.filter(([key, count]) => (inventory[key] ?? 0) < count);
      const owned = equipment.some(entry => entry.templateId === id && !entry.equippedByWorkerId);
      const reason = !hasCraftBlueprint({ level, collection }, id) ? '大师蓝图 Lv.6 解锁，Lv.4 起可在勋章商店提前兑换'
        : !smithy ? '需建造铁匠工坊' : level < 4 && item.rarity === 'epic' ? '史诗装备需 Lv.4'
        : missing.length ? '还缺' + missing.map(([key, count]) => nameOf(key) + ' ×' + (count - (inventory[key] ?? 0))).join('、')
        : coins < cost ? '还缺 ' + number(cost - coins) + ' 金币' : '';
      return <article className="p2-equipment-row" key={id}>
        <PixelImage src={EQUIPMENT_ICON[id]} size={40} />
        <div>
          <strong>{item.name}</strong>
          <small>{slotName[item.slot]} · {rarityLabel[item.rarity]} · {materials.map(([key, count]) => nameOf(key) + ' ×' + count).join(' · ')}</small>
          <small>{item.bonus ?? ('攻 +' + (item.attack ?? 0) + ' · 防 +' + (item.defense ?? 0) + ' · 效率 +' + Math.round((item.efficiency ?? 0) * 100) + '%')}</small>
          {reason && smithy > 0 && <small className="p5-shortage">{reason}</small>}
        </div>
        <button type="button" className="wood-button" disabled={!!reason} title={reason || '打造' + item.name + '，消耗 ' + number(cost) + ' 金币'}
          onClick={() => feedback(useGameStore.getState().craftEquipment(id), '打造完成 · ' + item.name, '打造失败，请检查金币、材料和工坊。')}>
          {owned ? '再打造' : '打造'}
          {cost < item.price && <del>{number(item.price)}</del>}
          <span className={cost < item.price ? 'p5-discount' : undefined}>{number(cost)} 金币</span>
        </button>
      </article>;
    })}</div>
  </section>;
}

function WorkersPanel() {
  const workers = useGameStore((state) => state.workers); const islands = useGameStore((state) => state.islands); const equipment = useGameStore((state) => state.equipmentBag);
  const inventory = useGameStore((state) => state.inventory); const coins = useGameStore((state) => state.coins); const level = useGameStore((state) => state.level);
  const activeId = useGameStore((state) => state.activeIslandId); const capacity = islandCapacity(islands[activeId]);
  const [rarity, setRarity] = useState<WorkerRarity>('common'); const [workerId, setWorkerId] = useState(''); const [feedFruits, setFeedFruits] = useState<Partial<Record<string, FruitType>>>({}); const activeWorker = workers.find((worker) => worker.id === (workerId || workers[0]?.id));
  const localCount = workers.filter((worker) => worker.islandId === activeId).length; const ownedIslands = Object.values(islands).filter((island) => island.unlocked);
  const rarityPrice: Record<WorkerRarity, number> = { common: 1, rare: 1.6, master: 2.8 };
  const scrolls = useGameStore(state => state.specialItems?.worker_promote_scroll ?? 0);
  return <div className="p2-content"><div className="p2-section-head"><div><h3>人员与装备</h3><p>派驻人员会根据职业自主巡护动物、果园或海岸。</p></div><span className="p2-count">{localCount} / {capacity.workers}</span></div>
    <div className="p2-recruit-head"><label>品质<select value={rarity} onChange={(event) => setRarity(event.target.value as WorkerRarity)}><option value="common">{rarityName.common} · ×1.0</option><option value="rare">{rarityName.rare} · ×1.25 · 价格 ×1.6</option><option value="master" disabled={level < 4}>{rarityName.master} · ×1.5 · 价格 ×2.8{level < 4 ? ' · Lv.4 解锁' : ''}</option></select></label><span>招募后派驻当前岛屿</span></div>
    <div className="p2-role-list">{roles.map((role) => { const config = WORKER_CONFIG[role]; const price = Math.ceil(config.price * rarityPrice[rarity]); const reason = level < config.level ? '需 Lv.' + config.level : rarity === 'master' && level < 4 ? '需 Lv.4' : localCount >= capacity.workers ? '本岛人员编制已满 ' + localCount + '/' + capacity.workers : coins < price ? '金币不足 ' + number(price - coins) : ''; return <article className="p2-role-row" key={role}><PixelImage src={ASSETS.workers[role]} alt="" size={43} /><div className="p2-card-copy"><strong>{config.name}</strong><small>攻 {config.attack} · 防 {config.defense} · 体力 {config.stamina} · {rarityName[rarity]}</small></div><button type="button" className="wood-button primary" disabled={!!reason} title={reason || '招募 ' + config.name} onClick={() => feedback(useGameStore.getState().recruitWorker(role, rarity), '已招募' + config.name, reason || '招募失败：请检查本岛人员容量。')}>{reason || number(price) + ' 金币'}</button></article>; })}</div>
    <section className="p2-owned">
      <div className="p2-section-head">
        <h3>已招募人员</h3>
        {scrolls > 0 && <span className="p5-scrolls"><PixelImage src={ASSETS.icons.promote_scroll} size={24} />雇员进修卷轴 ×{number(scrolls)}</span>}
      </div>
      {workers.length ? workers.map(worker => {
        const worn = equipment.filter(item => item.equippedByWorkerId === worker.id);
        const feedChoices = (['apple', 'orange'] as const).filter(fruit => (inventory[fruit] ?? 0) > 0);
        const feedFruit = feedChoices.find(fruit => fruit === feedFruits[worker.id]) ?? feedChoices.at(-1);
        const master = worker.rarity === 'master';
        const nextRarity = worker.rarity === 'common' ? rarityName.rare : rarityName.master;
        return <article className="p2-worker-row" key={worker.id}>
          <PixelImage src={ASSETS.workers[worker.role]} size={42} />
          <div className="p2-card-copy">
            <strong>{worker.name} · {rarityName[worker.rarity]} Lv.{worker.level}</strong>
            <small>{WORKER_CONFIG[worker.role].name} · {activityName[worker.state]} · 体力 {Math.round(worker.stamina)}/{worker.maxStamina}</small>
            <small>{worn.length ? worn.map(item => EQUIPMENT_CONFIG[item.templateId]?.name ?? item.templateId).join('、') : '未装备'}</small>
          </div>
          {scrolls > 0 && <button type="button" className="wood-button p5-promote" disabled={master}
            title={master ? '已达大师品质' : '消耗 1 张进修卷轴，将' + worker.name + '提升至' + nextRarity}
            onClick={() => useGameStore.getState().promoteWorker(worker.id)}>
            <PixelImage src={ASSETS.icons.promote_scroll} size={22} />{master ? '已是大师' : '进修升品 → ' + nextRarity}
          </button>}
          <div className="p2-inline-actions">
            <select aria-label={'派驻' + worker.name} value={worker.islandId} onChange={event => {
              const result = useGameStore.getState().assignWorker(worker.id, event.target.value as IslandId);
              feedback(result, '派驻已更新', '派驻失败，目标岛未解锁或人员容量不足。');
            }}>{ownedIslands.map(target => <option key={target.id} value={target.id}
              disabled={target.id !== worker.islandId && workers.filter(entry => entry.islandId === target.id).length >= islandCapacity(target).workers}>
              {ISLAND_CONFIG[target.id].name}
            </option>)}</select>
            {feedFruit && <>
              <select aria-label={'选择喂给' + worker.name + '的水果'} value={feedFruit}
                onChange={event => setFeedFruits(current => ({ ...current, [worker.id]: event.target.value as FruitType }))}>
                {feedChoices.map(fruit => <option key={fruit} value={fruit}>{fruitName[fruit]} ×{inventory[fruit]}</option>)}
              </select>
              <button type="button" className="icon-button" title={'喂食' + fruitName[feedFruit]} aria-label="喂食人员"
                onClick={() => feedback(useGameStore.getState().feedWorker(worker.id, feedFruit), '已喂食人员，恢复 45 体力与 60 秒干劲', '投喂失败，请确认水果库存。')}>
                <Apple size={16} />
              </button>
            </>}
          </div>
        </article>;
      }) : <p className="p2-empty">尚未招募人员。</p>}
    </section>
    <Forge />
    {activeWorker && <section className="p2-loadout"><div className="p2-section-head"><h3>装备穿脱</h3><select aria-label="选择人员" value={activeWorker.id} onChange={(event) => setWorkerId(event.target.value)}>{workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}</option>)}</select></div>{(['weapon', 'hat', 'accessory'] as EquipSlot[]).map((slot) => { const equipped = activeWorker.equipment[slot]; const choices = equipment.filter((entry) => entry.slot === slot && (!entry.equippedByWorkerId || entry.equippedByWorkerId === activeWorker.id) && (EQUIPMENT_CONFIG[entry.templateId]?.role === 'any' || EQUIPMENT_CONFIG[entry.templateId]?.role === activeWorker.role)); return <div className="p2-loadout-row" key={slot}><strong>{slotName[slot]}</strong><select aria-label={slotName[slot]} value={equipped ?? ''} onChange={(event) => { const result = event.target.value ? useGameStore.getState().equipItem(activeWorker.id, event.target.value) : useGameStore.getState().unequipItem(activeWorker.id, slot); feedback(result, '装备已更新', '装备不适用或操作失败。'); }}><option value="">空槽 / 卸下</option>{choices.map((item) => <option key={item.uid} value={item.uid}>{EQUIPMENT_CONFIG[item.templateId]?.name ?? item.templateId}</option>)}</select></div>; })}</section>}
    <p className="p2-note">需要铁匠工坊建筑才能打造；工坊可在建造工具中放置。</p>
  </div>;
}

function IslandPanel() {
  const state = useGameStore(); const activeId = useGameStore((game) => game.activeIslandId); const [targetId, setTargetId] = useState<IslandId>(activeId);
  const island = state.islands[targetId]; const capacity = islandCapacity(island); const config = ISLAND_CONFIG[targetId];
  const upgrade = islandUpgradeChecklist(state, targetId) as CheckItem[]; const unlock = islandUnlockChecklist(state, targetId) as CheckItem[];
  const missingUpgrade = missingChecklist(upgrade); const missingUnlock = missingChecklist(unlock);
  return <div className="p2-content"><div className="p2-section-head"><div><h3>群岛扩建</h3><p>岛阶提升会扩展网格与经营容量。购岛条件包含等级、资源与发展进度。</p></div><span className="p2-count">{ISLAND_CONFIG[activeId].name} · Tier {state.islands[activeId].tier}</span></div>
    <div className="p2-island-picker">{(Object.keys(ISLAND_CONFIG) as IslandId[]).map((id) => <button type="button" className={targetId === id ? 'active' : ''} key={id} onClick={() => setTargetId(id)}>{ISLAND_CONFIG[id].name}<small>{state.islands[id].unlocked ? 'Tier ' + state.islands[id].tier : '待解锁'}</small></button>)}</div>
    <div className="p2-island-overview"><PixelImage src={config.theme === 'snow' ? ASSETS.textures.snow : config.theme === 'tropical' ? ASSETS.props.palm : config.theme === 'flower' ? ASSETS.props.flower : ASSETS.props.oak} alt="" size={46} /><div><strong>{config.name} · {island.unlocked ? 'Tier ' + island.tier : '未解锁'}</strong><small>{island.gridSize} × {island.gridSize} · 动物 {state.animals.filter((animal) => animal.islandId === targetId).length}/{capacity.animals} · 果树 {Object.keys(island.orchardPlots).length}/{capacity.orchards} · 人员 {state.workers.filter((worker) => worker.islandId === targetId).length}/{capacity.workers}</small></div></div>
    {island.unlocked ? <><Checklist title={island.tier >= 4 ? '已达到最高岛阶' : '下一阶升阶条件'} items={upgrade} /><div className="p2-action-row"><button type="button" className="wood-button primary" disabled={island.tier >= 4 || !upgrade.every((item) => item.met)} title={missingUpgrade || '所有升阶条件均已满足'} onClick={() => feedback(useGameStore.getState().upgradeIsland(targetId), '岛屿升阶完成', missingChecklist(islandUpgradeChecklist(useGameStore.getState(), targetId) as CheckItem[]) || '升阶失败：请重新检查条件。')}>{island.tier >= 4 ? '最高岛阶' : '升至 Tier ' + (island.tier + 1)}</button><button type="button" className="wood-button" disabled={activeId === targetId} onClick={() => useGameStore.getState().setActiveIsland(targetId)}>前往此岛</button></div></> : <><Checklist title="购岛 Checklist" items={unlock} /><button type="button" className="wood-button primary p2-wide-action" disabled={!unlock.every((item) => item.met)} title={missingUnlock || '所有购岛条件均已满足'} onClick={() => { const ok = useGameStore.getState().buyIsland(targetId); feedback(ok, '已购入' + config.name, missingChecklist(islandUnlockChecklist(useGameStore.getState(), targetId) as CheckItem[]) || '购岛失败：请重新检查条件。'); }}>{'购入 ' + config.name + ' · ' + number(config.price) + ' 金币'}</button></>}
  </div>;
}

function PiratePanel({ visitShop }: { visitShop: () => void }) {
  const state = useGameStore(); const raid = useGameStore((game) => game.pirateRaid); const survival = useGameStore((game) => game.survival);
  const wallNow = useNow(true); const now = wallNow + (state.playMode==='online' ? state.serverClockOffsetMs : 0); const mode = state.playMode === 'online' ? raid.effectiveMode : state.offlinePirateMode;
  const cooldown = Math.max(0, Math.ceil((raid.nextEligibleAt - now) / 1000));
  const protectedOnline = state.playMode === 'online' && survival.currentSurvivalSeconds < 604800;
  const cooldownText = Math.floor(cooldown / 60) + ':' + String(cooldown % 60).padStart(2, '0');
  const raidHint = state.level < 2 ? 'Lv.1 期间海盗机制暂停' : survival.fallen ? '请先重建岛屿' : protectedOnline ? '联机新手保护期内无法测试袭击' : cooldown > 0 ? '冷却中，' + cooldownText + ' 后可测试' : '开始一次袭击测试';
  const islands = Object.values(state.islands); const remaining = raid.phase === 'warning' ? Math.max(0, Math.ceil((raid.warningEndsAt - now) / 1000)) : raid.phase === 'raiding' ? Math.max(0, Math.ceil((raid.raidEndsAt - now) / 1000)) : 0;
  return <div className="p2-content"><div className="p2-section-head"><div><h3>海盗袭岛与战报</h3><p>预警持续 30 秒，登岛战斗最长 45 秒。</p></div><span className={'p2-mode-tag ' + mode}>{pirateModeName[mode]}</span></div>
    <div className="p2-hearth-row"><div><span>岛心灯塔{state.collection?.unlockedPerks?.includes('hearth_blessing') && ' · 铭文生效，生命上限 +25%，战败受损 −20%'}</span><strong>{survival.hearthHp} / {survival.hearthMaxHp} HP</strong><div className="p2-hearth-track"><i style={{ width: Math.max(0, Math.min(100, survival.hearthHp / Math.max(1, survival.hearthMaxHp) * 100)) + '%' }} /></div></div><button type="button" className="wood-button" disabled={survival.hearthHp >= survival.hearthMaxHp || state.coins < Math.ceil((survival.hearthMaxHp - survival.hearthHp) / 2)} title="每 1 金币修复 2 点灯塔耐久" onClick={() => useGameStore.getState().repairHearth()}>维修灯塔</button></div>
    {raid.phase === 'warning' || raid.phase === 'raiding' ? <div className="p2-raid-alert"><AlertTriangle size={19} /><div><strong>{raid.phase === 'warning' ? '袭击预警' : '海盗正在登岛'} · {remaining} 秒</strong><small>{raid.pirates.length} 名敌人 · 目标 {ISLAND_CONFIG[raid.targetIslandId ?? state.activeIslandId].name}</small></div><button type="button" className="wood-button" onClick={() => useGameStore.getState().setActiveIsland(raid.targetIslandId ?? state.activeIslandId)}>前往目标</button>{raid.phase === 'warning' && mode !== 'danger' && <button type="button" className="wood-button" onClick={() => useGameStore.getState().payPirateToll()}>支付买路钱</button>}</div> : <div className="p2-raid-ready"><span>守卫 {state.workers.filter((worker) => worker.role === 'guard').length} 名 · 奖励倍率 ×{PIRATE_MODE_CONFIG[mode].reward}</span><button type="button" className="wood-button primary" disabled={state.level < 2 || cooldown > 0 || survival.fallen || protectedOnline} title={raidHint} onClick={() => useGameStore.getState().startPirateRaid(mode)}><Swords size={15} />{cooldown > 0 ? '测试袭击（' + cooldownText + '）' : '测试袭击'}</button></div>}
    {(raid.phase==='warning'||raid.phase==='raiding') && raid.pirates.filter(pirate=>pirate.hp>0).map((pirate) => <div className="p2-pirate-unit" key={pirate.id}><span>{pirate.kind === 'boss' ? '海盗头目' : '海盗'} · HP {pirate.hp}/{pirate.maxHp}</span><button type="button" className="wood-button danger" onClick={() => useGameStore.getState().playerAttack(pirate.id)}>弹弓攻击</button></div>)}
    {raid.lastRaidReport && <section className="p2-report"><h3>最近战报 · {raid.lastRaidReport.outcome === 'victory' ? '防守成功' : '防线失守'}</h3><div className="p2-report-grid"><span>金币变化 <b>{raid.lastRaidReport.coinsDelta > 0 ? '+' : ''}{number(raid.lastRaidReport.coinsDelta)}</b></span><span>建筑损毁 <b>{raid.lastRaidReport.destroyedStructures}</b></span><span>动物伤亡 <b>{raid.lastRaidReport.killedAnimals}</b></span><span>人员伤亡 <b>{raid.lastRaidReport.killedWorkers}</b></span><span>灯塔伤害 <b>{raid.lastRaidReport.hearthDamage} HP</b></span></div></section>}
    <div className="p5-shop-link">
      <MedalBalance medals={state.collection?.medals ?? 0} />
      <button type="button" className="wood-button" onClick={visitShop}>前往勋章商店</button>
    </div>
    <section className="p2-repair-list">
      <h3>损毁设施与纪念木牌</h3>
      {islands.flatMap(island => Object.entries(island.damagedCells).map(([key, damage]) => {
        const config = damage.orchard ? ORCHARD_CONFIG[damage.orchard.treeType] : BUILD_CONFIG[damage.originalType];
        const repairCost = Math.ceil(config.price * 0.4);
        const restoreLevel = !damage.orchard && damage.originalType in BUILDING_UPGRADE_CONFIG ? damage.originalLevel ?? 1 : null;
        return <article className="p2-repair-row" key={island.id + key}>
          <PixelImage src={damage.orchard ? ASSETS.pirates.stump : ASSETS.pirates.ruin} alt={damage.orchard ? '果树残桩' : '废墟'} size={34} />
          <span>{ISLAND_CONFIG[island.id].name} · {config.name} · {key}
            {restoreLevel && <strong>修复后恢复 Lv.{restoreLevel}</strong>}
          </span>
          <div className="p2-inline-actions">
            {island.structures[key]?.type === 'tree_stump_damaged' && <button type="button" className="wood-button"
              title="清理残桩后可在原地重新种植，无退款" onClick={() => state.clearTreeStump(key, island.id)}>清理残桩</button>}
            <button type="button" className="wood-button" disabled={state.coins < repairCost} title="按基础造价的 40% 修复"
              onClick={() => state.repairStructure(key, island.id)}>修复 · {number(repairCost)} 金币</button>
          </div>
        </article>;
      }))}
      {islands.flatMap(island => island.memorials.map(memorial => <article className="p2-repair-row" key={memorial.id}>
        <PixelImage src={ASSETS.pirates.memorial} alt="纪念木牌" size={34} />
        <span>{ISLAND_CONFIG[island.id].name} · {memorial.name}的纪念木牌</span>
        <button type="button" className="wood-button" onClick={() => state.clearMemorial(memorial.id, island.id)}><Trash2 size={14} />清理</button>
      </article>))}
    </section>
    {survival.fallen && <div className="p2-fallen"><strong>岛屿沦陷</strong><span>本轮 {elapsed(survival.currentSurvivalSeconds)} · 最佳 {elapsed(survival.bestSurvivalSeconds)} · 重建 {survival.fallsCount} 次</span><button type="button" className="wood-button danger" onClick={() => { const current = useGameStore.getState(); if (current.playMode === 'online' && current.marketIdentity) void rebuildOnlineIsland(current.marketIdentity).catch((error) => current.addToast('联机重建失败：' + (error instanceof Error ? error.message : '服务暂不可用'), 'warning')); else current.rebuildIsland(); }}>扬帆重建</button></div>}
    <p className="p2-note">治愈：不破坏、不伤亡。普通：存在破坏与伤亡概率。危险：必定破坏与伤亡，不可买路免战。只有防守成功才会掉落装备。</p>
  </div>;
}

function SettingsPanel() {
  const quality = useGameStore((state) => state.qualityTier);
  const sound = useGameStore((state) => state.soundEnabled); const render = useGameStore((state) => state.renderMode);
  const playMode = useGameStore((state) => state.playMode); const pirateMode = useGameStore((state) => state.offlinePirateMode);
  const [confirm, setConfirm] = useState<PirateDifficultyMode | null>(null);
  const pickMode = (mode: PirateDifficultyMode) => { if (mode === pirateMode) return; if (mode === 'cozy') useGameStore.getState().setOfflinePirateMode(mode); else setConfirm(mode); };
  return <div className="p2-content"><section className="p2-setting-section"><h3>显示与声音</h3><div className="p2-setting-row"><div><strong>画质档位</strong><small>F3 查看实时性能</small></div><div className="p2-segment">{([{ id: 'low', label: '流畅' }, { id: 'balanced', label: '均衡' }, { id: 'high', label: '高清' }] as const).map(({ id, label }) => <button type="button" key={id} aria-pressed={quality === id} className={quality === id ? 'active' : ''} onClick={() => useGameStore.getState().setQualityTier(id)}>{label}</button>)}</div></div><div className="p2-setting-row"><div><strong>渲染方式</strong><small>高清多向精灵、立体建筑与柔和海洋</small></div><div className="p2-segment"><button type="button" aria-pressed={render === 'voxel3d'} className={render === 'voxel3d' ? 'active' : ''} onClick={() => useGameStore.getState().setRenderMode('voxel3d')}>经典体素</button><button type="button" aria-pressed={render === 'billboard2d'} className={render === 'billboard2d' ? 'active' : ''} onClick={() => useGameStore.getState().setRenderMode('billboard2d')}>HD-2D 高清</button></div></div><div className="p2-setting-row"><div><strong>音效</strong><small>经营与互动反馈</small></div><button type="button" role="switch" aria-checked={sound} className={'p2-switch' + (sound ? ' on' : '')} onClick={() => useGameStore.getState().setSoundEnabled(!sound)}><i />{sound ? '开启' : '关闭'}</button></div></section>
    <section className="p2-setting-section"><h3>海盗风险</h3>{playMode === 'online' ? <p className="p2-note">联机风险档位由服务端存活时间决定：{pirateModeName[useGameStore.getState().pirateRaid.effectiveMode]}。</p> : <><div className="p2-mode-options">{(['cozy', 'normal', 'danger'] as PirateDifficultyMode[]).map((mode) => <button type="button" className={'p2-mode-choice ' + mode + (pirateMode === mode ? ' selected' : '')} aria-pressed={pirateMode === mode} key={mode} onClick={() => pickMode(mode)}><PixelImage src={PIRATE_MODE_CONFIG[mode].icon} size={32} /><span><strong>{pirateModeName[mode]}</strong><small>{mode === 'cozy' ? '无破坏、无伤亡，可支付买路钱' : mode === 'normal' ? '35% 设施破坏 · 25% 动物伤亡' : '必定破坏与伤亡 · 不可买路'}</small></span></button>)}</div>{confirm && <div className="p2-risk-confirm" role="alert"><AlertTriangle size={20} /><div><strong>切换至{pirateModeName[confirm]}模式？</strong><span>{confirm === 'danger' ? '袭击失利将造成确定性的建筑损毁、动物伤亡和灯塔伤害。' : '袭击可能损毁设施、造成动物伤亡并损害灯塔。'}</span><div><button type="button" className="wood-button" onClick={() => setConfirm(null)}>取消</button><button type="button" className="wood-button danger" onClick={() => { useGameStore.getState().setOfflinePirateMode(confirm); setConfirm(null); }}>确认切换</button></div></div></div>}</>}</section>
    <section className="p2-setting-section"><h3>存档模式</h3><div className="p2-setting-row"><div><strong>{playMode === 'offline' ? '单机本地档' : '联机云端档'}</strong><small>{playMode === 'offline' ? '自动保存到本机' : '账号与云存档独立隔离'}</small></div><button type="button" className="wood-button" onClick={() => { const next = playMode === 'offline' ? 'online' : 'offline'; const state = useGameStore.getState(); if (state.playMode === 'online' && state.marketIdentity) { cacheOnlineProgress(); void syncOnlineSave(state.marketIdentity).catch(() => undefined).finally(() => useGameStore.getState().setPlayMode('offline')); } else { state.setPlayMode(next); if (next === 'online') state.openOnlineModal('overview'); } }}>切换至{playMode === 'offline' ? '联机' : '单机'}</button></div><button type="button" className="wood-button" onClick={() => { const state = useGameStore.getState(); if (state.playMode === 'online' && state.marketIdentity) void syncOnlineSave(state.marketIdentity).then(() => state.addToast('云端进度已保存。', 'success')).catch((error) => state.addToast('进度已缓存，待重连同步：' + String(error), 'warning')); else { useGameStore.setState({ lastSavedAt: Date.now() }); state.addToast('海岛进度已保存。', 'success'); } }}>立即保存</button></section>
  </div>;
}

function PanelNotice() {
  const notices = useGameStore(state => state.toasts);
  const [existing] = useState(() => new Set(notices.map(item => item.id)));
  return <div className="p5-notices" role="status">
    {notices.filter(item => !existing.has(item.id)).slice(-2).map(item => <span key={item.id} className={item.tone}>{item.message}</span>)}
  </div>;
}

function ManagementDialog({ selected }: { selected: NonNullable<PanelTab> }) {
  const openPanel = useGameStore(state => state.openPhase2Panel);
  const [page, setPage] = useState<WarehousePage>('stock');
  const title = tabs.find(tab => tab.id === selected)?.label;
  const visitShop = () => {
    setPage('shop');
    openPanel('inventory');
  };
  return <ModalFrame title={'海岛经营 · ' + title} onClose={closePanel} wide>
    <div className="p2-shell p5-management">
      <nav className="p2-tabs" role="tablist" aria-label="经营面板分页">
        {tabs.map(({ id, label, icon: Icon }) => <button type="button" role="tab" aria-selected={selected === id}
          className={selected === id ? 'active' : ''} key={id} onClick={() => openPanel(id)}>
          <Icon size={17} /><span>{label}</span>
        </button>)}
      </nav>
      <div key={selected} className="p2-panel-body" role="tabpanel" aria-label={title}>
        {selected === 'inventory' && <WarehousePanel page={page} onChange={setPage} />}
        {selected === 'animals' && <AnimalPanel />}
        {selected === 'orchard' && <OrchardPanel />}
        {selected === 'workers' && <WorkersPanel />}
        {selected === 'island' && <IslandPanel />}
        {selected === 'pirates' && <PiratePanel visitShop={visitShop} />}
        {selected === 'settings' && <SettingsPanel />}
      </div>
    </div>
    <PanelNotice key={selected} />
  </ModalFrame>;
}

export function Phase2Panel() {
  const selected = useGameStore(state => state.activeModal === 'phase2' ? state.phase2Panel : null);
  return selected ? <ManagementDialog selected={selected} /> : null;
}
