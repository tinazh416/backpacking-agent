-- silver.snow_cover
-- Grain: one row per grid cell per month AS REPORTED. Months with no cover are
-- absent here exactly as in snow.csv; gold fills them with 0.
CREATE TABLE silver._snow_cover_typed AS
SELECT
  b.source_file, b.row_number, b.month AS raw_month, b.latitude AS raw_lat,
  b.longitude AS raw_lon, b.snow AS raw_snow,
  try_cast(b.month AS DATE) AS month,
  try_cast(b.latitude AS DOUBLE) AS latitude,
  try_cast(b.longitude AS DOUBLE) AS longitude,
  try_cast(b.snow AS DOUBLE) AS snow_cover_pct
FROM bronze.snow_cover b JOIN silver.current_files USING (source_file, file_sha256);

CREATE TABLE silver._snow_cover_checked AS
SELECT *,
  CASE
    WHEN month IS NULL THEN 'unparseable_month'
    WHEN latitude IS NULL OR longitude IS NULL THEN 'unparseable_coordinates'
    WHEN snow_cover_pct IS NULL THEN 'unparseable_snow_cover'
    WHEN snow_cover_pct < 0 OR snow_cover_pct > 100 THEN 'snow_cover_out_of_range'
    WHEN grid_cell_id(latitude, longitude) <> printf('%.3f,%.3f', latitude, longitude) THEN 'off_grid_cell_centre'
  END AS failed_rule
FROM silver._snow_cover_typed;

INSERT INTO silver.quarantine
SELECT 'ski-resorts', source_file, row_number, failed_rule, NULL,
       concat_ws(',', raw_month, raw_lat, raw_lon, raw_snow), 'row_excluded', NULL
FROM silver._snow_cover_checked WHERE failed_rule IS NOT NULL;

CREATE TABLE silver.snow_cover AS
SELECT grid_cell_id(latitude, longitude) AS grid_cell_id, month, latitude, longitude,
       snow_cover_pct, source_file, row_number
FROM silver._snow_cover_checked WHERE failed_rule IS NULL;

DROP TABLE silver._snow_cover_typed;
DROP TABLE silver._snow_cover_checked;
