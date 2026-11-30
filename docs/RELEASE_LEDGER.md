# CultivaNode current release ledger

**Evidence snapshot:** 29 November 2026 (Africa/Lagos). **GitHub baseline:** `main` after PR #40 (FIE audit plan PR-1 to PR-4 merged). **Hosted Supabase:** Production `vqbtnftnxyfaembwgfrk`, Staging `xdbqndgwisshhjqqksbe`. Production facts below come from a read-only query on 29 Nov 2026; Staging facts from the 28 Nov parity check. **Owner:** product and engineering maintainers.

This is the canonical release-status record. A feature is not release-ready just because its code exists. Each state is tracked on its own:

- **Repository code:** on `main`.
- **Automated tests:** typecheck, lint, unit (shared, web, mobile) and the local Supabase pgTAP suite pass in CI.
- **Hosted migration:** applied to hosted Production / Staging. Since PR #29 the Supabase GitHub integration applies a migration to Production automatically when its PR merges to `main`.
- **Vercel:** Preview per PR, Production from `main`.
- **Feature switch:** live `feature_flags` value. A missing switch is OFF.
- **Physical device test, live payment gateway, field pilot:** recorded separately. Automated tests and APK builds never count as a handset pass, and database rows alone never prove pilot use.

## Shared-service snapshot (29 Nov 2026)

