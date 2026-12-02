-- Silver is rebuilt from bronze on every run: a full refresh, so the result
-- depends only on bronze and these files, never on a previous transform.
DROP SCHEMA IF EXISTS gold CASCADE;
DROP SCHEMA IF EXISTS silver CASCADE;
CREATE SCHEMA silver;

-- The newest load of each file. Bronze is append-only, so a file that changed
-- upstream has two versions there; silver reads the latest one only.
CREATE VIEW silver.current_files AS
SELECT source_file, arg_max(file_sha256, loaded_at) AS file_sha256
FROM bronze._load_log GROUP BY source_file;

-- Every data quality decision lands here. Grain: one row per rule per source
-- row (and column, for value-level rules).
--   action = 'row_excluded'  the row is not in silver
--   action = 'value_nulled'  the row is in silver, this one value is NULL
--   action = 'flagged'       the row and value are kept, and marked suspect
CREATE TABLE silver.quarantine (
  source VARCHAR NOT NULL,
  source_file VARCHAR NOT NULL,
  row_number INTEGER NOT NULL,
  rule VARCHAR NOT NULL,
  column_name VARCHAR,
  raw_value VARCHAR,
  action VARCHAR NOT NULL,
  detail VARCHAR
);

-- Ski season: starts 1 July. 2017-02-14 is in "2016-17", 2016-07-01 too.
-- A northern-hemisphere convention, applied everywhere as specified.
CREATE OR REPLACE MACRO ski_season(d) AS
  CASE WHEN month(d) >= 7
    THEN year(d)::VARCHAR || '-' || lpad(((year(d) + 1) % 100)::VARCHAR, 2, '0')
    ELSE (year(d) - 1)::VARCHAR || '-' || lpad((year(d) % 100)::VARCHAR, 2, '0')
  END;

-- snow.csv uses a 0.25 degree grid with cell centres at .125, .375, .625,
-- .875. Any point maps to the centre of the cell containing it; a centre maps
-- to itself, which is what makes resort -> cell join exactly.
CREATE OR REPLACE MACRO grid_cell_id(lat, lon) AS
  printf('%.3f,%.3f', floor(lat * 4) / 4 + 0.125, floor(lon * 4) / 4 + 0.125);

-- Plausible base depth, in cm. The highest base in these files apart from the
-- one known error is 401 cm (Snowbird); 600 leaves room for a record winter
-- and still catches Jackson Hole 2009-02-14 = 1689 cm.
CREATE OR REPLACE MACRO max_plausible_base_cm() AS 600;
