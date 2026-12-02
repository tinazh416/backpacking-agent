-- "Season Snowfall Total" is a calendar-year running total: on every reported
-- day it equals the sum of new snow since 1 January. Returns the days where
-- that is not true; none means the rename to calendar_ytd_snowfall_cm holds.
SELECT snowfall_resort, report_date, calendar_ytd_snowfall_cm, running_sum
FROM (
  SELECT *, sum(new_snow_cm) OVER (
    PARTITION BY snowfall_resort, year(report_date) ORDER BY report_date) AS running_sum
  FROM silver.snowfall_daily)
WHERE calendar_ytd_snowfall_cm <> running_sum;
