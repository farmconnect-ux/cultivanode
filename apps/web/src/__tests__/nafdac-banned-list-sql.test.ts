import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { prohibitedTerms } from "@cultivanode/shared";

// Fix 3 (2 Dec 2026): the database table private.prohibited_agrochemical_terms is seeded with exactly
// the terms of the TypeScript product safety register, so the app and the database block the same names.

describe("NAFDAC banned list: database seed", () => {
  it("holds exactly the same terms as the TypeScript register", () => {
    const sql = readFileSync(
      resolve(__dirname, "../../../../supabase/migrations/20261202000000_nafdac_banned_list_complete.sql"),
      "utf8",
    );
    const rows = [...sql.matchAll(/^\s+\('([a-z0-9 ]+)', '([^']+)', (\d+), '(synonym|brand)'\)/gm)].map(
      (m) => `${m[1]}|${m[2]}|${m[4]}`,
    );
    const expected = prohibitedTerms().map((t) => `${t.term}|${t.ingredient}|${t.kind}`);
    expect(rows.length).toBeGreaterThanOrEqual(43);
    expect([...rows].sort()).toEqual([...expected].sort());
  });
});
