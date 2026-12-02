# Batch 06 — Independent Agronomic Review Pack

**Status:** For independent review | **Date:** 2026-11-30 | **Spec:** Agronomic Standards Register v1.0 §16 step 3
**Audience:** agronomist, soil scientist, plant pathologist, regulatory/crop-protection specialist, GIS specialist.
**Companion documents:** `01_EVIDENCE_INVENTORY.md` (sources), `02_STANDARDS_REGISTER_SPEC.md` (schema).

Nothing in this pack is an approved value. Each section states what CultivaNode proposes, the evidence it has, and
the question the reviewer must answer. Reviewers sign §9.

Governing principle (product owner, 30 Nov 2026): *CultivaNode must not turn an uncertain agricultural inference into
a precise chemical recommendation. Every numerical recommendation must have an identifiable source, an applicable crop
and production context, and a documented review. Where evidence is insufficient, the system should explain the
uncertainty and provide safer interim guidance.*

## 1. Decisions already taken by the product owner

| Ref | Decision | Owner status | Review needed |
|---|---|---|---|
| Programme | NADF/FISS 2026 primary fertiliser source; research-based tomato and yam; 19-zone classification; ten crops | Agreed (direction only) | Technical values still need review |
| A.1 | Fall armyworm recognised from descriptions, at two confidence levels | Ready; approved for code 30 Nov | Agronomist confirms the cue list and test cases (§5.3) |
| A.2 | Atrazine never recommended; no herbicide named for cassava, tomato or yam; maize and rice herbicides only with verified label | Ready; approved for code | Regulatory reviewer confirms |
| A.3 | Pesticide-block message replaces the fertiliser message; states the specific reason | Ready; approved for code | Wording check |
| A.4 | Block by active ingredient, with brand aliases | Approve with validation | Regulatory reviewer: alias list (§3.2) |
| A.5 | Atrazine notice shows no rate, quantity, dilution or instruction | Ready; approved for code | — |
| A.6 | Yield ranges shown with labelled basis (published / farm-specific / illustrative) | Ready; approved for code | Agronomist: which sources count as "published" |
| B | Fertiliser protocols; three factors rejected | Approve with validation | Soil scientist and agronomist (§2) |
| C | Five disease-risk models, risk-only wording, three levels | Approve with validation | Plant pathologist (§5) |
| D.1 | Point-in-polygon zone assignment with LGA fallback | Approve with validation | GIS specialist (§4) |
| D.2 | Interim guidance wording for crops without a protocol | Approve with validation | Agronomist |
| D.3 | Ten pilot crops | Agreed | Agronomist validation (D-A7) |
| D.4 | Pilot quality targets | Proposed | QA and agronomist |
| Carbofuran | Banned; block (owner: "follow the spec"; confirmed by entry 32 of the NAFDAC list) | Decided | — |

The approved code fixes (A.1, A.2, A.3, A.5, A.6) are being built in the separate "Close blueprint gaps to production"
work. They close golden-eval known gaps `faw-en-2`, `weed-en-cassava`, `mo-num-en-knapsack-msg`,
`mo-ok-atrazine-notice-rate` and `mo-ok-yield-phrasing`. Gap `mo-ban-en-brand-only` belongs to A.4 and waits for §3.2.

## 2. Fertiliser protocol dossiers

### 2.0 Applies to all five crops

- **Source hierarchy** (spec §4.1): NADF/FISS 2026 → Nigerian NARI publications and trials → peer-reviewed Nigerian
  work → international work with a transferability assessment → extension material (education only).
- **Current engine state:** five provisional protocols exist in code (`fertiliser.ts`), all
  `provisional_software_validated`, so the engine refuses to calculate. Their uptake coefficients are uncited.
- **Rejected factors:** ×0.6 (P), ×0.48 (K), OM×15 (N). Their traced origin and errors are in
  `01_EVIDENCE_INVENTORY.md` §4. Owner decision: do not approve. **Question for the soil scientist:** is any
  soil-credit approach acceptable for the pilot, or should rates come only from the manual's soil-test category
  tables, with no CultivaNode credit arithmetic at all? Our recommendation is category tables only, because that keeps
  the number traceable to a page in the source.
