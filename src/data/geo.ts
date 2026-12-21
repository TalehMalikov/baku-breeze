/**
 * Geographic helpers.
 *
 * World space is in meters, Y up, origin at the Maiden Tower. +X is east and
 * -Z is north. At city scale a local tangent-plane (equirectangular) projection
 * around the origin is accurate to well under a meter.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** World origin: the Maiden Tower. */
export const ORIGIN: LatLon = { lat: 40.3661, lon: 49.8372 };

/** Area A, the first build area (see docs/CONTEXT.md). */
export const AREA_A: BBox = { south: 40.354, west: 49.82, north: 40.375, east: 49.848 };

/** Bayil, south of Area A along the bay: State Flag Square and Baku Crystal Hall. */
export const AREA_BAYIL: BBox = { south: 40.338, west: 49.832, north: 40.354, east: 49.857 };

/** The eastern seafront past Area A: the Crescent Development and Port Baku. */
export const AREA_EAST: BBox = { south: 40.366, west: 49.848, north: 40.381, east: 49.869 };

/**
 * A strip east of {@link AREA_EAST} for Victory Park (Zəfər Parkı) and its avenues: the park
 * reaches 49.8720 east, and the box runs about 190 m past it, from the shore to 200 m north.
 */
export const AREA_VICTORY: BBox = { south: 40.372, west: 49.869, north: 40.379, east: 49.8742 };

/** Every box the city is built in. */
export const CITY_AREAS: readonly BBox[] = [AREA_A, AREA_BAYIL, AREA_EAST, AREA_VICTORY];

/** The smallest box around all of {@link CITY_AREAS}. */
export const CITY_BOUNDS: BBox = {
  south: Math.min(...CITY_AREAS.map((b) => b.south)),
  west: Math.min(...CITY_AREAS.map((b) => b.west)),
  north: Math.max(...CITY_AREAS.map((b) => b.north)),
  east: Math.max(...CITY_AREAS.map((b) => b.east)),
};

const DEG = Math.PI / 180;
const phi = ORIGIN.lat * DEG;

// Length of one degree on the WGS84 ellipsoid at the origin's latitude.
const M_PER_DEG_LAT = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
const M_PER_DEG_LON = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);

/** Projects lat/lon to world X (east) and Z (south) in meters. */
export function project(lat: number, lon: number): { x: number; z: number } {
  return {
    x: (lon - ORIGIN.lon) * M_PER_DEG_LON,
    z: -(lat - ORIGIN.lat) * M_PER_DEG_LAT,
  };
}

/** Inverse of {@link project}. */
export function unproject(x: number, z: number): LatLon {
  return {
    lat: ORIGIN.lat - z / M_PER_DEG_LAT,
    lon: ORIGIN.lon + x / M_PER_DEG_LON,
  };
}

/** World-space rectangle covered by a bounding box. */
export function bboxToWorld(b: BBox): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const sw = project(b.south, b.west);
  const ne = project(b.north, b.east);
  return { minX: sw.x, maxX: ne.x, minZ: ne.z, maxZ: sw.z };
}
