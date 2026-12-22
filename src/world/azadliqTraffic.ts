import type { CityData, Road } from '../data/cityData';
import { AZADLIQ, azadliqFrame, azadliqWorld } from './azadliqLayout';
import { DAB_ON } from './driveAtBaku';

/**
 * The roads our traffic drives along Neftchilar Avenue in front of Government
 * House (the drawn roads, the walkers and the paint keep OSM's). OSM maps four
 * lanes there; the square's paint and the photos show nine, curb to square:
 *
 * - Neftchilar Avenue from the west comes in on the five lanes nearest the
 *   Boulevard (DriveAtBaku's carriageway is that wide all the way from the Old
 *   City), Azadliq Avenue on the four nearest the square: it comes down the
 *   square's west mouth and turns in a wide arc into them.
 * - Both run on side by side into the nine lanes along the square, which
 *   narrow again to OSM's four past it (the cars move over in time, zipping
 *   in at the end: traffic.ts handles the lane drop).
 *
 * The lanes are placed with each road's `shift` (meters right of its line),
 * so the roads still meet at OSM's junction points.
 */

/** Meters per lane across the avenue (nine across 32 m). */
const LANE = (AZADLIQ.avenueEdge - AZADLIQ.curb) / AZADLIQ.lanes;
/** Where Azadliq Avenue's lanes join the avenue's, along. */
const JOIN = 20;
/** The radius of the arc Azadliq Avenue's lanes turn into the avenue on, at the middle of its four lanes. */
const ARC = 13;
/** How far across the middle of Azadliq Avenue's lanes comes down to the mouth. */
const MOUTH = -3;

export function azadliqTraffic(data: CityData): CityData {
  if (!DAB_ON) return data;
  const p = data.precision;
  const s = 1 / p;
  const frameOf = (line: number[], i: number) => azadliqFrame(line[i * 2] * s, line[i * 2 + 1] * s);
  const count = (line: number[]) => line.length / 2;
  // The avenue in front of the square: one-way east along the frame's middle, from Azadliq Avenue's junction.
  const along = (road: Road, a0: number, a1: number) => {
    const line = road[2];
    for (let i = 0; i < count(line); i++) {
      const [a, c] = frameOf(line, i);
      if (Math.abs(c) > 1.5 || a < a0 || a > a1) return false;
    }
    return road[3] === 1;
  };
  const avenue = data.roads.findIndex((r) => along(r, -1, 340) && Math.abs(frameOf(r[2], 0)[0]) < 1);
  if (avenue < 0) return data;
  const line85 = data.roads[avenue][2];
  const nx = line85[0];
  const nz = line85[1];
  const endsAt = (r: Road) => r[3] === 1 && r[2][r[2].length - 2] === nx && r[2][r[2].length - 1] === nz;
  const west = data.roads.findIndex((r) => endsAt(r) && along(r, -300, 1));
  const north = data.roads.findIndex((r) => endsAt(r) && frameOf(r[2], 0)[1] > 100);
  if (west < 0 || north < 0) return data;

  const roads = data.roads.slice();
  const meanC = (line: number[]) => {
    let t = 0;
    for (let i = 0; i < count(line); i++) t += frameOf(line, i)[1];
    return t / count(line);
  };
  /** A road heading east along the avenue with its lanes from `c0` to `c1` across. */
  const band = (road: Road, line: number[], c0: number, c1: number): Road => {
    const width = c1 - c0;
    // The lanes lie right of the line, toward the Boulevard (-c).
    const shift = meanC(line) - (c0 + c1) / 2;
    return [road[0], Math.round(width * p), line, 1, Math.round(shift * p)];
  };
  const southBand = [AZADLIQ.curb, AZADLIQ.curb + 5 * LANE] as const;
  const northBand = [AZADLIQ.curb + 5 * LANE, AZADLIQ.avenueEdge] as const;

  // Neftchilar from the west: on the five lanes nearest the Boulevard.
  roads[west] = band(roads[west], roads[west][2], southBand[0], southBand[1]);

  // The avenue: split where Azadliq Avenue's lanes join it.
  const [ax, az] = [line85[2] - nx, line85[3] - nz];
  const segLen = frameOf(line85, 1)[0] - frameOf(line85, 0)[0];
  const t = JOIN / segLen;
  const jx = Math.round(nx + ax * t);
  const jz = Math.round(nz + az * t);
  roads[avenue] = band(data.roads[avenue], [nx, nz, jx, jz], southBand[0], southBand[1]);
  const rest = [jx, jz, ...line85.slice(2)];
  roads.push(band(data.roads[avenue], rest, AZADLIQ.curb, AZADLIQ.avenueEdge));

  // Azadliq Avenue: OSM's down to where its carriageway widens toward the square, then our own
  // line down the mouth and round into the avenue, with its lanes on the arc's inside.
  const old = data.roads[north];
  const line38 = old[2];
  let split = -1;
  for (let i = 1; i < count(line38) - 1; i++) if (frameOf(line38, i)[1] >= 90) split = i;
  if (split < 0) return data;
  roads[north] = [old[0], old[1], line38.slice(0, split * 2 + 2), old[3], old[4]];
  const [sa, sc] = frameOf(line38, split);
  const [pa, pc] = frameOf(line38, split - 1);
  const dl = Math.hypot(sa - pa, sc - pc) || 1;
  const da = (sa - pa) / dl;
  const dc = (sc - pc) / dl;
  const [, jc] = azadliqFrame(jx * s, jz * s);
  const lanes = northBand[1] - northBand[0];
  const offset = (northBand[0] + northBand[1]) / 2 - jc; // the lanes' middle, left of the line
  const radius = ARC + offset; // the line's radius, round the arc's outside
  const startA = MOUTH - offset;
  const arcC = jc + radius;
  const pts: number[] = [];
  const push = (a: number, c: number) => {
    const [x, z] = azadliqWorld(a, c);
    const ix = Math.round(x * p);
    const iz = Math.round(z * p);
    const n = pts.length;
    if (n && Math.abs(pts[n - 2] - ix) + Math.abs(pts[n - 1] - iz) < 5) return;
    pts.push(ix, iz);
  };
  pts.push(line38[split * 2], line38[split * 2 + 1]);
  // Down the avenue to the mouth: a curve that sets off as OSM's line runs and arrives heading straight for the avenue.
  const b0 = [sa, sc];
  const b1 = [sa + da * 30, sc + dc * 30];
  const b2 = [startA, arcC + 25];
  const b3 = [startA, arcC];
  // (In steps of a few meters: finer ones, rounded to the data's decimeters, would make the lanes
  // far out from the line waver.)
  for (let k = 1; k <= 14; k++) {
    const u = k / 14;
    const v = 1 - u;
    const w = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
    push(w[0] * b0[0] + w[1] * b1[0] + w[2] * b2[0] + w[3] * b3[0], w[0] * b0[1] + w[1] * b1[1] + w[2] * b2[1] + w[3] * b3[1]);
  }
  // Round into the avenue.
  const centerA = startA + radius;
  for (let k = 1; k <= 9; k++) {
    const th = (k / 9) * (Math.PI / 2);
    push(centerA - radius * Math.cos(th), arcC - radius * Math.sin(th));
  }
  pts.push(jx, jz);
  roads.push([old[0], Math.round(lanes * p), pts, 1, Math.round(-offset * p)]);
  return { ...data, roads };
}
