-- gold.fact_snow_cover_monthly
-- Grain: one row per grid cell per month of snow.csv (2022).
--
-- snow.csv omits a month when a cell had no snow cover. Here a missing month
-- is 0%, marked cover_basis = 'absent_treated_as_zero' so it can be told apart
-- from a reported figure. Cells: every cell in snow.csv, plus every resort's
-- cell, so a resort whose cell never appears gets twelve explicit zeros rather
-- than no rows.
CREATE TABLE gold.fact_snow_cover_monthly AS
WITH months AS (SELECT DISTINCT month FROM silver.snow_cover),
cells AS (
  SELECT DISTINCT grid_cell_id FROM silver.snow_cover
  UNION SELECT DISTINCT grid_cell_id FROM gold.dim_resort
)
SELECT
  c.grid_cell_id, m.month,
  coalesce(s.snow_cover_pct, 0) AS snow_cover_pct,
  CASE WHEN s.snow_cover_pct IS NULL THEN 'absent_treated_as_zero' ELSE 'reported' END AS cover_basis,
  'ski-resorts' AS source, s.source_file, s.row_number
FROM cells c CROSS JOIN months m
LEFT JOIN silver.snow_cover s ON s.grid_cell_id = c.grid_cell_id AND s.month = m.month;
