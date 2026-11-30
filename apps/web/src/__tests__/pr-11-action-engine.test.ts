import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { allowedLevel, proposalTitle } from "@/lib/fie-actions";

const root = resolve(__dirname, "../../../..");
const ACTION_RPCS = /propose_fie_action|approve_fie_action|reject_fie_action|undo_fie_action|set_fie_autonomy_policy|fie_execute_action/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("PR-11 action engine", () => {
  it("defaults every action to Level 2 and never goes above the ceiling", () => {
    expect(allowedLevel({ ceiling_level: 4 })).toBe(2);
    expect(allowedLevel({ ceiling_level: 4 }, { max_level: 4 })).toBe(4);
    expect(allowedLevel({ ceiling_level: 3 }, { max_level: 4 })).toBe(3);
    expect(allowedLevel({ ceiling_level: 2 }, { max_level: 3 })).toBe(2);
  });

  it("names a task proposal by its title", () => {
    expect(proposalTitle({ action_type: "create_farm_task", payload: { title: "Weed plot A" } })).toBe("Task: Weed plot A");
  });

  it("ACT-AC-02: no code that handles model output can reach the action RPCs", () => {
    const modelPaths = [
      resolve(root, "packages/shared/src/engines/ai-assistant"),
      resolve(root, "apps/web/src/app/api/ai"),
      resolve(root, "apps/web/src/app/api/engines"),
      resolve(root, "supabase/functions"),
    ];
    const offenders = modelPaths.flatMap((d) => walk(d)).filter((f) => ACTION_RPCS.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("only the signed-in action file calls the action RPCs, and approvals carry an idempotency key", () => {
    const callers = walk(resolve(root, "apps/web/src")).filter((f) => ACTION_RPCS.test(readFileSync(f, "utf8")));
    expect(callers.map((f) => f.replace(/\\/g, "/").split("apps/web/src/")[1])).toEqual(["actions/fie-actions.ts"]);
    const actions = readFileSync(resolve(root, "apps/web/src/actions/fie-actions.ts"), "utf8");
    expect(actions).toMatch(/p_idempotency_key: `approve:\$\{proposalId\}`/);
    expect(actions).not.toMatch(/createServiceClient|service_role/);
  });

  it("the migration revokes the action RPCs from service_role and anon", () => {
    const sql = readFileSync(resolve(root, "supabase/migrations/20261130000400_fie_action_engine.sql"), "utf8");
    expect(sql).toMatch(/revoke all on function %s from public, anon, service_role/);
    expect(sql).toMatch(/check \(approved_by is not null or coalesce\(policy_level, 0\) = 4\)/);
  });
});
