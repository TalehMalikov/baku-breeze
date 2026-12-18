/**
 * Where the city is drawn from DriveAtBaku's map instead of OpenStreetMap: the
 * Government House district (see CREDITS.md). `npm run data:dab` cuts their
 * map to this outline and writes public/data/dab/; the app hides its own
 * buildings, roads and ground inside it and shows theirs.
 *
 * Kept free of imports so the data script can use it too. To grow the
 * district, extend the outline (any simple polygon) and rerun the script.
 */

/**
 * Their map's frame to ours. Their vertices (glTF Y-up, before the GLB's node
 * matrix, meters) map to world x/z by a rotation about +Y, a scale and a shift:
 *   [x, z] = scale * R(rotation) * [x', z'] + [tx, tz],   R = [[cos, -sin], [sin, cos]]
 * Fitted by matching their road surfaces and wall bases to OSM roads and
 * building outlines (correlation of rasters, then ICP on facades and the two
 * round pavilions on Azadliq Square). Their map is flat around the square
 * (roads at y0 above the sea); heights are laid onto our terrain at load:
 * y = terrain(x, z) + (y' - y0).
 */
export const DAB_TRANSFORM = {
  rotation: -0.76, // degrees
  scale: 1,
  tx: 644.3,
  tz: -213.2,
  /** Their road surface level near Government House (meters). */
  y0: 0.6,
} as const;

/**
 * The district: Government House, Azadliq Square, Neftchilar Avenue in front
 * of it up to the Boulevard's edge, and the blocks around. World x/z in meters
 * (X east, Z south), counterclockwise in x/z (positive shoelace area), open.
 */
export const DAB_REGION: readonly number[] = [
  1075, -1003, 1405, -1142, 1604, -975, 1604, -840, 1566, -793, 1078, -612,
];

/** Meters inside the outline over which their ground eases down to ours, so the edges meet flush. */
export const DAB_EDGE_FADE = 4;

/** Whether a point lies inside the district (even-odd rule). */
export function insideDabRegion(x: number, z: number, ring: readonly number[] = DAB_REGION): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** Distance from a point to the outline's nearest edge, meters. */
export function dabEdgeDistance(x: number, z: number, ring: readonly number[] = DAB_REGION): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j];
    const az = ring[j + 1];
    const dx = ring[i] - ax;
    const dz = ring[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}
