import type { BBox } from './geo';

/**
 * Compact city data written by `npm run data:fetch` to public/data/.
 *
 * All coordinates are integers in decimeters (divide by {@link CityData.precision})
 * in world space: X east, Z south, origin at the Maiden Tower.
 */

/** Flat ring [x0, z0, x1, z1, ...], not closed (last point != first). */
export type Ring = number[];

/** Outer ring first (positive shoelace area in x/z), then holes (negative). */
export type Polygon = Ring[];

/** [osmId, heightDm, minHeightDm, kindIndex, polygon] */
export type Building = [number, number, number, number, Polygon];

/** [classIndex, widthDm, polyline] */
export type Road = [number, number, Ring];

export const AREA_KINDS = ['sea', 'water', 'green', 'plaza'] as const;
export type AreaKind = (typeof AREA_KINDS)[number];

/** [kindIndex into AREA_KINDS, polygon]; listed largest first, so later ones draw on top. */
export type Area = [number, Polygon];

export interface CityData {
  version: 2;
  /** Coordinates are integers in 1/precision meters. */
  precision: number;
  origin: { lat: number; lon: number };
  bbox: BBox;
  /** The wider box the sea, land and terrain cover. */
  context: BBox;
  generated: string;
  /** Building type values (`building=*` or `building:part=*`), indexed by Building[3]. */
  kinds: string[];
  buildings: Building[];
  /** Highway classes, indexed by Road[0]. */
  roadClasses: string[];
  roads: Road[];
  areas: Area[];
  /** Land inside the context box (everything that isn't sea), for the terrain surface and shoreline. */
  land: Polygon[];
}

export async function loadCityData(url: string): Promise<CityData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as CityData;
}
