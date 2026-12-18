import { ORCHARD_CONFIG, SPECIES_CONFIG } from '../config/gameConfig';
import type { DailyOrder, DailyOrdersState, GameState, Inventory, ProduceType } from '../types/game';
import { baseItemPrice } from './economy';

type Clock = Pick<GameState, 'playMode' | 'serverClockOffsetMs'>;
const dayMs = 86_400_000;
const shanghaiTime = (state: Clock, at: number) => at + state.serverClockOffsetMs + 8 * 3600_000;
const pad = (n: number) => String(n).padStart(2, '0');

export function dateKey(state: Clock, at: number) {
  if (state.playMode === 'online') return new Date(shanghaiTime(state, at)).toISOString().slice(0, 10);
  const local = new Date(at);
  return [local.getFullYear(), pad(local.getMonth() + 1), pad(local.getDate())].join('-');
}

export function minutesToReset(state: Clock, at: number) {
  if (state.playMode === 'online') return Math.ceil((dayMs - shanghaiTime(state, at) % dayMs) / 60000);
  const midnight = new Date(at);
  midnight.setHours(24, 0, 0, 0);
  return Math.ceil((midnight.getTime() - at) / 60000);
}

// Each slot has its own stream so refreshing one never changes the other quotes.
function randomInt(seed: string) {
  let hash = 2166136261;
  for (const c of seed) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (length: number) => {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    return Math.floor(((hash >>> 0) / 4294967296) * length);
  };
}
function pool(level: number) {
  const livestock = Object.values(SPECIES_CONFIG).filter(item => item.level <= level).map(item => item.produce);
  const fruits = Object.values(ORCHARD_CONFIG).filter(item => item.level <= level).map(item => item.fruit);
  return { livestock, fruits, all: [...livestock, ...fruits] };
}

export function generateOrder(dateKey: string, level: number, slot: DailyOrder['slot'], rerollNonce = 0): DailyOrder {
  const id = [dateKey, level, slot, rerollNonce].join(':');
  const random = randomInt(id);
  const { livestock, fruits, all } = pool(level);
  const choose = (items: ProduceType[]) => items[random(items.length)];
  const regular = (items: ProduceType[]) => ({ itemId: choose(items), required: 4 + random(7) });
  let requirements = [regular(all)];
  if (slot === 1 && fruits.length) requirements = [regular(livestock), regular(fruits)];
  if (slot === 2 && level >= 4) {
    requirements = [{ itemId: ('golden_' + choose(all)) as ProduceType, required: 1 + random(2) }];
  }
  const base = requirements.reduce((sum, item) => sum + item.required * baseItemPrice(item.itemId), 0);
  return {
    id, slot, tier: (['basic', 'advanced', 'featured'] as const)[slot],
    title: ['港湾早餐补给', fruits.length ? '果园鲜果急单' : '远航船队补给', '商会珍品征集'][slot],
    requirements, completed: false,
    rewardCoins: Math.round(base * [1.45, 1.55, 1.7][slot]),
    rewardXp: [40, 70, 110][slot] + level * (slot + 1) * 5,
    ...(slot === 2 ? { rewardMedals: 1 } : { rewardItems: { fertilizer: 2 + slot } }),
  };
}

export function generateDailyOrders(dateKey: string, level: number): DailyOrdersState {
  const { all } = pool(level);
  const target = all[randomInt(dateKey + ':' + level + ':special')(all.length)];
  return {
    dateKey, orders: ([0, 1, 2] as const).map(slot => generateOrder(dateKey, level, slot)),
    freeRerollsLeft: 1, paidRerollsUsed: 0, bonusClaimed: false,
    special: { dateKey, target, multiplier: 1.5, limit: 20, sold: 0 },
  };
}

export function currentDailyOrders(state: Clock & { level: number; dailyOrders?: DailyOrdersState }, at: number) {
  const key = dateKey(state, at);
  const daily = state.dailyOrders;
  return daily?.dateKey === key && daily.special?.dateKey === key && daily.orders?.length === 3
    ? daily : generateDailyOrders(key, state.level);
}

export function missingRequirement(order: DailyOrder, inventory: Inventory) {
  return order.requirements.find(item => (inventory[item.itemId] ?? 0) < item.required);
}

export function reroll(daily: DailyOrdersState, id: string, level: number, coins: number) {
  const old = daily.orders.find(order => order.id === id);
  const free = daily.freeRerollsLeft > 0;
  if (!old || old.completed || (!free && (daily.paidRerollsUsed >= 2 || coins < 50))) return null;
  const nonce = 2 - daily.freeRerollsLeft + daily.paidRerollsUsed;
  const next = generateOrder(daily.dateKey, level, old.slot, nonce);
  // A paid reroll should always visibly change at least one requirement.
  if (next.requirements.length === old.requirements.length && next.requirements.every((item, i) =>
    item.itemId === old.requirements[i].itemId && item.required === old.requirements[i].required)) {
    const first = next.requirements[0];
    first.required = first.itemId.startsWith('golden_') ? 3 - first.required : 4 + (first.required - 3) % 7;
    const total = next.requirements.reduce((sum, item) => sum + item.required * baseItemPrice(item.itemId), 0);
    next.rewardCoins = Math.round(total * [1.45, 1.55, 1.7][next.slot]);
  }
  return {
    coins: coins - (free ? 0 : 50),
    dailyOrders: { ...daily, orders: daily.orders.map(order => order.id === id ? next : order),
      freeRerollsLeft: 0, paidRerollsUsed: daily.paidRerollsUsed + Number(!free) },
  };
}
