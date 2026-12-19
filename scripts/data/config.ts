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

/** Repeats each filter line (written with BB where the box goes) for every box; Overpass merges the results. */
const each = (boxes: readonly BBox[], lines: string[]) => boxes.flatMap((b) => lines.map((l) => l.replace('BB', bbox(b)))).join('\n');

/**
 * Buildings, roads, water and green areas inside the city's boxes.
 * The Caspian is mapped as a huge natural=water relation (place=sea); it is
 * excluded here because the sea is built from the coastline instead.
 */
export function featuresQuery(boxes: readonly BBox[]): string {
  return `[out:json][timeout:240];
(
${each(boxes, [
    'way["building"](BB);',
    'relation["building"]["type"="multipolygon"](BB);',
    'way["building:part"](BB);',
    'relation["building:part"]["type"="multipolygon"](BB);',
    'way["highway"](BB);',
    'way["natural"="water"](BB);',
    'relation["natural"="water"]["place"!="sea"](BB);',
    'way["waterway"="riverbank"](BB);',
    'way["leisure"~"^(park|garden|playground|pitch|dog_park)$"](BB);',
    'relation["leisure"~"^(park|garden)$"](BB);',
    'way["landuse"~"^(grass|recreation_ground|forest|village_green|cemetery|meadow)$"](BB);',
    'way["natural"~"^(wood|scrub|grassland)$"](BB);',
    'way["place"="square"](BB);',
    'way["area:highway"](BB);',
  ])}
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
 * walls and gates, the outline of the Palace of the Shirvanshahs, the Old
 * City outline (wikidata Q344569), which is drawn along the walls and their
 * towers, and the State Flag Square flagpole.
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
  node(2632141262); // the State Flag Square flagpole
);
out geom;`;
}

/**
 * The junctions' details (scripts/data/junctions.ts): traffic signals, crossings and their
 * markings, as nodes on the roads.
 */
export function junctionsQuery(boxes: readonly BBox[]): string {
  return `[out:json][timeout:120];
(
${each(boxes, ['node["highway"~"^(traffic_signals|crossing|stop|give_way)$"](BB);', 'node["crossing"](BB);', 'node["traffic_sign"](BB);'])}
);
out;`;
}

/**
 * Street furniture and trees: single trees and tree rows, street lamps,
 * benches and fountains, for scattering props along streets and parks.
 */
export function propsQuery(boxes: readonly BBox[]): string {
  return `[out:json][timeout:120];
(
${each(boxes, [
    'node["natural"="tree"](BB);',
    'way["natural"="tree_row"](BB);',
    'node["highway"="street_lamp"](BB);',
    'node["amenity"~"^(bench|fountain|drinking_water)$"](BB);',
    'way["amenity"="fountain"](BB);',
    'node["leisure"="picnic_table"](BB);',
  ])}
);
out geom;`;
}
