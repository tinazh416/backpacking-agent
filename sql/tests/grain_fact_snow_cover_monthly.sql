-- One row per grid cell per month.
SELECT grid_cell_id, month, count(*) AS n FROM gold.fact_snow_cover_monthly GROUP BY ALL HAVING n > 1;
