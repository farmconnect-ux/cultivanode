# Batch 06.2 — Agronomic Standards Register: Specification and Schema Assessment

**Status:** Draft for architecture review | **Date:** 2026-11-30 | **Work package:** 06.2 (spec §16 step 2)
**Repository evidence:** `main` at `afc8bc8` | **Boundary:** this is a schema assessment. It authorises **no** migration.
Every "Proposed change" below would be its own reviewed PR, after the review pack (03) is signed off.

## 1. Principle

The register extends what exists. It must not create a second knowledge system alongside Batch 03 RAG and the FIE
(spec §10). Most of the governance machinery already exists, built around `farm_agronomic_standards`; the gaps are in
**evidence identity, numerical-method control, crop protection, geography, soil method and disease models**.

Governing rule (Quadri, 30 Nov): CultivaNode must not turn an uncertain agricultural inference into a precise chemical
recommendation. In schema terms, a number can reach a farmer only through a published protocol version, an
allow-listed calculation method, verified inputs, and an audit row linking all three.

## 2. What already exists

| Capability | Existing object | Evidence |
|---|---|---|
| Standard identity and versions | `public.farm_agronomic_standards` (`standard_code`, `version`, unique pair), `crop_or_livestock_id`, `variety_or_breed`, `agro_zone` text, `parameters` jsonb | `20261008130000_farm_management_reconcile.sql:102` |
| Lifecycle | enum `agronomy_content_status`: draft → in_review → approved → published → superseded → retired | `20261103120000_agronomy_standards_governance.sql:16` |
| Roles | `author_id`, `reviewer_id`, `approved_by_id`, four-eyes (reviewer ≠ author) | same file |
| Immutability after publication | trigger `private.forbid_published_standard_mutation` | same file, line 58 |
| Draft / approve / return / history RPCs and parameter validation | `agronomy_update_standard_draft`, `agronomy_approve_standard`, `agronomy_return_standard`, `agronomy_standard_history`, `private.validate_standard_parameters` | `20261124000000_content_knowledge_workbench.sql` |
| Evidence documents and passages | `agronomic_standard_documents` (sha256, provenance status, extraction method), `agronomic_standard_chunks` (page, section, embedding) | `20261122020000_batch_03_2_agronomic_standards_rag.sql:14,43`; provenance chain `20261122030000` |
| Published-only retrieval | `search_published_agronomic_standards` filters `status = 'published'` and effective dates inside the database | `20261122020000…:322`; `20261122030000…:372` |
| Agrochemical products | `agrochemical_products` (trade name, active ingredients text, NAFDAC reg no, label rate, PHI/REI, WHO class, target crops/pests, label source, review status) | `20261124000000…:317` |
| Banned matching | `private.agrochemical_banned_match` (7 names, substring) and TS `BANNED_CHEMICAL_NAMES` | `20261124000000…:369`; `chemical-guardrail.ts:4` |
| AI audit | `ai_audit_events` (trace, farm, provider, model, prompt version, outcome, guardrail result, context refs, memory ids), append-only | `20261120020000_batch_03_1_ai_audit_events.sql:7` |
| Recommendation record | `fie_recommendations` (+ decisions, outcomes), with `evidence_refs`, `calculation_run_ids`, `sufficiency` | `20261130000000_fie_recommendations.sql:19` |
| Farm memory | `farm_memory_items` with `source_kind` (`farmer_explicit`, `farm_record`, `deterministic_derived`, `ai_inferred`) | `20261122000000…:308` |
| Geography | `farms.location` (point), `boundary`, `state`, `lga`, `zone` (enum `rainforest`/`derived_savanna`/`other`); `farm_zones.boundary` all NULL in Production | `20260926021117_farms.sql:7`; `batch-04/03_…md` |
| Soil | `soil_records` (pH, OM %, N %, P ppm, K cmol/kg, lab name, tested_on) | `20260926021117_farms.sql:44` |
| Fertiliser engine | fail-closed; 5 provisional protocols in code; trusted lab report brand with no production minter | `packages/shared/src/engines/inputs/fertiliser.ts` |

