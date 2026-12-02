-- One row per resort.
SELECT resort_id, count(*) AS n FROM gold.dim_resort GROUP BY ALL HAVING n > 1;
