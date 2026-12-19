/**
 * Where the city is drawn from DriveAtBaku's map instead of OpenStreetMap (see
 * CREDITS.md). `npm run data:dab` fits their map onto ours, cuts it to the
 * district and writes public/data/dab/; the app hides its own buildings, roads
 * and ground inside and shows theirs. Desktops get his whole circuit (the
 * outline the script works out and writes to driveAtBakuOutline.ts), phones
 * the Government House district below.
 *
 * Kept free of imports so the data script can use it too.
 */

/**
 * Their map's frame to ours. Their vertices (glTF Y-up, before the GLB's node
 * matrix, meters) map to world x/z by a rotation about +Y, a scale and a shift:
 *   [x, z] = scale * R(rotation) * [x', z'] + [tx, tz],   R = [[cos, -sin], [sin, cos]]
 * Fitted by matching their road surfaces and wall bases to OSM roads and
 * building outlines (correlation of rasters, then ICP on facades and the two
 * round pavilions on Azadliq Square). Over his whole circuit the script adds
 * a smooth correction of a few meters that moves his roads onto OSM's. Their
 * heights are measured from a smoothed copy of their own road surface (y0 on
 * the flat round the square) and laid onto our terrain at load:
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
 * The Government House district (phones, and part of the desktop district):
 * Government House, Azadliq Square, Neftchilar Avenue in front of it up to the
 * Boulevard's edge, and the blocks around. World x/z in meters (X east, Z
 * south), counterclockwise in x/z (positive shoelace area), open.
 */
export const DAB_REGION: readonly number[] = [
  1075, -1003, 1405, -1142, 1604, -975, 1604, -840, 1566, -795.2, 1078, -588.2,
];

/** Meters inside the outline over which their ground eases down to ours, so the edges meet flush. */
export const DAB_EDGE_FADE = 4;
