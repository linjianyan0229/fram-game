import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemMarketLabel } from '../src/components/ui/ItemIconBadge';
import { MARKET_ITEMS } from '../server/src/domain';
import { marketBasePrices, marketPriceRange } from '../shared/market';

for (const [id, base, minPrice, maxPrice] of [
  ['fertilizer', 16, 13, 56],
  ['spirit_can', 1050, 840, 3675],
  ['pirate_cutlass', 1450, 1160, 5075],
] as const) {
  test('ItemIconBadge tooltip matches the listing editor and server for ' + id, () => {
    assert.equal(MARKET_ITEMS[id].basePrice, base);
    assert.equal(marketBasePrices[id], base);
    assert.deepEqual(marketPriceRange(base), { minPrice, maxPrice });
    const label = '市场基准价 ' + base + ' 金币 · 市场区间 ' + minPrice + '–' + maxPrice + ' 金币';
    assert.equal(itemMarketLabel(id), label);
    if (MARKET_ITEMS[id].category === 'equipment') assert.equal(itemMarketLabel('equipment:' + id), label);
  });
}
