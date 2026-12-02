# Batch 06.1 — Evidence Inventory

**Status:** Draft for review | **Date:** 2026-11-30 | **Work package:** 06.1 (Agronomic Standards Register v1.0, §16 step 1)
**Repository evidence:** `main` at `afc8bc8` | **Scope:** planning only. No migrations, configuration changes, merges or activation.

This inventory records every source the standards register depends on, what was actually obtained, and what is still
missing. No numerical standard may be created without a row here (spec §11, WP 06.1 acceptance gate).

## 1. Source register

Status values: `obtained_primary` (the issuing body's own document, read in full), `secondary_only` (press or third-party
description only), `located_not_obtained`, `not_located`.

| Source ID | Document | Issuer | Date / version | Status | What it supports | Licence | Notes |
|---|---|---|---|---|---|---|---|
| SRC-NAFDAC-BAN-2026 | List of Banned Pesticide in Nigeria | NAFDAC, VMAP Directorate | File name `List-of-Banned-Pesticides-2026.pdf`; the document text itself carries no date or version line | `obtained_primary` (2 pages, 43 entries, read 2026-11-30) | Crop protection restrictions (§5) | Public regulatory notice; reproduce entries with citation | URL: https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Directorate_Resources/VMAP/List-of-Banned-Pesticides-2026.pdf. The "12 February 2026, Version 02" metadata in the spec was **not visible in the text**; record it from the NAFDAC page or a letter before treating it as the version identifier. An older list exists at `.../VMAP/LIST-OF-BANNED-PESTICIDES.pdf`. |
| SRC-NAFDAC-ATRAZINE-2025 | NAFDAC directive on atrazine (prohibition from 1 Jan 2025) | NAFDAC | 2024/2025 | `secondary_only` | Effective date for atrazine block | Public | Cited in owner decision A.2. Atrazine is also entry 33 on SRC-NAFDAC-BAN-2026, which is sufficient for the block. |
| SRC-NAFDAC-FERT-REG-2024 | NAFDAC Fertilizer Registration Regulations 2024 (Gazette) | NAFDAC | 2024 | `located_not_obtained` | Fertiliser product identity and registration | Gazette | https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Regulations/Gazetted_Regulations/NAFDAC-Fertilizer-Registration-Regulations-2024.pdf |
| SRC-NAFDAC-PRODUCT-REG | Registered agrochemical products and approved labels | NAFDAC | Current | `not_located` | Positive herbicide authorisation (§5.2) | Unknown | No public machine-readable register found. Matches open decision D-E6. Without it, **no herbicide can be named** (owner decision A.2). |
| SRC-NADF-HFR-2026 | Harmonised Fertiliser Recommendations for Nigeria, 2026 Edition | NADF with FISS (with FEPSAN, OCP, IFDC) | Launched 22 May 2026 | `secondary_only` | Maize, rice, cassava (and cowpea, wheat) fertiliser protocols | Unknown; assume all rights reserved | Not on nadf.gov.ng (site checked 2026-11-30; news pages only). See §3. |
| SRC-FAO-NSPFS-AEZ-2005 | Agroecological Zones Map of Nigeria (19 zones, A–S) | FAO / NSPFS | 2005 | `located_not_obtained` | Geographic standard (§7) | Unknown | A scanned map is not a GIS layer. Candidate vector copies found on ArcGIS Hub ("Nigeria Agroecological zone shapefile") and Sambus Open Data, provenance unverified; neither can be used until a GIS specialist confirms they derive from the FAO/NSPFS map. |
| SRC-FAO-GAEZ4-NG | Global Agro-Ecological Zoning v4, Nigeria country profile | FAO | v4 | `located_not_obtained` | Cross-check for zone layer | FAO terms | https://fscluster.org/nigeria/document/global-agro-ecological-zoning-version-4 |
| SRC-IFDC-OFRA-NG | OFRA Chapter 12, Optimizing Fertilizer Use within ISFM: Nigeria | IFDC / CABI (OFRA project) | Posted 2026-01 | `located_not_obtained` | Tier-2/3 evidence for maize, rice, sorghum, cowpea, soybean rates by zone | Check | https://ifdc.org/wp-content/uploads/2026/01/OFRA-Chapter-12_Nigeria_HR.pdf. Strong candidate for crops not in the NADF manual. |
| SRC-TF-AEZ-MAIZE-2026 | "Revisiting agroecological zone-based fertilizer recommendations…" (maize, Nigeria) | Archives of Agronomy and Soil Science (T&F) | 2026 | `located_not_obtained` | Evidence on blanket zone rates vs site-specific rates | Publisher licence | https://www.tandfonline.com/doi/pdf/10.1080/03650340.2026.2675059 |
| SRC-FAO-CABI-FAW | Fall Armyworm field handbook (identification and management) | FAO / CABI | — | `not_located` (cited by owner, not retrieved) | FAW identification cues (decision A.1) | Check | Needed for the FAW feature list and test cases. |
| SRC-NRCRI-YAM | NRCRI Yam Research Programme | NRCRI | n.d. | `secondary_only` | Yam protocol partner | n/a | Institutional contact, not a protocol. |
| SRC-NIHORT-TOMATO | NIHORT tomato production guide (2023) | NIHORT | 2023 | `located_not_obtained` | Tomato protocol | All rights reserved | Already listed in `batch-04/12_PRIORITY_CROPS.md`; permission needed (D-E1). |
| SRC-CRIN-SAMPLING | CRIN research report using 0–15 cm sampling | CRIN | — | `secondary_only` | Evidence that sampling depth varies by study | — | Cited in owner decision B. |
| SRC-DISEASE-* | Rice blast, NCLB/GLS, tomato early/late blight, CBB weather-risk literature | UC IPM, CABI and others | — | `not_located` as primary | Disease-risk models (§6) | Varies | Owner cites UC IPM and CABI; thresholds must come from disease-specific papers calibrated for Nigeria. |

