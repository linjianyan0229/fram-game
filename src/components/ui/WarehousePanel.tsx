import { useId } from 'react';
import { BookOpen, Check, LockKeyhole, PackageOpen, Store } from 'lucide-react';
import { ASSETS, EQUIPMENT_ICON, PRODUCE_ICON } from '../../config/assets';
import { EQUIPMENT_CONFIG, ORCHARD_CONFIG, SPECIES_CONFIG } from '../../config/gameConfig';
import { collectionFor, MASTER_BLUEPRINTS } from '../../engine/collection';
import { ITEM_IDS, ITEM_NAMES } from '../../engine/items';
import { MEDAL_SHOP, medalItemStatus, MILESTONES } from '../../engine/medalShop';
import { useGameStore } from '../../store/useGameStore';
import type { GameState, MedalItemId, OrchardTreeType, ProduceType, Species } from '../../types/game';
import { number, PixelImage } from './uiShared';

const pages = [
  { id: 'stock', label: '库存清单', icon: PackageOpen },
  { id: 'catalog', label: '海岛图鉴', icon: BookOpen },
  { id: 'shop', label: '勋章商店', icon: Store },
] as const;
export type WarehousePage = typeof pages[number]['id'];

const groups: { name: string; items: ProduceType[] }[] = [
  { name: '畜牧产物', items: Object.values(SPECIES_CONFIG).map(item => item.produce) },
  { name: '水果', items: Object.values(ORCHARD_CONFIG).map(item => item.fruit) },
  { name: '黄金产物', items: ITEM_IDS.filter(id => id.startsWith('golden_')) },
  { name: '有机肥', items: ['fertilizer'] },
];
const catalog = [
  { name: '动物', entries: Object.entries(SPECIES_CONFIG).map(([id, item]) => ({ id, name: item.name, icon: ASSETS.animals[id as Species].adultIdle })) },
  { name: '果树', entries: Object.entries(ORCHARD_CONFIG).map(([id, item]) => ({ id, name: item.name, icon: ASSETS.orchard[id as OrchardTreeType] })) },
  { name: '装备', entries: Object.entries(EQUIPMENT_CONFIG).map(([id, item]) => ({ id, name: item.name, icon: EQUIPMENT_ICON[id] })) },
];
const catalogSize = catalog.reduce((sum, group) => sum + group.entries.length, 0);

export function MedalBalance({ medals }: { medals: number }) {
  return <span className="p5-balance"><PixelImage src={ASSETS.icons.medal} size={25} />护岛勋章 ×{number(medals)}</span>;
}

function Currencies({ medals, coins }: { medals: number; coins: number }) {
  return <span className="p5-currencies">
    <span><PixelImage src={ASSETS.icons.medal} alt="护岛勋章" size={21} />×{number(medals)}</span>
    {coins > 0 && <span><PixelImage src={ASSETS.icons.coin} alt="金币" size={17} />{number(coins)}</span>}
  </span>;
}

function Stock() {
  const inventory = useGameStore(state => state.inventory);
  const equipmentCount = useGameStore(state => state.equipmentBag.length);
  const items = useGameStore(state => state.specialItems);
  return <>
    {groups.map(group => <section key={group.name}>
      <h3>{group.name}</h3>
      <div className="p2-storage-grid">{group.items.map(id =>
        <div className="p2-storage-item" key={id} data-golden={id.startsWith('golden_')}>
          <PixelImage src={PRODUCE_ICON[id]} size={30} /><span>{ITEM_NAMES[id]}</span><strong>×{number(inventory[id] ?? 0)}</strong>
        </div>)}
      </div>
    </section>)}
    <div className="p2-inventory-strip">
      <span><PixelImage src={ASSETS.icons.golden_feed} size={24} />星辉秘制饲料 ×{number(items?.golden_feed_bag ?? 0)}</span>
      <span><PixelImage src={ASSETS.icons.promote_scroll} size={24} />雇员进修卷轴 ×{number(items?.worker_promote_scroll ?? 0)}</span>
      <span><PixelImage src={ASSETS.icons.chest} size={24} />装备背包 {equipmentCount} 件</span>
    </div>
    <p className="p2-note">在「畜牧」投喂全岛，在「人员」使用卷轴、打造和穿戴装备。</p>
  </>;
}

