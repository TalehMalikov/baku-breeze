/**
 * Footprints and measurements for the hand-built landmarks, written by
 * `npm run data:process` to public/data/landmarks-a.json.
 *
 * Coordinates are world meters (X east, Z south, origin at the Maiden Tower).
 * Rings are flat [x0, z0, x1, z1, ...], open (last point != first) and
 * counterclockwise in x/z (positive shoelace area), like CityData.
 */

/** A semicircular tower on the Old City wall. */
export interface WallTower {
  /** Middle of the tower's base on the wall's outer face. */
  x: number;
  z: number;
  /** Outward direction (away from the Old City). */
  nx: number;
  nz: number;
  /** Half the width where it meets the wall. */
  r: number;
  /** How far it stands out from the wall face. */
  depth: number;
}

/** A passage through a wall, at distance `s` along its line. */
export interface WallOpening {
  s: number;
  width: number;
  /** A pointed arch, the twin arches of the Double Gates, or a breach for a wide road. */
  kind: 'arch' | 'double' | 'gap';
  name?: string;
}

export interface LandmarkData {
  version: 1;
  /** OSM building ids drawn by a landmark instead of the generic building code. */
  replaces: number[];
  flameTowers: { id: number; name: string; height: number; ring: number[] }[];
  maidenTower: {
    center: [number, number];
    radius: number;
    height: number;
    /** Middle of the buttress's flat end, and the end's width. */
    buttressEnd: [number, number];
    buttressEndWidth: number;
    /** Footprint including the buttress, for collision. */
    outline: number[];
  };
  /** The Old City (Icherisheher) outline, a closed ring. */
  oldCity: number[];
  oldCityWall: {
    thickness: number;
    /** The outer face of the wall, as an open polyline. */
    line: number[];
    towers: WallTower[];
    openings: WallOpening[];
  };
  palace: {
    /** The compound wall around the palace, a closed ring. */
    enclosure: number[];
    enclosureOpenings: WallOpening[];
    buildings: { id: number; role: string; ring: number[] }[];
  };
}

export async function loadLandmarkData(url: string): Promise<LandmarkData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as LandmarkData;
}
