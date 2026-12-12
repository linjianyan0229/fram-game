import type { PirateStage } from '../../shared/protocol';

export type JsonRecord = Record<string, unknown>;
export interface MarketItemSpec { category: 'produce' | 'fruit' | 'golden' | 'equipment'; basePrice: number; }

export const MARKET_ITEMS: Record<string, MarketItemSpec> = {
  egg: { category: 'produce', basePrice: 14 }, wool: { category: 'produce', basePrice: 25 }, milk: { category: 'produce', basePrice: 55 },
  truffle: { category: 'produce', basePrice: 95 }, alpaca_wool: { category: 'produce', basePrice: 170 }, dewdrop: { category: 'produce', basePrice: 310 }, fertilizer: { category: 'produce', basePrice: 20 },
  golden_egg: { category: 'golden', basePrice: 28 }, golden_wool: { category: 'golden', basePrice: 50 }, golden_milk: { category: 'golden', basePrice: 110 }, golden_truffle: { category: 'golden', basePrice: 190 }, golden_alpaca_wool: { category: 'golden', basePrice: 340 }, golden_dewdrop: { category: 'golden', basePrice: 620 },
  apple: { category: 'fruit', basePrice: 24 }, orange: { category: 'fruit', basePrice: 36 }, coconut: { category: 'fruit', basePrice: 62 }, peach: { category: 'fruit', basePrice: 145 },
  golden_apple: { category: 'golden', basePrice: 48 }, golden_orange: { category: 'golden', basePrice: 72 }, golden_coconut: { category: 'golden', basePrice: 124 }, golden_peach: { category: 'golden', basePrice: 290 },
  oak_crook: { category: 'equipment', basePrice: 120 }, golden_shears: { category: 'equipment', basePrice: 550 }, copper_can: { category: 'equipment', basePrice: 220 }, spirit_can: { category: 'equipment', basePrice: 800 }, iron_sword: { category: 'equipment', basePrice: 260 }, pirate_cutlass: { category: 'equipment', basePrice: 900 }, straw_hat: { category: 'equipment', basePrice: 90 }, captain_hat: { category: 'equipment', basePrice: 600 }, oak_shield: { category: 'equipment', basePrice: 200 }, clover_charm: { category: 'equipment', basePrice: 420 },
};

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
  const ranch = animals.reduce((total, animal) => { const item = typeof animal.species === 'string' ? rates[animal.species] : undefined; return item ? total + item.price * 8 / item.seconds : total; }, 0);
  const orchard = Object.values(record(state.islands)).filter(isRecord).reduce((total, island) => total + Object.keys(record(island.orchardPlots)).length * 145 * 8 / 30, 0);
  return ranch + orchard;
}

export function liquidatedValue(previous: JsonRecord, incoming: JsonRecord): number {
  const before = gameState(previous); const after = gameState(incoming);
  let value = 0;
  for (const source of ['inventory', 'barnInventory']) {
    const oldItems = record(before[source]); const newItems = record(after[source]);
    for (const [id, quantity] of Object.entries(oldItems)) if (MARKET_ITEMS[id] && Number.isSafeInteger(quantity)) value += Math.max(0, Number(quantity) - Number(newItems[id] ?? 0)) * MARKET_ITEMS[id].basePrice * 2;
  }
  const remaining = new Set((Array.isArray(after.animals) ? after.animals.filter(isRecord) : []).map((animal) => animal.id));
  const prices: Record<string, number> = { chicken: 85, sheep: 150, cow: 280, pig: 460, alpaca: 860, deer: 1550 };
  for (const animal of Array.isArray(before.animals) ? before.animals.filter(isRecord) : []) if (!remaining.has(animal.id)) value += (prices[String(animal.species)] ?? 0) * 2;
  return value;
}
