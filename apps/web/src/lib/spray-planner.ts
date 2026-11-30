import { APPROVED_CHEMICALS_REGISTRY, type FarmerSuppliedDose } from "@cultivanode/shared";

/** Products the farmer can pick. Prohibited products are never offered. Registry rates are never shown. */
export const SPRAY_PRODUCTS = APPROVED_CHEMICALS_REGISTRY.filter((c) => !c.isBannedInNigeria).map((c) => ({
  key: c.id,
  name: c.brandName,
  activeIngredient: c.activeIngredient,
}));

export type SavedDoseRow = {
  product_key: string;
  product_name: string;
  active_ingredient: string | null;
  rate_per_ha: number | string;
  rate_unit: "L" | "kg";
  spray_volume_l_per_ha: number | string | null;
  phi_days: number | null;
  rei_hours: number | null;
  updated_at: string;
};

export function customProductKey(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);
  return `custom:${slug || "product"}`;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};

export function doseFromRow(row: SavedDoseRow | null | undefined): FarmerSuppliedDose | null {
  if (!row) return null;
  const rate = num(row.rate_per_ha);
  if (!rate || (row.rate_unit !== "L" && row.rate_unit !== "kg")) return null;
  return {
    ratePerHa: rate,
    unit: row.rate_unit,
    sprayVolumeLitersPerHa: num(row.spray_volume_l_per_ha),
    phiDays: row.phi_days,
    reiHours: row.rei_hours,
  };
}

/** Reads a dose typed into the form (or carried in the URL). Returns null when the rate is missing or invalid. */
export function doseFromFields(get: (k: string) => unknown): FarmerSuppliedDose | null {
  const rate = num(get("rate"));
  const unit = String(get("unit") ?? "");
  if (!rate || rate <= 0 || rate > 1000 || (unit !== "L" && unit !== "kg")) return null;
  const vol = num(get("vol"));
  const phi = num(get("phi"));
  const rei = num(get("rei"));
  return {
    ratePerHa: rate,
    unit,
    sprayVolumeLitersPerHa: vol && vol > 0 && vol <= 5000 ? vol : null,
    phiDays: phi !== null && Number.isInteger(phi) && phi >= 0 && phi <= 365 ? phi : null,
    reiHours: rei !== null && Number.isInteger(rei) && rei >= 0 && rei <= 720 ? rei : null,
  };
}
