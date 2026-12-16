# Credits

Every outside asset used in Baku Breeze, with its source and license.

## Map data

- **OpenStreetMap**: buildings, roads, water, coastline, and parks in `public/data/area-a.json`, and the landmark footprints (Flame Towers, Maiden Tower, the İçərişəhər outline that traces the Old City walls, the Double Gates, and the Palace of the Shirvanshahs buildings and compound wall) in `public/data/landmarks-a.json`, and the mapped trees, tree rows, benches and fountains in `public/data/props-a.json` (which also holds trees, lamps and benches placed by rule along the OSM streets, paths and parks).
  - Source: https://www.openstreetmap.org, downloaded through the Overpass API (https://overpass-api.de) by `npm run data:fetch`.
  - License: Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/. The processed file in `public/data/` is a derived database and is also available under the ODbL.
  - Attribution: "© OpenStreetMap contributors", shown in the app at all times. See https://www.openstreetmap.org/copyright.

## Terrain

- **Terrain Tiles** (Mapzen / Tilezen joerd), elevation tiles in Terrarium PNG encoding, processed into `public/data/terrain-a.bin` by `npm run data:fetch`.
  - Source: https://registry.opendata.aws/terrain-tiles/ (tiles at `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`). Terms: https://github.com/tilezen/joerd/blob/master/docs/attribution.md, which asks users to credit each underlying source.
  - Underlying data around Baku: SRTM (and, at coarser levels, GMTED2010), U.S. government works in the public domain. USGS asks for credit: "SRTM data courtesy of the U.S. Geological Survey". Shown in the app as "terrain: SRTM, courtesy of the U.S. Geological Survey".
  - Also credited as a courtesy: Terrain Tiles was accessed in December 2026 from https://registry.opendata.aws/terrain-tiles.

## Landmarks

The four M4 landmarks are modeled in code (`src/world/landmarks/`). No outside models, textures, or photos are used. The stone masonry textures and the Flame Towers LED show are generated procedurally at startup.

Shapes come from the OpenStreetMap footprints above. Heights, proportions, and details come from published facts in these Wikipedia articles (text under CC BY-SA 4.0; only facts were used, nothing was copied):

- Maiden Tower: https://en.wikipedia.org/wiki/Maiden_Tower_(Baku) (29.5 m tall, 16.5 m across, the eastern buttress, the south-east entrance, banded limestone, and the rows of 30 and 31 protruding stones).
- Flame Towers: https://en.wikipedia.org/wiki/Flame_Towers (heights, and the LED show of flames, the flag colors, and water filling).
- Palace of the Shirvanshahs: https://en.wikipedia.org/wiki/Palace_of_the_Shirvanshahs (the palace's lancet portal and octagonal domed hall, the Divankhana rotunda with its faceted dome and arcade, the mausoleums, the mosque and minaret, Murad's Gate, and the bathhouse domes with lanterns).
- Old City walls and gates: https://en.wikipedia.org/wiki/Old_City_(Baku), https://en.wikipedia.org/wiki/Baku_Fortress_Wall, https://en.wikipedia.org/wiki/Paired_Fortress_Gates.
- The flag colors are the official values published for the flag of Azerbaijan: https://en.wikipedia.org/wiki/Flag_of_Azerbaijan.

## City detail (M5)

The facade styles, roof and ground patterns, trees, street lamps, benches, fountains, rooftop clutter, sea waves and the Boulevard railing are all generated in code (`src/world/facades/`, `src/world/groundDetail.ts`, `src/world/trees.ts`, `src/world/streetFurniture.ts`, `src/world/rooftops.ts`, `src/world/sea.ts`, `src/world/embankment.ts`). Facade textures are painted at startup with Canvas 2D. No outside models, textures, or photos are used.

## Software

- **three.js**: MIT License, https://github.com/mrdoob/three.js (npm dependency, not bundled as an asset). Includes the addons used here: the Preetham `Sky`, `EffectComposer`, `UnrealBloomPass`, `FXAAPass` and `OutputPass`.
- The stars are random (not a star catalog), and the sun and moon positions come from the public low-precision formulas in the Astronomical Almanac, written from scratch in `src/render/solar.ts`.
