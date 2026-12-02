-- silver.resorts
-- Grain: one row per row of resorts.csv (one resort, as the source lists it).
CREATE TABLE silver._resorts_typed AS
SELECT
  b.source_file, b.row_number,
  try_cast(b.id AS INTEGER) AS resort_id,
  b.resort AS original_name,
  -- Every "?" is a character lost upstream: after a letter it was an accent
  -- (Me?ribel), before a word an invisible separator (/?Les). Dropping it gives
  -- a readable name; the accent itself cannot be recovered from the bytes.
  trim(replace(b.resort, '?', '')) AS resort_name,
  regexp_matches(b.resort, '[A-Za-z]\?') AS name_accent_lost,
  b.country, b.continent,
  try_cast(b.latitude AS DOUBLE) AS latitude,
  try_cast(b.longitude AS DOUBLE) AS longitude,
  b.price AS raw_price,
  try_cast(b.price AS INTEGER) AS price_day_pass,
  b.season AS raw_season,
  try_cast(b.highest_point AS INTEGER) AS highest_point_m,
  try_cast(b.lowest_point AS INTEGER) AS lowest_point_m,
  try_cast(b.beginner_slopes AS INTEGER) AS beginner_slopes_km,
  try_cast(b.intermediate_slopes AS INTEGER) AS intermediate_slopes_km,
  try_cast(b.difficult_slopes AS INTEGER) AS difficult_slopes_km,
  try_cast(b.total_slopes AS INTEGER) AS total_slopes_km,
  try_cast(b.longest_run AS INTEGER) AS longest_run_km,
  try_cast(b.snow_cannons AS INTEGER) AS snow_cannons,
  try_cast(b.total_lifts AS INTEGER) AS total_lifts,
  try_cast(b.lift_capacity AS INTEGER) AS lift_capacity,
  b.child_friendly = 'Yes' AS child_friendly,
  b.snowparks = 'Yes' AS snowparks,
  b.nightskiing = 'Yes' AS nightskiing,
  b.summer_skiing = 'Yes' AS summer_skiing
FROM bronze.resorts b JOIN silver.current_files USING (source_file, file_sha256);

INSERT INTO silver.quarantine
SELECT 'ski-resorts', source_file, row_number, 'coordinates_invalid', 'latitude,longitude',
       NULL, 'row_excluded', 'latitude/longitude missing, unparseable or out of range'
FROM silver._resorts_typed
WHERE latitude IS NULL OR longitude IS NULL OR abs(latitude) > 90 OR abs(longitude) > 180 OR resort_id IS NULL;

-- Disguised missing values: the source writes "Unknown" for an unknown season
-- and 0 for an unknown price. Converted to NULL and counted here.
INSERT INTO silver.quarantine
SELECT 'ski-resorts', source_file, row_number, 'disguised_missing_season', 'season', raw_season,
       'value_nulled', '"Unknown" means the season is not known'
FROM silver._resorts_typed WHERE raw_season = 'Unknown';
INSERT INTO silver.quarantine
SELECT 'ski-resorts', source_file, row_number, 'disguised_missing_price', 'price', raw_price,
       'value_nulled', 'a day pass priced 0 means the price is not known'
FROM silver._resorts_typed WHERE price_day_pass = 0;

INSERT INTO silver.quarantine
SELECT 'ski-resorts', source_file, row_number, 'elevation_inverted', 'lowest_point',
       lowest_point_m::VARCHAR, 'value_nulled', 'lowest point above highest point'
FROM silver._resorts_typed WHERE lowest_point_m > highest_point_m;

CREATE TABLE silver.resorts AS
SELECT
  resort_id, original_name, resort_name, name_accent_lost, country, continent,
  latitude, longitude, grid_cell_id(latitude, longitude) AS grid_cell_id,
  nullif(price_day_pass, 0) AS price_day_pass,
  nullif(raw_season, 'Unknown') AS season,
  highest_point_m,
  CASE WHEN lowest_point_m > highest_point_m THEN NULL ELSE lowest_point_m END AS lowest_point_m,
  beginner_slopes_km, intermediate_slopes_km, difficult_slopes_km, total_slopes_km,
  longest_run_km, snow_cannons, total_lifts, lift_capacity,
  child_friendly, snowparks, nightskiing, summer_skiing,
  source_file, row_number
FROM silver._resorts_typed
WHERE NOT (latitude IS NULL OR longitude IS NULL OR abs(latitude) > 90 OR abs(longitude) > 180 OR resort_id IS NULL);

DROP TABLE silver._resorts_typed;
