// Fix prompt 14: small finance, inventory and livestock bugs. Each test failed before the change.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatNaira } from "@cultivanode/shared";
import { marginLabel, naira, nairaShort } from "@/lib/format";
import { movementIsIncoming, showEggChart } from "@/lib/farm-records-view";

const read = (rel: string) => readFileSync(path.resolve(__dirname, "..", rel), "utf8");

describe("one money format: a loss reads -₦1,000 everywhere", () => {
  it("naira() puts the minus before the naira sign", () => {
    expect(naira(-100_000)).toBe("-₦1,000");
    expect(naira(100_000)).toBe("₦1,000");
    expect(naira(0)).toBe("₦0");
    expect(naira(-40)).toBe("₦0"); // rounds to zero naira: no "-₦0"
  });

  it("matches the shared formatNaira for whole-naira amounts", () => {
    for (const k of [-123_456_700, -100_000, 0, 5_000_000]) expect(naira(k)).toBe(formatNaira(k));
  });

  it("nairaShort() does the same for short figures", () => {
    expect(nairaShort(-31_200_000)).toBe("-₦312k");
    expect(nairaShort(-490_000_000)).toBe("-₦4.9m");
    expect(nairaShort(85_000)).toBe("₦850");
  });
});

describe("margin", () => {
  it('is "n/a" when there is no revenue, not "0%"', () => {
    expect(marginLabel(0, 100_000)).toBe("n/a");
    expect(marginLabel(0, 0)).toBe("n/a");
    expect(marginLabel(200_000, 150_000)).toBe("25%");
    expect(marginLabel(100_000, 300_000)).toBe("-200%");
  });

  it("the finance and reports pages use the helper", () => {
    expect(read("app/[lang]/account/finance/page.tsx")).toMatch(/marginLabel\(income, expense\)/);
    expect(read("app/[lang]/account/reports/page.tsx")).toMatch(/marginLabel\(income, expense\)/);
  });
});

describe("egg-output chart", () => {
  it("is hidden for meat-only groups with no egg logs", () => {
    expect(showEggChart([{ purpose: "meat" }, { purpose: "breeding" }], [{ product_type: "meat" }])).toBe(false);
    expect(showEggChart([], [])).toBe(false);
  });

  it("is shown for laying or dual-purpose flocks, or when eggs were logged", () => {
    expect(showEggChart([{ purpose: "eggs" }], [])).toBe(true);
    expect(showEggChart([{ purpose: "multi" }], [])).toBe(true);
    expect(showEggChart([{ purpose: "meat" }], [{ product_type: "eggs" }])).toBe(true);
  });

  it("the livestock page applies the condition", () => {
    expect(read("app/[lang]/account/livestock/page.tsx")).toMatch(/showEggChart\(g, prod \?\? \[\]\) &&/);
  });
});

describe("inventory movements", () => {
  it("an opening balance counts as stock in (+)", () => {
    expect(movementIsIncoming("opening")).toBe(true);
    expect(movementIsIncoming("purchase")).toBe(true);
    expect(movementIsIncoming("consumption")).toBe(false);
  });
});
