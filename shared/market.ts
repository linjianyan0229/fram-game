import type { MarketCategory } from './protocol';

export interface MarketItemSpec { category: MarketCategory; basePrice: number; }

export const MARKET_ITEMS: Record<string, MarketItemSpec> = {
  egg: { category: 'produce', basePrice: 14 }, wool: { category: 'produce', basePrice: 25 }, milk: { category: 'produce', basePrice: 55 },
  truffle: { category: 'produce', basePrice: 95 }, alpaca_wool: { category: 'produce', basePrice: 170 }, dewdrop: { category: 'produce', basePrice: 310 }, fertilizer: { category: 'produce', basePrice: 16 },
  golden_egg: { category: 'golden', basePrice: 28 }, golden_wool: { category: 'golden', basePrice: 50 }, golden_milk: { category: 'golden', basePrice: 110 }, golden_truffle: { category: 'golden', basePrice: 190 }, golden_alpaca_wool: { category: 'golden', basePrice: 340 }, golden_dewdrop: { category: 'golden', basePrice: 620 },
  apple: { category: 'fruit', basePrice: 24 }, orange: { category: 'fruit', basePrice: 36 }, coconut: { category: 'fruit', basePrice: 62 }, peach: { category: 'fruit', basePrice: 145 },
  golden_apple: { category: 'golden', basePrice: 48 }, golden_orange: { category: 'golden', basePrice: 72 }, golden_coconut: { category: 'golden', basePrice: 124 }, golden_peach: { category: 'golden', basePrice: 290 },
  oak_crook: { category: 'equipment', basePrice: 120 }, golden_shears: { category: 'equipment', basePrice: 550 }, copper_can: { category: 'equipment', basePrice: 220 }, spirit_can: { category: 'equipment', basePrice: 1050 }, iron_sword: { category: 'equipment', basePrice: 260 }, pirate_cutlass: { category: 'equipment', basePrice: 1450 }, straw_hat: { category: 'equipment', basePrice: 90 }, captain_hat: { category: 'equipment', basePrice: 600 }, oak_shield: { category: 'equipment', basePrice: 200 }, clover_charm: { category: 'equipment', basePrice: 420 },
};

export const marketBasePrices: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(MARKET_ITEMS).map(([id, item]) => [id, item.basePrice]),
);

export function marketPriceRange(base: number) {
  return { minPrice: Math.ceil(base * 0.8), maxPrice: Math.floor(base * 3.5) };
}