Already-proposed designs this spec adopts rather than re-invents: ADR-011 (knowledge source register and licence
gate), ADR-015 (governed taxonomy), ADR-018 (geographic applicability and soil provenance, `farm_geo_profiles`),
ADR-019 (source authority and conflict), ADR-020 (fail-closed quantitative recommendations), ADR-021 (reviewer
governance), and the planned `fie_calculation_runs` (PR-12).

## 3. Entity-by-entity mapping

Verdicts: **Reuse** (meets the requirement as is), **Extend** (add columns/constraints), **New** (no existing object fits),
**Adopt ADR** (an accepted design exists and is not yet built).

| Spec entity (§10.2) | Verdict | Maps to | Gap and proposed change |
|---|---|---|---|
| `agronomic_standards` | **Extend** | `farm_agronomic_standards` | Add `standard_domain` (`crop_production`, `soil_fertiliser`, `crop_protection`, `disease_risk`, `geographic`, `evidence_quality`); add `register_id` text unique, in the spec format `CN-AGR-<CROP>-<SOURCE>-<YEAR>-<NNN>`; add `evidence_tier` (1–5, spec §4.1); add `release_class` (`national_standard`, `provisional_research_validated`, `interim_guidance`); add `review_due_on`. Extend the immutability trigger to also freeze `max_nitrogen_kg_ha`, `agro_zone`, `variety_or_breed`, `source_authority`, `effective_from/to` (gap already recorded in `batch-04/02_…md`). Map the spec's lifecycle: Draft = `draft`; Evidence review + Technical validation + Safety review = `in_review` with three **review rows** (below), not three enum values; Approved = `approved`; Published = `published`; Superseded/withdrawn = `superseded`/`retired`. |
| `agronomic_protocols` | **New** (child of standard) | — | A standard can hold several applicability rows. Columns: `standard_id`, `crop_id`, `variety_class`, `zone_scheme` + `zone_codes[]`, `production_system` (`rainfed`, `irrigated`, `lowland_rainfed`, `upland`, …), `cropping_system` (`sole`, `intercrop`), `season`, `crop_stage`, `soil_interpretation_class`, `yield_target_t_ha` range, `exclusions` jsonb, `calculation_method_id` (FK, below), `nutrient_basis` (elemental vs oxide), `rates` jsonb with per-value `source_passage_id`. Today these live in free `parameters` jsonb, so applicability can't be queried or enforced. |
| (new) `agronomic_calculation_methods` | **New** | replaces hard-coded constants in `fertiliser.ts` | Allow-list of methods with version, formula description, units in and out, coefficients **each with its own source passage**, validation dataset reference, and status. The engine may run only a published method. The three factors (×0.6, ×0.48, OM×15) are recorded here as `status = 'prohibited_until_validated'`, so approving a crop protocol cannot re-enable them by accident. |
| `agronomic_protocol_sources` | **Adopt ADR-011 + Reuse** | `agronomic_standard_documents`, `agronomic_standard_chunks` | Build ADR-011 `knowledge_sources` (publisher, edition, version, year, evidence tier, licence, `ingestion_mode`) and make `agronomic_standard_documents.source_id` required. Add a link table `agronomic_protocol_evidence (protocol_id, chunk_id, role: 'rate'|'method'|'limitation'|'conflict')`. A press release cannot be a tier-1 source (spec §4.1); enforce with `evidence_type <> 'press_report'` for numeric roles. |
| `agronomic_reviews` | **New** (ADR-021) | partly the `reviewer_id`/`approved_by_id` columns | One row per review step: `standard_id`, `review_kind` (`evidence`, `technical`, `safety`, `approval`), `reviewer_id`, `reviewer_qualification`, `decision`, `notes`, `signed_at`. Constraint: for `release_class in ('national_standard','provisional_research_validated')` and any standard with numeric rates or chemicals, publication requires all four kinds present and the approver ≠ the author ≠ the technical reviewer (spec §9). **Remove the super-admin single-signer override for these standards**: the current RPC lets `super_admin` bypass four-eyes (`20261103120000…` header, Option A), which conflicts with spec §13. |
| `agronomic_restrictions` | **Extend + New** | `agrochemical_products`, `private.agrochemical_banned_match` | New `active_ingredients` (canonical name, CAS no, synonyms[]), `active_ingredient_restrictions` (ingredient, status `banned`/`restricted`/`under_review`, scope `all_uses` or listed crops/uses, effective date, `source_id`), and `product_aliases` (brand, formulation, concentration, ingredient ids). Replace the free-text `active_ingredients` column on `agrochemical_products` with a join to ingredients. Banned matching moves from a 7-name substring list to ingredient identity via aliases and synonyms (owner decision A.4). Seed from the 43-entry list in `01_EVIDENCE_INVENTORY.md` §2. |
| (new) herbicide permission | **New** | `agrochemical_products.target_crops` | `product_label_uses (product_id, crop_id, production_system, target_weed_or_use, rate, unit, label_source_id, verified_by, verified_at)`. Positive model: a herbicide is nameable only when a verified label use row exists for that crop and system and no restriction matches (spec §5.2, owner decision A.2). `target_crops text[]` is not enough because it carries no label evidence. |
| `agronomic_disease_models` | **New** | `weather-alerts.ts` (engine), `fie_intelligence_events` | Columns per spec §6.1: pathogen, host, stages, temperature/RH/leaf-wetness/rainfall rules with observation windows, weather source, zone scope, `rule_version`, validation reference, approved wording keys for low/moderate/high, reviewer. Thresholds stay NULL until a pathologist signs off; a model with NULL thresholds cannot be published. |
| `agroecological_zones` | **New** (ADR-018, revised scheme) | `farm_zones` (3 rows, NULL boundaries), `farm_zone` enum | `zone_schemes` (`fao_nspfs_19_2005`, `nadf_hfr_2026_6`, legacy `cn_3`), `zone_scheme_versions` (source, CRS, checksum, validation report), `zones` (scheme version, code `A`–`S`, name, `geometry(MultiPolygon, 4326)`), `zone_crosswalks` (from-zone, to-zone, coverage fraction, method, reviewer). Keep `farm_zone` enum for compatibility, populated from the crosswalk (ADR-015). The 19→6 crosswalk is required before any NADF rate can apply. |
| `farm_zone_assignments` | **New** (supersedes ADR-018's single profile row for the zone layer) | `farms.zone` | Append-only: `farm_id`, `scheme_version_id`, `zone_id`, `method` (`point_in_polygon`, `lga_lookup`, `manual_correction`), `location_source`, `location_accuracy_m`, `confidence`, `assigned_by`, `assigned_at`, `superseded_at`. An LGA that crosses zones returns `needs_coordinates`, never a guess (spec §7.1). Farm-owner RLS via `private.can_view_farm`. |
| `soil_test_methods` | **New** | — | Method catalogue: parameter, method (Bray-1, Olsen, Mehlich-3, Walkley-Black, Kjeldahl, NH4OAc, …), extraction ratio, unit, interpretation classes per method. No cross-method conversion of interpretation class (spec §4.3). |
| soil results (extend) | **Extend** | `soil_records` | Add per-parameter method, original unit and value, depth range (`depth_top_cm`, `depth_bottom_cm`), sample id, `lab_report_id`, and parameters Ca, Mg, EC, CEC, texture, organic carbon. Keep the lab's original units (spec §4.3). |
| `laboratory_registry` | **New** | `soil_records.lab_name` (text) | Lab identity, accreditation body, accredited **scope per method**, validity, contact verification. Plus `laboratory_reports` with the four statuses (`verified`, `partially_verified`, `unverified`, `rejected`) and verification evidence. This is the production source for the trusted lab report brand that `fertiliser.ts` already checks; until it exists, the engine stays closed. |
| `agronomic_calculation_audits` | **Adopt PR-12** | planned `fie_calculation_runs`; `fie_recommendations.calculation_run_ids` | Ensure each run row records `standard_version_id`, `protocol_id`, `calculation_method_id`, input hashes, lab report id, zone assignment id, and outputs. Do not create a separate table if PR-12 covers these. |
| `agronomic_alerts` | **Reuse + Extend** | `fie_intelligence_events`, `fie_recommendations` (`kind = 'risk'`) | Add `disease_model_version_id` and `weather_observation_ref` to the event payload contract. No new table. |
| AI audit linkage | **Extend** | `ai_audit_events.context_refs`, `guardrail_result` | Add standard ref types to `context_refs` (`standard_version`, `protocol`, `restriction`, `zone_assignment`) and new reason codes to `guardrail_result.reason_codes` (`prohibited_active_ingredient`, `unverified_product`, `no_label_for_crop`, `insufficient_application_information`, `interim_guidance`, `no_approved_protocol`). Shape checks already allow arrays of strings, so this is a contract change, not a column change. |

## 4. Retrieval and FIE integration rules

1. Retrieval keeps the database-side `status = 'published'` filter. Add `release_class` and `superseded` exclusion, so an
   older superseded document can't be retrieved to bypass a newer standard (WP 06.6 gate).
2. Protocol selection is deterministic SQL/TS, not model choice: crop → variety class → zone assignment → production
   system → stage → soil class. A missing material field returns `needs_information` with the field names (spec §4.6).
3. The model may explain a selected protocol and cite its passages. It may not output a number that did not come from a
   calculation run. The existing numeric-rate validator is the enforcement point; it must accept numbers only when they
   match a run id bound to the response.
4. Safety policy runs **after** generation on the final text and **before** generation on the question (brand alias
   in the question → block without calling the model).
5. Every response with a standard, block or interim notice writes the refs and reason codes to `ai_audit_events` and,
   for recommendations, to `fie_recommendations.evidence_refs`.

## 5. RLS and privacy

Reference data (standards, sources, ingredients, aliases, zones, methods, lab registry) is readable when published; drafts
are readable only with `standards.publish` or `crops.manage`, as today. Farm-scoped data (soil results, lab reports,
zone assignments, calculation runs, alerts) uses `private.can_view_farm(farm_id)`. Lab report files go in private
Storage. Coordinates stay on `farms`; assignment rows carry the zone, not a copy of the point.

## 6. Proposed delivery order (each a separate PR, after sign-off)

| Step | Content | Depends on |
|---|---|---|
| R1 | Active ingredients, restrictions, aliases; seed the 43 NAFDAC entries; guardrail and SQL matcher read the table | Regulatory reviewer confirms the transcription (A.4) |
| R2 | Register columns on `farm_agronomic_standards`, review rows, stricter immutability, remove single-signer override for numeric/chemical standards | Quadri decision on single-signer |
| R3 | `knowledge_sources` (ADR-011) and protocol evidence links | Legal D-L1 for licence fields |
| R4 | Calculation-method allow-list; move constants out of `fertiliser.ts`; mark the three factors prohibited | Soil scientist |
| R5 | Zone schemes, versions, crosswalk, farm assignments | GIS specialist validation report |
| R6 | Soil methods, lab registry, lab reports | Soil scientist |
| R7 | Label-use permissions for herbicides | NAFDAC product/label data |
| R8 | Disease models (thresholds NULL until signed) | Plant pathologist |
| R9 | FIE integration and audit contract changes | R1–R8 as applicable |

## 7. Open technical questions

- Should `release_class = 'interim_guidance'` be a standard row (so interim wording is versioned and reviewed) or a
  code constant? Recommendation: a row, so the wording in decision D.2 is governed like any other standard.
- Keep `farm_agronomic_standards` as the name, or rename to `agronomic_standards`? Recommendation: keep it; a rename
  touches RLS, RPCs and RAG joins for no functional gain.
- Embedding dimension (1536) is fixed in `agronomic_standard_chunks`; Batch 04 ADR-014 already covers model change.
