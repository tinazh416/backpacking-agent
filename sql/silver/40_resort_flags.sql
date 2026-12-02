-- A resort whose grid cell shows no snow cover in any month of the year is
-- probably not where resorts.csv says it is. Flagged, not moved: we have no
-- better coordinates, and inventing them would be worse than the error.
-- (Jackson Hole is placed in Oklahoma; this is the rule that notices.)
INSERT INTO silver.quarantine
SELECT 'ski-resorts', r.source_file, r.row_number, 'resort_cell_without_snow_cover',
  'latitude,longitude', r.latitude || ',' || r.longitude, 'flagged',
  'grid cell ' || r.grid_cell_id || ' has no snow cover in any month of snow.csv'
FROM silver.resorts r
WHERE NOT EXISTS (SELECT 1 FROM silver.snow_cover c WHERE c.grid_cell_id = r.grid_cell_id);
