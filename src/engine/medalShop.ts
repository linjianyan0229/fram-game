import { ASSETS } from '../config/assets';
import type { GameState, MedalItemId } from '../types/game';
import { hasCraftBlueprint, MASTER_BLUEPRINTS } from './collection';

export const MILESTONES = [
  { count: 6, name: '初探群岛', medals: 1, coins: 300 },
  { count: 12, name: '博物岛主', medals: 2, coins: 800 },
  { count: 20, name: '万象大亨', medals: 4, coins: 2000 },
];

export const MEDAL_SHOP: { id: MedalItemId; name: string; icon: string; description: string; medals: number; coins: number }[] = [
  { id: 'golden_feed_bag', name: '星辉秘制饲料', icon: ASSETS.icons.golden_feed, medals: 2, coins: 300,
    description: '在动物卡投喂全岛，饱食和心情回满，下次必产黄金。' },
  { id: 'worker_promote_scroll', name: '雇员进修卷轴', icon: ASSETS.icons.promote_scroll, medals: 3, coins: 600,
    description: '在人员页为一位雇员提升一档品质，最高至大师。' },
  { id: 'hearth_blessing', name: '灯塔强化铭文', icon: ASSETS.icons.hearth_rune, medals: 4, coins: 1000,
    description: '主岛火塘生命上限 +25%，战败时火塘受损减少 20%。' },
  { id: 'deco_lighthouse_mini', name: '海港迷你灯塔（蓝图）', icon: ASSETS.icons.lighthouse_mini, medals: 6, coins: 1500,
    description: '解锁建造，周围 2 格内动物心情恢复加快 50%。' },
  { id: 'deco_golden_gate', name: '鎏金荣誉栅栏门（蓝图）', icon: ASSETS.icons.golden_gate, medals: 8, coins: 2000,
    description: '解锁雇员专用门，闭合围栏内动物产速提升至 1.35×。' },
  { id: 'blueprint_master_bundle', name: '提前解锁大师蓝图', icon: ASSETS.icons.order_board, medals: 10, coins: 0,
    description: 'Lv.4 起提前解锁海盗王弯刀和航海船长帽，Lv.6 自动获得。' },
];

export function medalItemStatus(state: GameState, id: MedalItemId) {
  const item = MEDAL_SHOP.find(entry => entry.id === id);
  if (!item) return '商品不存在';
  if (state.collection?.unlockedPerks?.includes(id)) return '已拥有';
  if (id === 'blueprint_master_bundle') {
    if (MASTER_BLUEPRINTS.every(key => hasCraftBlueprint(state, key))) return '已拥有';
    if (state.level < 4) return '需 Lv.4';
  }
  if ((state.collection?.medals ?? 0) < item.medals) return '勋章不足';
  return state.coins < item.coins ? '金币不足' : null;
}
