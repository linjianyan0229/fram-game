import { ORCHARD_CONFIG, SPECIES_CONFIG } from '../config/gameConfig';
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
    ?? (type === 'fertilizer' ? 8 : 0);
}
export function produceQuote(state: PricingState & Pick<GameState, 'barnInventory' | 'inventory' | 'bondPremiumInventory'>, type: ProduceType, count: number, at: number) {
  const basePrice = baseItemPrice(type);
  const matchedSpecies = Object.values(SPECIES_CONFIG).find((config) => config.produce === type || config.goldenProduce === type);
  const market = state.marketBonus.target === type && state.marketBonus.expiresAt > at ? state.marketBonus.multiplier : 1;
  const barnCount = Math.min(count, state.barnInventory[type] ?? 0);
  const level = state.level >= 4 ? 1.1 : 1;
  const premium = Math.min(.25, Math.max(0, (state.bondPremiumInventory?.[type] ?? 0) / Math.max(1, state.inventory[type] ?? count)));
  return { coins: Math.round(basePrice * market * level * (count + barnCount * 0.2) * (1 + premium)), xp: (matchedSpecies?.harvestXp ?? 2) * count, market, barn: barnCount > 0 ? 1.2 : 1, barnCount, level };
}
export function animalQuote(state: PricingState, animal: AnimalState, at: number) {
  const config = SPECIES_CONFIG[animal.species];
  const market = animal.isAdult && state.marketBonus.target === ('adult_' + animal.species) && state.marketBonus.expiresAt > at ? state.marketBonus.multiplier : 1;
  const barn = Object.values(state.islands[animal.islandId].structures).some((item) => item.type === 'barn_shed') ? 1.2 : 1;
  const level = state.level >= 4 ? 1.1 : 1;
  const bond = 1 + Math.floor(Math.min(500, animal.bond ?? 0) / 100) * 0.05;
  return { coins: Math.round((animal.isAdult ? config.salePrice : config.babySalePrice) * market * barn * level * bond), xp: animal.isAdult ? config.saleXp : Math.floor(config.saleXp / 3), market, barn, level };
}
