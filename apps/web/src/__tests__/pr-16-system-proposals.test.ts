import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("PR-16 tasks drafted from farm alerts", () => {
  const sql = read("supabase/migrations/20261130000700_fie_system_proposals.sql");

  it("drafts only as a system proposal and never carries one out without a person", () => {
    expect(sql).toMatch(/proposed_via\)\s*values[\s\S]*'system'\);/);
    expect(sql).not.toMatch(/fie_execute_action\(/);
    expect(sql).toMatch(/needs a person to approve it/);
  });

  it("puts every draft through the task validator, so no chemical or banned product is drafted", () => {
    expect(sql).toMatch(/private\.fie_validate_action_payload\(\s*'create_farm_task'/);
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\b(dose|kg\/ha|l\/ha|rate)\b/i);
  });

  it("shows drafts from alerts on the intelligence page", () => {
    const page = read("apps/web/src/app/[lang]/account/intelligence/page.tsx");
    expect(page).toMatch(/decision_reason, proposed_via"\)/);
    expect(page).toMatch(/Drafted from a farm alert/);
  });
});
