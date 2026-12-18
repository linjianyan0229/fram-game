import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { EQUIPMENT_CONFIG } from '../../config/gameConfig';
import { ASSETS, EQUIPMENT_ICON, PRODUCE_ICON } from '../../config/assets';
import { ITEM_NAMES } from '../../engine/items';
import { marketBasePrices, marketPriceRange } from '../../../shared/market';
import { PixelImage } from './uiShared';

const rarityNames = { common: '普通', uncommon: '精良', rare: '稀有', epic: '史诗' } as const;
const rarityClass = { common: 'common', uncommon: 'uncommon', rare: 'rare', epic: 'epic' } as const;

export function itemMarketLabel(itemId: string) {
  const base = marketBasePrices[itemId.replace(/^equipment:/, '')];
  if (base === undefined) return;
  const { minPrice, maxPrice } = marketPriceRange(base);
  return `市场基准价 ${base} 金币 · 市场区间 ${minPrice}–${maxPrice} 金币`;
}

export function ItemIconBadge({ itemId, quantity, size = 52, title }: { itemId: string; quantity?: number; size?: number; title?: string }) {
  const [detail, setDetail] = useState<{ left: number; top: number } | null>(null);
  const detailId = useId();
  const templateId = itemId.startsWith('equipment:') ? itemId.slice('equipment:'.length) : itemId;
  const equipment = EQUIPMENT_CONFIG[templateId];
  const name = (ITEM_NAMES as Record<string, string>)[itemId] ?? equipment?.name ?? itemId;
  const icon = EQUIPMENT_ICON[templateId] ?? (PRODUCE_ICON as Record<string, string>)[itemId] ?? ASSETS.icons.chest;
  const golden = itemId.startsWith('golden_');
  const marketLabel = itemMarketLabel(itemId);
  const role = equipment ? { any: '全部职业', rancher: '牧场牧工', gardener: '果园园丁', guard: '护岛卫兵' }[equipment.role] : '';
  const label = equipment ? `${name} · ${rarityNames[equipment.rarity]} · ${equipment.slot === 'weapon' ? '工具 / 武器' : equipment.slot === 'hat' ? '帽饰' : '护符 / 护具'} · ${role}${equipment.bonus ? ` · ${equipment.bonus}` : ''}${equipment.attack ? ` · 攻击 +${equipment.attack}` : ''}${equipment.defense ? ` · 防御 +${equipment.defense}` : ''}${equipment.efficiency ? ` · 效率 +${Math.round(equipment.efficiency * 100)}%` : ''}` : `${name}${golden ? ' · 黄金品质' : ''}`;
  const className = equipment ? `item-icon-badge rarity-${rarityClass[equipment.rarity]}` : `item-icon-badge${golden ? ' golden' : ''}`;
  const showDetail = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    setDetail({ left: Math.max(8, Math.min(box.left, window.innerWidth - 250)), top: box.bottom + 8 + 154 > window.innerHeight ? Math.max(8, box.top - 154) : box.bottom + 8 });
  };
  return <span className={className} style={{ width: size, height: size }} title={title ?? label} aria-label={label} aria-describedby={detail ? detailId : undefined} role="img" tabIndex={0}
    onMouseEnter={event => showDetail(event.currentTarget)} onMouseLeave={() => setDetail(null)}
    onFocus={event => showDetail(event.currentTarget)} onBlur={() => setDetail(null)}
    onClick={event => { if (!equipment) return; if (detail) setDetail(null); else showDetail(event.currentTarget); }}>
    <PixelImage src={icon} alt="" size={Math.round(size * 0.72)} />
    {golden && <span className="item-icon-star" aria-hidden="true">★</span>}
    {(quantity ?? 0) > 1 && <span className="item-icon-quantity">×{quantity}</span>}
    {detail && createPortal(<aside id={detailId} role="tooltip" className="item-icon-tooltip" style={{ position: 'fixed', left: detail.left, top: detail.top, zIndex: 3000, pointerEvents: 'none', width: 234, padding: 12, border: '1px solid #bc9a65', borderRadius: 10, background: '#fff8e9', color: '#46382b', boxShadow: '0 6px 24px #172f4250', fontSize: 12 }}>
      <strong>{name}{golden ? ' ★ 黄金品质' : equipment ? ` · ${rarityNames[equipment.rarity]}` : ''}</strong>
      <p style={{ margin: '6px 0' }}>{equipment ? label.slice(name.length + 3) : '牧场与果园产物'}</p>
      {marketLabel && <div>{marketLabel}</div>}
    </aside>, document.body)}
  </span>;
}
