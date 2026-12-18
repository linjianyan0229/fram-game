import { isDeepStrictEqual } from 'node:util';
import { BUILDING_UPGRADE_CONFIG, EQUIPMENT_CONFIG, ISLAND_CONFIG, ORCHARD_CONFIG, SPECIES_CONFIG, type CoreBuilding } from '../../src/config/gameConfig';
import { structureRefund } from '../../src/engine/buildings';
import { dateKey, generateDailyOrders, reroll } from '../../src/engine/dailyOrders';
import { MEDAL_SHOP, MILESTONES } from '../../src/engine/medalShop';
import type { DailyOrdersState } from '../../src/types/game';
import { ApiError, gameState, isRecord, readInventory, record, type JsonRecord } from './domain';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ApiError(422, 'SAVE_REJECTED', message, { reason: message });
}

function count(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max, 'invalid progress counter');
  return value;
}

const rerollsUsed = (daily: DailyOrdersState) => 1 - daily.freeRerollsLeft + daily.paidRerollsUsed;

// At most three rolls per day. A slot may be rolled several times between
// syncs and the player may level up. Reuse the game's tie breaking rule.
function matchesBoard(board: DailyOrdersState, next: DailyOrdersState, level: number, maxLevel: number): boolean {
  const remaining = rerollsUsed(next) - rerollsUsed(board);
  const changed = board.orders.filter((order, slot) => order.id !== next.orders[slot].id);
  if (changed.length > remaining || changed.some(order => order.completed)) return false;
  if (!remaining) return board.orders.every((order, slot) => {
    const incoming = next.orders[slot];
    return (!order.completed || incoming.completed) && isDeepStrictEqual({ ...order, completed: incoming.completed }, incoming);
  });
  for (const order of changed) {
    for (let atLevel = level; atLevel <= maxLevel; atLevel++) {
      const rolled = reroll(board, order.id, atLevel, 50);
      if (rolled && matchesBoard(rolled.dailyOrders, next, atLevel, maxLevel)) return true;
    }
  }
  return false;
}

type Spent = Map<string, number>;
function deliveries(orders: DailyOrdersState['orders'], spent: Spent = new Map()) {
  for (const order of orders) {
    for (const { itemId, required } of order.requirements) spent.set(itemId, (spent.get(itemId) ?? 0) + required);
  }
  return spent;
}

function stockCheck(before: JsonRecord, after: JsonRecord) {
  const inventory = readInventory(before);
  const remaining = readInventory(after);
  const harvested = count(record(after.stats).totalHarvested ?? 0) - count(record(before.stats).totalHarvested ?? 0);
  return (spent: Spent) => {
    let missing = 0;
    for (const [id, units] of spent) missing += Math.max(0, units + (remaining[id] ?? 0) - (inventory[id] ?? 0));
    return missing <= Math.max(0, harvested);
  };
}

// A tick replaces yesterday's board, but earned XP, coins and medals survive.
// Only count rewards supported by the remaining stock and stats after today's
// deliveries. Yesterday's unsynced rerolls use the same bounded search as today's.
function pendingMedals(board: DailyOrdersState, level: number, maxLevel: number, canDeliver: (orders: DailyOrdersState['orders'], chest: boolean) => boolean): number {
  if (board.bonusClaimed) return 0;
  const pending = board.orders.filter(order => !order.completed);
  const featured = !board.orders[2].completed;
  if (canDeliver(pending, true)) return Number(featured) + 1;
  let medals = Number(featured && canDeliver([board.orders[2]], false));
  if (rerollsUsed(board) < 3) {
    for (const order of pending) {
      for (let atLevel = level; atLevel <= maxLevel; atLevel++) {
        const rolled = reroll(board, order.id, atLevel, 50);
        if (!rolled) continue;
        medals = Math.max(medals, pendingMedals(rolled.dailyOrders, atLevel, maxLevel, canDeliver));
        if (medals === Number(featured) + 1) return medals;
      }
    }
  }
  return medals;
}

interface DailyProgress {
  medals: number;
  extraChestCoins: number;
  previousSale?: { target: string; sold: number };
}

