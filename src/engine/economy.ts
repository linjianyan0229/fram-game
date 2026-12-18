import { buildingLevel, ORCHARD_CONFIG, SPECIES_CONFIG } from '../config/gameConfig';
import type { AnimalState, GameState, ProduceType } from '../types/game';

type PricingState = Pick<GameState, 'islands' | 'level' | 'marketBonus'>;
const animalPrices = Object.values(SPECIES_CONFIG).flatMap((config) => [
  [config.produce, config.producePrice] as const,
  [config.goldenProduce, config.producePrice * 2] as const,
]);
const fruitPrices = Object.values(ORCHARD_CONFIG).flatMap((config) => [
  [config.fruit, config.salePrice] as const,
  ['golden_' + config.fruit, config.salePrice * 2] as const,
]);
export function baseItemPrice(type: ProduceType) {
  return animalPrices.find(([item]) => item === type)?.[1]
    ?? fruitPrices.find(([item]) => item === type)?.[1]
    ?? (type === 'fertilizer' ? 12 : 0);
}

const barnPremium = [0, .20, .28, .35];
type Stock = Pick<GameState, 'inventory' | 'barnInventory' | 'barnPremiumInventory' | 'bondPremiumInventory'>;

// Keep the harvest-time bonus when changing islands, upgrading or removing a barn.
// A pre-5A save only knows the number of units that earned the original 20% bonus.
export function creditBarn(state: Pick<Stock, 'barnInventory' | 'barnPremiumInventory'>, item: string, count: number, level: number) {
  if (!level || count <= 0) return;
  const marked = state.barnInventory[item] ?? 0;
  state.barnPremiumInventory ??= {};
  state.barnPremiumInventory[item] = (state.barnPremiumInventory[item] ?? marked * .2) + count * barnPremium[level];
  state.barnInventory[item] = marked + count;
}

/** Non-sale uses consume unmarked stock first. Merchant sales redeem marked units first. */
export function debitStock(state: Stock, inventory: Stock['inventory'], sale = false): Stock {
  const barnInventory = { ...state.barnInventory };
  const barnPremiumInventory = { ...state.barnPremiumInventory };
  const bondPremiumInventory = { ...state.bondPremiumInventory };
  for (const [key, previous] of Object.entries(state.inventory)) {
    const remaining = inventory[key] ?? 0;
    if (remaining >= previous) continue;
    const marked = barnInventory[key] ?? 0;
    barnInventory[key] = sale ? Math.max(0, marked - (previous - remaining)) : Math.min(remaining, marked);
    if (marked) barnPremiumInventory[key] = (barnPremiumInventory[key] ?? marked * .2) * barnInventory[key] / marked;
    bondPremiumInventory[key] = (bondPremiumInventory[key] ?? 0) * remaining / previous;
  }
  return { inventory, barnInventory, barnPremiumInventory, bondPremiumInventory };
}

export function produceQuote(state: PricingState & Stock & Partial<Pick<GameState, 'dailyOrders'>>, type: ProduceType, count: number, at: number) {
  const basePrice = baseItemPrice(type);
  const matchedSpecies = Object.values(SPECIES_CONFIG).find((config) => config.produce === type || config.goldenProduce === type);
  const market = state.marketBonus.target === type && state.marketBonus.expiresAt > at ? state.marketBonus.multiplier : 1;
  const special = state.dailyOrders?.special;
  const specialCount = special?.target === type ? Math.min(count, Math.max(0, special.limit - special.sold)) : 0;
  const marked = state.barnInventory[type] ?? 0;
  const barnCount = Math.min(count, marked);
  const extra = marked ? Math.min(.35, (state.barnPremiumInventory?.[type] ?? marked * .2) / marked) : 0;
  const weightedCount = (n: number) => n + Math.min(n, barnCount) * extra;
  const units = market * weightedCount(count) + Math.max(0, (special?.multiplier ?? 1) - market) * weightedCount(specialCount);
  const level = state.level >= 4 ? 1.1 : 1;
  const premium = Math.min(.25, Math.max(0, (state.bondPremiumInventory?.[type] ?? 0) / Math.max(1, state.inventory[type] ?? count)));
  return { coins: Math.round(basePrice * level * units * (1 + premium)), xp: (matchedSpecies?.harvestXp ?? 2) * count,
    market, barn: 1 + extra, barnCount, level, specialCount };
}
export function animalQuote(state: PricingState, animal: AnimalState, at: number) {
  const config = SPECIES_CONFIG[animal.species];
  const market = animal.isAdult && state.marketBonus.target === ('adult_' + animal.species) && state.marketBonus.expiresAt > at ? state.marketBonus.multiplier : 1;
  const barn = 1 + barnPremium[buildingLevel(state.islands[animal.islandId], 'barn_shed')];
  const level = state.level >= 4 ? 1.1 : 1;
  const bond = 1 + Math.floor(Math.min(500, animal.bond ?? 0) / 100) * 0.05;
  return { coins: Math.round((animal.isAdult ? config.salePrice : config.babySalePrice) * market * barn * level * bond), xp: animal.isAdult ? config.saleXp : Math.floor(config.saleXp / 3), market, barn, level };
}
