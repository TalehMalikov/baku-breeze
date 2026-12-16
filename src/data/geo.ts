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

/** Area A, the first build area (see README). */
export const AREA_A: BBox = { south: 40.354, west: 49.82, north: 40.375, east: 49.848 };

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