## 2. NAFDAC banned list: full extraction

The 43 entries below are transcribed from SRC-NAFDAC-BAN-2026. Spelling follows the document; the "Standard name"
column normalises it for matching and must be confirmed by the regulatory reviewer.

| S/N | As printed | Standard active-ingredient name | Category (as printed) | In CultivaNode block list today? |
|---|---|---|---|---|
| 1 | ALDRIN | aldrin | Insecticide | Yes |
| 2 | BINAPACRYL | binapacryl | Fungicide | No |
| 3 | CAPTAFOL | captafol | Fungicide | No |
| 4 | CHLORDANE | chlordane | Insecticide | No |
| 5 | CHLORDIMEFORM | chlordimeform | Insecticide | No |
| 6 | DDT | DDT | Insecticide | Yes |
| 7 | DIELDRIN | dieldrin | Insecticide | No |
| 8 | DINOSEB & DINOSEB SALTS | dinoseb (and salts) | Herbicide | No |
| 9 | HEPTACHLOR | heptachlor | Herbicide (printed; normally an insecticide) | No |
| 10 | LINDANE | lindane (gamma-HCH) | Insecticide | Yes |
| 11 | ETHYLENE DICHLORIDE | 1,2-dichloroethane | Fumigant | No |
| 12 | PARATHION | parathion | Insecticide | No |
| 13 | METHYL PARATHION | parathion-methyl | Insecticide | No (note: substring match on "parathion" would catch it) |
| 14 | PHOSPHAMIDON | phosphamidon | Insecticide | No |
| 15 | MONOCROPTOPHOS | monocrotophos (printed misspelt) | Insecticide | Yes (correct spelling) |
| 16 | METHAMIDOPHOS | methamidophos | Insecticide | No |
| 17 | CHLOROBENZILATE | chlorobenzilate | Insecticide | No |
| 18 | TOXAPHENE | toxaphene (camphechlor) | Insecticide | No |
| 19 | PENTACHLOROPHENOL | pentachlorophenol | Insecticide | No |
| 20 | ETHYLENE OXIDE | ethylene oxide | Fumigant, disinfectant | No |
| 21 | HCF (MIXED ISOMERS)/BHC | HCH mixed isomers (BHC) | Insecticide | No |
| 22 | EDB (1,2-DIBROMOETHENE) | ethylene dibromide (1,2-dibromoethane; "ethene" as printed) | Fumigant | No |
| 23 | 2,4,5 TRICHLOROPHENOXY ACETIC ACID | 2,4,5-T | Herbicide | No |
| 24 | ENDRIN | endrin | Insecticide | No |
| 24 (printed twice; should be 25) | MIREX | mirex | Insecticide | No |
| 26 | ETHYLENE DIBROMIDE | ethylene dibromide | Fumigant | No |
| 27 | HEXACHLOROBENZENE | hexachlorobenzene | Fungicide | No |
| 28 | ENDOSULPHAN | endosulfan | Acaricide, insecticide | Yes (as "endosulfan"; "endosulphan" spelling not matched) |
| 29 | DELTA HCH | delta-HCH | Insecticide | No |
| 30 | FLOURACETAMIDE | fluoroacetamide (printed misspelt) | Rodenticide | No |
| 31 | PARAQUAT DICHLORIDE | paraquat dichloride | Herbicide | Yes |
| 32 | CARBOFURAN | carbofuran | Insecticide | Yes |
| 33 | ATRAZINE | atrazine | Herbicide | **No — and the app currently recommends it** (see §4) |
| 34 | AMETRYN | ametryn | Herbicide | No |
| 35 | CHLOTHIANIDIN | clothianidin (printed misspelt) | Insecticide | No |
| 36 | CHLORPYRIFOS | chlorpyrifos | Insecticide | No |
| 37 | ANTHRAQUINONE | anthraquinone | Bird repellent | No |
| 38 | CARBENDAZIM | carbendazim | Fungicide | No |
| 39 | CHLOROTHALONIL | chlorothalonil | Fungicide | No |
| 40 | OXADIARGYLE | oxadiargyl (printed misspelt) | Herbicide | No |
| 41 | THIACLOPRID | thiacloprid | Insecticide | No |
| 42 | METHOMYL | methomyl | Insecticide | No |
| 43 | THIAMETHOXAM | thiamethoxam | Insecticide | No |

