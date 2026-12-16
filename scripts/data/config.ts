import type { BBox } from '../../src/data/geo.ts';

export const RAW_DIR = 'data/raw';
export const OUT_DIR = 'public/data';

export const OVERPASS_URL = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';

/**
 * The sea is built from coastline ways, which only make sense over a wider area
 * than Area A: this box covers Baku Bay out to open water so the horizon is right.
 */
export const SEA_CONTEXT: BBox = { south: 40.3, west: 49.74, north: 40.41, east: 49.95 };

const bbox = (b: BBox) => `${b.south},${b.west},${b.north},${b.east}`;

/**
 * Buildings, roads, water and green areas inside a bounding box.
 * The Caspian is mapped as a huge natural=water relation (place=sea); it is
 * excluded here because the sea is built from the coastline instead.
 */
export function featuresQuery(b: BBox): string {
  const bb = bbox(b);
  return `[out:json][timeout:180];
(
  way["building"](${bb});
  relation["building"]["type"="multipolygon"](${bb});
  way["building:part"](${bb});
  relation["building:part"]["type"="multipolygon"](${bb});
  way["highway"](${bb});
  way["natural"="water"](${bb});
  relation["natural"="water"]["place"!="sea"](${bb});
  way["waterway"="riverbank"](${bb});
  way["leisure"~"^(park|garden|playground|pitch|dog_park)$"](${bb});
  relation["leisure"~"^(park|garden)$"](${bb});
  way["landuse"~"^(grass|recreation_ground|forest|village_green|cemetery|meadow)$"](${bb});
  way["natural"~"^(wood|scrub|grassland)$"](${bb});
  way["place"="square"](${bb});
  way["area:highway"](${bb});
);
out geom;`;
}

/** Coastline ways for building the sea polygon. */
export function coastlineQuery(b: BBox): string {
  return `[out:json][timeout:120];
way["natural"="coastline"](${bbox(b)});
out geom;`;
}
