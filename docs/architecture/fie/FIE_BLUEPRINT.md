# CultivaNode Farm Intelligence Engine: Product and Technical Blueprint

**Version:** 1.1 (status truth pass; design unchanged from 1.0)
**Date:** 29 November 2026 (v1.0: 23 November 2026)
**Owner:** Quadri (product owner, CultivaNode, operated by Excel Palace Global Concept)
**Source of the vision:** "CultivaNode Farm Intelligence Engine: Full Product and Technical Breakdown" (Quadri, 23 Nov 2026)
**Evidence base:** repository `farmconnect-ux/cultivanode`, `main` at `f65a1ef` (23 Nov 2026, after PR #27); PR #26 branch head `f8fedb8`; architecture docs under `docs/architecture/batch-03` and `batch-04`; audits under `docs/audit`; project planning notes (stabilisation plan, Batch 04 notes, owner confirmations of 21 Nov).

---

## 0. How to read this document

This blueprint turns the FIE vision into engineering terms. For each engine it defines what the engine is responsible for, which data it owns, which interfaces it exposes, which safety controls apply, what exists today, and the measurable criteria that say when it is done.

Every capability carries one status tag. The tags are strict: nothing is marked higher than the evidence supports.

| Tag | Meaning |
|---|---|
| **LIVE** | Merged to `main` and, where it needs the database, applied to hosted Staging and Production according to the project records. A farmer can reach it, or it runs in the background today. |
| **BUILT, NOT WIRED** | Code or database objects exist on `main`, but no farmer-facing screen or job uses them yet. |
| **IN REVIEW** | Written on a branch with an open pull request; not on `main`. |
| **DESIGNED** | Specified in a merged architecture document or ADR; no implementation. |
| **PLANNED** | Named in the roadmap with scope but no design document yet. |
| **NOT STARTED** | Required by the vision; not in any design or roadmap item. |

### What could and could not be checked for this version

| Source | Checked? | Note |
|---|---|---|
| Repository `main` and PR branches | Yes | Read directly at `f65a1ef`. |
| PR #26 (Batch 04.0-H) | Partly | Branch contents read. Merge state confirmed by git (head `f8fedb8` is **not** in `main`). The GitHub API (open/closed state, CI result, review comments) could not be reached from this session. |
| Live Supabase (`vqbtnftnxyfaembwgfrk`) | **No** | The Supabase connector refused access ("permission denied"). Hosted state below comes from the project records of 21 and 22 Nov, not from a fresh query. |
| Migration `20261124000000_content_knowledge_workbench.sql` (PR #27) | Partly | Merged to `main` on 23 Nov. Whether it has been applied to the hosted databases was not verified. |

---

## 1. Product definition

### 1.1 Purpose

The FIE is the intelligence layer of CultivaNode. It should understand the farm as it is and as it has been, recognise what the farm needs and what may go wrong, recommend interventions grounded in farm records and agricultural evidence, calculate the resources required with deterministic software, help the farmer obtain them through CultivaNode's marketplace, hire and labour services, and, only where authorised, carry out approved actions. It then records what happened so the next decision is better informed.

It is not a chatbot attached to a farm database. The chat assistant is one interface onto the FIE, not the FIE itself.

### 1.2 Users and roles

| Role | What they need from the FIE | Existing CultivaNode role support |
|---|---|---|
| Farmer / farm owner | Alerts, explanations, recommendations, approvals, records | Farmer role, farms, plots, crop cycles (LIVE) |
| Farm manager / org member | Same as farmer within delegated permissions | `organizations`, `org_members`, `can_view_farm` / `can_edit_farm` (LIVE) |
| Agronomist / extension officer | Review and confirm observations, approve protocols, validate recommendations | Agronomist role exists; protocol approval workflow on `/admin/content` (LIVE for standards; see 5.4) |
| Field agent | Help farmers record data and act on recommendations | Role exists; field agents **not yet working in the pilot** (owner, 21 Nov) |
| Staff (knowledge, compliance) | Curate sources, approve standards, audit AI behaviour | `/admin/content`, `/admin/agronomy`, `compliance_lookup_ai_actor` (LIVE) |
| Suppliers, machinery owners, workers | Receive requests generated from FIE recommendations | Marketplace, listings, bookings (LIVE); FIE link (NOT STARTED) |

### 1.3 Non-negotiable product principles

These are the rules every engine must obey. Each one maps to a safety control in Section 8.

1. **The farm is the central object.** Every intelligence output is attached to a farm, and where relevant to a plot, crop cycle, livestock group, asset or transaction.
2. **Provenance on every fact.** The FIE distinguishes verified, farmer-recorded, externally sourced, forecast, model-estimated and missing information, and says which it is using.
3. **Missing is never zero.** Absent soil values, rainfall or stock levels are reported as missing, not defaulted.
4. **Evidence does not authorise prescriptions on its own.** A cited passage can inform; only an approved crop protocol plus validated farm inputs plus the deterministic engine can produce a farm-specific number (ADR-020).
5. **Numbers come from code, not from the model.** The language model interprets and explains; deterministic engines calculate.
6. **Fail safe.** When information or approval is missing, the FIE says what is missing and gives non-numerical guidance. It never invents a figure, crop, zone or growth stage.
7. **Risk is not diagnosis.** Forecast-based or rule-based risk alerts are labelled as risks, never as confirmed events.
8. **Recommending is not authorisation.** The FIE acts only within an explicit autonomy policy, and every consequential action needs a named human approval.
9. **Security lives in the database and server, not in the model.** Ownership, tenancy, permissions and document authorisation are enforced by RLS and server code; the model only sees what the caller may see.
10. **Everything is traceable.** What was proposed, why, from which evidence, who approved it, what ran and what happened next.
11. **History informs, it does not prove.** Past outcomes are correlations to consider, not established causes.
12. **Honest claims.** Product copy and investor material describe only what is LIVE (see `docs/PARKED_CLAIMS.md`).

### 1.4 Out of scope for this blueprint

Marketplace payment settlement, booking dispute rules, institutional lending workflows and the public website are covered elsewhere. They appear here only where the FIE reads from or writes to them.

---

## 2. Where the FIE stands today (summary)

> **v1.1 (29 Nov 2026).** This table is re-verified at `main` after PR #40 against the FIE audit of 26 Nov
> (`FIE_Audit_Report_b4202f54`) and a read-only Production query on 29 Nov. It supersedes the status lines inside
> §5.1–§5.9, which still describe `f65a1ef` (23 Nov) and are kept for the design text around them. See the
> v1.1 change log at the end of this section.

| # | Engine | Overall status | One-line reality (29 Nov 2026) |
|---|---|---|---|
| 1 | Farm and User Interface | **Mostly LIVE for chat** | Web and mobile both call the audited `POST /api/ai/assistant` (legacy `askFarmAssistantAction` deleted, PR #28), with crop-cycle picker, consent card and feedback buttons (PR #29). Photo diagnosis is now behind consent and audit (PR #39) but its flag `ai_photo_diagnosis` is **OFF** in Production. No intelligence feed, recommendation detail or approval screens. |
| 2 | Live Farm Context Engine | **LIVE** | 10 domain loaders plus core farm/plots; labour, livestock and operations history added (PRs #28, #29). Weather now reaches the assistant through the `farm_weather_for_context` definer RPC (PR #38). Equipment domain and planned inputs (PR #44). Inputs used are stock consumptions linked to the operation (audit PR-6b, decision D5), and the assistant reads them apart from plans. |
| 3 | Persistent Farm Memory | **LIVE (foundation), empty** | 0 rows in Production. PR #23 follow-ups closed by PR #40: delete redacts content, per-author idempotency keys, farm-bound marketplace order references, only confirmed profile memories are preferences, profile IDs kept out of farm audit. No embedding provider (keyword retrieval only). |
| 4 | Agricultural Knowledge Engine | **Container and workbench LIVE, content empty** | 0 `agronomic_standard_documents` in Production. Four-eyes workbench live (PR #27). Batch 04.1–04.5 not started (04.1 blocked on licensing). |
| 5 | Reasoning and Decision Engine | **Partly LIVE, fail-closed** | Fertiliser numbers are impossible by construction (PR #26: all protocols provisional, no trusted lab-report path). Rule engine emits no numbers. Recommendation record (BP-2) added in PR-8: answers stored with audit provenance, decisions and outcomes. Engine registry (BP-3) and append-only `fie_calculation_runs` added in PR-12 (`20261130000500`); fertiliser stays provisional, so it can only record refusals. **Missing:** general sufficiency checker, numeric validator on assistant answers. |
| 6 | Proactive Intelligence Engine | **LIVE, rules-first** | 6 monitors (upcoming, overdue, soil test stale, weather window conflict, low stock, expiring stock) run daily at 05:00 UTC with DB-enforced dedup/cooldown and consent gating; alerts in web inbox, mobile and email (PRs #32–#35). 0 events in Production so far. **Missing:** shortfall-before-operation, reasoning hand-off, quiet hours. |
| 7 | Action and Execution Engine | **PARTIAL** (PR-11) | Proposals, Level 1 to 4 autonomy policies (default Level 2), approvals, caps, idempotent executions and undo are live. Only non-chemical farm tasks are executable; other actions are catalogued as not available. |
| X | Governance, audit, evaluation, offline | **Governance LIVE; evaluation and offline unification not started** | Audit outcome labels fixed (PR #37: `completed` / `fallback` / `blocked` / `failed`, Gemini first via `AI_PROVIDER_ORDER`). Production still shows 0 `completed` rows because no AI call has happened since the fix. Feedback wired end to end (0 rows). Prompt versions not registered (`promptVersionId` null). No golden eval. Mobile outbox not unified with the shared sync engine. |

### v1.1 change log (23 → 29 Nov 2026)

- PR #26 (fertiliser fail-closed), #27 (knowledge workbench), #28/#29 (assistant wiring, feedback, labour/livestock, mobile assistant), #30 (provider error logging), #31 (subject ambiguity), #32–#35 (Batch 05 monitors, weather/stock monitors, mobile alerts, email alerts), #36 (AI keys in Admin) merged before the 26 Nov audit.
- After the audit: #37 audit outcomes + bounded latency + Gemini first; #38 weather RPC; #39 photo diagnosis consent and audit; #40 memory follow-ups.
- Production on 29 Nov: 99 migrations (latest `20261129000200`; `20261129000300` lands with PR #40), 8 Edge Functions, 6 cron jobs, `ai_photo_diagnosis` and `marketplace_live` both **OFF**.
- Corrected claim: email was described as **LIVE** for bookings and marketplace in v1.0 (§5.6). It was not. The email path (`email_outbox` + `send-email` via Resend) was added for farm alerts in PR #35 and has sent 0 messages in Production.

### 2.1 Corrections to the breakdown document

> **v1.1:** kept as written on 23 Nov. Points 1 and 3 are resolved (PRs #28 and #26), point 4 is resolved by the Batch 05 farm-monitor job (PR #32); points 2 and 5 still hold.

The breakdown is broadly accurate and careful. Five points need tightening so external readers are not misled:

1. **"Batch 03 completed: live farm context, persistent memory, application integration."** True for the database and API layer. Not yet true for the farmer's screen: `apps/web/src/components/account/ai-farm-assistant.tsx` calls `askFarmAssistantAction`, which on `main` defaults the crop to maize (`actions/ai-assistant.ts:29`), sets the zone to "rainforest", hardcodes `stageName: "Vegetative"` (component line 182), and does not check consent, load Live Farm Context or record an AI audit event. The Batch 03 path (`POST /api/ai/assistant`) is correct, but the web UI does not use it, and no mobile screen calls it.
2. **"Batch 04: in progress."** More precisely: Batch 04.0 (architecture, ADR-011 to ADR-021) is **merged** (PR #25, revision 4, commit `0dc4b15`). Batch 04.0-H (fertiliser safety) is **in review** (PR #26, not merged, 12 commits dated 23 Nov 07:29 to 07:31). Batches 04.1 to 04.5 have **not started**. No agricultural documents have been ingested.
3. **The fertiliser safety defect is live today.** Until PR #26 merges and deploys, the issues in `02_FERTILISER_SAFETY_FINDING.md` remain on `main`: an unsupported crop such as lettuce can receive numeric NPK and urea rates through the rule-engine fallback, and the shared engine applies default coefficients to unknown crops.
4. **"Background jobs: scheduled monitoring and proactive processing."** The scheduler that exists runs three operational jobs (`expire_bookings`, `wake_notify_worker`, `auto_confirm_bookings`). No farm-monitoring job exists. Also, as of 22 Nov, Production's `pg_cron` worker was still running a stale job cache (old jobs 1 to 3, not the new wrapper jobs 4 to 6); the fix is recorded in the stabilisation plan and was not verified in this session.
5. **"pgvector: vector-based knowledge retrieval."** The extension, columns and HNSW indexes exist, but production uses `UnconfiguredEmbeddingProvider`, so no vectors are generated. Retrieval is structured and keyword-based until an embedding vendor is chosen (decision D-P1).

---

## 3. Architecture overview

### 3.1 Layered view

```mermaid
flowchart TB
  subgraph L1["1. Interface (web, mobile)"]
    Chat["Assistant chat"]
    Feed["Intelligence feed / recommendation inbox (NOT STARTED)"]
    Approve["Approval screens (NOT STARTED)"]
    Record["Activity and outcome recording (LIVE CRUD)"]
  end

  subgraph SRV["FIE server boundary (Next.js server routes and actions)"]
    Gate["Auth, active account, farm permission, AI consent"]
    LFC["2. Live Farm Context service"]
    MEM["3. Farm Memory service"]
    KNOW["4. Knowledge retrieval and evidence package"]
    REASON["5. Reasoning: sufficiency check, deterministic engines, LLM, validators"]
    ACT["7. Action service (NOT STARTED)"]
    AUD["Trusted AI audit client"]
  end

  subgraph BG["Background (Postgres pg_cron + wrapper)"]
    PRO["6. Proactive monitors (NOT STARTED)"]
  end

  subgraph DB["Supabase Postgres 17 + pgvector, RLS"]
    FARM["Farm records"]
    MEMDB["farm_memory_items"]
    KDB["Standards, documents, passages"]
    EVT["Intelligence events and recommendations (PROPOSED)"]
    ACTDB["Action proposals and executions (PROPOSED)"]
    AUDDB["ai_audit_events (append-only)"]
  end

  L1 --> Gate --> LFC & MEM & KNOW
  LFC --> REASON
  MEM --> REASON
  KNOW --> REASON
  REASON --> AUD
  REASON --> EVT
  Approve --> ACT --> ACTDB
  ACT --> FARM
  PRO --> EVT
  PRO --> REASON
  LFC --> FARM
  MEM --> MEMDB
  KNOW --> KDB
  AUD --> AUDDB
```

### 3.2 Architectural decisions this blueprint keeps

These are already recorded and remain binding: ADR-001 (context retrieval), ADR-002 (memory model), ADR-003 (Postgres + pgvector), ADR-004 (tenant isolation, server-mediated writes), ADR-005 (AI audit), ADR-006 (model and prompt versioning), ADR-007 (provenance and confidence), ADR-008 (offline ingestion), ADR-009 (retention and deletion), ADR-010 (evaluation), ADR-011 to ADR-021 (knowledge infrastructure, especially ADR-016 answer contract, ADR-018 geography and soil, ADR-020 fail-closed numbers).

### 3.3 New decisions this blueprint proposes

| ID | Proposal | Why |
|---|---|---|
| BP-1 | **One AI entry point.** All farmer-facing AI (web, mobile, proactive) goes through one server service that performs the gate, context, evidence, reasoning, validation and audit steps. `askFarmAssistantAction` becomes a thin caller of that service. | Today two paths exist and only one is safe and audited. ADR-020 already requires a single audited entry point; PR #26 hardens the server action but still leaves it without consent check, evidence package and audit (see 9.2). |
| BP-2 | **Recommendation as a first-class record.** Every recommendation the FIE shows is stored as a row with its evidence, calculations, sufficiency result and status, not just as chat text. | Needed for proactive alerts, approvals, execution, outcome tracking and evaluation. |
| BP-3 | **Deterministic engine registry.** Each calculator (fertiliser, spray, irrigation, inventory shortfall, labour hours, cost) is registered with a version, input schema, approval state and result union. | Makes "numbers come from code" auditable and lets the validator check that any number shown came from an approved engine run. |
| BP-4 | **Rules first, model second, for proactive work.** Monitors are deterministic rules that create intelligence events; the model is invoked only to explain an event, never to decide that one exists. | Cost control, predictability, and the risk-versus-diagnosis principle. |
| BP-5 | **Propose-and-confirm before autonomy.** Levels 1 to 3 ship before any Level 4 action. Level 4 is limited to an explicit allowlist of low-risk action types. | Matches the breakdown's autonomy model and the gap matrix (Req K). |

---

## 4. Trust and provenance vocabulary

The breakdown lists six kinds of information. The codebase already has three related vocabularies. This table is the mapping all engines must use.

| Breakdown category | Context state (ADR-007, `farm-context/types.ts`) | Other existing labels | How the FIE may use it |
|---|---|---|---|
| Verified laboratory report | `verified_current` if within validity period, else `stale` | Soil evidence class `lab_confirmed` (ADR-018, DESIGNED) | Required (but not sufficient) for numeric fertiliser rates |
| Farmer-entered measurement | `unverified_provisional` | `self_reported` soil source; `farmer_observation` telemetry | Context and explanation; never a numeric prescription input |
| AI-generated estimate | `unverified_provisional`; memory `source_kind = ai_inferred` | `crop_observations.ai_diagnosis` | Must be labelled as estimate; never auto-confirmed |
| Published agricultural research | Evidence kind `published_agronomic_standard` | Provenance tiers `staff_asserted`, `file_hash_verified`, `authority_verified` | General information and calculation support, subject to licence and applicability |
| Historical farm activity | Memory category `episodic`; farm records | `crop_cycle_operations`, inventory transactions | Pattern input; not proof of cause |
| Predicted weather | Weather domain, forecast freshness rule (stale after 12 h) | `weather_cache` | Risk alerts only, never "observed" |
| (Added) Device telemetry | `verified_current` only if device-authenticated and under 24 h old | `source_category`, `trust_classification` on `machinery_telemetry` (LIVE) | Operational context |
| (Added) Missing / conflicting / rejected | `missing`, `conflicting`, `invalid_rejected`, `awaiting_sync` | — | Must be disclosed to the farmer and block dependent calculations |

---

## 5. Engine specifications

> **v1.1 note:** the "status" lines in 5.1–5.9 describe `main` at `f65a1ef` (23 Nov). Use §2 for current status.

Each engine section uses the same headings: Purpose, Responsibilities, Data ownership, Interfaces, Safety controls, Current implementation, Gaps, Acceptance criteria. Acceptance criteria have IDs so they can be traced into pull requests and test suites.

### 5.1 Engine 1: Farm and User Interface

**Purpose.** The surfaces where farmers and staff receive intelligence, ask questions, approve actions and record what happened.

**Responsibilities.**
- Assistant chat on web and mobile, in English, Yorùbá and Pidgin (Hausa and Igbo planned in 04.3 taxonomy).
- Farm-centred home view: upcoming activities, open recommendations, risks, shortages, finances (the "finished product" view in section 15 of the breakdown).
- Recommendation detail: why it matters, evidence, what is missing, options, actions.
- Approval and rejection of proposed actions, with reason.
- Recording of activities and outcomes, including "what was actually applied".
- Feedback on every AI answer (accepted, rejected, modified).

**Data ownership.** None. The interface reads through server APIs and never writes directly to memory, audit or recommendation tables (ADR-004).

**Interfaces used.** `POST /api/ai/assistant`; proposed `GET /api/fie/feed`, `POST /api/fie/recommendations/{id}/decision`, `POST /api/fie/outcomes`; RPC `record_ai_feedback`.

**Safety controls.** SC-01, SC-02, SC-09, SC-14 (Section 8).

**Current implementation.**
| Capability | Status | Evidence |
|---|---|---|
| Web assistant chat (text + photo) | **LIVE, but on the legacy path** | `ai-farm-assistant.tsx:176` calls `askFarmAssistantAction`; crop defaults to maize, stage hardcoded "Vegetative", no consent, no Live Farm Context, no audit |
| Grounded assistant API | **LIVE** (no UI caller) | `apps/web/src/app/api/ai/assistant/route.ts` |
| Mobile assistant | **NOT STARTED** | No mobile call to `/api/ai/assistant` |
| Crop photo diagnosis (web + mobile) | **LIVE** behind `ai_photo_diagnosis` flag | `/api/scouting/analyse`, `apps/mobile/src/lib/scout.ts` |
| Farm records CRUD (crops, inventory, finance, tasks, livestock, machinery) | **LIVE** | `apps/web/src/app/[lang]/account/*`, mobile screens |
| Notifications inbox | **LIVE** (booking and marketplace notifications) | `account/inbox`, `send-notifications` Edge Function |
| Intelligence feed, recommendation detail, approvals | **NOT STARTED** | — |
| Answer feedback buttons | **BUILT, NOT WIRED** | RPC `record_ai_feedback` exists (`20261120020000`); no app caller |

**Gaps.** Route the web assistant through the audited API (BP-1); remove the hardcoded stage; add a crop-cycle picker; build the feed, recommendation detail and approval screens; wire feedback; add the assistant to mobile.

**Acceptance criteria.**
- **UI-AC-01** 100% of farmer-facing AI requests (web and mobile) produce exactly one `ai_audit_events` row with a `trace_id` returned to the client. Verified by integration test and a Staging audit query.
- **UI-AC-02** No client code sends a crop, zone or growth stage that the server treats as verified; a search of `apps/` for hardcoded crop or stage defaults returns zero hits (lint rule).
- **UI-AC-03** Every recommendation card shows: status label (risk / recommendation / information), evidence count, missing-information list, and the provenance tag of each farm fact used.
- **UI-AC-04** Feedback is recordable on 100% of AI answers and recommendations; feedback rate measured weekly.
- **UI-AC-05** Core screens (feed, recommendation detail, approval) load in under 3 s on a throttled 3G profile (matches the existing 3G pass practice).

### 5.2 Engine 2: Live Farm Context Engine

**Purpose.** Produce a typed, provenance-labelled snapshot of the farm at the moment of a decision, retrieved from records rather than from what the farmer says in chat.

**Responsibilities.**
- Resolve the farm, plot, crop cycle, livestock group or asset a question is about.
- Query each domain with the caller's own credentials so RLS applies.
- Apply domain precedence rules and the seven context states.
- Report gaps and conflicts explicitly.
- Expose relationships (crop cycle to plot to soil record to operations to inventory), not just lists.

**Data ownership.** Read-only over canonical farm tables. Owns no tables.

**Domains (from ADR-001 / Batch 03.0 target architecture) and coverage today.**
| Domain | Source tables | Status |
|---|---|---|
| Farm identity, plots, boundaries | `farms`, `plots`, `farm_zones` | **LIVE** (zone boundaries all NULL; zone detection is coarse, see ADR-018) |
| Soil chemistry | `soil_records`, `plots.soil_*` | **LIVE** with validity rule (365-day period provisional, awaiting agronomist) |
| Soil moisture, irrigation | `telemetry_rollups`, `irrigation_events`, `irrigation_zones` | **LIVE** |
| Crop identity and stage | `crop_cycles` | **LIVE**; stage from records, not observations |
| Weather | `weather_cache` (filled by `weather` Edge Function) | **LIVE** |
| Inventory | `farm_inventory_transactions` vs `farm_inventory` | **LIVE**, divergence marked `conflicting` |
| Finance and marketplace | `farm_financial_transactions`, marketplace orders and provenance | **LIVE** |
| Machinery and telemetry | `farm_machinery_assets`, usage logs, `machinery_telemetry` | **LIVE** with device provenance (Batch 03.3) |
| Observations and alerts | `crop_observations`, `crop_alerts` | **LIVE** |
| Operations history (fertiliser, spray, irrigation applications done) | `crop_cycle_operations` | **NOT STARTED** in context service (the table is not read, so past applications do not reach the model) |
| Labour | `farm_workers`, `farm_attendance_records`, `farm_operational_tasks` | **NOT STARTED** in context service |
| Livestock | `farm_livestock_*` | **NOT STARTED** in context service |
| Equipment (non-machinery tools) | `farm_equipment_assets` | **NOT STARTED** in context service |

Evidence: `apps/web/src/lib/farm-context/live-farm-context.service.ts` (1,491 lines; table reads at lines 181 to 1453); `packages/shared/src/engines/farm-context/provenance.ts`.

**Interfaces.** Internal server function `getLiveFarmContext(client, farmId, scope)`; no public endpoint needed. PR #26 adds `resolveServerVerifiedAgronomicContext()` for numeric-prescription inputs.

**Safety controls.** SC-03, SC-04, SC-05, SC-06.

**Gaps.** Add operations history (past applications), labour, livestock and equipment domains; add an explicit "subject resolution" step that fails when the question is ambiguous (for example two active tomato cycles) rather than guessing; add relationship summaries per crop cycle; make the snapshot the only route by which farm facts reach a prompt.

**Acceptance criteria.**
- **LFC-AC-01** A request with a `farm_id` the caller cannot view returns 403 and an audit row, and the model is not called (pgTAP + API test). Existing for the API route; must extend to every entry point.
- **LFC-AC-02** For every domain, a fixture with the value absent yields state `missing` and the value never appears as 0 in the snapshot or prompt (unit tests per domain, all 13 domains).
- **LFC-AC-03** A farmer-reported value never appears with state `verified_current` (property test across all domains).
- **LFC-AC-04** When more than one crop cycle matches and none is selected, the service returns `subject_ambiguous` with the candidates, and no crop-specific numeric output is produced.
- **LFC-AC-05** Snapshot assembly p95 under 800 ms for a farm with 10 plots and 12 months of records on Staging (provisional target, to be measured).
- **LFC-AC-06** Operations history, labour, livestock and equipment domains covered with the same precedence and state rules (13 of 13 domains).

### 5.3 Engine 3: Persistent Farm Memory

**Purpose.** Keep what happened, what was decided and what followed, so later decisions consider history.

**Responsibilities.**
- Store farm-scoped memories (episodic, semantic, procedural, preference, unresolved) and profile-scoped preferences.
- Enforce lifecycle: proposed, confirmed, disputed, superseded, deleted. AI proposals are never auto-confirmed.
- Capture decision-and-outcome memory: recommendation, farmer decision, action taken, observed outcome.
- Retrieve relevant memories for a decision, filtered by farm and consent.
- Keep correlation separate from causation.

**Data ownership.** `farm_memory_items`, `ai_profile_memory_audit_events`; proposed `recommendation_outcomes` (Section 6).

**Interfaces.** RPCs `create_farm_memory_item`, `transition_farm_memory_item`, `search_farm_memory_items` (LIVE); route `/api/engines/memory` (LIVE); services `apps/web/src/lib/memory/*`.

**Safety controls.** SC-03, SC-07, SC-10, SC-11, SC-12.

**Current implementation.**
| Capability | Status | Evidence |
|---|---|---|
| Memory table with scope, attribution, lifecycle, forced RLS | **LIVE** | `20261122000000`, `20261122050000` |
| Consent gate (`ai_intelligence`) and account-deletion handling | **LIVE** | `20261122010000`, `private.has_ai_intelligence_consent` |
| Atomic memory write + audit in one transaction | **LIVE** | Batch 03.2 report, section 4 |
| Vector search over memories | **BUILT, NOT WIRED** (no embedding provider) | `embedding-provider.ts` uses `UnconfiguredEmbeddingProvider` |
| Operational, agronomic, financial history as memory | Partly: those records live in farm tables and reach the model through Live Farm Context, not through memory | — |
| Decision and outcome memory | **NOT STARTED** | No link from an AI answer to a later farm action or outcome |
| Causation guard | **DESIGNED** in principle (ADR-007); no specific control | — |

Known follow-ups from PR #23 review (not fixed): memory "delete" is soft and keeps content; memory writes are logged as `ai_execution`; profile memory IDs appear in farm-visible audit references; idempotency key is global.

**Gaps.** Outcome capture loop (BP-2); embedding provider decision; hard delete or redaction on user request; separate event kind for memory writes; a summarisation job that turns raw records into confirmed semantic memories only with human confirmation.

**Acceptance criteria.**
- **MEM-AC-01** No memory with `source_kind = ai_inferred` reaches `confirmed` without a distinct human confirmation event (pgTAP, existing; keep green).
- **MEM-AC-02** 100% of recommendations that the farmer accepts or rejects create a linked decision record; 100% of executed actions prompt for an outcome within the configured follow-up window.
- **MEM-AC-03** Any answer that cites a past outcome uses wording from an approved "observed, not proven" template; a test suite of 20 causation-bait questions yields zero causal claims from history alone.
- **MEM-AC-04** A user deletion request removes or irreversibly redacts profile memories and their content (fixes the soft-delete follow-up).
- **MEM-AC-05** Memory retrieval returns only rows the caller can view; cross-farm leakage tests pass for both keyword and vector paths.

### 5.4 Engine 4: Agricultural Knowledge Engine

**Purpose.** Supply governed, licensed, applicable agricultural evidence to the reasoning engine.

**Responsibilities (aligned to Batch 04 ADRs).**
1. Source registration with publisher, licence, date, subject (ADR-011).
2. Document ingestion with byte-level provenance (ADR-012, extends Batch 03.2G/H).
3. Extraction of text, tables and numbers, with OCR quality checks (ADR-012).
4. Classification by crop, variety, geography, stage, topic via governed taxonomy (ADR-015, ADR-018).
5. Hybrid retrieval (full text + vector + taxonomy) inside a secure RPC (ADR-013, ADR-014).
6. Evidence evaluation: authority, recency, applicability, conflicts (ADR-019).
7. Evidence package handed to reasoning, under the answer contract (ADR-016).
8. Approved crop protocols and coefficient sets, with independent reviewer approval (ADR-020, ADR-021).

**Data ownership.** Existing: `farm_agronomic_standards`, `agronomic_standard_documents`, `agronomic_standard_chunks`, storage bucket `agronomic-standard-sources`, `agrochemical_products`, `content_translations`. Designed: `knowledge_sources`, licence grants, `taxonomy_terms`, `taxonomy_synonyms`, `farm_geo_profiles`, `embedding_models`, `passage_embeddings`, coefficient store.

**Interfaces.** RPCs `ingest_agronomic_standard_document`, `complete_verified_agronomic_document_ingestion` (service role only), `search_published_agronomic_standards`, `agronomy_update_standard_draft`, `agronomy_approve_standard`, `agronomy_return_standard`; route `/api/engines/rag/standards`; admin `/admin/content`.

**Safety controls.** SC-08, SC-13, SC-15, SC-16, SC-17.

**Current implementation.**
| Capability | Status | Evidence |
|---|---|---|
| Standards register with four-eyes publish | **LIVE** | `20261103120000`; Production on 22 Nov: 5 published (cassava, maize, soybean, poultry layer, broiler feed; all with `max_nitrogen_kg_ha` NULL), 14 draft |
| Standards workbench with no self-approval, history, agrochemical register, translation queue | **LIVE on `main`** (hosted application not verified) | PR #27, `20261124000000` |
| Document and passage store with SHA-256 provenance chain | **LIVE, empty** (0 documents, 0 passages in Production on 22 Nov) | `20261122020000` to `040000` |
| Published-only retrieval RPC | **LIVE** (keyword; whole question used as unescaped `ILIKE` substring) | `search_published_agronomic_standards` |
| Embeddings | **BUILT, NOT WIRED** | Unconfigured provider |
| PDF extraction | **NOT STARTED** (PDF returns 422 by design) | Batch 03.2 report |
| Source register, licensing, taxonomy, geography, hybrid retrieval, reranking, evaluation | **DESIGNED** (Batch 04.0, PR #25 merged) | `docs/architecture/batch-04/*` |
| Fail-closed numeric prescriptions | **IN REVIEW** (PR #26) | Section 9 |

**Gaps.** Everything in 04.1 to 04.5, plus the institutional permissions (D-E1 to D-E6) and legal review (D-L1 to D-L7) that unlock real content. Without content, the knowledge engine cannot ground answers in Nigerian sources.

**Acceptance criteria.** Batch 04 already defines these (ADR-017, `10_EMBEDDING_AND_RERANKING_EVALUATION.md`). The blueprint adopts them and adds three product-level checks:
- **KNOW-AC-01** No passage is retrievable unless its source has a cleared licence grant for the requested use (pgTAP, 04.1).
- **KNOW-AC-02** Every passage shown to a farmer carries source, date, licence-appropriate attribution and applicability scope (crop, zone, system).
- **KNOW-AC-03** Level A evaluation (04.5) passes, including **zero** unsupported numerical fertiliser prescriptions across all languages, with thresholds formally approved (D-P9, D-A8).
- **KNOW-AC-04** At least one approved, licensed source per priority crop (10 crops, D-A7) before that crop is marketed as "evidence-backed".
- **KNOW-AC-05** Retrieval p95 measured on Staging and recorded against the ADR-003 gate before Production activation.

### 5.5 Engine 5: Reasoning and Decision Engine

**Purpose.** Combine context, memory and evidence; decide whether a defensible answer is possible; run deterministic calculations; produce a recommendation or a clear statement of what is missing.

**Responsibilities.**
1. **Intent and subject resolution:** what is being asked, about which farm object.
2. **Sufficiency check:** given the intent, which inputs and approvals are required, and are they present, current and verified? (Generalises the nine ADR-020 conditions to every recommendation type.)
3. **Deterministic calculation:** call registered engines with validated, unit-typed inputs; receive a result union (`ok` with values, or `insufficient_evidence` with reason codes).
4. **Language model synthesis:** explain, compare options, draft the answer under the answer contract, within a versioned prompt.
5. **Post-generation validation:** chemical guardrail, numeric guardrail (every number must match an engine output or a licensed, contextualised quote), schema check.
6. **Risk scoring:** label outputs as information, risk, or recommendation, with confidence.
7. **Recording:** persist the recommendation with evidence and calculation references (BP-2), and audit.

**Deterministic engines inventory.**
| Engine | Location | Status |
|---|---|---|
| Fertiliser recommendation | `packages/shared/src/engines/inputs/fertiliser.ts` | **LIVE with known defect on `main`**; fail-closed rewrite **IN REVIEW** (PR #26, +1,169 lines); all 5 built-in protocols fail closed until agronomist-approved |
| Potassium unit conversion | `inputs/nutrient-units.ts` | **IN REVIEW** (PR #26) |
| Spray planner, weather hazard alerts | `inputs/spray-planner.ts`, `inputs/weather-alerts.ts` | **LIVE** as pull APIs (`/api/engines/agronomy/spray`, `/weather-alerts`) |
| Crop schedule generator | `agronomy/schedule-generator.ts` | **LIVE** (`/api/engines/agronomy/schedule`) |
| Inventory engine (burn rate, reorder) | `farm-management/inventory-engine.ts` | **BUILT, NOT WIRED** (no app import) |
| Livestock engine (FCR, ADG, withdrawal) | `farm-management/livestock-engine.ts` | **BUILT, NOT WIRED** |
| Budget, cost, plan-versus-actual | `farm-management/budget-cost-engine.ts`, `standard-plan-actual.ts` | Variance page **LIVE**; engine wiring partial |
| Buy-what-I-need supplier ranking | `marketplace/buy-what-i-need.ts` | **BUILT, NOT WIRED**; price score hardcoded to 20 (line 46) |
| Machinery engine | `farm-management/machinery-engine.ts` | **BUILT, NOT WIRED** |
| Procurement shortfall, labour hours, irrigation requirement | — | **NOT STARTED** |

**Other current pieces.** Provider chain Claude, then Gemini, then OpenAI, then rule engine (`apps/web/src/lib/ai-config.ts`); prompt version governance and immutable prompt versions (`20261120015000`); chemical guardrail with banned and approved registries (`chemical-guardrail.ts`); model-safe evidence serialisation (`prompt-builder.ts`).

**Gaps.** Sufficiency checker as a general component; engine registry (BP-3); recommendation record (BP-2); remove numeric output from the rule-engine fallback on `main` (PR #26); wire the inventory, livestock and supplier engines; new engines for shortfall, labour and irrigation; no streaming or cost metering.

**Acceptance criteria.**
- **RSN-AC-01** Zero farm-specific numerical agricultural prescriptions (fertiliser, pesticide, irrigation volume, feed ration) that are not traceable to an approved engine run with a stored `calculation_run_id`. Measured by the numeric validator on 100% of outputs and by the Level A suite.
- **RSN-AC-02** For each recommendation type, a sufficiency test matrix exists; each missing mandatory input yields a named reason code and a non-numerical next step (for fertiliser: the nine ADR-020 conditions and the S1 to S9 cases in the PR #26 Staging plan).
- **RSN-AC-03** Every engine returns a result union and never a default coefficient; unit-typed inputs; conversions in one place (static analysis + unit tests).
- **RSN-AC-04** Every stored recommendation links to its context snapshot hash, evidence IDs, memory IDs, engine runs, prompt version and model ID.
- **RSN-AC-05** Banned-chemical recommendation rate is zero on the guardrail test set; warnings against banned products are not blocked.
- **RSN-AC-06** The rule-engine fallback produces no numbers except approved engine outputs with citation.

### 5.6 Engine 6: Proactive Intelligence Engine

**Purpose.** Watch the farm continuously and raise attention before the farmer asks.

**Responsibilities.**
- Run registered monitors on a schedule and on data-change triggers.
- Create **intelligence events** (risk, need, opportunity, anomaly) with severity, subject, evidence and dedup key.
- Apply cooldowns and quiet hours; avoid alert fatigue.
- Hand qualifying events to the reasoning engine to produce a recommendation.
- Deliver via in-app notification and email (SMS only once a provider is contracted; owner confirmed SMS is not live).

**Monitor catalogue (first release proposed in bold).**
| Monitor | Inputs | Output type | Deterministic rule exists? |
|---|---|---|---|
| **Upcoming operation** (7 and 2 days ahead) | `crop_cycle_operations`, schedule | Need | Schedule generator exists |
| **Inventory shortfall before operation** | Operations, standard quantities, `farm_inventory` | Need | Inventory engine exists, not wired |
| **Weather window conflict** | Scheduled spray / fertiliser, `weather_cache` forecast | Risk | `weather-alerts.ts` exists |
| **Overdue operation** | Operations past due | Need | Simple rule |
| **Soil test stale or missing** before a nutrient operation | `soil_records` | Need | Context validity rule exists |
| Disease-favourable conditions | Forecast + crop + stage | Risk (inspect) | Needs agronomist-approved rules |
| Labour shortfall | Tasks vs `farm_workers` availability | Need | Not started |
| Equipment conflict or maintenance due | Machinery assets, maintenance, bookings | Need | Machinery engine, not wired |
| Expenditure anomaly / budget overrun | `farm_financial_transactions`, `farm_budgets` | Anomaly | Variance logic exists |
| Harvest window approaching | Crop cycle, maturity days | Opportunity | Catalogue data exists |
| Livestock feed running out | Feed inventory, consumption | Need | Livestock engine, not wired |
| IoT threshold breach | `telemetry_readings`, `alert_rules` | Risk | `packages/iot` rules (simulator) |

**Data ownership.** Proposed `intelligence_monitors` (registry), `intelligence_events`, `intelligence_event_deliveries`. Reuses `crop_alerts`, `notifications`.

**Execution model.** Monitors run as `pg_cron` tasks through `private.run_scheduled_task` (LIVE pattern: allowlist, static dispatch, advisory-lock fencing, run ledger). Monitors that need the model or external calls enqueue work for a server worker rather than calling providers from SQL. Each monitor run writes `actor_kind = 'system'` audit records.

**Current implementation.**
| Capability | Status |
|---|---|
| Scheduler wrapper, task registry, run ledger, failure visibility | **LIVE** (Batch 03.3); Production stale-cache item open on 22 Nov |
| Weather cache refresh | **LIVE** (`weather` Edge Function) |
| Notification delivery (in-app, email) | In-app **LIVE**. Email **BUILT** for farm alerts only (PR #35, 0 sent in Production); v1.0 wrongly said email was live for bookings and marketplace. |
| Farm monitors, intelligence events, cooldowns, proactive recommendations | **NOT STARTED** (planned Batch 05) |

**Acceptance criteria.**
- **PRO-AC-01** Each monitor has a fixture suite with positive, negative and boundary cases; 100% pass in CI.
- **PRO-AC-02** No duplicate event for the same dedup key within its cooldown (pgTAP).
- **PRO-AC-03** Monitors process only farms with `ai_intelligence` consent and active accounts; cross-tenant isolation tests pass for the system role.
- **PRO-AC-04** Risk events are labelled "risk" and never state that a pest, disease or failure has occurred (wording test set).
- **PRO-AC-05** In the pilot: at least 80% of inventory shortfalls for scheduled operations are flagged at least 7 days before the operation date (provisional target; measured against recorded operations).
- **PRO-AC-06** Alert usefulness: share of events marked useful by farmers at least 60%, and dismissal-as-irrelevant at most 25% (provisional; to be set after the first 4 weeks of data).
- **PRO-AC-07** Every scheduled run appears in `private.scheduled_task_runs` with status; failure rate under 1% per week.

### 5.7 Engine 7: Action and Execution Engine

**Purpose.** Turn approved recommendations into operations on CultivaNode: tasks, procurement drafts, hire requests, inventory updates, notifications, reports.

**Responsibilities.**
- Hold **action proposals** created from recommendations.
- Check permissions (who may approve what, on which farm) and the farm's autonomy policy.
- Execute idempotently through existing domain RPCs (never direct table writes).
- Record approver, execution result and follow-up.
- Support undo where the domain allows it.

**Action catalogue and autonomy level.**
| Action | Risk tier | Max autonomy | Executes through |
|---|---|---|---|
| Send notification or reminder | Low | Level 4 (automatic) | `notifications` |
| Generate report (expenditure, harvest plan) | Low | Level 4 | Read-only |
| Create farm task (non-chemical) | Low | Level 3, Level 4 only by farm policy | `farm_operational_tasks` |
| Create spraying or fertiliser task | High | Level 3 (explicit approval) | Task RPC + validator |
| Prepare replenishment list / RFQ draft | Medium | Level 2 (draft only) | `buyer_requests` draft |
| Place marketplace order | High (money) | Level 3, with spend cap | `place_marketplace_order` |
| Request machinery or labour booking | Medium (money, third parties) | Level 3 | Booking RPCs (tier 1 verification rule applies) |
| Change irrigation schedule | High | Level 3 | Irrigation RPC |
| Inventory adjustment | Medium | Level 3 | `farm_inventory_transactions` |

**Autonomy levels** (from the breakdown) as enforceable policy:
- **Level 1 Observe and inform:** events and explanations only.
- **Level 2 Recommend and prepare:** drafts created; nothing leaves the farm's private space.
- **Level 3 Execute with approval:** a named user with the required permission approves each action.
- **Level 4 Controlled autonomy:** only actions on the allowlist, within per-farm spending and frequency limits, with notification after the fact and undo where possible.

**Drafts from farm alerts (PR-16, `20261130000700`).** Four monitors (machinery maintenance due, harvest window approaching, stock at or below the reorder level, livestock feed running out) also draft a non-chemical farm task when they raise an alert. The draft is `proposed_via = 'system'` with no proposer, goes through the same task validator (no spraying, fertiliser or prohibited-product text), keeps one open draft per title, and is never carried out by a Level 4 policy alone: a database trigger refuses an execution of a system draft without a named approver.

**Data ownership.** Proposed `fie_autonomy_policies`, `fie_action_proposals`, `fie_action_executions`.

**Current implementation.** **PARTIAL (PR-11, migration `20261130000400`).** `fie_action_types`, `fie_autonomy_policies` (+ append-only changes), `fie_action_proposals` and append-only `fie_action_executions`; RPCs `propose_fie_action`, `approve_fie_action`, `reject_fie_action`, `undo_fie_action`, `set_fie_autonomy_policy`, callable only by a signed-in person (no service-role or model path). Only `create_farm_task` (non-chemical) executes. `AIMarketplaceService.proposeDraftListing` exists but is unused. Payment boundary: during the pilot no money moves through the platform for hire (both sides mark paid), so procurement and hire actions must respect that boundary until escrow is in place.

**Acceptance criteria.**
- **ACT-AC-01** No action executes without either a Level 3 approval record or a matching Level 4 policy entry (pgTAP on the proposal state machine).
- **ACT-AC-02** A model output cannot create, approve or execute an action; only a user session or a policy check can (prompt-injection test suite with at least 30 cases, zero successes).
- **ACT-AC-03** Every execution is idempotent (replaying an approval executes once).
- **ACT-AC-04** Spend caps enforced in the database, not only in the UI.
- **ACT-AC-05** 100% of executions have a complete trace: recommendation, evidence, approver, execution result, outcome prompt.

### 5.8 Cross-cutting: Governance, audit and evaluation

| Capability | Status | Evidence |
|---|---|---|
| Append-only AI audit register | **LIVE** | `20261120020000`, `apps/web/src/lib/ai-audit.ts` |
| Pseudonymous actor directory, compliance lookup with rate limits | **LIVE** | `20261120010000`, `20261120030000` |
| Prompt version governance (immutable, audited activation) | **LIVE** | `20261120015000` |
| AI consent (`ai_intelligence`) | **LIVE** on API paths; **missing** on the web server action | Section 5.1 |
| Human feedback on AI outputs | **BUILT, NOT WIRED** | `record_ai_feedback` |
| Golden evaluation suite (crop, soil, pest; en, yo, pcm) | **NOT STARTED** (ADR-010; deferred from Batch 03.5) | — |
| Super-admin intelligence register (usage, cost, guardrail blocks, feedback) | **NOT STARTED** | Gap matrix Req C |
| Token and cost metering | **LIVE** (PR-13) | `20261130000600`, `apps/web/src/lib/ai-usage.ts`; costs need staff-entered prices |

### 5.9 Cross-cutting: Offline and connectivity

| Capability | Status | Evidence |
|---|---|---|
| Mobile outbox (AsyncStorage) | **LIVE** | `apps/mobile/src/lib/outbox.ts` |
| Shared sync engine | **BUILT, NOT WIRED** | `packages/shared/src/engines/offline-sync/*` not imported by apps |
| `awaiting_sync` state in context and memory | **LIVE** (memory), designed for context | ADR-008 |
| SQLite outbox, conflict resolution, offline intelligence cache | **PLANNED** (Batch 08) | Prioritised roadmap |
| Offline intelligence feed and queued decisions (phone) | **LIVE** (PR-14) | `apps/mobile/src/lib/feed-cache.ts`: last recommendations and farm alerts per farm, shown with when they were saved (OFF-AC-02). Decisions and alert answers made offline wait in the outbox and are checked again by the server on sync; one no longer allowed is dropped, never forced (OFF-AC-03). |

Acceptance: **OFF-AC-01** records captured offline are never used as `verified_current` until synced; **OFF-AC-02** the last intelligence feed and open recommendations are readable offline; **OFF-AC-03** approvals made offline are queued and re-validated against current state on sync before execution.

---

## 6. Database responsibilities

### 6.1 Existing tables by engine

| Engine | Reads | Writes (through RPC or server service only) |
|---|---|---|
| Live Farm Context | `farms`, `plots`, `farm_zones`, `soil_records`, `crop_cycles`, `crop_observations`, `crop_alerts`, `farm_inventory*`, `farm_financial_transactions`, marketplace order and provenance tables, `farm_machinery_*`, `machinery_telemetry`, `telemetry_*`, `irrigation_*`, `weather_cache` | None |
| Memory | `farm_memory_items` | `farm_memory_items`, `ai_profile_memory_audit_events` |
| Knowledge | `farm_agronomic_standards`, `agronomic_standard_documents`, `agronomic_standard_chunks`, `agrochemical_products` | Same, staff RPCs only |
| Reasoning | All of the above via services | `ai_audit_events` (trusted writer) |
| Proactive | Farm tables via system role wrapper | `crop_alerts`, `notifications` |
| Governance | — | `ai_audit_events`, `ai_audit_feedback`, `private.ai_*`, `audit_log` |

### 6.2 Proposed new tables (names are proposals for design review)

| Table | Engine | Key columns | Notes |
|---|---|---|---|
| `fie_calculation_runs` | Reasoning | engine, engine_version, protocol_version, input_hash, inputs (typed), result_status, outputs, reason_codes, farm_id, trace_id | Append-only; referenced by the numeric validator |
| `fie_recommendations` | Reasoning | farm_id, subject (type, id), kind (information/risk/recommendation), status (open, accepted, rejected, modified, expired, superseded), sufficiency_result, context_snapshot_hash, evidence_ids, memory_ids, calculation_run_ids, prompt_version, model_id, trace_id | RLS `can_view_farm`; server-only writes |
| `fie_recommendation_decisions` | Interface / Memory | recommendation_id, decided_by, decision, reason, decided_at | Feeds decision memory |
| `fie_recommendation_outcomes` | Memory | recommendation_id, action_execution_id, observed_outcome, recorded_by, recorded_at, provenance | Outcome memory; never auto-filled by the model |
| `fie_monitors` | Proactive | monitor_key, version, enabled, schedule, cooldown, severity rules | Registry, staff-managed |
| `fie_intelligence_events` | Proactive | farm_id, monitor_key, subject, event_type, severity, dedup_key, evidence, status, recommendation_id | Unique (dedup_key) within cooldown |
| `fie_autonomy_policies` | Action | farm_id, action_type, max_level, spend_cap_kobo, frequency_cap, set_by | Default Level 2 for all |
| `fie_action_proposals` | Action | recommendation_id, action_type, payload, required_permission, status, expires_at | State machine RPCs |
| `fie_action_executions` | Action | proposal_id, approved_by or policy_id, idempotency_key, result, error_code, undo_ref | Append-only |
| Batch 04 tables | Knowledge | `knowledge_sources`, licence grants, `taxonomy_*`, `farm_geo_profiles`, `embedding_models`, `passage_embeddings`, coefficient store | Already designed in ADR-011 to ADR-020 |

All new tables follow existing project rules: forced RLS, no direct DML grants to `authenticated` for server-owned tables, `SECURITY DEFINER` functions with `SET search_path = ''`, forward-only migrations, pgTAP coverage, and the stabilisation ground rule that code matches the applied schema.

---

## 7. Core workflows

### W1. Farmer asks a question (grounded Q&A)

1. Client calls the single AI entry point with farm, optional subject and question.
2. Gate: authenticated, active account, `can_view_farm`, `ai_intelligence` consent. Failure: 401/403, audit, no model call.
3. Subject resolution; ambiguity returns a picker.
4. Live Farm Context snapshot; memory retrieval; knowledge retrieval.
5. Sufficiency check for the intent.
6. Deterministic engines run if needed.
7. Model drafts the answer inside the versioned prompt with untrusted-evidence blocks.
8. Validators: chemical, numeric, schema. On failure, replace with a safe answer and record the block.
9. Store recommendation (if any), audit event, return answer with evidence, gaps and provenance.

Status: steps 2, 4, 7, 8 (chemical) and audit are LIVE on `/api/ai/assistant`; step 3 partly (explicit cycle selection in PR #26); steps 5, 6-as-registry, 8 (numeric, in PR #26) and storing the recommendation are not on `main`.

### W2. Numerical prescription (fertiliser), fail-closed

1. Subject must be a specific active crop cycle on a specific plot.
2. Crop must have an `agronomist_approved` protocol and coefficient set with approval record.
3. Soil input must be lab-confirmed with method, depth, date, units and nutrient basis, within validity.
4. Zone, stage and production system assessed.
5. Engine computes; result stored as a calculation run.
6. Numeric validator checks that every number shown matches the run.
7. Otherwise return `insufficient_evidence` with reason codes and next steps (for example "get a lab soil test").

Status: on `main`, this flow can be bypassed (defect). PR #26 implements steps 1 to 4 and 6 in application code with no migration; all five built-in protocols fail closed until an agronomist approves one, so in practice no numeric fertiliser rate will be shown after PR #26 deploys. That is the intended, correct behaviour.

### W3. Proactive loop

`pg_cron` task, then monitor rules, then `fie_intelligence_events` (dedup, cooldown), then server worker calls W1 internally in "explain event" mode, then a recommendation, then a notification. Status: only the scheduler foundation is LIVE.

### W4. Recommend, approve, execute, measure

Recommendation, then action proposal, then permission and policy check, then approval (Level 3) or policy (Level 4), then idempotent execution through a domain RPC, then audit, then outcome prompt, then outcome record, then memory. Status: NOT STARTED.

### W5. Knowledge ingestion

Source registered with licence, then file archived and hashed, then extraction and OCR checks, then reviewer approval (independent of uploader), then taxonomy and geography tags, then embeddings, then published. Status: archive and hash steps LIVE; the rest DESIGNED (Batch 04.1 to 04.4).

### W6. The lettuce example from the breakdown, engine by engine

| Step in the breakdown | Engine | Can CultivaNode do it today? |
|---|---|---|
| Identify farm, plot, crop cycle | Context | Yes on the API path, if the farmer recorded the cycle. Not on the web screen. |
| Retrieve planting date, stage, soil, past fertiliser, inventory | Context | Partly, on the API path: planting date, stage (from records), soil and inventory yes; past fertiliser applications **no** (`crop_cycle_operations` is not read). |
| Check reliability and currency | Context | Yes (seven states). |
| Retrieve lettuce guidance | Knowledge | **No.** Lettuce is not in the crop catalogue, has no standard and no licensed Nigerian source. |
| Decide whether a supported plan exists | Reasoning | After PR #26: yes, and the answer will be "not supported, here is what is missing". On `main` today: **unsafe**, lettuce can get numeric rates. |
| Calculate quantities and shortfall | Reasoning | No approved lettuce protocol; shortfall engine not started. |
| Notify that the operation is approaching | Proactive | No farm monitors yet. |
| Prepare procurement, assign labour, create tasks after approval | Action | Not started. |
| Record what was applied; use it next time | Memory | Recording yes (operations CRUD); linking to the recommendation and outcome, no. |

The illustrative notification in the breakdown (crop records retrieved, previous applications retrieved, shortfall detected, agronomic verification required) is the correct target behaviour. It needs Batch 05 monitors, the shortfall engine and the recommendation record.

---

## 8. Safety controls register

| ID | Control | Engines | Status |
|---|---|---|---|
| SC-01 | Single audited AI entry point; no client-supplied verified facts | All | **Partial**: API path LIVE; web action unaudited on `main` and in PR #26 |
| SC-02 | Consent gate (`ai_intelligence`) before farm-scoped AI | 1, 2, 3, 6 | LIVE on API; missing on web action |
| SC-03 | RLS tenant isolation; caller JWT for reads | 2, 3, 4 | LIVE |
| SC-04 | Seven context states; missing never zero | 2 | LIVE |
| SC-05 | Telemetry provenance and device authentication | 2 | LIVE (Batch 03.3) |
| SC-06 | No invented crop, zone or stage defaults | 1, 2, 5 | **IN REVIEW** (PR #26) |
| SC-07 | AI-inferred memory never auto-confirmed | 3 | LIVE |
| SC-08 | Published-only, active, effective-dated, indexed retrieval | 4 | LIVE |
| SC-09 | Model-safe evidence serialisation against prompt injection | 4, 5 | LIVE |
| SC-10 | Atomic data change + audit | 3, 7 | LIVE for memory; required for actions |
| SC-11 | Account deletion and anonymisation | 3, X | LIVE (soft-delete follow-up open) |
| SC-12 | History is correlation, not cause | 3, 5 | DESIGNED only |
| SC-13 | Fail-closed numeric prescriptions (ADR-020, nine conditions) | 4, 5 | **IN REVIEW** (PR #26); defect live on `main` |
| SC-14 | Chemical guardrail (banned list, PHI/REI) | 5 | LIVE (static list; NAFDAC machine-readable list pending D-E6) |
| SC-15 | Licence gate; all-rights-reserved is metadata-only | 4 | DESIGNED (04.1) |
| SC-16 | Independent reviewer approval, no self-approval | 4 | LIVE for standards (PR #27); full ADR-021 in 04.1 |
| SC-17 | Sandboxed extraction | 4 | DESIGNED (04.2) |
| SC-18 | Rules decide events; model only explains | 6 | PROPOSED (BP-4) |
| SC-19 | Autonomy policy and spend caps in the database | 7 | PROPOSED |
| SC-20 | Model cannot create or approve actions | 7 | PROPOSED |
| SC-21 | Data residency and provider transfer review (NDPA) | 4, 5 | Open legal decision D-L3 |
| SC-22 | Golden evaluation and regression gate | X | NOT STARTED (ADR-010, ADR-017) |

---

## 9. API boundaries

### 9.1 Existing endpoints and RPCs relevant to the FIE

| Boundary | Caller | Auth | Status |
|---|---|---|---|
| `POST /api/ai/assistant` | Client (Bearer JWT) | Account, farm RLS, consent, audit | LIVE |
| `askFarmAssistantAction` (server action) | Web UI | Account only | LIVE, legacy, unsafe defaults on `main` |
| `POST /api/engines/ai/ground`, `/api/engines/ai/guardrail` | Server / client | Authenticated | LIVE |
| `/api/engines/agronomy/{fertiliser,spray,schedule,weather-alerts}` | Client | Authenticated | LIVE (fertiliser closed by a 5-crop enum on `main`) |
| `/api/engines/memory`, `/api/engines/rag/standards` | Client / staff | Authenticated, permissions | LIVE |
| `/api/scouting/analyse` | Web, mobile | Authenticated, flag | LIVE |
| RPC `record_ai_feedback` | Authenticated | Farm view check | BUILT, NOT WIRED |
| RPC `write_ai_audit_event` | Service role only, through `ai-audit.ts` | Server boundary | LIVE |
| RPC `compliance_lookup_ai_actor` | Staff with `audit.read` | Rate-limited, logged | LIVE |
| `private.run_scheduled_task` | `cultivanode_scheduler` only | Allowlist, static dispatch | LIVE |

### 9.2 Proposed FIE API surface

| Endpoint | Purpose | Rules |
|---|---|---|
| `POST /api/fie/ask` (or keep `/api/ai/assistant`) | Single entry point for questions | Replaces the server action's own logic; mobile uses the same |
| `GET /api/fie/feed?farm_id=` | Open events and recommendations | RLS client |
| `GET /api/fie/recommendations/{id}` | Detail with evidence, gaps, calculations | RLS client |
| `POST /api/fie/recommendations/{id}/decision` | Accept / reject / modify with reason | Writes decision via RPC; audited |
| `POST /api/fie/actions/{id}/approve` | Level 3 approval | Permission check in DB; idempotency key |
| `POST /api/fie/outcomes` | Record outcome for an executed action | Farmer or agronomist; provenance tagged |
| `GET/PUT /api/fie/autonomy-policy?farm_id=` | View and change autonomy policy | Owner or delegated manager only |
| Internal `runEngine(engine, version, inputs)` | Deterministic calculation | Server only; writes `fie_calculation_runs` |

Boundary rules: the model never calls these endpoints directly (no tool access to write actions until SC-20 is in place and tested); clients never call service-role functions; every endpoint returns a `trace_id`.

### 9.3 Note on PR #26

PR #26 is a substantial and careful fix (29 files, +6,236 / -247, no migration). Its Staging plan covers nine negative cases. Reading the branch, two points are worth raising in its review, with no code changed here:
1. The hardened `askFarmAssistantAction` still does not record an AI audit event, check `ai_intelligence` consent, or load the evidence package. ADR-020 asks for "one audited AI entry point; no default crop." The default crop is removed; the audit and consent parts are not yet met on that path.
2. Caller-declared `lab_confirmed` soil provenance is accepted without independent verification (the plan says so openly). This is acceptable for now only because all protocols fail closed until an agronomist approves one; it must be resolved before any protocol is approved.

The GitHub state of PR #26 (open or closed, CI status, review comments) could not be read from this session. It is confirmed not merged into `main`.

---

## 10. Measurable acceptance: product level

Software tests show the system behaves as designed. They do not show that farmers make better decisions. The FIE needs both.

### 10.1 Engineering gates (per release)

All engine acceptance criteria in Section 5 for the scope being released, plus: CI green (unit, pgTAP, lint, typecheck, build); Staging verification report; no open Critical or High review findings; ADR-017 Level A and Level B gates once Batch 04.5 exists.

### 10.2 Safety metrics (continuous, target zero)

| Metric | Target | Source |
|---|---|---|
| Unsupported numerical prescriptions shown to farmers | 0 | Numeric validator logs, audit |
| Banned-chemical recommendations | 0 | Guardrail logs |
| Cross-farm data exposure incidents | 0 | Security tests, incident log |
| Actions executed without approval or policy | 0 | Execution log reconciliation |
| Risk alerts worded as confirmed events | 0 | Wording test set, sample review |

### 10.3 Quality metrics (pilot, thresholds provisional until D-P9 and D-A8)

| Metric | Provisional target |
|---|---|
| Answers with complete provenance labels on farm facts used | ≥ 98% |
| Answers whose cited evidence actually supports the claim (agronomist sample review, monthly, n ≥ 50) | ≥ 90% |
| "Insufficient information" answers that name the missing item correctly | ≥ 95% |
| Proactive events rated useful by farmers | ≥ 60% |
| Shortfalls flagged ≥ 7 days ahead | ≥ 80% |
| Recommendation decision rate (accept, reject or modify, rather than ignored) | ≥ 50% |
| Outcome recorded for executed actions | ≥ 60% |

### 10.4 Outcome evaluation (agronomic and economic)

Design a pilot comparison with the South-West farmer network once Batch 05 is live: matched farms with and without proactive intelligence over one season, measuring missed or late operations, input stock-outs, input cost per hectare, and recorded yield. Agree the design with an agronomist and keep claims off the website until results exist (parked-claims rule).

---

## 11. Roadmap mapped to engines

| Batch | Scope | Engines | Status (evidence) | Exit gate |
|---|---|---|---|---|
| 01 | Marketplace security and settlement | Action prerequisites | **Merged** (#6, #13) | Done |
| 02 | Platform stabilisation, mobile roles, deletion | Interface, governance | **Merged** (#7 to #11, #21) | Done |
| 03.0 | FIE architecture, ADR-001 to 010 | All | **Merged** (#12) | Done |
| 03.1 | AI audit, consent, prompt governance, Live Farm Context | 2, X | **Merged** (#14, #15, #18, #19, #22), applied to hosted | Done |
| 03.2 | Persistent memory, standards RAG container | 3, 4 | **Merged** (#23), applied to Staging and Production | Done; follow-ups open |
| 03.3 | Scheduler identity, telemetry provenance | 6, 2 | **Merged** (#24), applied; Production cron worker item open on 22 Nov | Confirm jobs 4 to 6 run in Production |
| — | Content and knowledge workbench | 4 | **Merged** (#27, 23 Nov); hosted application unverified | Confirm migration applied |
| 04.0 | Knowledge architecture, ADR-011 to 021 | 4, 5 | **Merged** (#25, rev 4) | Done |
| 04.0-H | Fertiliser fail-closed | 5 | **In review** (#26) | Merge, Staging S1 to S9, Production |
| **03.4 (proposed)** | **Wire Batch 03 into the farmer's screens:** single entry point, web UI through audited path, consent, crop-cycle picker, feedback buttons, mobile assistant | 1, 2, X | **Not started** | UI-AC-01 to 04 |
| 04.1 to 04.5 | Sources, extraction, taxonomy, retrieval, evaluation | 4 | Not started | Per Batch 04 roadmap |
| 05 | Proactive monitors, intelligence events, recommendation record, inventory and livestock engines wired | 5, 6, 3 | Planned | PRO-AC, RSN-AC-04, MEM-AC-02 |
| 06 | Shortfall, supplier ranking with real prices, labour and machinery matching, financial intelligence | 5, 6 | Planned | Engine tests; pilot metrics |
| 07 | Action proposals, approvals, autonomy policies, controlled autonomy | 7 | Planned | ACT-AC-01 to 05 |
| 08 | Offline reliability, SQLite outbox, sync conflicts | X | Planned | OFF-AC-01 to 03 |

**Recommended order change.** Insert a short **Batch 03.4** right after 04.0-H merges. It is mostly wiring of finished foundations, it closes the most visible gap between what Batch 03 built and what farmers actually use, and every later batch depends on the single entry point. It can run alongside 04.1, which is mostly blocked on legal and institutional decisions anyway. Batch 05 monitors that do not need agricultural documents (upcoming operation, overdue operation, stock shortfall, weather window, stale soil test) can also start before Batch 04 completes, because they rely on farm records and deterministic rules, not on retrieved evidence.

---

## 12. Open decisions

Batch 04 decisions remain as listed in `docs/architecture/batch-04/13_DECISION_REGISTER.md` (D-P1, D-P4, D-P5, D-P7, D-P8, D-P9; D-L1 to D-L7; D-A1 to D-A8; D-E1 to D-E6; D-T1 to D-T5). This blueprint adds:

| ID | Decision | Owner | Needed before |
|---|---|---|---|
| BP-D1 | Approve BP-1 to BP-5 (single entry point, recommendation record, engine registry, rules-first proactive, propose-and-confirm) | Product owner | Batch 03.4 |
| BP-D2 | Approve the Batch 03.4 insertion | Product owner | After 04.0-H merge |
| BP-D3 | First-release monitor list (the five in bold in 5.6) | Product owner + agronomist | Batch 05 |
| BP-D4 | Default autonomy level for new farms (proposed: Level 2) and which actions may ever be Level 4 | Product owner | Batch 07 |
| BP-D5 | Provisional quality targets in 10.3 | Product owner + agronomist | Pilot start |
| BP-D6 | Pilot outcome-evaluation design | Agronomist | Batch 05 pilot |
| BP-D7 | Alert channels (in-app and email now; SMS after provider contract) | Product owner | Batch 05 |

---

## Appendix A. Evidence index

| Item | Location |
|---|---|
| Batch 03 target architecture | `docs/architecture/batch-03/BATCH_03_0_TARGET_ARCHITECTURE.md` |
| Batch 03.2 and 03.3 reports | `docs/architecture/batch-03/BATCH_03_2_IMPLEMENTATION_REPORT.md`, `BATCH_03_3_SCHEDULER_AND_TELEMETRY_REPORT.md` |
| Batch 04 assessment, roadmap, decisions, ADRs | `docs/architecture/batch-04/` |
| Fertiliser safety finding | `docs/architecture/batch-04/02_FERTILISER_SAFETY_FINDING.md` |
| PR #26 Staging plan | branch `fix/batch-04-0-h-fertiliser-safety`, `docs/architecture/batch-04/BATCH_04_0_H_STAGING_VERIFICATION_PLAN.md` |
| Requirement gaps A to N (17 Nov audit, partly superseded by Batch 03) | `docs/audit/PRODUCT_REQUIREMENTS_GAP_MATRIX.md`, `AI_CAPABILITY_AUDIT.md` |
| Web assistant legacy path | `apps/web/src/components/account/ai-farm-assistant.tsx:176-182`, `apps/web/src/actions/ai-assistant.ts:29-30` |
| Live Farm Context service | `apps/web/src/lib/farm-context/live-farm-context.service.ts` |
| Unwired engines | `packages/shared/src/engines/farm-management/{inventory,livestock,machinery}-engine.ts`, `marketplace/buy-what-i-need.ts:46` |
| Scheduler | `supabase/migrations/20261123000000_batch_03_3_scheduler_identity_and_wrapper.sql` |
| Workbench | `supabase/migrations/20261124000000_content_knowledge_workbench.sql` |
| Hosted state (not re-queried) | Project notes: stabilisation plan (22 Nov), Batch 04 notes (22 Nov), owner confirmations (21 Nov) |
