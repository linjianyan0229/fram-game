import { MARKET_ITEMS } from '../../shared/market';
import type { PirateStage } from '../../shared/protocol';
import { MARKET_HEADLINES, SPECIES_CONFIG } from '../../src/config/gameConfig';
import type { Species } from '../../src/types/game';

export type JsonRecord = Record<string, unknown>;
export { MARKET_ITEMS, type MarketItemSpec } from '../../shared/market';

export const COZY_MS = 7 * 24 * 60 * 60 * 1000;
export const DANGER_MS = 30 * 24 * 60 * 60 * 1000;
export const LISTING_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_SAVE_BYTES = 1024 * 1024;
export const MAX_LISTING_QUANTITY = 10000;

export class ApiError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string, readonly details?: Record<string, unknown>) { super(message); }
}

export function isRecord(value: unknown): value is JsonRecord { return typeof value === 'object' && value !== null && !Array.isArray(value); }
export function record(value: unknown): JsonRecord { return isRecord(value) ? value : {}; }
export function gameState(save: JsonRecord): JsonRecord { return isRecord(save.state) ? save.state : save; }
export function replaceGameState(save: JsonRecord, state: JsonRecord): JsonRecord { return isRecord(save.state) ? { ...save, state } : state; }

export function parseJsonObject(value: unknown, label: string): JsonRecord {
  if (isRecord(value)) return value;
  try { const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : undefined; if (isRecord(parsed)) return parsed; } catch { /* handled below */ }
  throw new ApiError(500, 'CORRUPT_SAVE', label + ' data is invalid');
}

export function parseSave(value: unknown): JsonRecord {
  if (!isRecord(value)) throw new ApiError(400, 'INVALID_SAVE', 'save must be a JSON object');
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_SAVE_BYTES) throw new ApiError(413, 'SAVE_TOO_LARGE', 'save exceeds 1 MiB');
  if (isRecord(value.state) && value.state.inventory !== undefined && !isRecord(value.state.inventory)) throw new ApiError(400, 'INVALID_SAVE', 'save.state.inventory must be an object');
  return value;
}

export function readInventory(save: JsonRecord): Record<string, number> {
  const source = gameState(save).inventory;
  if (source === undefined) return {};
  if (!isRecord(source)) throw new ApiError(400, 'INVALID_INVENTORY', 'save inventory must be an object');
  const inventory: Record<string, number> = {};
  for (const [itemId, quantity] of Object.entries(source)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(itemId) || !Number.isSafeInteger(quantity) || (quantity as number) < 0 || (quantity as number) > 1000000) throw new ApiError(400, 'INVALID_INVENTORY', 'invalid inventory entry: ' + itemId);
    inventory[itemId] = quantity as number;
  }
  return inventory;
}

// Barn units are a subset of inventory. Old saves only recorded their count and
// could leave stale tags behind when crafting or feeding animals.
export function readStock(save: JsonRecord) {
  const state = gameState(save);
  const inventory = readInventory(save);
  const barnInventory: Record<string, number> = {};
  const barnPremiumInventory: Record<string, number> = {};
  const bondPremiumInventory: Record<string, number> = {};
  const marked = readInventory({ inventory: state.barnInventory });
  const barn = record(state.barnPremiumInventory);
  const bond = record(state.bondPremiumInventory);
  for (const [id, count] of Object.entries(inventory)) {
    if (!count || !Object.hasOwn(MARKET_ITEMS, id) || MARKET_ITEMS[id].category === 'equipment' || id === 'fertilizer') continue;
    const units = Math.min(count, marked[id] ?? 0);
    if (units > 0) {
      barnInventory[id] = units;
      const premium = barn[id];
      barnPremiumInventory[id] = typeof premium === 'number' && Number.isFinite(premium)
        ? Math.min(units * .35, Math.max(0, premium)) : units * .2;
    }
    const premium = bond[id];
    if (typeof premium === 'number' && Number.isFinite(premium) && premium > 0) bondPremiumInventory[id] = Math.min(count * .25, premium);
  }
  return { inventory, barnInventory, barnPremiumInventory, bondPremiumInventory };
}

