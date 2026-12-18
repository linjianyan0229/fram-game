import { useState } from 'react';
import { MessageCircle, UserPlus, UserRound } from 'lucide-react';
import { type AvatarId, type MarketCategory, type PlayerProfile } from '../../../shared/protocol';
import { ASSETS } from '../../config/assets';
import { EQUIPMENT_CONFIG } from '../../config/gameConfig';
import { ITEM_NAMES } from '../../engine/items';
import { sendFriendRequest } from '../../engine/onlineApi';
import { useGameStore } from '../../store/useGameStore';
import type { MarketIdentity } from '../../types/game';
import { PixelImage } from './uiShared';

export const avatarLabels: Record<AvatarId, string> = {
  merchant_captain: '船长', rancher: '牧工', gardener: '园丁', guard: '卫兵',
  sheep: '绵羊', cow: '奶牛', alpaca: '羊驼', deer: '梅花鹿',
};
export const avatarIcons: Record<AvatarId, string> = {
  merchant_captain: ASSETS.captain, rancher: ASSETS.workers.rancher,
  gardener: ASSETS.workers.gardener, guard: ASSETS.workers.guard,
  sheep: ASSETS.animals.sheep.adultIdle, cow: ASSETS.animals.cow.adultIdle,
  alpaca: ASSETS.animals.alpaca.adultIdle, deer: ASSETS.animals.deer.adultIdle,
};
export const marketCategories: Array<{ id: MarketCategory | ''; label: string }> = [
  { id: '', label: '全部' }, { id: 'produce', label: '畜牧产物' }, { id: 'fruit', label: '水果' },
  { id: 'golden', label: '黄金产物' }, { id: 'equipment', label: '装备' },
];
export { marketBasePrices, marketPriceRange } from '../../../shared/market';
export const itemName = (id: string) => (ITEM_NAMES as Record<string, string>)[id] ?? EQUIPMENT_CONFIG[id]?.name ?? id;
export const categoryFor = (id: string): MarketCategory => {
  if (EQUIPMENT_CONFIG[id]) return 'equipment';
  if (id.startsWith('golden_')) return 'golden';
  return ['apple', 'orange', 'coconut', 'peach'].includes(id) ? 'fruit' : 'produce';
};
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : '联机操作失败，请重试。';
export const elapsed = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds));
  if (value >= 86400) return `${Math.floor(value / 86400)}天 ${Math.floor(value % 86400 / 3600)}小时`;
  if (value >= 3600) return `${Math.floor(value / 3600)}小时 ${Math.floor(value % 3600 / 60)}分`;
  return `${Math.floor(value / 60)}分`;
};

export function PlayerAvatar({ name = '', avatarId, size = 42, loading = false }: { name?: string; avatarId?: string; size?: number; loading?: boolean }) {
  const image = avatarIcons[avatarId as AvatarId] ?? avatarIcons.merchant_captain;
  return <span className="p4-avatar" style={{ width: size, height: size }}>
    {loading ? <UserRound aria-label="正在加载岛主头像" color="#22546a" size={24} /> : <PixelImage src={image} alt={name} size={size - 8} />}
  </span>;
}

export function PlayerMenu({ player, identity, children }: {
  player: Pick<PlayerProfile, 'id' | 'nickname'>; identity: MarketIdentity; children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const invite = async () => {
    setBusy(true);
    try {
      const result = await sendFriendRequest(identity, player.id);
      useGameStore.getState().addToast(result.status === 'accepted' ? '已成为好友。' : '好友申请已发送。', 'success');
      setOpen(false);
    } catch (error) { useGameStore.getState().addToast(errorMessage(error), 'warning'); }
    finally { setBusy(false); }
  };
  if (player.id === identity.id) return <span>{children ?? player.nickname}</span>;
  return <span className="p4-player-menu">
    <button type="button" className="p4-link-button" aria-expanded={open} onClick={() => setOpen(!open)}>{children ?? player.nickname}</button>
    {open && <span className="p4-player-popover">
      <strong>{player.nickname}</strong>
      <button type="button" disabled={busy} onClick={() => void invite()}><UserPlus size={14} />加好友</button>
      <button type="button" onClick={() => { useGameStore.getState().openOnlineModal('chat', player.id); setOpen(false); }}><MessageCircle size={14} />私聊</button>
      <button type="button" onClick={() => setOpen(false)}>关闭名片</button>
    </span>}
  </span>;
}
