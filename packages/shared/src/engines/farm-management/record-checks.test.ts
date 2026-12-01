import { describe, expect, it } from 'vitest';
import { activeWithdrawals, expiringStock, groupSaleClearance, stockExpiry, withdrawalEndDate } from './record-checks';

const NOW = Date.parse('2026-12-01T09:00:00Z');

describe('gap 2: inventory and livestock engines on stored rows', () => {
  it('flags expired and near-expiry stock with the inventory engine, soonest first', () => {
    expect(stockExpiry({ expiry_date: '2026-11-30', quantity: 3 }, NOW).status).toBe('expired');
    expect(stockExpiry({ expiry_date: '2026-12-20', quantity: 3 }, NOW)).toEqual({ status: 'near_expiry', daysRemaining: 19 });
    expect(stockExpiry({ expiry_date: '2027-03-01', quantity: 3 }, NOW).status).toBe('ok');
    expect(stockExpiry({ expiry_date: null }, NOW).status).toBe('no_date');
    // A line with nothing left is not flagged.
    expect(stockExpiry({ expiry_date: '2026-11-30', quantity: 0 }, NOW).status).toBe('ok');
    const rows = [
      { id: 'b', expiry_date: '2026-12-20', quantity: 1 },
      { id: 'a', expiry_date: '2026-11-25', quantity: 1 },
      { id: 'c', expiry_date: '2027-06-01', quantity: 1 },
    ];
    expect(expiringStock(rows, NOW).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('works out the withdrawal end date from the days the farmer copied from the label', () => {
    expect(withdrawalEndDate('2026-12-01', 7)).toBe('2026-12-08');
    expect(withdrawalEndDate('2026-12-01', 0)).toBeNull();
    expect(withdrawalEndDate('2026-12-01', null)).toBeNull();
  });

  it('lists treatments still in withdrawal and blocks sale or slaughter for that group only', () => {
    const health = [
      { id: 'h1', group_id: 'g1', administered_on: '2026-11-28', withdrawal_period_days: 7, medication_name: 'Oxytetracycline' },
      { id: 'h2', group_id: 'g1', administered_on: '2026-10-01', withdrawal_period_days: 5, medication_name: 'Old treatment' },
      { id: 'h3', group_id: 'g2', administered_on: '2026-11-30', withdrawal_period_days: null, medication_name: 'Vitamins' },
    ];
    expect(activeWithdrawals(health, NOW).map((h) => [h.id, h.daysRemaining])).toEqual([['h1', 4]]);
    expect(groupSaleClearance('g1', health, NOW)).toEqual({
      permitted: false,
      restrictions: [{ medication: 'Oxytetracycline', daysRemaining: 4 }],
    });
    expect(groupSaleClearance('g2', health, NOW).permitted).toBe(true);
    expect(groupSaleClearance('g1', health, Date.parse('2026-12-05T01:00:00Z')).permitted).toBe(true);
  });
});
