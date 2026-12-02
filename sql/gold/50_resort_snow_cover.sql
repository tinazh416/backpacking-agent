-- gold.resort_snow_cover_monthly
-- Grain: one row per resort per month. The star-schema join the pages and the
-- MCP server would otherwise each write: dim_resort to fact_snow_cover_monthly
-- on grid_cell_id.
CREATE TABLE gold.resort_snow_cover_monthly AS
SELECT r.resort_id, r.resort_name, r.location_suspect, f.grid_cell_id, f.month,
       f.snow_cover_pct, f.cover_basis
FROM gold.dim_resort r JOIN gold.fact_snow_cover_monthly f USING (grid_cell_id);
