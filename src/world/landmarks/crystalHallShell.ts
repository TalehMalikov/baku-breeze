import { Color } from 'three';
import { CrystalBuilder, hash1, KIND, type HallPlan } from './crystalHallKit';
import type { V2, V3 } from './meshBuilder';

/**
 * Baku Crystal Hall's shell, after photos (see crystalHall.ts): a low box with
 * a flat white roof, wrapped in a crown of folded membrane.
 *
 * The crown is a ring of `MODULES` diamonds. Each diamond stands on its lower
 * point (a foot on the plaza), reaches up to a peak above the roof's edge, and
 * bulges out at its middle, where its side corners meet the neighbors'; it is
 * folded along both of its diagonals, so it reads as four facets. Above each
 * meeting corner a V of two more facets dips from peak to peak; below it the
 * membrane stops, and the arch between two feet opens on the hall's wall,
 * clad in dark red, with its glass doors. Behind each peak two facets slope
 * back down to the roof, so from across the roof the far peaks read as tents.
 *
 * Profile measured off a CC0 photo (Commons "Baku - Baku8423.jpg") against
 * the OSM outline: a module every ~17.5 m around a 560 m outline, the peaks
 * about 1.4 modules high (the OSM height, 24 m), the valleys between them at
 * four fifths of that and the corners where the diamonds meet at a third; the
 * roof's edge is about 4 m under the peaks.
 */

/** Diamonds around the hall. A multiple of 4, so the crown is symmetric about both axes. */
export const MODULES = 32;

/**
 * The crown's points: meters in from the outline (the bulge is on it) and up
 * from the plaza (for a 24 m hall; scaled with the hall's height).
 */
export const PROFILE = {
  foot: { d: 4.4, h: 0 },
  bulge: { d: 0, h: 7.8 },
  corner: { d: 2.1, h: 8.4 },
  valley: { d: 6.2, h: 19.4 },
  peak: { d: 4.6, h: 24.0 },
  /** Where the facets behind each peak meet the roof. */
  back: { d: 11.5, h: 20.4 },
};
/** The hall's wall behind the crown, and how high its red cladding goes. */
export const WALL = { d: 9.0, top: 18.3, red: 8.2 };
const ROOF_RISE = 1.1; // the roof's middle above its edge

/** Colors (sRGB in, linear out). */
export const HALL_COLORS = {
  membrane: new Color(0x76726b),
  roof: new Color(0xd8d2c4),
  roofUnit: new Color(0xe4e0d8),
  roofDuct: new Color(0xb9b6b0),
  red: new Color(0x581b1e),
  wall: new Color(0x4f4b47),
  footing: new Color(0xbdb7ac),
  glass: new Color(0x2c343a),
  steel: new Color(0xcfccc6),
};

export interface Crown {
  /** The feet, for the plaza (lamps and planters keep clear of them). */
  feet: V2[];
  /** The middles of the arches between the feet, at the wall: where the doors are. */
  arches: { at: V2; out: V2; s: number }[];
}

