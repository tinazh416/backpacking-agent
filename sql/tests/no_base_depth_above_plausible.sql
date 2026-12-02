-- No base depth above the plausible maximum survives into gold.
SELECT * FROM gold.fact_snowfall_daily WHERE base_depth_cm > max_plausible_base_cm();
