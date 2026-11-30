import { describe, expect, it } from 'vitest';
import { BuyWhatINeedService } from '../marketplace/buy-what-i-need';
import { buildRestockList } from './restock-list';

const item = (over: Record<string, unknown>) => ({
  id: 'i', farm_id: 'f', item_name: 'Maize seed', category: 'seed', unit: 'kg', quantity: 5, reorder_threshold: 20, unit_cost_kobo: 150000, ...over,
});

describe('restock list (draft only)', () => {
  it('lists only lines at or below the farmer\'s reorder level, with the quantity back to that level', () => {
    const list = buildRestockList([
      item({ id: 'a', quantity: 5 }),
      item({ id: 'b', quantity: 25 }),
      item({ id: 'c', reorder_threshold: 0 }),
      item({ id: 'd', item_name: 'Layer feed', quantity: 0, reorder_threshold: 10, unit_cost_kobo: null, unit: 'bags' }),
    ]);
    expect(list.map((l) => l.id)).toEqual(['d', 'a']); // emptiest first
    expect(list[1]).toMatchObject({ toReorderLevel: 15, estimatedCostKobo: 2_250_000 });
    expect(list[0]).toMatchObject({ toReorderLevel: 10, estimatedCostKobo: null });
  });
});

describe('supplier ranking price score', () => {
  const base = { sellerId: 's', sellerName: 'S', title: 'Maize seed', unit: 'kg', availableQuantity: 100, distanceKm: 10, sellerRating: 4, isVerifiedSeller: true };
  it('ranks the cheaper of two otherwise equal listings first', () => {
    const r = BuyWhatINeedService.rankSuppliers({ requiredInput: 'maize', requiredQuantity: 10 } as never, [
      { ...base, id: 'dear', basePriceKobo: 200000 },
      { ...base, id: 'cheap', basePriceKobo: 100000 },
    ]);
    expect(r.map((x) => x.listingId)).toEqual(['cheap', 'dear']);
    expect(r[0].score - r[1].score).toBe(30);
  });
});