const onlineClock = { playMode: 'online', serverClockOffsetMs: 0 } as const;
function validateDaily(before: JsonRecord, after: JsonRecord, now: number, lastSyncAt: number, level: number, maxLevel: number): DailyProgress {
  const result: DailyProgress = { medals: 0, extraChestCoins: 0 };
  const value = after.dailyOrders;
  if (value === undefined || isDeepStrictEqual(value, before.dailyOrders)) return result;
  const today = dateKey(onlineClock, now);
  const yesterday = dateKey(onlineClock, now - 86_400_000);
  const crossing = dateKey(onlineClock, lastSyncAt) === yesterday;
  const previous = before.dailyOrders as DailyOrdersState | undefined;
  // A snapshot sent just before midnight can arrive just after it. A successful
  // write advances last_sync_at, so no further changes to yesterday are allowed.
  check(isRecord(value) && (value.dateKey === today || (crossing && value.dateKey === yesterday))
    && (!previous || previous.dateKey <= value.dateKey)
    && isRecord(value.special) && value.special.dateKey === value.dateKey
    && value.special.limit === 20 && value.special.multiplier === 1.5 && typeof value.bonusClaimed === 'boolean'
    && Array.isArray(value.orders) && value.orders.length === 3
    && value.orders.every(order => isRecord(order) && typeof order.completed === 'boolean'), 'invalid daily orders');
  const paid = count(value.paidRerollsUsed, 2);
  check(!count(value.freeRerollsLeft, 1) || !paid, 'paid reroll before free reroll');
  const sold = count(value.special.sold, 20);
  const next = value as unknown as DailyOrdersState;
  const old = previous?.dateKey === next.dateKey ? previous : undefined;
  check(sold >= (old?.special.sold ?? 0) && (!old?.bonusClaimed || next.bonusClaimed)
    && (!next.bonusClaimed || next.orders.every(order => order.completed)), 'daily progress cannot be reset or claimed early');
  if (old) {
    check(old.special.target === next.special.target && matchesBoard(old, next, level, maxLevel), 'invalid daily order transition');
  } else {
    let valid = false;
    for (let start = level; start <= maxLevel && !valid; start++) {
      const initial = generateDailyOrders(next.dateKey, start);
      valid = initial.special.target === next.special.target && matchesBoard(initial, next, start, maxLevel);
    }
    check(valid, 'daily orders do not match server date and level');
  }
  const completed = next.orders.filter(order => order.completed && !old?.orders[order.slot].completed);
  const chest = next.bonusClaimed && !old?.bonusClaimed;
  const spent = deliveries(completed);
  const special = sold - (old?.special.sold ?? 0);
  if (special) spent.set(next.special.target, (spent.get(next.special.target) ?? 0) + special);
  const available = stockCheck(before, after);
  check(available(spent), 'daily deliveries and special sales exceed available stock');
  result.medals = Number(next.orders[2].completed && !old?.orders[2].completed) + Number(chest);
  const earnedXp = count(after.xp ?? before.xp ?? 0) - count(before.xp ?? 0);
  const earnedCoins = count(record(after.stats).totalEarned ?? 0) - count(record(before.stats).totalEarned ?? 0);
  check(earnedXp >= completed.reduce((sum, order) => sum + order.rewardXp, 0) + Number(chest) * 100
    && earnedCoins >= completed.reduce((sum, order) => sum + order.rewardCoins, 0) + Number(chest) * 250 * level,
  'daily rewards do not match completed orders');
  if (!crossing || next.dateKey !== today || previous?.dateKey !== yesterday) return result;

  const xp = earnedXp - completed.reduce((sum, o) => sum + o.rewardXp, 0) - (chest ? 100 : 0);
  const coins = earnedCoins - completed.reduce((sum, o) => sum + o.rewardCoins, 0) - (chest ? 250 * level : 0);
  if (!previous.bonusClaimed) {
    const medals = pendingMedals(previous, level, maxLevel, (orders, bonus) =>
      xp >= orders.reduce((sum, o) => sum + o.rewardXp, bonus ? 100 : 0)
      && coins >= orders.reduce((sum, o) => sum + o.rewardCoins, bonus ? 250 * level : 0)
      && available(deliveries(orders, new Map(spent))));
    result.medals += medals;
    const previousChest = medals > Number(!previous.orders[2].completed);
    if (chest && previousChest) result.extraChestCoins = Math.max(0, 500 * level - 2500);
  }
  const { target, sold: used } = previous.special;
  const soldDelta = count(record(after.stats).totalSoldProduce ?? 0) - count(record(before.stats).totalSoldProduce ?? 0);
  const starting = readInventory(before);
  const ending = readInventory(after);
  const orderUse = previous.orders.filter(order => !order.completed).flatMap(order => order.requirements)
    .filter(requirement => requirement.itemId === target).reduce((sum, requirement) => sum + requirement.required, 0);
  const oldTargetDecrease = Math.max(0, (starting[target] ?? 0) - (ending[target] ?? 0) - orderUse
    - (next.special.target === target ? special : 0));
  const priorSales = Math.min(20 - used, Math.max(0, soldDelta - special), oldTargetDecrease);
  if (priorSales > 0) result.previousSale = { target, sold: priorSales };
  return result;
}

const catalog = new Set([...Object.keys(SPECIES_CONFIG), ...Object.keys(ORCHARD_CONFIG), ...Object.keys(EQUIPMENT_CONFIG)]);
const consumables = new Set(['worker_promote_scroll', 'golden_feed_bag']);
const perks = new Set<string>(MEDAL_SHOP.map(item => item.id).filter(id => !consumables.has(id)));

function uniqueList<T>(value: unknown, allowed: Set<T>): T[] {
  if (value === undefined) return [];
  check(Array.isArray(value) && value.length <= allowed.size && new Set(value).size === value.length && value.every(id => allowed.has(id)), 'invalid collection entries');
  return value;
}