| Item | Production | Staging | Note |
|---|---|---|---|
| Migrations | **99**, latest `20261129000200_lfc_weather_read` | Matched Production on 28 Nov (98/98 then) | `20261129000300_memory_followups` (PR #40) applies on merge. New migrations must be versioned ≥ `20261130000800`. |
| Edge Functions | **8**: `agent-onboard`, `farm-weather-worker`, `integration-test`, `send-email`, `send-notifications`, `send-sms`, `verify-identity`, `weather` | 8/8 on 28 Nov | |
| Cron jobs | `cultivanode-farm-monitors` (05:00 UTC), `cultivanode-wake-weather-worker` (04:30 UTC), `cultivanode-wake-email-worker` (every 15 min), `cultivanode-wake-sms-worker` (every min), `cultivanode-expire-bookings` (every 5 min), `cultivanode-autoconfirm-bookings` (every 15 min) | | All through the scheduler wrapper. |
| Feature flags ON | `module_farm_map`, `module_fleet`, `module_harvest`, `module_livestock` | | |
| Feature flags OFF | `ai_photo_diagnosis`, `marketplace_live`, `escrow_payments`, `hiring_escrow`, `marketplace_disputes`, `phone_sign_in`, `ecosystem_hubs`, `module_contracts`, `module_credit_reports`, `module_iot`, `module_irrigation`, `module_logistics`, `module_pow_log`, `module_risk`, `module_telemetry` | | `ai_photo_diagnosis` stays OFF until the PR #39 Staging check passes and the owner turns it on. |
| Integrations | Email: Resend (farm alerts only). Weather: NiMet / Open-Meteo. SMS: `mock_sms` (test only). Identity: `mock_identity` (test only). AI: keys in Admin → Integrations (Vault-backed, PR #36). | | Selection is not proof that credentials work. |
| AI audit (`ai_audit_events`) | 17 rows: fallback/rule-engine 10, fallback/gemini 6, blocked/gemini 1, **completed 0** | | All rows predate the PR #37 classification fix; no AI call since 24 Nov. |
| FIE data | `farm_memory_items` 0, `agronomic_standard_documents` 0, `fie_intelligence_events` 0 | | Test-scale data only. |
| Vercel | Hobby plan, runtime logs kept 1 hour | | Use Admin → Integrations "Check key" or `/api/ai/health` for provider diagnosis. |

## Merged batches on `main`

| Batch / PR | Scope | Hosted migration |
|---|---|---|
| Batch 01, 02.1–02.5 (PRs #6–#11, #13) | Marketplace security, provider dispatch, admin finance/support, engine validation, webhook hardening, mobile roles, account deletion; #13 reconciled the 12 follow-up Batch 01 commits | Applied. |
| Batch 03.0–03.3 (PRs #12, #14, #18–#24) | FIE architecture, AI security, audit, Live Farm Context, persistent memory and knowledge container, admin account deletion, scheduler identity and telemetry provenance | Applied. |
| Batch 04.0 / 04.0-H (PRs #25, #26) | Knowledge architecture; fertiliser fail-closed | No migration in #26. |
| PR #27 | Content and knowledge workbench | Applied. |
| Batch 03.4 (PRs #28, #29, #31) | Web and mobile assistant on the audited route, feedback, labour/livestock context, subject ambiguity | Applied (`20261125000000`). |
| PR #30 | Redacted provider error logging | None. |
| Batch 05 (PRs #32–#35) | Farm monitors, weather and stock monitors, mobile alerts, email alerts | Applied (`20261126000000`–`20261128000100`). |
| PR #36 | AI provider keys in Admin | Applied (`20261129000000`, `20261129000100`). |
| PR #37 (audit PR-1) | Honest AI audit outcomes, bounded latency (`AI_DEADLINE_MS`, `maxDuration` 60), Gemini first via `AI_PROVIDER_ORDER` | None. |
| PR #38 (audit PR-2) | Weather into Live Farm Context via `farm_weather_for_context` | Applied (`20261129000200`). |
| PR #39 (audit PR-3) | Photo diagnosis behind consent and AI audit | None. |
| PR #40 (audit PR-4) | Memory follow-ups: redacting delete, per-author idempotency, farm-bound order references | Applied (`20261129000300`, verified 29 Nov). |
| PR #41, #42 (audit PR-5, PR-7a) | Ledger and blueprint truth pass; assistant golden eval v0 | None. |
| PR #43 (audit PR-7b) | AI governance page (prompt registration, outcome and feedback counts); audit rows link to the registered prompt | `20261129000400` (applied on merge). |
| PR #44 (audit PR-6a) | Live Farm Context: equipment domain (`farm_equipment_assets`, LFC domain 13); planned inputs and notes on operations | Applied (`20261129000500`, verified 29 Nov). |
| PR #45 (audit PR-6b, decision D5: link to stock movements) | Inputs used on an operation recorded as stock consumptions linked by `operation_id` (`record_operation_input`); planned inputs linked to stock; `inventory_shortfall_before_operation` monitor (7-day window, alert `farm_stock_shortfall`); assistant sees recorded use apart from plans | Applied (`20261129000600`, verified 29 Nov). `send-email` redeployed by the owner 30 Nov. |
| PR-8 (blueprint BP-2) | Recommendation record: every audited answer stored as a farm-visible recommendation with provenance copied from its audit row; accept / reject / modify with reason; farmer-reported outcomes; answer feedback decides the matching recommendation | `20261130000000` (applied to Prod on merge of #46). |
| PR-9 (Engine 5 feed) | Intelligence feed: web `/account/intelligence` with open alerts and advice to decide, a detail page with evidence, missing facts, provenance and history, and an outcome dialog; mobile home screen lists open recommendations with accept and reject | None. |
| Safety sign-off (#49) | Product safety register (paraquat/Gramoxone, atrazine, carbofuran/Furadan/Curaterr/Carbodan and others) blocked by ingredient and brand; fall armyworm two-level recognition; no herbicide named per crop without a verified label; label-only safety notices without rates; illustrative yield labels; spray planner returns "no verified dose" | `20261130000100` (applied to Prod on merge of #49). |
| PR-10 (Engine 6 monitors) | Quiet hours (Lagos time, default 21:00–06:00) hold non-urgent alerts and release them hourly; system audit row per monitor run; five new monitors: harvest window, budget overrun, machinery maintenance due, labour shortfall, livestock feed running out | `20261130000200` (applied to Prod on merge of #50). |
| Farmer-supplied spray dose | Spray planner asks for the rate on the farmer's own label when no sourced dose exists, saves it per farmer and product, reuses it, and labels the result as the farmer's own; every set, change, clear and use is audited; prohibited products refused even with a farmer dose. Web page `/account/spray-planner` | `20261130000300` (applied to Prod on merge of #51). |
| PR-11 (Engine 7 actions) | Action proposals, approvals and autonomy policies: every farm starts at Level 2 (drafts only); owner or farm manager can allow Level 3 (approve each) or Level 4 (automatic within weekly limits) per action, never above the action's ceiling; idempotent, append-only executions with full trace; undo for created tasks. Only "create a farm task" (non-chemical) is executable. Web: Actions section on the advice page, approvals on the feed, `/account/intelligence/autonomy` | `20261130000400` (applies on merge). |
| PR-12 (BP-3 engine registry) | `fie_engines` registry (spray planner from the farmer's own dose approved; fertiliser engine provisional) and append-only `fie_calculation_runs` with a database-computed input hash. Only an approved engine can record a run with numbers. Fertiliser API and spray planner record every run; the spray planner shows figures only beside a recorded run whose outputs match, with its reference. Runs and recommendations sharing a trace id are linked (RSN-AC-04). | `20261130000500` (applies on merge). |
| PR-13 (token and cost metering) | Each audited assistant answer records the tokens the answering model reported (Claude, Gemini, OpenAI) and how many model calls it took, keyed by trace id, with no actor or farm id. Staff with ai.manage enter each model's price (nothing seeded); the AI governance page shows runs, tokens and estimated cost by model using the price in force at the time. | `20261130000600` (applies on merge). |
| PR-14 (offline feed, phone) | The phone keeps the last open recommendations and farm alerts per farm and shows them with no signal, marked with when they were saved (expired ones left out). Accepting, rejecting or answering an alert offline is queued and sent through the same RPCs on sync, which check the current state again; a stale one is dropped. | None (app only). |
| PR-15 (restock list, supplier score) | The inventory page shows a draft restock list: items at or below the reorder level the farmer set, how much brings each back to that level, the cost at the farmer's own last price, and a marketplace search link. Nothing is ordered. The shared supplier ranking now scores price against the other offers in the same unit instead of a fixed 20 points; it is still not called by the apps. | None (app only). |
| PR-16 (drafts from farm alerts) | Machinery maintenance, harvest window, low stock and livestock feed alerts each draft a non-chemical farm task in "Actions waiting for approval", labelled as drafted from an alert. A draft always needs a named person to approve it, even at Level 4; at Level 2 it stays a draft. | `20261130000700` (applies on merge). |

## Journey ledger

| User journey | Code and tests | Hosted | Switch | Device / gateway | Pilot |
|---|---|---|---|---|---|
| Sign up, verify identity, roles, account | Live on web and native; Vitest + pgTAP | Applied | `phone_sign_in` OFF; SMS and identity are **mock** | Handset OTP **not verified** | None recorded |
| Farms, crop cycles, operations | Live; engine routes validated | Applied | Farm map, fleet, harvest, livestock ON | Handset QA **not verified** | None recorded |
| Hire machinery / services | Live (W1–W4, dispatch) | Applied | `marketplace_live` OFF; `hiring_escrow` OFF | Android GPS/proof **not verified**; iOS not run | None recorded |
| Buy goods, orders, disputes | Live incl. hardened webhooks | Applied | `marketplace_live` OFF; `escrow_payments`, `marketplace_disputes` OFF | Live Paystack/Flutterwave callbacks **not run** | None recorded |
| Ask the farm assistant | Audited route on web and mobile; consent; Live Farm Context incl. weather; feedback; golden eval v0 (deterministic) | Applied | No switch | Live-model evaluation **not done** | None recorded |
| Crop photo diagnosis | Consent + audit gate (PR #39), Gemini first | Applied | `ai_photo_diagnosis` **OFF** | **Not verified** | None recorded |
| Farm alerts (monitors) | 6 monitors daily; inbox, mobile, email | Applied | No switch (consent-gated) | Email delivery **0 sent** | None recorded |
| Weather for a farm | Weather function and worker; assistant reads it via RPC | Applied | No switch | Weak-network result **not verified** | None recorded |
| Native app offline | Cache/outbox; not unified with shared sync engine | Applied | No switch | Handset conflict test **not verified** | None recorded |
| Staff: disputes, finance, support, agronomy, AI keys | Live | Applied | `marketplace_disputes` OFF | Rehearsal **not recorded** | None recorded |

## Release gates (open)

1. **Staging AI checks** (needs a Gemini key on Staging): 3 assistant answers logged `completed` (PR #37); weather domain not "missing" and audit `context_refs` include `weather_cache` (PR #38); one photo analysis writes one `photo-diagnosis-v1` row with `ai_photo_diagnosis` ON on Staging only (PR #39).
2. Replace mock SMS and identity providers with verified live ones before `marketplace_live` or `phone_sign_in` go ON.
3. Run and record real-device journeys (Android and iOS, weak connectivity) and live payment gateway callbacks.
4. ~~Register the assistant prompt version~~ done 30 Nov (assistant-v1, hash matches code); confirm the page shows new answers as linked. Golden eval v0 is in CI ([GOLDEN_EVAL.md](architecture/fie/GOLDEN_EVAL.md)): 50 required safety and routing cases in en/yo/pcm plus 6 recorded gaps. It has no live model, so it does not measure provider answer quality.
5. Turn on branch protection for `main` with required CI (decision D7).
6. Record pilot provenance: separate seeded/test rows from real users before reporting outcomes.
7. Re-run Supabase security and performance advisors after each hosted migration.

Update this ledger only when evidence changes. Related detail: [FIE blueprint v1.1](architecture/fie/FIE_BLUEPRINT.md), [requirements-matrix.md](requirements-matrix.md). This ledger overrides older status checkboxes in that file, [ROADMAP.md](ROADMAP.md), [BUILD_PLAN.md](BUILD_PLAN.md) and the README.
