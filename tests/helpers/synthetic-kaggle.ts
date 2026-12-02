/**
 * Small Kaggle-shaped raw files that trip every quality rule. Shared by the
 * transform tests and the MCP server tests, so neither depends on data/raw,
 * which is gitignored.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESORTS } from '../../src/data/load/resorts.js';

function resortRow(fields: Record<string, string>): string {
  return RESORTS.columns.map((c) => fields[c.column] ?? '0').join(',');
}

export function writeSyntheticRaw(raw: string): void {
  mkdirSync(join(raw, 'kaggle/resorts'), { recursive: true });
  mkdirSync(join(raw, 'kaggle/snowfall'), { recursive: true });
  const base = { country: 'France', continent: 'Europe', child_friendly: 'Yes', snowparks: 'No', nightskiing: 'No', summer_skiing: 'No' };
  writeFileSync(
    join(raw, 'kaggle/resorts/resorts.csv'),
    [
      RESORTS.columns.map((c) => c.header).join(','),
      resortRow({ ...base, id: '218', resort: 'Telluride', latitude: '37.9374939', longitude: '-107.812285', country: 'United States', price: '110', season: 'November - April', highest_point: '3815', lowest_point: '2659' }),
      resortRow({ ...base, id: '74', resort: 'Val Thorens (Les 3 Valle?es)', latitude: '45.2979109', longitude: '6.5822693', price: '61', season: 'November - May', highest_point: '3230', lowest_point: '1110' }),
      resortRow({ ...base, id: '57', resort: "Tignes - ?Val d'Ise?re", latitude: '45.4580331', longitude: '6.918835739', price: '56', season: 'November - May', highest_point: '3456', lowest_point: '1550' }),
      resortRow({ ...base, id: '69', resort: 'La Tania-Val Thorens/?Les Menuires/?Me?ribel (Les 3 Valle?es)', latitude: '45.432169', longitude: '6.5963993', price: '61', season: 'November - May', highest_point: '3230', lowest_point: '1110' }),
      resortRow({ ...base, id: '75', resort: 'Me?ribel', latitude: '45.39', longitude: '6.56', price: '0', season: 'Unknown', highest_point: '2952', lowest_point: '1400' }),
      resortRow({ ...base, id: '76', resort: 'Nowhere', latitude: '10.0', longitude: '10.0', price: '20', season: 'December - April', highest_point: '2000', lowest_point: '1000' }),
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(raw, 'kaggle/resorts/snow.csv'),
    [
      'Month,Latitude,Longitude,Snow',
      '2022-01-01,37.875,-107.875,90.5',
      '2022-02-01,37.875,-107.875,95',
      '2022-01-01,45.375,6.625,99',
      '2022-01-01,45.375,6.875,98', // Tignes' cell
      '2022-01-01,45.1,6.6,50', // off the cell-centre grid
      '2022-02-01,45.625,6.625,120', // over 100%
    ].join('\n') + '\n',
  );
  // Calendar-year running total, out of date order, with the 1689 cm error,
  // a zero base before the season's first base, and a melt-out zero after it.
  writeFileSync(
    join(raw, 'kaggle/snowfall/Telluride - Colorado.csv'),
    '﻿Date,24 hr New Snow,Season Snowfall Total,Base Depth\r' +
      ['2-Jan-17,8 cm,8 cm,74 cm', '3-Jan-17,5 cm,13 cm,1689 cm', '5-Apr-17,2 cm,15 cm,0 cm',
       '12-Oct-16,3 cm,3 cm,0 cm', '20-Nov-16,10 cm,13 cm,40 cm'].join('\r') + '\r',
    'utf8',
  );
}

