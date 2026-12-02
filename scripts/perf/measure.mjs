// Fix prompt 16: measure the slow paths farmers reported, end to end through the real web app.
// Needs: local Supabase running, scripts/perf/latency-proxy.mjs in front of it, and the web app built
// and started against the proxy URL. See scripts/perf/README.md.
//   node scripts/perf/measure.mjs --app http://127.0.0.1:3100 --supabase http://127.0.0.1:54400 --runs 15
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { createRequire } from "node:module";
// Playwright may be installed globally (NODE_PATH) rather than in this repo.
const { chromium } = createRequire(import.meta.url)("playwright");

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const APP = arg("app", "http://127.0.0.1:3100");
const SB = arg("supabase", "http://127.0.0.1:54400");
const DIRECT = arg("direct", "http://127.0.0.1:54321");
const RUNS = Number(arg("runs", "15"));
const SECRET = process.env.SUPABASE_SECRET_KEY;
const PUBLISHABLE = process.env.SUPABASE_PUBLISHABLE_KEY;
if (!SECRET || !PUBLISHABLE) throw new Error("Set SUPABASE_SECRET_KEY and SUPABASE_PUBLISHABLE_KEY (from `supabase status`).");

const admin = createClient(DIRECT, SECRET, { auth: { persistSession: false } });

async function seedFarmer() {
  const email = `perf-${Date.now()}@example.test`;
  const password = "perf-Password-123!";
  const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const user = createClient(DIRECT, PUBLISHABLE, { auth: { persistSession: false } });
  await user.auth.signInWithPassword({ email, password });
  const { error: onb } = await user.rpc("complete_onboarding", {
    p_full_name: "Perf Farmer", p_account_type: "individual", p_business_name: "", p_cac_number: "",
    p_state: "Oyo", p_lga: "Ibadan North", p_language: "en", p_roles: [{ role: "crop_farmer" }],
    p_consents: { terms_of_use: true, privacy_policy: true, data_processing: true, marketing_messages: false },
    p_document_version: "2026-10-01", p_channel: "web",
  });
  if (onb) throw onb;
  const { data: farm, error: fe } = await user
    .from("farms")
    .insert({ name: "Perf Farm", location: "SRID=4326;POINT(3.9 7.4)", state: "Oyo", lga: "Ibadan North", area_ha: 2 })
    .select("id")
    .single();
  if (fe) throw fe;
  for (let i = 0; i < 5; i++) await user.from("plots").insert({ farm_id: farm.id, name: `Seed plot ${i}`, area_ha: 0.5 });
  return { email, password, userId: u.user.id, farmId: farm.id };
}

async function cookiesFor(email, password) {
  const jar = [];
  const sb = createServerClient(SB, PUBLISHABLE, {
    cookies: { getAll: () => jar, setAll: (list) => list.forEach((c) => { const i = jar.findIndex((x) => x.name === c.name); if (i > -1) jar.splice(i, 1); jar.push(c); }) },
  });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  const host = new URL(APP).hostname;
  return jar.map((c) => ({ name: c.name, value: c.value, domain: host, path: "/", httpOnly: false, secure: false, sameSite: "Lax" }));
}

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]);
};
const counts = async () => (await fetch(`${SB}/__counts`)).json();
const reset = () => fetch(`${SB}/__reset`);

async function main() {
  const f = await seedFarmer();
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  await ctx.addCookies(await cookiesFor(f.email, f.password));
  const page = await ctx.newPage();
  const results = [];

  // Warm up every route once (compiles nothing in `next start`, but fills the JWKS and flag caches).
  for (const p of ["/en/account", "/en/account/farms", `/en/account/farms/${f.farmId}`]) await page.goto(APP + p);

  const timeRoute = async (label, path) => {
    const ms = [];
    let calls = null;
    for (let i = 0; i < RUNS; i++) {
      await reset();
      const t = performance.now();
      const r = await page.goto(APP + path, { waitUntil: "load" });
      ms.push(performance.now() - t);
      if (!r || r.status() >= 400) throw new Error(`${path} -> ${r?.status()}`);
      if (i === 0) calls = await counts();
    }
    results.push({ flow: label, p50: pct(ms, 50), p95: pct(ms, 95), supabaseCalls: calls });
  };

  // "Code check": after the code is accepted the person lands on /en/account; this is that page.
  await timeRoute("Home after sign-in (/en/account)", "/en/account");
  await timeRoute("Farms list (/en/account/farms)", "/en/account/farms");
  await timeRoute("Farm page (/en/account/farms/[id])", `/en/account/farms/${f.farmId}`);

  // Save + list refresh: "Add plot" on the farm page, timed from submit until the new row is on screen.
  {
    const ms = [];
    let calls = null;
    for (let i = 0; i < RUNS; i++) {
      await page.goto(`${APP}/en/account/farms/${f.farmId}`);
      const name = `Perf plot ${Date.now()}`;
      await page.getByRole("button", { name: "Add plot" }).first().click();
      await page.getByLabel("Plot name").fill(name);
      await reset();
      const t = performance.now();
      await page.getByRole("dialog").locator('button[type="submit"]').click();
      await page.getByText(name).first().waitFor({ state: "visible", timeout: 30_000 });
      ms.push(performance.now() - t);
      if (i === 0) calls = await counts();
    }
    results.push({ flow: "Save plot and see it in the list", p50: pct(ms, 50), p95: pct(ms, 95), supabaseCalls: calls });
  }

  await browser.close();
  console.log(JSON.stringify(results, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
