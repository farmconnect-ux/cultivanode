import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("PR-13 token and cost metering", () => {
  it("records usage for every audited assistant answer, after the audit row", () => {
    const route = read("apps/web/src/app/api/ai/assistant/route.ts");
    const audit = route.indexOf("const audit = await recordAiAuditEvent");
    const usage = route.indexOf("await recordAiUsage(");
    expect(audit).toBeGreaterThan(0);
    expect(usage).toBeGreaterThan(audit);
    expect(route).toMatch(/usage: result\.tokenUsage/);
  });

  it("seeds no prices: cost appears only once staff enter one", () => {
    const sql = read("supabase/migrations/20261130000600_ai_usage_metering.sql");
    // The only insert is the staff RPC's own, which records who set the price.
    const inserts = sql.match(/insert into public\.ai_model_prices[^;]*;/gi) ?? [];
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatch(/set_by\)[\s\S]*v_uid\)/);
    expect(sql).toMatch(/grant execute on function public\.record_ai_usage\([^)]*\) to service_role;/);
  });

  it("stores no actor or farm id with usage", () => {
    const sql = read("supabase/migrations/20261130000600_ai_usage_metering.sql");
    const table = sql.slice(sql.indexOf("create table if not exists public.ai_usage_events"), sql.indexOf("create index if not exists ai_usage_events_created_idx"));
    expect(table).not.toMatch(/farm_id|profile_id|actor/);
  });
});