/** Adds the crown, the wall behind it and the roof to `mb`; y0 is the plaza's level. */
export function buildShell(mb: CrystalBuilder, plan: HallPlan, y0: number, scale: number, phone: boolean): Crown {
  const step = plan.perimeter / MODULES;
  const P = (s: number, k: { d: number; h: number }): V3 => {
    const [x, z] = plan.at(s, k.d);
    return [x, y0 + k.h * scale, z];
  };
  const up: V3 = [0, 1, 0];
  const outAt = (s: number, lift = 0): V3 => {
    const [nx, nz] = plan.normal(s);
    return [nx, lift, nz];
  };
  const C = HALL_COLORS;
  const feet: V2[] = [];
  const arches: Crown['arches'] = [];
  const pr = PROFILE;

  for (let i = 0; i < MODULES; i++) {
    // Half a module round from the north side's middle, so an arch (an entrance) is on each axis.
    const s = (i + 0.5) * step;
    const sl = s - step / 2;
    const sr = s + step / 2;
    const peak = P(s, pr.peak);
    const foot = P(s, pr.foot);
    const bulge = P(s, pr.bulge);
    const cl = P(sl, pr.corner);
    const cr = P(sr, pr.corner);
    const vr = P(sr, pr.valley);
    const back = P(s, pr.back);
    const backR = P(s + step, pr.back);
    const out = outAt(s);
    const seed = (k: number) => hash1(i * 17 + k * 3.1);
    // The diamond: four facets about its bulge. Seen from outside, s runs to the left, so cl is on
    // the right; the battens fall away from the diamond's middle on both sides, in chevrons.
    mb.tri(bulge, peak, cl, outAt(s, 0.35), KIND.membrane, C.membrane, seed(0), i, 1);
    mb.tri(bulge, peak, cr, outAt(s, 0.35), KIND.membrane, C.membrane, seed(1), i, -1);
    mb.tri(bulge, cl, foot, outAt(s, -0.5), KIND.membrane, C.membrane, seed(2), i, 1);
    mb.tri(bulge, cr, foot, outAt(s, -0.5), KIND.membrane, C.membrane, seed(3), i, -1);
    // The V between this peak and the next, folded along its middle; its battens fall into it.
    const nextPeak = P(s + step, pr.peak);
    mb.tri(vr, peak, cr, outAt(sr, 0.5), KIND.membrane, C.membrane, seed(4), i + 0.5, -1);
    mb.tri(vr, nextPeak, cr, outAt(sr, 0.5), KIND.membrane, C.membrane, seed(5), i + 0.5, 1);
    // Behind the peak, two facets down to the roof (the "tents" seen across the roof); seen from the
    // roof, vl is on the left.
    const vl = P(sl, pr.valley);
    const inward: V3 = [-out[0], 0.6, -out[2]];
    mb.tri(peak, vl, back, inward, KIND.membrane, C.membrane, seed(6), i, -1);
    mb.tri(peak, vr, back, inward, KIND.membrane, C.membrane, seed(7), i, 1);
    // The gutter from the valley up to the roof's edge.
    mb.tri(vr, back, backR, [-out[0], 1.5, -out[2]], KIND.solid, C.roof);

    // A concrete footing under each foot.
    const f = plan.at(s, pr.foot.d);
    feet.push(f);
    const n = plan.normal(s);
    if (!phone) mb.box(f[0] - n[0] * 0.25, f[1] - n[1] * 0.25, y0 - 0.3, y0 + 0.55, 1.9, 1.5, [-n[1], n[0]], C.footing);
    const doorAt = plan.at(sr, WALL.d);
    arches.push({ at: doorAt, out: plan.normal(sr), s: sr });
  }

  // The wall behind the crown: red where the arches open on it, dark above (and out of sight, mostly).
  const segs = MODULES * (phone ? 2 : 4);
  const top = y0 + WALL.top * scale;
  const red = y0 + WALL.red * scale;
  for (let k = 0; k < segs; k++) {
    const s0 = (k / segs) * plan.perimeter;
    const s1 = ((k + 1) / segs) * plan.perimeter;
    const p = plan.at(s0, WALL.d);
    const q = plan.at(s1, WALL.d);
    const out = plan.normal((s0 + s1) / 2);
    // Phones: only the red, up to the arches' tops (the rest is behind the membrane).
    mb.wall(p, q, y0 - 0.2, phone ? y0 + PROFILE.corner.h * scale : red, out, KIND.solid, C.red);
    if (!phone) mb.wall(p, q, red, top, out, KIND.solid, C.wall);
  }

  // The roof: nearly flat, rising a little to its middle, edged by the backs of the peaks.
  const backRing: V3[] = [];
  for (let i = 0; i < MODULES; i++) backRing.push(P((i + 0.5) * step, pr.back));
  // (The crown, its tents and gutters close the top between the facade and the roof, over the wall.)
  const edgeY = y0 + pr.back.h * scale;
  const [cx, cz] = plan.center;
  const mid: V3 = [cx, edgeY + ROOF_RISE, cz];
  // Two rings toward the middle so the camber is smooth.
  const inner: V3[] = backRing.map(([x, , z]) => [cx + (x - cx) * 0.55, edgeY + ROOF_RISE * 0.75, cz + (z - cz) * 0.55]);
  for (let i = 0; i < MODULES; i++) {
    const j = (i + 1) % MODULES;
    mb.quad(backRing[i], backRing[j], inner[j], inner[i], up, KIND.solid, C.roof);
    mb.tri(inner[i], inner[j], mid, up, KIND.solid, C.roof);
  }
  if (!phone) roofUnits(mb, plan, edgeY, ROOF_RISE);
  return { feet, arches };
}

/** The roof's grid of ventilators and skylight boxes, and a few big air handlers near the edge. */
function roofUnits(mb: CrystalBuilder, plan: HallPlan, edgeY: number, rise: number): void {
  const C = HALL_COLORS;
  const gridU = 8.4;
  const gridV = 7.2;
  const nu = Math.floor((plan.a - 16) / gridU);
  const nv = Math.floor((plan.b - 16) / gridV);
  const back = PROFILE.back.d;
  const roofAt = (lu: number, lv: number) => {
    // The camber, as the roof's rings build it: 0.75 of the rise at 0.55 of the way out, all of it in the middle.
    const t = Math.min(Math.max(Math.abs(lu) / (plan.a - back), Math.abs(lv) / (plan.b - back)), 1);
    return edgeY + rise * (t >= 0.55 ? (0.75 * (1 - t)) / 0.45 : 0.75 + 0.25 * (1 - t / 0.55));
  };
  for (let iu = -nu; iu <= nu; iu++) {
    for (let iv = -nv; iv <= nv; iv++) {
      const lu = iu * gridU + (iv % 2 ? gridU / 2 : 0);
      const lv = iv * gridV;
      if (!plan.insideLocal(lu, lv, 17)) continue;
      const [x, z] = plan.toWorld(lu, lv);
      const y = roofAt(lu, lv);
      const big = (iu + 2 * iv) % 7 === 0;
      if (big) mb.box(x, z, y - 0.2, y + 1.5, 3.2, 2.4, plan.u, C.roofDuct, KIND.solid, C.roofUnit);
      else mb.box(x, z, y - 0.2, y + 0.75, 2.2, 1.3, plan.u, C.roofUnit);
    }
  }
}
