// Small display rules for the livestock and inventory pages (fix prompt 14), kept here so they are tested.

/** Group purposes that lay eggs. "multi" covers dual-purpose flocks. */
const LAYING_PURPOSES = new Set(["eggs", "multi"]);

/**
 * The egg-output chart only makes sense for laying flocks. Hidden when every group is meat, dairy or
 * breeding and no eggs have been logged; shown when a laying group exists or eggs were recorded anyway.
 */
export function showEggChart(groups: { purpose?: string | null }[], logs: { product_type?: string | null }[]): boolean {
  return groups.some((g) => LAYING_PURPOSES.has(String(g.purpose ?? ""))) || logs.some((l) => l.product_type === "eggs");
}

/** Movements that add stock. "opening" is the first balance of a new item (see fix prompt 8). */
const INCOMING = new Set(["opening", "purchase", "receipt", "return"]);

export function movementIsIncoming(type: string): boolean {
  return INCOMING.has(type);
}
