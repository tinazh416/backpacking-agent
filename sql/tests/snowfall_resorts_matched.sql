-- Every snowfall file is tied to a dim_resort row through the seed.
SELECT DISTINCT snowfall_resort FROM gold.fact_snowfall_daily WHERE resort_id IS NULL;
