import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DRAFT_ONLY_ACTIONS, proposalTitle } from "@/lib/fie-actions";

const root = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("gap 3: replenishment list as a draft-only action", () => {
  const sql = read("supabase/migrations/20261201000100_fie_replenishment_drafts.sql");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("is draft only: never executable, ceiling Level 2, and no execution row can be written", () => {
    expect(code).toMatch(/draftable = true,\s*executable = false,\s*ceiling_level = 2/);
    expect(code).toMatch(/before insert on public\.fie_action_executions[\s\S]*fie_draft_only_never_runs/);
    expect(code).not.toMatch(/buyer_requests|marketplace_orders|place_marketplace_order/);
  });

  it("builds the list in the database, without fertiliser, chemical or prohibited lines, and with no dose content", () => {
    expect(code).toMatch(/category not in \('fertiliser', 'chemical'\)/);
    expect(code).toMatch(/agrochemical_banned_match\(i\.item_name\) is null/);
    expect(code).not.toMatch(/\b(dose|kg\/ha|l\/ha)\b/i);
    expect(code).toMatch(/create or replace function public\.draft_replenishment_list\(p_farm_id uuid\)/);
  });

  it("shows a draft list with Dismiss only, never Approve", () => {
    expect(DRAFT_ONLY_ACTIONS.has("prepare_replenishment_list")).toBe(true);
    expect(proposalTitle({ action_type: "prepare_replenishment_list", payload: { items: [{} as never, {} as never] } })).toBe("Draft replenishment list: 2 items");
    const page = read("apps/web/src/app/[lang]/account/intelligence/page.tsx");
    expect(page).toMatch(/DRAFT_ONLY_ACTIONS\.has\(p\.action_type\) \? \(\s*<ActionButton action=\{rejectAction\}[^\n]*label="Dismiss"/);
    expect(read("apps/web/src/app/[lang]/account/inventory/page.tsx")).toMatch(/action=\{draftReplenishmentList\}/);
  });
});
