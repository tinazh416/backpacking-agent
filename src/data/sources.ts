/**
 * What is known about each source that the files themselves do not say.
 * data/SOURCES.md is the human record; this is the same facts for code (the
 * dataset cards and, later, the MCP server and ontology).
 */

export interface SourceInfo {
  source: string;
  title: string;
  url: string;
  author: string;
  license: string;
  /** Unknown license: nothing from it may leave this machine. */
  local_only: boolean;
  downloaded: string;
  /** Issues known before any rule ran. Rule counts are added from the warehouse. */
  known_issues: string[];
}

export const SOURCES: SourceInfo[] = [
  {
    source: 'ski-resorts',
    title: 'Ski Resorts',
    url: 'https://www.kaggle.com/datasets/ulrikthygepedersen/ski-resorts',
    author: 'Ulrik Thyge Pedersen',
    license: 'CC BY 4.0',
    local_only: false,
    downloaded: '2026-12-01',
    known_issues: [
      'resorts.csv is plain ASCII: every accented letter was replaced by "?" upstream. resort_name drops the "?"; the accent cannot be recovered and name_accent_lost marks where one was.',
      'resorts.csv writes "Unknown" for an unknown season and 0 for an unknown price. Both become NULL (counted in the rules table above).',
      'Coordinates are not checked by the source. Jackson Hole is placed at 34.64,-98.68, in Oklahoma. Flagged by resort_cell_without_snow_cover, not corrected.',
      'Price currency is not stated in the file.',
      'snow.csv covers 2022 only, and omits a month when a cell had no snow cover. gold treats a missing month as 0% (cover_basis = absent_treated_as_zero).',
    ],
  },
  {
    source: 'resort-daily-snowfall',
    title: 'Ski Resorts - Daily Snowfall',
    url: 'https://www.kaggle.com/datasets/mrmarjo/resort-daily-snowfall-20092017',
    author: 'Sean Marjason',
    license: 'Unknown',
    local_only: true,
    downloaded: '2026-12-01',
    known_issues: [
      'Four resorts only, 2009 to 2017, and only days with new snow are reported.',
      '"Season Snowfall Total" is a calendar-year running total that resets every 1 January, not a ski-season total. Renamed calendar_ytd_snowfall_cm; sql/tests/calendar_ytd_matches_daily_sum.sql proves it.',
      'Base depth is unknown on days that are not reported; it is never filled with 0.',
      'A 0 cm base before the first non-zero base of a season means not yet reporting, not no snow. Nulled (counted in the rules table above).',
      'Jackson Hole reports 1689 cm base on 2009-02-14. Quarantined by base_depth_out_of_range.',
      'Files are UTF-8 with a byte-order mark and bare-CR line endings; values carry units ("8 cm"); dates are d-Mon-yy.',
    ],
  },
];
