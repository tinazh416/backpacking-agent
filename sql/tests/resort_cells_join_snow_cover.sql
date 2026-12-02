-- Every resort's grid_cell_id is a cell centre, and has twelve months of cover.
SELECT r.resort_id, r.grid_cell_id, count(f.month) AS months
FROM gold.dim_resort r LEFT JOIN gold.fact_snow_cover_monthly f USING (grid_cell_id)
GROUP BY ALL
HAVING months <> (SELECT count(DISTINCT month) FROM gold.fact_snow_cover_monthly);
