CREATE SCHEMA gold;

-- gold.dim_date
-- Grain: one row per calendar date, 2008-07-01 to 2028-06-30 (the ski seasons
-- 2008-09 to 2027-28: the snowfall data plus any trip this planner will see).
CREATE TABLE gold.dim_date AS
SELECT
  d::DATE AS date,
  year(d) AS year,
  month(d) AS month,
  strftime(d, '%b') AS month_name,
  date_trunc('month', d)::DATE AS month_start,
  ski_season(d) AS ski_season,
  (d::DATE - make_date(CASE WHEN month(d) >= 7 THEN year(d) ELSE year(d) - 1 END, 7, 1)) + 1 AS day_of_ski_season
FROM range(DATE '2008-07-01', DATE '2028-07-01', INTERVAL 1 DAY) t(d);