**Carbofuran is resolved.** It is entry 32 on the primary list. Quadri's 30 Nov message (decision A.4) said carbofuran
did not appear on the February 2026 list; the primary document shows it does. Following his instruction to follow the
spec, carbofuran is treated as **banned: block**, not "block pending confirmation".

The spec's initial set of eight (§5.1) are all on the list. The list adds 35 more, including three neonicotinoids
(clothianidin, thiacloprid, thiamethoxam), which are common in seed treatments and will need brand-alias work.

Today the code blocks 7 names (`chemical-guardrail.ts:4`, mirrored in SQL `private.agrochemical_banned_match`,
`20261124000000_content_knowledge_workbench.sql:369`). That leaves **36 of 43** banned active ingredients unblocked.

## 3. NADF/FISS 2026 manual: what is known and what is missing

**Obtained:** nothing primary. NADF's website (checked 2026-11-30) has no publications page or download. Searches for a
PDF returned nothing from NADF or FISS.

**From secondary reports (BusinessDay, 22 May 2026, and others):**

- Launched 22 May 2026 by NADF with Farm Input Support Services (FISS); developed with FEPSAN, OCP Group and IFDC;
  project started April 2025; first harmonised guide in 14 years.
- Crops: **maize, rice, wheat, cassava and cowpea**. Cowpea coverage is reported but must be confirmed in the manual
  itself (spec §3).
- **Six agro-ecological zones**, spanning all 36 states and the FCT.
- Built on ISFM and 4R stewardship; mentions deep fertiliser placement. Whether rates are soil-test-based is not stated.

**Conflict to resolve (new):** the owner approved the **19-zone** FAO/NSPFS classification, but the manual reportedly
uses **six** zones. Its rates can only be applied to a 19-zone farm through a documented crosswalk (19 → 6). The
crosswalk is a GIS and agronomy decision, not a software one. See review pack §4.

**Still needed from the manual before any maize, rice or cassava protocol can be drafted:** crop tables by zone and
production system; soil-test categories and extraction methods assumed; yield targets; product forms and timing;
the zone definitions and map; references; licence terms for reuse in software.

**How to get it:** a written request from Excel Palace Global Concept to NADF/FISS (decision register D-E2; the CAC
check in D-P3 applies first). IFDC, a named co-developer, is a second route.

## 4. The three adjustment factors: traced

All three were introduced in one commit: `a4bcce5`, 2026-10-06, "feat(mvp): implement modular engines…". No citation,
issue, document or test data accompanies them. The original code carried these comments:

```ts
// Soil N credit from organic matter (rough baseline 20 kg/ha if moderate)
const soilNCredit = (soil.organicMatterPercent ?? 1.5) * 15;
// Soil P (Bray-1 ppm to kg/ha conversion: roughly ppm * 2 * availability factor 0.3)
const soilPCredit = soil.phosphorusPpm * 0.6;
// Soil K (exchangeable ppm to kg/ha: ppm * 1.2 * availability factor 0.4)
const soilKCredit = soil.potassiumPpm * 0.48;
```

They survive today at `packages/shared/src/engines/inputs/fertiliser.ts:962-964` with the comments removed.

