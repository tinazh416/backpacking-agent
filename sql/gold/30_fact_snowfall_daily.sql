-- gold.fact_snowfall_daily
-- Grain: one row per resort per reported day. Unreported days are absent, and
-- base_depth_cm is NULL wherever it is not known (see base_depth_status);
-- nothing here is filled with a zero.
CREATE TABLE gold.fact_snowfall_daily AS
SELECT
  r.resort_id, s.snowfall_resort, s.report_date AS date, s.ski_season,
  s.new_snow_cm, s.calendar_ytd_snowfall_cm, s.base_depth_cm, s.base_depth_status,
  'resort-daily-snowfall' AS source, s.source_file, s.row_number
FROM silver.snowfall_daily s
LEFT JOIN gold.dim_resort r ON r.snowfall_resort = s.snowfall_resort;
