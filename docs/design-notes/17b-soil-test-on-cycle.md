# 17b. Soil test on a crop cycle and draft fertiliser guidance panel

## What the farmer gets
On a crop cycle page, a "Soil test" card:
- "Add soil test" form (date, lab, pH, organic matter %, N %, P ppm, K cmol/kg, soil type, notes).
- Shows the latest test for the cycle's plot, with its age ("tested 8 months ago").
- A **Fertiliser guidance (draft)** panel underneath.

## What already exists
`public.soil_records` (per plot, all these columns), and soil-test monitors (PR #32/#50).

## Build
- **Link to the cycle:** soil records stay on the plot (soil belongs to the land). Migration adds
  nullable `soil_records.crop_cycle_id` (FK, on delete set null) so a test taken for a season is
  linked to it. Additive only.
- **Guidance panel:** reads only entries from the agronomic standards register (PR #48 docs) that
  have status `approved` and a signed agronomist record. Today there are **none** for fertiliser
  (owner decision 30 Nov: B fertiliser rates not approved), so the panel will show:
  "No approved fertiliser guidance yet for this crop and zone. Ask your extension officer, and take
  this soil test with you." It can also show plain, non-numeric readings already in the register,
  for example "pH below 5.5 is acidic" only if that entry is approved.
- **No doses, no product names, no kg/ha** until an agronomist signs a register entry. A test
  asserts the panel never renders a number followed by kg, g, L or bags.

## Tests
pgTAP: RLS on the new column path. Web: the panel shows the "no approved guidance" state with an
empty register, and never renders a rate.

## Open question for Quadri
Who is the signing agronomist for fertiliser entries, so the panel can go live later?
