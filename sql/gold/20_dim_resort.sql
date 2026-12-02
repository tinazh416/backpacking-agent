-- gold.dim_resort
-- Grain: one row per resort in resorts.csv. original_name is exactly as
-- published ("?" and all); resort_name is the repaired, readable one.
CREATE TABLE gold.dim_resort AS
SELECT
  r.resort_id, r.original_name, r.resort_name, r.name_accent_lost,
  r.country, r.continent, r.latitude, r.longitude, r.grid_cell_id,
  r.highest_point_m, r.lowest_point_m,
  r.highest_point_m - r.lowest_point_m AS vertical_m,
  r.season, r.price_day_pass,
  r.beginner_slopes_km, r.intermediate_slopes_km, r.difficult_slopes_km,
  r.total_slopes_km, r.longest_run_km, r.snow_cannons, r.total_lifts, r.lift_capacity,
  r.child_friendly, r.snowparks, r.nightskiing, r.summer_skiing,
  x.snowfall_resort, x.basis AS snowfall_match_basis,
  EXISTS (SELECT 1 FROM silver.quarantine q
          WHERE q.source_file = r.source_file AND q.row_number = r.row_number
            AND q.rule = 'resort_cell_without_snow_cover') AS location_suspect,
  'ski-resorts' AS source, r.source_file, r.row_number
FROM silver.resorts r
LEFT JOIN seeds.snowfall_resort_xref x ON x.resort_id::INTEGER = r.resort_id;
