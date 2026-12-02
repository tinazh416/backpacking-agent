-- silver.snowfall_daily
-- Grain: one row per snowfall file (one resort) per reported day. Days with no
-- new snow are absent from the source and stay absent here.
CREATE TABLE silver._snowfall_typed AS
SELECT
  b.source_file, b.row_number,
  regexp_extract(b.source_file, '([^/]+)\.csv$', 1) AS snowfall_resort,
  b.date AS raw_date, b.new_snow_24h AS raw_new_snow,
  b.season_snowfall_total AS raw_ytd, b.base_depth AS raw_base,
  try_strptime(b.date, '%d-%b-%y')::DATE AS report_date,
  CASE WHEN regexp_full_match(b.new_snow_24h, '[0-9]+ cm') THEN split_part(b.new_snow_24h, ' ', 1)::INTEGER END AS new_snow_cm,
  CASE WHEN regexp_full_match(b.season_snowfall_total, '[0-9]+ cm') THEN split_part(b.season_snowfall_total, ' ', 1)::INTEGER END AS ytd_cm,
  CASE WHEN regexp_full_match(b.base_depth, '[0-9]+ cm') THEN split_part(b.base_depth, ' ', 1)::INTEGER END AS base_cm
FROM bronze.snowfall_daily b JOIN silver.current_files USING (source_file, file_sha256);

-- Row-level: without a date or the snowfall figures there is no fact to keep.
INSERT INTO silver.quarantine
SELECT 'resort-daily-snowfall', source_file, row_number,
  CASE WHEN report_date IS NULL THEN 'unparseable_date' ELSE 'unparseable_measure' END,
  CASE WHEN report_date IS NULL THEN 'date' ELSE 'new_snow_24h,season_snowfall_total' END,
  concat_ws(',', raw_date, raw_new_snow, raw_ytd), 'row_excluded', NULL
FROM silver._snowfall_typed
WHERE report_date IS NULL OR new_snow_cm IS NULL OR ytd_cm IS NULL;

-- Value-level: a bad base depth does not invalidate that day's new snow.
INSERT INTO silver.quarantine
SELECT 'resort-daily-snowfall', source_file, row_number,
  CASE WHEN base_cm IS NULL THEN 'unparseable_base_depth' ELSE 'base_depth_out_of_range' END,
  'base_depth', raw_base, 'value_nulled',
  CASE WHEN base_cm IS NULL THEN NULL
       ELSE 'plausible range is 0 to ' || max_plausible_base_cm() || ' cm' END
FROM silver._snowfall_typed
WHERE report_date IS NOT NULL AND new_snow_cm IS NOT NULL AND ytd_cm IS NOT NULL
  AND (base_cm IS NULL OR base_cm > max_plausible_base_cm());

CREATE TABLE silver._snowfall_ranged AS
SELECT *, ski_season(report_date) AS ski_season,
  CASE WHEN base_cm <= max_plausible_base_cm() THEN base_cm END AS base_ok
FROM silver._snowfall_typed
WHERE report_date IS NOT NULL AND new_snow_cm IS NOT NULL AND ytd_cm IS NOT NULL;

-- A 0 cm base before the season's first non-zero base means "not reporting
-- yet", not "no snow". Nulled and counted.
CREATE TABLE silver._snowfall_seasoned AS
SELECT *,
  min(CASE WHEN base_ok > 0 THEN report_date END)
    OVER (PARTITION BY snowfall_resort, ski_season) AS first_base_date
FROM silver._snowfall_ranged;

INSERT INTO silver.quarantine
SELECT 'resort-daily-snowfall', source_file, row_number, 'zero_base_before_season_start',
  'base_depth', raw_base, 'value_nulled',
  'season ' || ski_season || ' first non-zero base on ' || coalesce(first_base_date::VARCHAR, 'no day')
FROM silver._snowfall_seasoned
WHERE base_ok = 0 AND (first_base_date IS NULL OR report_date < first_base_date);

CREATE TABLE silver.snowfall_daily AS
SELECT
  snowfall_resort, report_date, ski_season, new_snow_cm,
  -- "Season Snowfall Total" in the source. It is a calendar-year running total
  -- (resets every 1 January), proven by sql/tests/calendar_ytd_matches_daily_sum.sql.
  ytd_cm AS calendar_ytd_snowfall_cm,
  CASE
    WHEN base_ok = 0 AND (first_base_date IS NULL OR report_date < first_base_date) THEN NULL
    ELSE base_ok
  END AS base_depth_cm,
  CASE
    WHEN base_cm IS NULL THEN 'unparseable'
    WHEN base_ok IS NULL THEN 'quarantined_out_of_range'
    WHEN base_ok = 0 AND (first_base_date IS NULL OR report_date < first_base_date) THEN 'unknown_before_season_base'
    ELSE 'reported'
  END AS base_depth_status,
  source_file, row_number
FROM silver._snowfall_seasoned;

DROP TABLE silver._snowfall_typed;
DROP TABLE silver._snowfall_ranged;
DROP TABLE silver._snowfall_seasoned;
