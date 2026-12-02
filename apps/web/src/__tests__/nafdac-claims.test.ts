import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { hasRegistrationClaim } from "@cultivanode/shared";

// Fix 2 (2 Dec): no code, prompt, copy or seed text may say or imply that a product is NAFDAC-approved
// or NAFDAC-registered. No product has a checked registration number in the register yet; when one
// does, the wording comes from `registrationStatusLine` with that record, never from a literal.

const root = resolve(__dirname, "../../../..");

const SCAN_DIRS = ["apps/web/src", "apps/mobile/src", "packages/shared/src", "supabase/migrations", "supabase/functions"];
const SCAN_FILES = ["supabase/seed.sql", "supabase/seed_demo.sql"];
const EXT = /\.(ts|tsx|js|mjs|json|sql)$/;
// Test fixtures deliberately contain the claim (to prove it is removed), and the helper defines the patterns.
const SKIP = [/\.test\.tsx?$/, /__tests__\//, /\/registration-claims\.ts$/, /node_modules\//, /\.next\//];

function walk(dir: string, out: string[]) {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (SKIP.some((re) => re.test(full))) continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else if (EXT.test(name)) out.push(full);
  }
}

describe("NAFDAC approval claims", () => {
  it("appear nowhere in user-facing strings, prompts or seed text", () => {
    const files: string[] = [];
    for (const d of SCAN_DIRS) walk(join(root, d), files);
    for (const f of SCAN_FILES) files.push(join(root, f));
    expect(files.length).toBeGreaterThan(100);

    const offenders: string[] = [];
    for (const file of files) {
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      text.split("\n").forEach((line, i) => {
        // Code comments are not shown to anyone; strings, prompts, copy and SQL text are.
        if (/^\s*(\/\/|\*|\/\*|--)/.test(line)) return;
        if (hasRegistrationClaim(line)) offenders.push(`${relative(root, file)}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
