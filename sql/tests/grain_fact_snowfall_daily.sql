-- One row per resort per reported day.
SELECT snowfall_resort, date, count(*) AS n FROM gold.fact_snowfall_daily GROUP BY ALL HAVING n > 1;
