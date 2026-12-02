# 17a. Farm map with pin and boundary drawing

## What the farmer gets
On a farm's page, a map tab shows the farm pin and any drawn boundaries. The farmer can:
- move the farm pin (tap or drag), or use "Use my location";
- draw or edit the farm boundary, and each plot's boundary, by tapping corners;
- see the measured area (hectares) appear as soon as a boundary is saved.

## What already exists
`farms.location` (Point, required), `farms.boundary` and `plots.boundary` (Polygon, optional),
and the `compute_area_from_boundary` trigger that sets `area_ha` and `area_is_measured`.
**No new tables are needed.**

## Build
- **Library:** MapLibre GL JS with OpenStreetMap raster tiles (no API key, free tier). Drawing with
  `maplibre-gl-draw` (or `terra-draw`), polygon mode only. Loaded client-side only, lazily, so pages
  that don't show the map don't pay for it.
- **Save path:** two server actions, `saveFarmLocation` and `saveBoundary(kind: farm|plot)`, which call
  one new `security definer` RPC `set_farm_geometry(p_farm_id, p_plot_id, p_geojson)`. The RPC checks
  `can_manage_farm`, validates with `ST_IsValid`, rejects polygons over 5,000 ha or with self-crossing
  edges, and checks a plot boundary sits mostly (≥ 90 %) inside the farm boundary when one exists.
  The migration adds only this function.
- **Privacy:** the exact location is shown only to people who can manage the farm. Public pages keep
  showing state/LGA only (unchanged).
- **Offline / weak signal:** if tiles fail, show a plain "Map could not load" with the coordinate
  fields still editable.

## Tests
pgTAP: owner can save, non-member cannot, invalid polygon rejected, area set by the trigger.
Web: GeoJSON → WKT conversion and the size/validity guards.

## Open questions for Quadri
1. OSM tiles are fine to start (attribution shown)? Satellite imagery would need a paid provider.
2. Should field agents (onboarded_by) be able to draw boundaries for their farmers? Proposed: yes.
