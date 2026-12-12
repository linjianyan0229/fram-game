import type { ProduceType } from '../types/game';
import { baseItemPrice } from './economy';
export const ITEM_NAMES: Record<ProduceType, string> = {
  egg: '鲜鸡蛋', wool: '羊毛', milk: '牛奶', truffle: '黑松露', alpaca_wool: '彩云绒', dewdrop: '晨露结晶', apple: '红苹果', orange: '甜香橙', coconut: '冰椰子', peach: '金桃', fertilizer: '有机肥',
  golden_egg: '金鸡蛋', golden_wool: '金羊毛', golden_milk: '醇金奶', golden_truffle: '白松露', golden_alpaca_wool: '霓虹绒', golden_dewdrop: '星辉露', golden_apple: '黄金苹果', golden_orange: '黄金香橙', golden_coconut: '黄金椰子', golden_peach: '黄金仙桃',
};
export const ITEM_IDS = Object.keys(ITEM_NAMES) as ProduceType[];
export const ITEM_PRICES = Object.fromEntries(ITEM_IDS.map(id => [id, baseItemPrice(id)])) as Record<ProduceType, number>;
export const emptyInventory = () => Object.fromEntries(ITEM_IDS.map(id => [id, 0])) as Record<ProduceType, number>;
