/**
 * Azadliq Square and Neftchilar Avenue in front of Government House: drawn by
 * us (azadliqSquare.ts), not from DriveAtBaku's map. The district script cuts
 * this outline out of the district, so the file imports nothing.
 *
 * The square's frame: `along` runs east-north-east down the avenue from the
 * OSM junction where Azadliq Avenue joins it (0) to the one at the square's
 * east corner (334); `across` runs toward Government House from OSM's middle
 * of the avenue. Both in meters.
 */
const ORIGIN_X = 1207;
const ORIGIN_Z = -666;
const UX = 0.921297;
const UZ = -0.388859;

/** World x/z of a point given along and across. */
export function azadliqWorld(along: number, across: number): [number, number] {
  return [ORIGIN_X + along * UX + across * UZ, ORIGIN_Z + along * UZ - across * UX];
}

/** Along and across of a world point. */
export function azadliqFrame(x: number, z: number): [number, number] {
  const dx = x - ORIGIN_X;
  const dz = z - ORIGIN_Z;
  return [dx * UX + dz * UZ, dx * UZ - dz * UX];
}

/** The square's frame turned to world directions: the avenue's heading (radians, 0 = -Z, turning toward -X). */
export const AZADLIQ_HEADING = Math.atan2(-UX, -UZ);

/**
 * Where things are, in the square's frame. The widths follow DriveAtBaku's
 * survey of the place, which matches the photos: 32 m of avenue from the
 * Boulevard's curb to the square, then about 55 m of square to the granite
 * forecourt of Government House.
 */
export const AZADLIQ = {
  /** The avenue: the Boulevard's curb, the line where the square begins, its lanes. */
  curb: -17,
  avenueEdge: 15,
  lanes: 9,
  /** Azadliq Avenue comes in from the north at the square's west end, up to here along it. */
  mouthEnd: 12,
  /** The square's edge before the forecourt and the lawns beside it. */
  squareEdge: 69.5,
  /** The granite forecourt before Government House (along, then across). */
  forecourt: { a0: 112, a1: 238, c0: 69.5, c1: 97 },
  /** Government House's middle, along: the forecourt's pattern centers on it. */
  middle: 171,
} as const;

/**
 * Our ground, along and across (meters), going round counterclockwise in that
 * frame (clockwise in world x/z, as a hole in the district). It runs from the
 * Boulevard's curb to the square's far side, where DriveAtBaku's ground climbs
 * to the parking ramps at either end, and on up to Government House's steps in
 * the middle; west, it follows the bollards along Azadliq Avenue's curb.
 */
const OUTLINE_AC: readonly number[] = [
  -17, -17,
  334, -17,
  334, 52,
  262, 52,
  262, AZADLIQ.squareEdge,
  AZADLIQ.forecourt.a1, AZADLIQ.squareEdge,
  AZADLIQ.forecourt.a1, AZADLIQ.forecourt.c1,
  AZADLIQ.forecourt.a0, AZADLIQ.forecourt.c1,
  AZADLIQ.forecourt.a0, AZADLIQ.squareEdge,
  95, AZADLIQ.squareEdge,
  95, 52,
  -11, 52,
  -16.9, 15,
];

/** Whether a world point lies on our ground. */
export function insideAzadliq(x: number, z: number): boolean {
  const [a, c] = azadliqFrame(x, z);
  const r = OUTLINE_AC;
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > c !== r[j + 1] > c && a < ((r[j] - r[i]) * (c - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
  }
  return inside;
}

/** Whether a world point lies on the avenue's carriageway, curb to square, in front of the square. */
export function onAzadliqAvenue(x: number, z: number): boolean {
  const [a, c] = azadliqFrame(x, z);
  return c > AZADLIQ.curb && c < AZADLIQ.avenueEdge && a > OUTLINE_AC[0] && a < OUTLINE_AC[2];
}

/** The outline in world x/z (meters, open ring), on the decimeter so the district's outline file keeps it exactly. */
export const AZADLIQ_OUTLINE: readonly number[] = (() => {
  const out: number[] = [];
  for (let k = 0; k < OUTLINE_AC.length; k += 2) {
    const [x, z] = azadliqWorld(OUTLINE_AC[k], OUTLINE_AC[k + 1]);
    out.push(Math.round(x * 10) / 10, Math.round(z * 10) / 10);
  }
  return out;
})();
