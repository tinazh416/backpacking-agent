-- gold.quarantine
-- Grain: one row per rule per source row (and column, for value-level rules).
CREATE TABLE gold.quarantine AS SELECT * FROM silver.quarantine;

-- gold.data_quality_summary
-- Grain: one row per source per rule per action.
CREATE TABLE gold.data_quality_summary AS
SELECT source, rule, action, count(*)::INTEGER AS rows
FROM silver.quarantine GROUP BY ALL ORDER BY ALL;

-- gold.load_log
-- Grain: one row per file loaded into bronze.
CREATE TABLE gold.load_log AS
SELECT l.* FROM bronze._load_log l JOIN silver.current_files USING (source_file, file_sha256);
