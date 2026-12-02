// Gap 2: the shared inventory and livestock engines, applied to the rows the apps store.
// FarmInventoryEngine.checkExpiryStatus and FarmLivestockEngine.evaluateHealthWithdrawal /
// canSellOrSlaughter work on engine types; these adapters take the database rows as they are
// (farm_inventory, farm_livestock_health_events) so every screen uses one rule.
// The withdrawal period is the number of days the farmer copied from the medicine label. Nothing
// here suggests a medicine, a dose or a period.
import { FarmInventoryEngine } from './inventory-engine';
import { FarmLivestockEngine } from './livestock-engine';


export type StockExpiry = { status: 'expired' | 'near_expiry' | 'ok' | 'no_date'; daysRemaining: number | null };

/** Expiry of one stock line (farm_inventory row). Lines with nothing left are not flagged. */
export function stockExpiry(
  row: { expiry_date: string | null; quantity?: number | string | null },
  now: number = Date.now(),
  thresholdDays = 30,
): StockExpiry {
  if (!row.expiry_date) return { status: 'no_date', daysRemaining: null };
  const r = FarmInventoryEngine.checkExpiryStatus({ expiryDate: row.expiry_date }, thresholdDays, now);
  if (row.quantity != null && Number(row.quantity) <= 0) return { status: 'ok', daysRemaining: r.daysRemaining };
  return { status: r.isExpired ? 'expired' : r.isNearExpiry ? 'near_expiry' : 'ok', daysRemaining: r.daysRemaining };
}

/** Stock lines that are expired or expire within the threshold, soonest first. */
export function expiringStock<T extends { expiry_date: string | null; quantity?: number | string | null }>(
  rows: T[],
  now: number = Date.now(),
  thresholdDays = 30,
): Array<T & { expiry: StockExpiry }> {
  return rows
    .map((r) => ({ ...r, expiry: stockExpiry(r, now, thresholdDays) }))
    .filter((r) => r.expiry.status === 'expired' || r.expiry.status === 'near_expiry')
    .sort((a, b) => (a.expiry.daysRemaining ?? 0) - (b.expiry.daysRemaining ?? 0));
}

type HealthRow = {
  group_id?: string | null;
  administered_on: string | null;
  withdrawal_period_days: number | string | null;
  medication_name?: string | null;
};

const toTreatment = (h: HealthRow) => ({
  animalId: h.group_id ?? '',
  treatmentName: h.medication_name ?? 'Treatment',
  medicationName: h.medication_name ?? 'Treatment',
  withdrawalDays: Math.max(0, Math.round(Number(h.withdrawal_period_days ?? 0))),
  administeredAt: new Date(`${h.administered_on}T00:00:00Z`),
});

const hasWithdrawal = (h: HealthRow) => Boolean(h.administered_on) && Number(h.withdrawal_period_days ?? 0) > 0;

/** The last day of the withdrawal period (ISO date), or null when there is none. */
export function withdrawalEndDate(administeredOn: string, withdrawalDays: number | null | undefined): string | null {
  if (!withdrawalDays || withdrawalDays <= 0) return null;
  const r = FarmLivestockEngine.evaluateHealthWithdrawal(toTreatment({ administered_on: administeredOn, withdrawal_period_days: withdrawalDays }));
  return new Date(Date.UTC(r.withdrawalEndDate.getUTCFullYear(), r.withdrawalEndDate.getUTCMonth(), r.withdrawalEndDate.getUTCDate())).toISOString().slice(0, 10);
}

/** Health events still inside their withdrawal period at `now`. */
export function activeWithdrawals<T extends HealthRow>(rows: T[], now: number = Date.now()): Array<T & { daysRemaining: number }> {
  return rows
    .filter(hasWithdrawal)
    .map((h) => ({ ...h, daysRemaining: FarmLivestockEngine.evaluateHealthWithdrawal(toTreatment(h), new Date(now)).daysRemaining }))
    .filter((h) => h.daysRemaining > 0);
}

/**
 * Whether a group's animals may go for sale or slaughter (meat, milk or eggs into food) at `now`,
 * given its recorded treatments. Uses FarmLivestockEngine.canSellOrSlaughter.
 */
export function groupSaleClearance(
  groupId: string,
  rows: HealthRow[],
  now: number = Date.now(),
): { permitted: boolean; restrictions: Array<{ medication: string; daysRemaining: number }> } {
  const treatments = rows.filter((h) => h.group_id === groupId && hasWithdrawal(h)).map(toTreatment);
  const r = FarmLivestockEngine.canSellOrSlaughter(
    { id: groupId, tagNumber: '', species: '', sex: 'female', status: 'active', currentWeightKg: 0 },
    treatments,
    new Date(now),
  );
  return { permitted: r.permitted, restrictions: r.activeRestrictions };
}

