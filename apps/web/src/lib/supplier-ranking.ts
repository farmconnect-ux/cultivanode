import { BuyWhatINeedService, type CandidateListing } from "@cultivanode/shared/engines/marketplace";

/** One row of public.marketplace_supplier_options (gap 1). */
export type SupplierOptionRow = {
  listing_id: string;
  title: string;
  unit: string;
  base_price_kobo: number | string;
  available_quantity: number | string | null;
  seller_id: string;
  seller_name: string;
  seller_rating: number | string | null;
  seller_verified: boolean;
  distance_km: number | string | null;
  location_state: string | null;
  location_lga: string | null;
};

export type RankedSupplier = {
  listingId: string;
  title: string;
  sellerName: string;
  sellerVerified: boolean;
  sellerRating: number;
  unit: string;
  unitPriceKobo: number;
  availableQuantity: number;
  distanceKm: number | null;
  place: string;
  score: number;
  /** The listing is sold in the same unit as the farmer's stock line. */
  sameUnit: boolean;
  /** Same unit and enough stock to bring the line back to its reorder level. */
  coversNeed: boolean;
};

const sameUnit = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Ranks sellers for one stock line with the shared BuyWhatINeedService: distance from the farm,
 * price against other offers in the same unit, seller rating and verification. Read-only: it
 * suggests where to look, never what to buy or how much to apply, and orders nothing.
 */
export function rankSupplierOptions(
  item: { unit: string; needed: number },
  rows: SupplierOptionRow[],
  radiusKm: number,
): RankedSupplier[] {
  const byId = new Map(rows.map((r) => [r.listing_id, r]));
  const candidates: CandidateListing[] = rows.map((r) => ({
    id: r.listing_id,
    sellerId: r.seller_id,
    sellerName: r.seller_name,
    title: r.title,
    unit: r.unit,
    basePriceKobo: Number(r.base_price_kobo),
    availableQuantity: Number(r.available_quantity ?? 0),
    // No farm location: treat as the edge of the radius, so distance adds nothing.
    distanceKm: r.distance_km == null ? radiusKm : Number(r.distance_km),
    sellerRating: Number(r.seller_rating ?? 0),
    isVerifiedSeller: r.seller_verified,
  }));
  // The database already matched the item name; quantity is checked per unit below, not here.
  const ranked = BuyWhatINeedService.rankSuppliers(
    { farmId: "", operationName: "restock", requiredInput: "", requiredQuantity: 0, unit: item.unit as never, maxDistanceKm: radiusKm },
    candidates,
  );
  return ranked.map((m) => {
    const r = byId.get(m.listingId)!;
    const same = sameUnit(r.unit, item.unit);
    return {
      listingId: m.listingId,
      title: m.title,
      sellerName: m.sellerName,
      sellerVerified: r.seller_verified,
      sellerRating: Number(r.seller_rating ?? 0),
      unit: r.unit,
      unitPriceKobo: m.unitPriceKobo,
      availableQuantity: m.availableQuantity,
      distanceKm: r.distance_km == null ? null : Number(r.distance_km),
      place: [r.location_lga, r.location_state].filter(Boolean).join(", "),
      score: m.score,
      sameUnit: same,
      coversNeed: same && m.availableQuantity >= item.needed,
    };
  });
}