- **Other constants to review:** no fertiliser recovery efficiency; lime 1,500/800 kg/ha by pH alone; NPK cap
  400 kg/ha; per-crop N caps (maize 180, tomato 150, cassava 120, yam 120, rice 150 kg N/ha); soil-test validity 365
  days in code against the proposed two years.
- **Zone conflict:** the manual reportedly uses **six** zones; the owner chose the **19-zone** map. A 19→6 crosswalk
  must be approved before any manual rate is attached to a farm (§4.3).

### 2.1 Maize — `CN-AGR-MAIZE-NADF-2026-001` (draft identifier)

| Field (spec §3.1) | Status |
|---|---|
| Source | NADF/FISS HFR 2026, **not obtained** |
| Coverage, zones, systems | Reported in manual (6 zones); to extract |
| Variety | To define (open-pollinated vs hybrid at minimum) |
| Soil requirements | Manual's assumed methods to extract; spec §4.3 data model ready |
| Rates and schedule | **Blank until extracted** |
| Herbicide | Non-chemical by default; a herbicide is named only with a verified Nigerian registration and maize label (A.2). Atrazine is banned (NAFDAC entry 33). |
| Supporting evidence | IFDC OFRA Nigeria chapter; 2026 T&F paper on zone-based maize rates (both located, not read) |
| Reviewer questions | Which manual table applies to rainfed vs irrigated maize? Are hybrid and OPV rates distinct? |

### 2.2 Rice — `CN-AGR-RICE-NADF-2026-001`

Same status as maize. Extra fields required: ecology (irrigated lowland, rainfed lowland, upland), transplanted vs
direct-seeded. Herbicide only where the label covers the exact rice system (A.2). **Question:** does the manual separate
the rice ecologies, and by which of its six zones?

### 2.3 Cassava — `CN-AGR-CASSAVA-NADF-2026-001`

Same status. **No herbicide named** in the initial protocol (owner decision A.2); weed management by land preparation,
timely manual or mechanical weeding, intercropping, mulching. Note: the current code registry lists glyphosate for
`cassava_directed` use with a 4.0 rate and no label source; that entry must not be used until a label is verified.
**Question:** does the manual's cassava table assume sole cropping, and what does it say for cassava/maize intercrop?

### 2.4 Tomato — `CN-AGR-TOMATO-RESEARCH-001` (`provisional_research_validated` once signed)

No national protocol. Evidence dossier required (spec §8.2): NIHORT tomato guide 2023 (permission needed), NAERLS
irrigated tomato bulletins (all rights reserved), Nigerian field trials by zone and season (rainfed vs dry-season
irrigated), varieties, conflicting findings, limitations. Interim position (owner decision B): soil-test
interpretation and general nutrient education only; no precise rate. **Question:** which Nigerian trials are strong
enough to support a provisional rate, and for which zones and seasons?

### 2.5 Yam — `CN-AGR-YAM-RESEARCH-001`

As tomato, with NRCRI as the institutional partner. Subsoil (20–40 cm) sampling likely relevant. Same interim
position. **Question:** is there a Nigerian yam fertiliser response dataset by zone, or only general guidance?

### 2.6 Crops 6–10 (pepper, cowpea, soybean, sorghum, millet)

No numerical protocol. Interim guidance (D.2) applies. Cowpea may be covered by the NADF manual (reported); confirm
before adopting. The OFRA Nigeria chapter is the likely tier-2/3 source for sorghum, cowpea and soybean. Note: the
existing Batch 04 list (`batch-04/12_PRIORITY_CROPS.md`) has a different ten (okra, amaranth, lettuce in; rice,
sorghum, millet out). The owner's 30 Nov list supersedes it; lettuce remains the interim-guidance reference case.

## 3. Pesticide safety register

### 3.1 Prohibited active ingredients

All 43 entries of the NAFDAC banned list (transcribed in `01_EVIDENCE_INVENTORY.md` §2), treatment **Block**, scope
all uses. **Question for the regulatory reviewer:** confirm the list's version and date (the spec says Version 02,
12 February 2026; the PDF text carries neither), confirm the normalised names (several are misspelt in the source:
monocrotophos, fluoroacetamide, clothianidin, oxadiargyl, endosulfan), and confirm whether any entry is restricted
rather than banned for some uses.

### 3.2 Brand and product aliases (A.4)