// Listing escrow is server-generated. Only a cancellation or an expired listing
// returns these harvest bonuses to its owner. Purchases transfer plain stock.
export function reserveProduce(save: JsonRecord, itemId: string, quantity: number) {
  const stock = readStock(save);
  const count = stock.inventory[itemId] ?? 0;
  if (count < quantity) throw new ApiError(409, 'ITEM_UNAVAILABLE', 'insufficient online inventory for ' + itemId);
  const marked = stock.barnInventory[itemId] ?? 0;
  const barnCount = Math.min(quantity, marked);
  const barnPremium = marked ? stock.barnPremiumInventory[itemId] * (barnCount / marked) : 0;
  const bondPremium = (stock.bondPremiumInventory[itemId] ?? 0) * (quantity / count);
  stock.inventory[itemId] -= quantity;
  if (!stock.inventory[itemId]) delete stock.inventory[itemId];
  if (marked) {
    stock.barnInventory[itemId] -= barnCount;
    stock.barnPremiumInventory[itemId] -= barnPremium;
  }
  if (bondPremium) stock.bondPremiumInventory[itemId] -= bondPremium;
  const payload = barnCount || bondPremium ? { barnCount, barnPremium, bondPremium } : null;
  return { save: replaceGameState(save, { ...gameState(save), ...stock }), payload };
}

export function receiveProduce(save: JsonRecord, itemId: string, quantity: number, returned: JsonRecord | null): JsonRecord {
  const stock = readStock(save);
  stock.inventory[itemId] = (stock.inventory[itemId] ?? 0) + quantity;
  if (returned) {
    const { barnCount, barnPremium, bondPremium } = returned;
    if (typeof barnCount === 'number' && Number.isInteger(barnCount) && barnCount > 0 && barnCount <= quantity && typeof barnPremium === 'number') {
      stock.barnInventory[itemId] = (stock.barnInventory[itemId] ?? 0) + barnCount;
      stock.barnPremiumInventory[itemId] = (stock.barnPremiumInventory[itemId] ?? 0) + Math.min(barnCount * .35, Math.max(0, barnPremium));
    }
    if (typeof bondPremium === 'number' && bondPremium > 0) stock.bondPremiumInventory[itemId] = (stock.bondPremiumInventory[itemId] ?? 0) + Math.min(quantity * .25, bondPremium);
  }
  return replaceGameState(save, { ...gameState(save), ...stock });
}

export function readEquipmentBag(save: JsonRecord): JsonRecord[] {
  const bag = gameState(save).equipmentBag;
  if (bag === undefined) return [];
  if (!Array.isArray(bag) || bag.length > 1000 || bag.some((item) => !isRecord(item))) throw new ApiError(400, 'INVALID_EQUIPMENT', 'equipmentBag must be an array of equipment objects');
  return bag as JsonRecord[];
}

export function withInventory(save: JsonRecord, inventory: Record<string, number>): JsonRecord { return replaceGameState(save, { ...gameState(save), inventory }); }
export function withEquipmentBag(save: JsonRecord, equipmentBag: JsonRecord[]): JsonRecord { return replaceGameState(save, { ...gameState(save), equipmentBag }); }

export function pirateStageAt(ageMs: number): PirateStage { return ageMs >= DANGER_MS ? 'danger' : ageMs >= COZY_MS ? 'normal' : 'cozy'; }

export function canonicalSave(save: JsonRecord, values: { coins: number; totalEarned: number; level: number; xp: number; inventory: Record<string, number>; islandFoundedAt: number; currentSurvivalSeconds: number; bestSurvivalSeconds: number; fallsCount: number; pirateStage: PirateStage }): JsonRecord {
  const state = gameState(save);
  const stats = record(state.stats);
  const survival = record(state.survival);
  return replaceGameState(save, { ...state, coins: values.coins, level: values.level, xp: values.xp, inventory: values.inventory, stats: { ...stats, totalEarned: values.totalEarned }, survival: { ...survival, islandFoundedAt: values.islandFoundedAt, currentSurvivalSeconds: values.currentSurvivalSeconds, bestSurvivalSeconds: values.bestSurvivalSeconds, fallsCount: values.fallsCount, pirateStage: values.pirateStage } });
}

export function derivedLevel(xp: number): number {
  const thresholds = [0, 120, 380, 900, 1900, 3600, 6200, 10000];
  let level = 1;
  for (let index = 1; index < thresholds.length; index += 1) if (xp >= thresholds[index]) level = index + 1;
  return level;
}

export function islandMetrics(save: JsonRecord): { islandsOwned: number; maxTier: number } {
  const islands = record(gameState(save).islands);
  let owned = 0; let maxTier = 1;
  for (const island of Object.values(islands)) if (isRecord(island)) { if (island.unlocked === true) owned += 1; if (Number.isInteger(island.tier)) maxTier = Math.max(maxTier, Math.min(4, Math.max(1, island.tier as number))); }
  return { islandsOwned: Math.max(1, Math.min(4, owned || 1)), maxTier };
}

