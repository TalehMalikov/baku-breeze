import type { BBox } from '../../src/data/geo.ts';

export const RAW_DIR = 'data/raw';
export const OUT_DIR = 'public/data';

export const OVERPASS_URL = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';

/**
 * The wider setting around Area A: the sea (built from coastline ways) and the
 * terrain cover this box, so the bay, the hills behind the city and the horizon
 * look right. Its edges are about 9-12 km from the origin, deep in the haze.
 */
export const CONTEXT: BBox = { south: 40.28, west: 49.7, north: 40.45, east: 49.98 };

/** Elevation tiles (Terrarium PNG encoding) from the AWS Terrain Tiles open dataset. */
export const TERRAIN_TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const TERRAIN_ZOOM = 13; // about 15 m per pixel here; the underlying SRTM data is about 30 m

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

/** The Old City (Icherisheher) and its walls, for the landmark query. */
export const OLD_CITY: BBox = { south: 40.362, west: 49.829, north: 40.37, east: 49.841 };

/**
 * Features the hand-built landmarks need beyond the main query: the Old City
 * walls and gates, the outline of the Palace of the Shirvanshahs, and the Old
 * City outline (wikidata Q344569), which is drawn along the walls and their towers.
 */
export function landmarksQuery(b: BBox): string {
  const bb = bbox(b);
  return `[out:json][timeout:120];
(
  way["barrier"="city_wall"](${bb});
  relation["barrier"="city_wall"](${bb});
  nwr["historic"="city_gate"](${bb});
  nwr["historic"~"^(castle|fort|tower|archaeological_site|ruins)$"](${bb});
  nwr["name"~"Şirvanşah|Shirvanshah|Ширваншах"](${bb});
  nwr["defensive_works"](${bb});
  way["man_made"="tower"](${bb});
  wr["wikidata"="Q344569"](${bb});
);
out geom;`;
}

/**
 * Street furniture and trees: single trees and tree rows, street lamps,
 * benches and fountains, for scattering props along streets and parks.
 */
export function propsQuery(b: BBox): string {
  const bb = bbox(b);
  return `[out:json][timeout:120];
(
  node["natural"="tree"](${bb});
  way["natural"="tree_row"](${bb});
  node["highway"="street_lamp"](${bb});
  node["amenity"~"^(bench|fountain|drinking_water)$"](${bb});
  way["amenity"="fountain"](${bb});
  node["leisure"="picnic_table"](${bb});
);
out geom;`;
}
