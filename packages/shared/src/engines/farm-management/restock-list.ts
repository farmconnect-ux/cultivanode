/**
 * Restock list (blueprint Engine 7 action `prepare_replenishment_list`, Level 2: draft only).
 * Lists the farm's own stock lines at or below the reorder level the farmer set, with how much brings each
 * back to that level. It uses only the farmer's own figures, recommends no product or rate and orders nothing.
 */
export interface RestockSourceItem {
  id: string;
  farm_id: string;
  item_name: string;
  category: string;
  unit: string;
  quantity: number | string | null;
  reorder_threshold: number | string | null;
  unit_cost_kobo?: number | string | null;
}

export interface RestockLine {
  id: string;
  farmId: string;
  itemName: string;
  category: string;
  unit: string;
  onHand: number;
  reorderAt: number;
  /** Quantity that brings this line back to the farmer's own reorder level. */
  toReorderLevel: number;
  /** At the farmer's last recorded unit cost; null when no cost is recorded. */
  estimatedCostKobo: number | null;
}

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export function buildRestockList(items: RestockSourceItem[]): RestockLine[] {
  return items
    .filter((i) => n(i.reorder_threshold) > 0 && n(i.quantity) <= n(i.reorder_threshold))
    .map((i) => {
      const onHand = Math.max(0, n(i.quantity));
      const reorderAt = n(i.reorder_threshold);
      const toReorderLevel = Math.round(Math.max(0, reorderAt - onHand) * 100) / 100;
      const cost = n(i.unit_cost_kobo);
      return {
        id: i.id,
        farmId: i.farm_id,
        itemName: i.item_name,
        category: i.category,
        unit: i.unit,
        onHand,
        reorderAt,
        toReorderLevel,
        estimatedCostKobo: cost > 0 ? Math.round(cost * toReorderLevel) : null,
      };
    })
    .sort((a, b) => a.onHand / a.reorderAt - b.onHand / b.reorderAt || a.itemName.localeCompare(b.itemName));
}