export function reportedPiratesDefeated(save: JsonRecord): number {
  const state = gameState(save); const stats = record(state.stats); const value = state.piratesDefeated ?? stats.piratesDefeated;
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;
}

// Conservative upper bounds include golden quality, equipment, island and market bonuses.
export function theoreticalCoinRate(save: JsonRecord): number {
  const state = gameState(save); const animals = Array.isArray(state.animals) ? state.animals.filter(isRecord) : [];
  const rates: Record<string, { price: number; seconds: number }> = { chicken: { price: 14, seconds: 9 }, sheep: { price: 25, seconds: 14 }, cow: { price: 55, seconds: 20 }, pig: { price: 95, seconds: 26 }, alpaca: { price: 170, seconds: 30 }, deer: { price: 310, seconds: 38 } };
  const ranch = animals.reduce((total, animal) => { const item = typeof animal.species === 'string' && Object.hasOwn(rates, animal.species) ? rates[animal.species] : undefined; return item ? total + item.price * 8 / item.seconds : total; }, 0);
  const orchard = Object.values(record(state.islands)).filter(isRecord).reduce((total, island) => total + Object.keys(record(island.orchardPlots)).length * 145 * 8 / 30, 0);
  return ranch + orchard;
}

export function liquidatedValue(previous: JsonRecord, incoming: JsonRecord, lastSync = 0, previousSale?: { target: string; sold: number }): number {
  const before = gameState(previous); const after = gameState(incoming);
  const stock = readStock(previous); const inventory = readInventory(incoming);
  const level = derivedLevel(Number(after.xp ?? before.xp ?? 0));
  const levelBonus = level >= 4 ? 1.1 : 1;
  const market = [record(before.marketBonus), record(after.marketBonus)];
  const hot = (id: string) => MARKET_HEADLINES.some(h => h.target === id && h.minLevel <= level)
    && market.some(m => m.target === id && m.multiplier === 1.3 && typeof m.expiresAt === 'number' && m.expiresAt > lastSync);
  const oldSpecial = record(record(before.dailyOrders).special);
  const special = record(record(after.dailyOrders).special);
  const soldBefore = oldSpecial.dateKey === special.dateKey ? oldSpecial.sold : 0;
  const sold = typeof special.sold === 'number' && typeof soldBefore === 'number' ? Math.max(0, Math.min(20, special.sold) - soldBefore) : 0;
  let value = 0;
  for (const [id, quantity] of Object.entries(stock.inventory)) {
    const count = quantity - (inventory[id] ?? 0);
    if (count <= 0 || !Object.hasOwn(MARKET_ITEMS, id) || MARKET_ITEMS[id].category === 'equipment') continue;
    const price = MARKET_ITEMS[id].basePrice;
    const marked = stock.barnInventory[id] ?? 0;
    const extra = marked ? stock.barnPremiumInventory[id] / marked : 0;
    const bond = 1 + (stock.bondPremiumInventory[id] ?? 0) / quantity;
    const weighted = (n: number) => n + Math.min(marked, n) * extra;
    const regular = hot(id) ? 1.3 : 1;
    const specialCount = Math.min(count, (special.target === id ? sold : 0) + (previousSale?.target === id ? previousSale.sold : 0));
    const units = regular * weighted(count) + (1.5 - regular) * weighted(specialCount);
    // The existing 2x bound already covers every order. Only the verified
    // premium sale can exceed it, and never count the same units twice.
    value += Math.max(count * price * 2, Math.round(price * levelBonus * units * bond));
  }
  const remaining = new Set((Array.isArray(after.animals) ? after.animals.filter(isRecord) : []).map((animal) => animal.id));
  for (const animal of Array.isArray(before.animals) ? before.animals.filter(isRecord) : []) {
    if (remaining.has(animal.id) || typeof animal.species !== 'string' || !Object.hasOwn(SPECIES_CONFIG, animal.species)) continue;
    const price = SPECIES_CONFIG[animal.species as Species].salePrice;
    const island = record(record(before.islands)[String(animal.islandId)]);
    const barn = Object.values(record(island.structures)).reduce<number>((best, structure) => {
      if (!isRecord(structure) || structure.type !== 'barn_shed') return best;
      return Math.max(best, structure.level === 3 ? 1.35 : structure.level === 2 ? 1.28 : 1.2);
    }, 1);
    const bond = typeof animal.bond === 'number' ? Math.floor(Math.min(500, Math.max(0, animal.bond)) / 100) * .05 : 0;
    const multiplier = animal.isAdult && hot('adult_' + animal.species) ? 1.3 : 1;
    value += Math.max(price * 2, Math.round(price * multiplier * barn * levelBonus * (1 + bond)));
  }
  return value;
}