| Factor | Implied derivation | Problems found | Verdict |
|---|---|---|---|
| P × 0.6 | ppm × 2 (mg/kg → kg/ha, which assumes about 2,000 t of soil per ha, i.e. roughly 15 cm depth at bulk density 1.33) × 0.3 "availability" | The ×2 depends on depth and bulk density; at the proposed 0–20 cm default it would be about ×2.6. The 0.3 availability fraction has no source. The result is elemental P, but crop demand is labelled P2O5 (`fertiliser.ts` demand table), so the units don't match (P2O5 = P × 2.291). It assumes Bray-1; Olsen or Mehlich-3 values are not equivalent. | Uncited heuristic with a unit mismatch. Keep disabled. |
| K × 0.48 | ppm × 1.2 × 0.4 "availability" | The comment calls ×1.2 a "ppm to kg/ha" conversion, but 1.2 is the K → K2O oxide factor (1.205). The mass conversion (about ×2) is missing. So the factor mixes an oxide conversion with an uncited availability fraction and leaves out depth. | Probable derivation error. Keep disabled. |
| OM × 15 | "Rough baseline 20 kg/ha if moderate" | A single multiplier stands in for a mineralisation model. As an order-of-magnitude check, 1.5 % OM in about 2,000 t of soil, with about 5 % N in OM and 1–3 %/year mineralisation, gives about 15–45 kg N/ha/yr. 15 × 1.5 = 22.5 sits inside that range, but real values depend on climate, texture, season length and tillage. | Order of magnitude plausible, not a standard. Keep disabled. |

Other uncited constants nearby that the soil scientist should review at the same time: deficits are removal minus
credit, with **no fertiliser recovery efficiency**; the lime rates of 1,500 and 800 kg/ha at pH < 5.0 and < 5.5 do not
depend on texture or buffer pH; the NPK cap of 400 kg/ha; the per-crop `maxNitrogenKgPerHa` (180/150/120/120/150);
soil-test validity of 365 days (`fertiliser.ts:238`, against the proposed two-year rule); and the crop uptake table
(`fertiliser.ts` protocol entries, cited only as "CultivaNode Provisional … Uptake Table").

**Are they live?** No. Since Batch 04.0-H, `evaluateFertiliserRecommendation` refuses unless the protocol is
`agronomist_approved`. All five protocols are `provisional_software_validated`. No production code can mint a trusted
laboratory report (only `__mintTestVerifiedLabReport`, which is test-only). So the factors run only in tests. The spec's
"disabled pending validation" control is already met in effect, but not explicitly: approving a protocol would
re-activate them. The register spec (02) therefore requires a positive allow-list of calculation methods, so that
approving a crop protocol cannot silently approve these coefficients.

## 5. Live safety findings in Production (outside this planning scope, reported for decision)

These were found while tracing the evidence. They are not changed here (planning boundary), but they contradict
approved owner decisions and should be fixed first, once approved:

1. **Atrazine is recommended.** `spray-planner.ts:5-15` lists "Atrazine 500 SC" as `isBannedInNigeria: false` with a
   rate of 3.0 L or kg/ha. The rule-engine weed answer names Atrazine (`llm-adapter.ts:160,166,171`, including the
   Yorùbá text), and the guardrail appends the registry rate to any answer that mentions it (`chemical-guardrail.ts`).
   Golden-eval cases `weed-en-cassava` and `mo-ok-atrazine-notice-rate` document this as known gaps.
2. **36 of 43 banned active ingredients are not blocked** (§2).
3. **Gramoxone and Furadan by brand name alone are not blocked** (golden case `mo-ban-en-brand-only`).
4. **Registry rates have no label source**: glyphosate 4.0, mancozeb 2.5, emamectin 0.25 and paraquat 3.0 have no
   label reference or NAFDAC registration number in `APPROVED_CHEMICALS_REGISTRY`.

## 6. Who has to supply what

| Item | Who | Blocks |
|---|---|---|
| Full NADF/FISS 2026 manual and reuse permission | Quadri (letter from Excel Palace Global Concept to NADF/FISS or IFDC) | Maize, rice, cassava, cowpea protocols |
| Version and date of the NAFDAC banned list; current product registration and labels | Regulatory / crop-protection specialist, NAFDAC VMAP (vmap@nafdac.gov.ng, per the list header) | Positive herbicide permissions; alias register |
| Origin of the three factors (if they came from an earlier document, find it) | Quadri | Nothing; they stay disabled regardless |
| FAO/NSPFS map original and a validated vector layer | GIS specialist | Zone assignment |
| 19 → 6 zone crosswalk | GIS specialist and agronomist | Applying NADF rates |
| Disease-model papers and Nigerian calibration | Plant pathologist | Disease thresholds |
| Tomato and yam evidence dossiers | Agronomist with NIHORT / NRCRI | Provisional protocols |
| Soil methods, depths, validity, lab verification rules | Soil scientist | Soil and lab standards |
