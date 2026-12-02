import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { rankSupplierOptions, type SupplierOptionRow } from "@/lib/supplier-ranking";

const root = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const row = (id: string, o: Partial<SupplierOptionRow> = {}): SupplierOptionRow => ({
  listing_id: id, title: `Maize seed ${id}`, unit: "bag", base_price_kobo: 1_500_000, available_quantity: 20,
  seller_id: `s-${id}`, seller_name: `Seller ${id}`, seller_rating: 4, seller_verified: true, distance_km: 10,
  location_state: "Oyo", location_lga: "Ibadan North", ...o,
});

describe("gap 1: supplier ranking in the app", () => {
  it("ranks with the shared service: nearer, cheaper and verified sellers come first", () => {
    const ranked = rankSupplierOptions({ unit: "bag", needed: 5 }, [
      row("far", { distance_km: 90 }),
      row("near-cheap", { distance_km: 5, base_price_kobo: 1_200_000 }),
      row("near-unverified", { distance_km: 5, seller_verified: false, seller_rating: 0 }),
    ], 100);
    expect(ranked.map((r) => r.listingId)).toEqual(["near-cheap", "near-unverified", "far"]);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
    expect(ranked[0].place).toBe("Ibadan North, Oyo");
  });

  it("only says a seller covers the need when the unit matches and stock is enough", () => {
    const ranked = rankSupplierOptions({ unit: "Bag", needed: 25 }, [
      row("same-short", { available_quantity: 10 }),
      row("same-enough", { available_quantity: 30 }),
      row("kg", { unit: "kg", available_quantity: 500 }),
    ], 100);
    const by = new Map(ranked.map((r) => [r.listingId, r]));
    expect(by.get("same-enough")).toMatchObject({ sameUnit: true, coversNeed: true });
    expect(by.get("same-short")).toMatchObject({ sameUnit: true, coversNeed: false });
    expect(by.get("kg")).toMatchObject({ sameUnit: false, coversNeed: false });
    // Sellers with less stock are still shown, not hidden.
    expect(ranked).toHaveLength(3);
  });

  it("treats an unknown distance as the edge of the radius", () => {
    const ranked = rankSupplierOptions({ unit: "bag", needed: 0 }, [row("unknown", { distance_km: null }), row("known")], 100);
    expect(ranked[0].listingId).toBe("known");
    expect(ranked.find((r) => r.listingId === "unknown")?.distanceKm).toBeNull();
  });

  it("the sellers page is read-only and linked from the restock list", () => {
    const page = read("apps/web/src/app/[lang]/account/inventory/sellers/page.tsx");
    expect(page).toMatch(/rankSupplierOptions\(/);
    expect(page).toMatch(/Nothing is ordered/);
    expect(page).not.toMatch(/AddToCart|place_marketplace_order|\.insert\(|\.update\(/);
    expect(read("apps/web/src/app/[lang]/account/inventory/page.tsx")).toMatch(/account\/inventory\/sellers\?item=/);
  });
});
