# Credits

Every outside asset used in Baku Breeze, with its source and license.

## Map data

- **OpenStreetMap**: buildings, roads, water, coastline, and parks in `public/data/area-a.json`.
  - Source: https://www.openstreetmap.org, downloaded through the Overpass API (https://overpass-api.de) by `npm run data:fetch`.
  - License: Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/. The processed file in `public/data/` is a derived database and is also available under the ODbL.
  - Attribution: "© OpenStreetMap contributors", shown in the app at all times. See https://www.openstreetmap.org/copyright.

## Terrain

- **Terrain Tiles** (Mapzen / Tilezen joerd), elevation tiles in Terrarium PNG encoding, processed into `public/data/terrain-a.bin` by `npm run data:fetch`.
  - Source: https://registry.opendata.aws/terrain-tiles/ (tiles at `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`). Terms: https://github.com/tilezen/joerd/blob/master/docs/attribution.md, which asks users to credit each underlying source.
  - Underlying data around Baku: SRTM (and, at coarser levels, GMTED2010), U.S. government works in the public domain. USGS asks for credit: "SRTM data courtesy of the U.S. Geological Survey". Shown in the app as "terrain: SRTM, courtesy of the U.S. Geological Survey".
  - Also credited as a courtesy: Terrain Tiles was accessed in December 2026 from https://registry.opendata.aws/terrain-tiles.

## Software

- **three.js**: MIT License, https://github.com/mrdoob/three.js (npm dependency, not bundled as an asset). Includes the addons used here: the Preetham `Sky`, `EffectComposer`, `UnrealBloomPass`, `FXAAPass` and `OutputPass`.
- The stars are random (not a star catalog), and the sun and moon positions come from the public low-precision formulas in the Astronomical Almanac, written from scratch in `src/render/solar.ts`.
