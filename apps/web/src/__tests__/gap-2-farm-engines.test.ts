import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("gap 2: shared inventory and livestock engines are plugged in", () => {
  it("the inventory page uses the shared expiry check", () => {
    const page = read("apps/web/src/app/[lang]/account/inventory/page.tsx");
    expect(page).toMatch(/expiringStock\(list, nowMs\(\)\)/);
    expect(page).toMatch(/stockExpiry\(i, nowMs\(\)\)/);
    expect(page).not.toMatch(/Date\.parse\(i\.expiry_date\)/);
  });

  it("the livestock page uses the shared withdrawal and sale checks, over every running withdrawal", () => {
    const page = read("apps/web/src/app/[lang]/account/livestock/page.tsx");
    expect(page).toMatch(/activeWithdrawals\(inWithdrawal/);
    expect(page).toMatch(/groupSaleClearance\(x\.id/);
    expect(page).toMatch(/\.gte\("withdrawal_end_date", today\)/);
  });

  it("recording a treatment stores the end date from the shared engine", () => {
    const actions = read("apps/web/src/actions/farm-ops.ts");
    expect(actions).toMatch(/withdrawal_end_date: withdrawalEndDate\(on, withdrawal\)/);
  });
});