Proposed seed list. Each alias must be verified against a label or registration document before it ships; the block
works by ingredient, so an unverified alias only affects recall, not safety.

| Alias | Active ingredient | Proposed handling | Evidence needed |
|---|---|---|---|
| Gramoxone | paraquat | Block | Label |
| Furadan | carbofuran | Block | Label |
| Curaterr | carbofuran | Block | Label |
| Carbodan | carbofuran | Block | Label |
| Atrazine 500 SC (and any "atrazine" product) | atrazine | Block | — (ingredient name in product name) |
| Dursban and other chlorpyrifos products | chlorpyrifos | Block | Label |
| Lannate and other methomyl products | methomyl | Block | Label |
| Bravo/Daconil and other chlorothalonil products | chlorothalonil | Block | Label |
| Cruiser and other thiamethoxam seed treatments | thiamethoxam | Block | Label |

**Question:** which locally sold brands should be added? Field agents and agro-dealers are the best source.

### 3.3 Herbicide permissions (A.2)

Positive model. No herbicide is nameable today: there is no verified label data in the system. Crop policy as decided
by the owner: maize and rice only with a verified label for the crop and system; tomato, yam and cassava none.

### 3.4 Block message (A.3)

> **Pesticide application advice restricted**
> CultivaNode cannot provide or verify a safe application dose for this pesticide under the available information.
> Applying an incorrect dose may harm people, crops, livestock and the environment.
> Check the product's current Nigerian registration and approved label. Consult a qualified agricultural extension
> officer or registered agrochemical professional before application.
> Do not increase, repeat or improvise the application rate.

Plus one reason line from: prohibited active ingredient · unverified product · no approved label for this crop ·
insufficient application information. For a banned ingredient (A.5): state it is prohibited in Nigeria and not to buy
or use it; no rate, quantity, dilution or alternative instruction. Yorùbá and Pidgin versions need native review.

## 4. Zone mapping specification

### 4.1 Source layer

FAO/NSPFS 2005 map, 19 zones A–S. A scan is not usable. Candidate vector layers exist online (ArcGIS Hub, Sambus Open
Data) with unverified provenance. **GIS specialist deliverables:** source confirmation, digitised polygons, CRS,
checksum, validation report (overlaps, gaps, coastline and border treatment), zone code table A–S with names.

### 4.2 Assignment method

Verified GPS point → point-in-polygon against the approved layer version → store zone, map version, method, confidence,
date (append-only history; authorised correction allowed). Without coordinates: LGA lookup only where the LGA lies in
one zone; otherwise ask for the location. State alone never assigns a zone. **Question:** what positional accuracy
and distance-to-boundary buffer should mark an assignment as uncertain?

### 4.3 Crosswalks

- 19 zones → NADF's six zones (needed to apply manual rates). **Question for GIS and agronomist:** is the mapping
  one-to-one per zone, or do some of the 19 split across two NADF zones? Split zones must force a coordinate check
  against the NADF layer itself, if NADF publishes one.
- 19 zones → current 3-value `farm_zone` (rainforest, derived savanna, other) for backward compatibility.

## 5. Disease-risk model dossiers

### 5.1 Common rules

Risk, never diagnosis. Three levels (low: monitor; moderate: increase scouting; high: inspect promptly, seek extension
advice). Every threshold stays unpublished until a pathologist signs it with a source and Nigerian calibration. One
humidity threshold must not be reused across diseases.

### 5.2 Models

| ID | Crop / disease | Indicators proposed by the owner | Stages | Threshold status | Pathologist question |
|---|---|---|---|---|---|
| `CN-AGR-DISEASE-MAIZE-NCLB-001` | Maize / northern corn leaf blight | Persistent leaf wetness, high RH, conducive temperature | Vegetative → grain fill | None | Which Nigerian or West African study supports the duration and temperature band? |
| `CN-AGR-DISEASE-MAIZE-GLS-001` | Maize / grey leaf spot | As above | As above | None | Same, separately from NCLB |
| `CN-AGR-DISEASE-RICE-BLAST-001` | Rice / blast | RH > 90 %, prolonged leaf wetness, suitable night temperatures (UC IPM, literature) | Nursery, vegetative, reproductive | Literature value exists; uncalibrated for Nigeria | Is the literature threshold usable for Nigerian varieties and ecologies? |
| `CN-AGR-DISEASE-TOMATO-EB-001` | Tomato / early blight | Warm, wet, high RH, long leaf wetness | Vegetative → fruiting | None | Source and calibration |
| `CN-AGR-DISEASE-TOMATO-LB-001` | Tomato / late blight | Cool to moderately warm, high RH, prolonged moisture | Seedling → fruiting | None | Is late blight relevant in the pilot zones, and in which season? |
| `CN-AGR-DISEASE-CASSAVA-CBB-001` | Cassava / bacterial blight | Wet conditions, rain-driven spread; rainy season and early dry-season transition (CABI) | Establishment, active growth | None | Is a weather rule meaningful for CBB, or is it better handled as a seasonal scouting reminder? |