function validateCollection(before: JsonRecord, after: JsonRecord, medalsEarned: number, level: number) {
  const old = record(before.collection);
  const collection = record(after.collection);
  const discovered = uniqueList(collection.discovered, catalog);
  const claims = uniqueList(collection.claimedMilestones, new Set(MILESTONES.map(m => m.count)));
  const unlocked = uniqueList(collection.unlockedPerks, perks);
  const previousClaims = Array.isArray(old.claimedMilestones) ? old.claimedMilestones : [];
  const previousPerks = Array.isArray(old.unlockedPerks) ? old.unlockedPerks : [];
  check(previousClaims.every(id => claims.includes(id)) && previousPerks.every(id => unlocked.includes(id)), 'permanent rewards cannot be reset');
  let coins = 0;
  for (const milestone of MILESTONES) {
    if (!claims.includes(milestone.count)) continue;
    check(discovered.length >= milestone.count, 'collection milestone is locked');
    if (previousClaims.includes(milestone.count)) continue;
    coins += milestone.coins;
    medalsEarned += milestone.medals;
  }
  const items = record(after.specialItems);
  check(Object.keys(items).every(id => consumables.has(id)), 'invalid medal shop item');
  let cost = 0;
  for (const item of MEDAL_SHOP) {
    if (consumables.has(item.id)) {
      const added = count(items[item.id] ?? 0, 1_000_000) - count(record(before.specialItems)[item.id] ?? 0);
      cost += Math.max(0, added) * item.medals;
    } else if (unlocked.includes(item.id) && !previousPerks.includes(item.id)) {
      check(item.id !== 'blueprint_master_bundle' || level >= 4, 'master blueprints require level four');
      cost += item.medals;
    }
  }
  check(count(collection.medals ?? 0) + cost <= count(old.medals ?? 0) + medalsEarned, 'medals exceed earned rewards');
  return coins;
}

function validateBuildings(state: JsonRecord, level: number) {
  for (const island of Object.values(record(state.islands)).filter(isRecord)) {
    for (const [field, typeKey, levelKey] of [['structures', 'type', 'level'], ['damagedCells', 'originalType', 'originalLevel']]) {
      for (const cell of Object.values(record(island[field])).filter(isRecord)) {
        const rank = cell[levelKey];
        if (rank === undefined || rank === 1) continue;
        const type = cell[typeKey];
        check((rank === 2 || rank === 3) && typeof type === 'string' && Object.hasOwn(BUILDING_UPGRADE_CONFIG, type)
          && level >= BUILDING_UPGRADE_CONFIG[type as keyof typeof BUILDING_UPGRADE_CONFIG][rank].level, 'invalid building upgrade');
      }
    }
  }
}

// Refunds affect the wallet only. Derive them from the locked save, once per
// removed facility. Missing islands and pirate damage are not demolitions.
function removedFacilityRefunds(before: JsonRecord, after: JsonRecord) {
  let total = 0;
  for (const [id, config] of Object.entries(ISLAND_CONFIG)) {
    const old = record(record(before.islands)[id]);
    const next = record(record(after.islands)[id]);
    if (!old.unlocked || !next.unlocked || !isRecord(next.structures)) continue;
    for (const [key, cell] of Object.entries(record(old.structures))) {
      if (!isRecord(cell) || typeof cell.type !== 'string' || !Object.hasOwn(BUILDING_UPGRADE_CONFIG, cell.type)) continue;
      if (record(next.structures[key]).type === cell.type || record(next.damagedCells)[key] || record(old.damagedCells)[key]) continue;
      if (!/^\d+,\d+$/.test(key) || key.split(',').some(n => Number(n) >= config.gridSize + 4)) continue;
      const level = cell.level === 3 || cell.level === 2 ? cell.level : 1;
      total += structureRefund({ type: cell.type as CoreBuilding, level, placedAt: 0 });
    }
  }
  return total;
}

// Run against the locked previous revision. Missing optional fields from an old
// client must not erase a claimed reward or refresh today's quota.
export function validateProgress(previous: JsonRecord, incoming: JsonRecord, context: {
  now: number; lastSyncAt: number; oldLevel: number; level: number; pirateMedals: number;
}) {
  const { now, lastSyncAt, oldLevel, level, pirateMedals } = context;
  const before = gameState(previous);
  const state = { ...gameState(incoming) };
  for (const key of ['dailyOrders', 'specialItems', 'collection']) {
    if (state[key] === undefined && before[key] !== undefined) state[key] = before[key];
    check(state[key] === undefined || isRecord(state[key]), 'invalid ' + key);
  }
  if (state.collection) state.collection = { ...record(before.collection), ...record(state.collection) };
  const daily = validateDaily(before, state, now, lastSyncAt, oldLevel, level);
  const milestoneCoins = validateCollection(before, state, pirateMedals + daily.medals, level);
  validateBuildings(state, level);
  return { state, milestoneCoins, refunds: removedFacilityRefunds(before, state), extraChestCoins: daily.extraChestCoins, previousSale: daily.previousSale };
}
