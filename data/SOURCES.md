# Data sources

Raw files live in `data/raw/` and are **never committed** (see `.gitignore`).
This file is the committed record of where they came from. Licenses are as
stated on each Kaggle page; they were supplied with the task and not
re-checked against the live page.

Downloaded: 2026-12-01.

## Ski Resorts

| | |
|---|---|
| URL | https://www.kaggle.com/datasets/ulrikthygepedersen/ski-resorts |
| Author | Ulrik Thyge Pedersen |
| License | CC BY 4.0 |
| Archive | `archive.zip`, sha256 `f68debe7f016e97354bc96bb26cc1152f530f97562c98776d7479b9497c71ff6` |
| Unzipped to | `data/raw/kaggle/resorts/` |

| File | Lines | sha256 |
|---|---|---|
| `resorts.csv` | 500 | `c64ff7da1b5d02e52854a6f2f4989e57b1dc5176d34831d24c422bb262e03239` |
| `snow.csv` | 820,523 | `6c482fdb6fec6d68fa56ebd84a414c78d8fe5e910dba9d2139b638aa9bd0dfa7` |

Attribution required (CC BY 4.0): credit Ulrik Thyge Pedersen and link the URL above.

## Ski Resorts - Daily Snowfall

| | |
|---|---|
| URL | https://www.kaggle.com/datasets/mrmarjo/resort-daily-snowfall-20092017 |
| Author | Sean Marjason |
| License | **Unknown — local use only.** Do not redistribute the files or anything derived from them. |
| Archive | `archive (1).zip`, sha256 `ae89fcc9070c28da2d954c82df8ef8875166614a36d8bbf019ed8c8d4c0abed3` |
| Unzipped to | `data/raw/kaggle/snowfall/` |

| File | sha256 |
|---|---|
| `Jackson Hole - Wyoming.csv` | `89cb9875776845408fc50553e9b808bacc9f6ad250c5de49ac6052338235bd08` |
| `Snowbird - Utah.csv` | `500aa60bc29381a758e4c9cfc7bce0dbee88f44fd7108be5581167727024bf3b` |
| `Telluride - Colorado.csv` | `027e3ea4ff7f95ce9afa7a60b88d281d6c4cb16571c87de9982a9dfc7f733248` |
| `Whistler Blackcomb - BC Canada.csv` | `bf3cd610880355cc7798f03c71cb647ba82dc3b5a455492f962ba9a91e02df81` |

## Known quirks observed at download

- `resorts.csv` is **plain ASCII, not latin-1**: every accented character was
  already replaced by a literal `?` before it reached us (156 of them, e.g.
  `Me?ribel`, `Les 3 Valle?es`). The original letters cannot be recovered from
  the bytes; a repaired name needs a lookup, not a re-decode.
- `snowfall/*.csv` are UTF-8 with a byte-order mark and old Mac line endings
  (CR only). Values carry units (`8 cm`); dates look like `2-Jan-17`.
- Jackson Hole reports a base depth of `1689 cm` on `14-Feb-09`.

## AWS Terrain Tiles (Terrarium)

| | |
|---|---|
| URL | https://registry.opendata.aws/terrain-tiles/ (public bucket `s3://elevation-tiles-prod`, no key) |
| Format | Terrarium PNG, zoom 12, Web Mercator; https://github.com/tilezen/joerd/blob/master/docs/formats.md |
| License | Composite of open sources; attribution required. In the Alps the source is EU-DEM. |
| Downloaded | 2026-12-02 (UTC), by `npm run terrain:fetch trip-learn-french-and-ski`, from `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/<x>/<y>.png`. The script now downloads with curl; these 12 tiles were fetched before that change, and a curl re-download of `12/2122/1467` on 2026-12-01 (local) matched the stored sha256. |
| Stored in | `data/raw/terrain/terrarium/12/<x>/<y>.png` (gitignored); per-tile URL, sha256, size and time in `data/raw/terrain/manifest.json` |
| Card | `data/cards/aws-terrain-tiles.md` (full hashes) |

Tiles, 10 km x 10 km around each matched resort's coordinates in `dim_resort`:

| Resort | Tiles (z/x/y) |
|---|---|
| Val Thorens (Les 3 Vallees), dim_resort 74 | 12/2122/1467, 12/2122/1468, 12/2122/1469, 12/2123/1467, 12/2123/1468, 12/2123/1469 |
| Tignes - Val d'Isere, dim_resort 57 | 12/2125/1465, 12/2125/1466, 12/2126/1465, 12/2126/1466, 12/2127/1465, 12/2127/1466 |

Required attribution (from tilezen/joerd `docs/attribution.md`): Europe terrain
data produced using Copernicus data and information funded by the European
Union - EU-DEM layers; Global ETOPO1 terrain data U.S. National Oceanic and
Atmospheric Administration; United States 3DEP (formerly NED) and global
GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.

Checked on download: the terrain at Val Thorens' coordinates is 2,315 m,
against the 2,300 m village the itinerary states. Tignes' coordinates land at
2,536 m, not Val Claret's 2,100 m: `resorts.csv` geocodes the combined
Tignes - Val d'Isere area, which is why villages are drawn as contours at the
itinerary's elevation and not as points.