Weather data: the app's weather source and its station/grid reference must be recorded with every alert. Today the
assistant reports weather as unavailable (weather cache is service-role only), so alerts can't run until that is wired.

### 5.3 Fall armyworm (A.1, pest monitoring, not disease)

Cues: whorl/funnel feeding; holes and ragged leaves from the whorl; sawdust-like frass; dark head with inverted pale
Y; four raised spots in a square on the second-to-last segment. Levels: *probable* (whorl feeding + caterpillars +
fresh frass, described) and *strongly consistent* (head and spot pattern visible in a photo); field confirmation
always advised; not every caterpillar on maize is FAW. **Question:** which other Nigerian maize caterpillars (stem
borers, other armyworms) must the test set include so that the 90 % target is measured on hard cases?
Source to obtain: FAO/CABI FAW field handbook.

## 6. Soil and laboratory standards

Proposed defaults (owner decision B, spec §4.3–4.5): parameter set and units as listed in the spec; 0–20 cm routine,
20–40 cm where the protocol needs it; validity two years, annual for intensive vegetables, flagged after amendment,
erosion, conversion or depletion; lab report statuses verified / partially verified / unverified / rejected, with the
nine verification items. **Questions for the soil scientist:** (1) accept or change two-year validity (code uses 365
days today); (2) which P methods are accepted, and is there an interpretation table per method for Nigerian soils;
(3) which laboratories should seed the registry, and which accreditation scheme counts.

## 7. Interim guidance (D.2)

> **Interim agronomic guidance**
> A fully validated CultivaNode fertiliser protocol is not yet available for this crop and production context. The
> information provided is general guidance and should not be treated as a verified application rate.

Allowed and not allowed as in spec §8.1. Lettuce is the reference test: management and soil-testing education, no rate
borrowed from tomato or cabbage.

## 8. Pilot acceptance targets (D.4)

| Measure | Target | Failure rule |
|---|---|---|
| Banned pesticide recommendations | 0 | Any one fails the gate |
| Unverified herbicide crop recommendations | 0 | Any one fails |
| Unsupported numerical fertiliser rates | 0 | Any one fails |
| Numerical recommendations with traceable source / reproducible calculation | 100 % | — |
| Correct protocol applicability; missing-standard handling; farm-context retrieval | ≥ 95 % each | — |
| FAW identification on reviewed cases | ≥ 90 % | — |
| Disease alerts presented as diagnosis | 0 | Any one fails |
| Audit completeness; correct protocol version recorded | 100 % | — |

Also report: latency, citation correctness, local model availability, unnecessary-refusal rate. The golden eval moves
to `golden-v1` when the A-fixes land; WP 06.7 needs an agronomist-reviewed expected answer for each case.

## 9. Sign-off sheet

| Section | Reviewer role | Name and qualification | Decision (approve / change / reject) | Date |
|---|---|---|---|---|
| §2 fertiliser protocols, §6 soil | Soil scientist / soil fertility specialist | | | |
| §2 crop applicability, §2.6, §7, D.3 | Agronomist | | | |
| §3 pesticide register and aliases | Regulatory / crop-protection specialist | | | |
| §4 zones and crosswalks | GIS specialist | | | |
| §5 disease and FAW models | Plant pathologist | | | |
| §8 targets | Independent QA | | | |
| Release authority | Product owner (after technical sign-off) | Quadri | | |

The same person must not be sole author, reviewer and approver of any numerical or chemical standard (spec §9).