function Catalog({ records }: { records: NonNullable<GameState['collection']> }) {
  const found = records.discovered.length;
  const claim = useGameStore(state => state.claimMilestone);
  return <>
    <section className="p5-milestones">
      <h3>图鉴里程碑 <span>已发现 {found} / {catalogSize}</span></h3>
      <div className="p5-rewards">{MILESTONES.map(({ count, name, medals, coins }) => {
        const claimed = records.claimedMilestones?.includes(count);
        const locked = found < count;
        return <article key={count} data-ready={!claimed && !locked}>
          <strong>{name} <small>{count} / {catalogSize}</small></strong>
          <Currencies medals={medals} coins={coins} />
          <button type="button" className="wood-button" disabled={claimed || locked} onClick={() => claim(count)}
            title={claimed ? '奖励已领取' : locked ? '还需发现 ' + (count - found) + ' 项' : '领取「' + name + '」奖励'}>
            {claimed ? <><Check size={15} />已领取</> : locked ? <><LockKeyhole size={13} />还差 {count - found} 项</> : '领取奖励'}
          </button>
        </article>;
      })}</div>
    </section>
    {catalog.map(({ name, entries }) => <section key={name}>
      <h3>{name} <span>{entries.filter(entry => records.discovered.includes(entry.id)).length} / {entries.length}</span></h3>
      <div className="p2-storage-grid">{entries.map(({ id, name, icon }) => {
        const known = records.discovered.includes(id);
        return <div className="p2-storage-item p5-entry" key={id} data-known={known}>
          <PixelImage src={icon} size={32} /><span>{name}</span>
          {known ? <Check aria-label="已发现" size={16} /> : <LockKeyhole aria-label="未发现" size={14} />}
        </div>;
      })}</div>
    </section>)}
    <div className="p5-blueprints">
      <strong>大师蓝图 {records.blueprints.length} / {MASTER_BLUEPRINTS.length}</strong>
      <span>{records.blueprints.map(id => EQUIPMENT_CONFIG[id].name).join('、') || '尚未解锁'}</span>
      {records.blueprints.length < MASTER_BLUEPRINTS.length && <span>Lv.6 自动获得，Lv.4 起可在勋章商店提前解锁。</span>}
      <p className="p2-note">扬帆重建后，图鉴、蓝图、勋章、永久权益和领奖记录都会保留。</p>
    </div>
  </>;
}

function itemLabel(id: MedalItemId, items: GameState['specialItems']) {
  if (id === 'golden_feed_bag' || id === 'worker_promote_scroll') return '持有 ×' + number(items?.[id] ?? 0) + ' · 不限购';
  return '永久解锁 · 限购 1 次';
}

function Shop() {
  const state = useGameStore();
  return <>
    <div className="p5-shop-grid">{MEDAL_SHOP.map(item => {
      const status = medalItemStatus(state, item.id);
      return <article key={item.id} className="p5-shop-item" data-owned={status === '已拥有'}>
        <PixelImage src={item.icon} size={61} />
        <div><h3>{item.name}</h3><small>{itemLabel(item.id, state.specialItems)}</small></div>
        <p>{item.description}{item.id === 'deco_golden_gate' && '可补差价替换木栅栏或木栅栏门。'}</p>
        <footer>
          <Currencies medals={item.medals} coins={item.coins} />
          <button type="button" className="wood-button" disabled={status !== null} title={status ?? '购买' + item.name}
            onClick={() => state.buyMedalItem(item.id)}>{status ?? '购买'}</button>
        </footer>
      </article>;
    })}</div>
    <p className="p2-note">完成海港精选委托、领取全清宝箱或达成图鉴里程碑，都能获得护岛勋章。</p>
  </>;
}

export function WarehousePanel({ page, onChange }: { page: WarehousePage; onChange: (page: WarehousePage) => void }) {
  const id = useId();
  const state = useGameStore();
  const records = collectionFor(state);
  const canClaim = MILESTONES.some(({ count }) => records.discovered.length >= count && !records.claimedMilestones?.includes(count));
  return <div className="p5-warehouse">
    <div className="p5-warehouse-head">
      <div className="p5-pages" role="tablist" aria-label="仓库与图鉴分页">
        {pages.map(({ id: key, label, icon: Icon }) => <button key={key} id={id + key} type="button" role="tab"
          aria-selected={page === key} aria-controls={id} onClick={() => onChange(key)}>
          <Icon size={16} />{label}{key === 'catalog' && canClaim && <i aria-hidden="true" title="有里程碑奖励可领取" />}
        </button>)}
      </div>
      <div className="p5-wallet" aria-live="polite">
        <span><PixelImage src={ASSETS.icons.coin} size={18} />{number(state.coins)} 金币</span>
        <MedalBalance medals={records.medals} />
      </div>
    </div>
    <div key={page} className="p5-warehouse-body" role="tabpanel" id={id} aria-labelledby={id + page}>
      {page === 'stock' ? <Stock /> : page === 'catalog' ? <Catalog records={records} /> : <Shop />}
    </div>
  </div>;
}
