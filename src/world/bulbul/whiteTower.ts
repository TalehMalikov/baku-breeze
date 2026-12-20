import { fbox, wallFace, wallPolygon, Wall, type Opening } from '../landmarks/academyKit';
import type { V2, V3 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildPart, frontBase } from './building';
import { storeyLevels, type FrontSpec } from './facade';
import { glassPane, PROFILE, railing, trimTag, windowId, type Builders } from './kit';
import { BK, FRAME, IRON, PAL, signIndex } from './material';
import { storeys, win } from './styles';

/**
 * The white tower on the corner of Bülbül Avenue and Üzeyir Hacıbəyli Street,
 * facing Sahil Garden (OSM way 286020271; photo: Commons "Sahil bağından
 * Üzeyir Hacıbəyov və Bülbül küçələrinin kəsişməsi", 2018): white stone in
 * large panels, a round corner of dark glass on the junction, windows in thin
 * white frames with graphite glazing, oculi ringed in dark marble, slots of
 * dark glass, a giant glazed arch ringed in red-brown marble through its top
 * storeys on both fronts, light balconies, shops under it.
 */

export const WHITE_TOWER_ID = 286020271;

const CORNER: V2 = [608.4, -685.1];
const RING_START: V2[] = [
  [526.8, -664.9],
  [535.0, -667.7],
  [540.8, -670.6],
  [553.4, -675.9],
  [585.1, -691.0],
  [578.2, -712.8],
  [595.2, -718.4],
];
const RING_END: V2 = [532.3, -650.0];
const R = 5;
const STEPS = 6;

/** Points of a round corner of radius r at p, between the runs from a and on to c. */
function roundCorner(a: V2, p: V2, c: V2, r: number, steps: number): V2[] {
  const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]);
  const l2 = Math.hypot(c[0] - p[0], c[1] - p[1]);
  const d1: V2 = [(p[0] - a[0]) / l1, (p[1] - a[1]) / l1];
  const d2: V2 = [(c[0] - p[0]) / l2, (c[1] - p[1]) / l2];
  const phi = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
  const t = r * Math.tan(phi / 2);
  const t1: V2 = [p[0] - d1[0] * t, p[1] - d1[1] * t];
  // The inside is on the left walking round (the walls face right).
  const center: V2 = [t1[0] - d1[1] * r, t1[1] + d1[0] * r];
  const a0 = Math.atan2(t1[1] - center[1], t1[0] - center[0]);
  const t2: V2 = [p[0] + d2[0] * t, p[1] + d2[1] * t];
  let a1 = Math.atan2(t2[1] - center[1], t2[0] - center[0]);
  while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
  while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
  const out: V2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    out.push([center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r]);
  }
  return out;
}

const ARC = roundCorner(RING_START[RING_START.length - 1], CORNER, RING_END, R, STEPS);
export const WHITE_TOWER: V2[] = [...RING_START, ...ARC, RING_END];
/** Its street fronts, round the corner. */
export const WHITE_TOWER_FRONTS: V2[][] = [[RING_START[RING_START.length - 1], ...ARC, RING_END]];
const A = RING_START.length - 1; // the Bülbül front's first point
const ARC0 = RING_START.length; // the arc's first point
const ARC1 = ARC0 + STEPS; // its last

const GROUND = 5.5;
const TOP_STOREYS = 4;

export function buildWhiteTower(b: Builders, terrain: Terrain): void {
  const T = PAL.trimWhite;
  const glass = { frame: FRAME.graphite, surround: 0.12, depth: 0.18 };
  // The giant arch takes the middle three bays of the top four storeys.
  const archBays = (bays: number): [number, number] => {
    const mid = Math.floor(bays / 2);
    return [mid - 1, mid + 1];
  };
  const spec = (wallLen: number, cornerAtEnd: boolean): FrontSpec => ({
    pal: PAL.white,
    course: 0.9,
    ground: { h: GROUND, kind: 'shops', signs: [signIndex('KAFE'), signIndex('MOBİL'), signIndex('BANK'), signIndex('ELEKTRONİKA'), signIndex('PARFÜM')], rustic: true, pilasters: true },
    storeys: storeys(10, 3.3, (k) => ({
      h: k === 0 ? 3.6 : k === 9 ? 3.4 : 3.3,
      win: k >= 6 ? win('none', T, 1.5, 2.0, 0.6, { ...glass, arch: true }) : win('none', T, 1.6, 2.2, 0.55, glass),
      belt: k === 0 || k === 6 ? PROFILE.band : undefined,
      balcony: (bay, bays) => (k % 2 === 1 && k < 9 && (bay === 2 || bay === bays - 3) ? 'full' : k === 0 && bay % 2 === 0 ? 'french' : null),
    })),
    bay: 3.3,
    pier: 1.0,
    cornice: PROFILE.cornice,
    parapet: 'solid',
    parapetH: 0.9,
    railing: IRON.plain,
    // A slot of dark glass by the round corner, and two more down the long front.
    bayKind: (bay, bays) => ((cornerAtEnd ? bay === bays - 1 : bay === 0) || (wallLen > 60 && (bay === 7 || bay === bays - 8)) ? 'strip' : 'win'),
    cell: (bay, bays, storey) => {
      const [a0, a1] = archBays(bays);
      if (storey >= 10 - TOP_STOREYS && bay >= a0 && bay <= a1) return 'skip';
      if ((storey === 2 || storey === 5) && (bay === a0 - 2 || bay === a1 + 2)) return 'oculus';
      return null;
    },
  });
  const base = frontBase(terrain, [WHITE_TOWER[A], CORNER, RING_END]);
  b.stone.ground = base;
  const bulbulLen = Math.hypot(ARC[0][0] - WHITE_TOWER[A][0], ARC[0][1] - WHITE_TOWER[A][1]);
  const uhLen = Math.hypot(RING_END[0] - ARC[STEPS][0], RING_END[1] - ARC[STEPS][1]);
  const sb = spec(bulbulLen, true);
  const su = spec(uhLen, false);
  buildPart(b, {
    ring: WHITE_TOWER,
    base,
    fronts: [
      { from: A, to: ARC0, spec: sb },
      { from: ARC1, to: ARC1 + 1, spec: su },
    ],
    custom: Array.from({ length: STEPS }, (_, i) => ARC0 + i),
    back: { pal: PAL.white, storey: 3.3, bay: 3.3 },
  });
  const { floors, top } = storeyLevels(sb, base);
  glassCorner(b, floors, top, base);
  // The giant arches.
  for (const [w, s] of [
    [new Wall(WHITE_TOWER[A], ARC[0]), sb],
    [new Wall(ARC[STEPS], RING_END), su],
  ] as const) {
    const usable = w.len - 2 * s.pier;
    const n = Math.max(1, Math.round(usable / s.bay));
    const bw = usable / n;
    const mid = Math.floor(n / 2);
    const u0 = s.pier + (mid - 1) * bw + 0.35;
    const u1 = s.pier + (mid + 2) * bw - 0.35;
    giantArch(b, w, u0, u1, floors[floors.length - TOP_STOREYS] + 0.3, top - 0.35, floors.slice(floors.length - TOP_STOREYS));
  }
}

/** The round corner: dark glass storey by storey between graphite spandrels and white slab edges. */
function glassCorner(b: Builders, floors: number[], top: number, base: number): void {
  const mb = b.stone;
  for (let i = 0; i < STEPS; i++) {
    const w = new Wall(ARC[i], ARC[i + 1]);
    const holes: Opening[] = [];
    // Shop glass through the ground floor.
    const g: Opening = { u0: 0, u1: w.len, y0: base + 0.15, y1: floors[1] - 0.6 };
    glassPane(mb, w, g, 0.05, FRAME.bronze, true);
    holes.push(g);
    for (let k = 1; k < floors.length; k++) {
      const y0 = floors[k];
      const y1 = k + 1 < floors.length ? floors[k + 1] : top;
      const op: Opening = { u0: 0, u1: w.len, y0: y0 + 0.75, y1: y1 - 0.15 };
      glassPane(mb, w, op, 0.05, FRAME.graphite);
      holes.push(op);
      // The slab's edge: a white band standing out a little.
      fbox(mb, w, -0.02, w.len + 0.02, y0 - 0.12, y0 + 0.12, 0, 0.12, trimTag(PAL.trimWhite));
    }
    wallFace(mb, w, 0, w.len, base - 1.5, top + 0.6, holes, [BK.metal, PAL.graphite, 0, 0]);
    // A rail across each storey's glass.
    for (let k = 1; k < floors.length; k++) {
      const y = floors[k] + 0.75;
      const p = (u: number): V3 => w.p3(u, y, 0.08);
      railing(b.iron, p(0), p(w.len), 0.35, IRON.plain, w.len);
    }
  }
}

/** A glazed arch from u0 to u1, y0 up to its crown at y1, ringed in red-brown marble, a balcony across each storey. */
function giantArch(b: Builders, w: Wall, u0: number, u1: number, y0: number, y1: number, floors: number[]): void {
  const mb = b.stone;
  const r = (u1 - u0) / 2;
  const ys = y1 - r;
  const uc = (u0 + u1) / 2;
  const o = 0.06;
  // The glass in panes, storey by storey and four across, the fanlight over them.
  const cols = 4;
  for (let k = 0; k < floors.length; k++) {
    const fy0 = Math.max(y0, floors[k]);
    const fy1 = Math.min(ys, k + 1 < floors.length ? floors[k + 1] : ys);
    if (fy1 - fy0 < 0.5) continue;
    for (let c = 0; c < cols; c++) {
      const a = u0 + ((u1 - u0) * c) / cols;
      const e = u0 + ((u1 - u0) * (c + 1)) / cols;
      glassPane(mb, w, { u0: a + 0.04, u1: e - 0.04, y0: fy0 + 0.05, y1: fy1 - 0.05 }, -o, FRAME.graphite);
    }
    // Light balconies across the arch at each floor.
    fbox(mb, w, u0, u1, fy0 - 0.15, fy0 + 0.05, o, 0.9, trimTag(PAL.trimWhite));
    const p = (u: number, oo: number): V3 => w.p3(u, fy0 + 0.05, oo);
    railing(b.iron, p(u0 + 0.05, 0.85), p(u1 - 0.05, 0.85), 1.0, IRON.plain, 1.3);
  }
  // The fanlight.
  const fan: V2[] = [[u0, ys], [u1, ys]];
  for (let i = 1; i < 16; i++) {
    const t = (i / 16) * Math.PI;
    fan.push([uc + Math.cos(t) * r, ys + Math.sin(t) * r]);
  }
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  wallPolygon(mb, w, fan, [BK.glass, windowId() * 4 + FRAME.graphite, u1 - u0, r], o, (u, y) => [u - u0, y - ys]);
  mb.floodlit = floodlit;
  // The marble ring round it and down its sides.
  mb.tag = [BK.marble, PAL.marbleRed, 0, 0];
  const band = 0.75;
  const steps = 16;
  const q = (a: number, rr: number, oo: number): V3 => w.p3(uc + Math.cos(a) * rr, ys + Math.sin(a) * rr, oo);
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI;
    const a1 = ((i + 1) / steps) * Math.PI;
    mb.face([q(a0, r, 0.16), q(a0, r + band, 0.16), q(a1, r + band, 0.16), q(a1, r, 0.16)], w.n3, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const am = (a0 + a1) / 2;
    mb.face([q(a0, r + band, 0), q(a1, r + band, 0), q(a1, r + band, 0.16), q(a0, r + band, 0.16)], [w.dir[0] * Math.cos(am), Math.sin(am), w.dir[1] * Math.cos(am)], [[0, 0], [1, 0], [1, 0.16], [0, 0.16]]);
    mb.face([q(a0, r, 0), q(a1, r, 0), q(a1, r, 0.16), q(a0, r, 0.16)], [-w.dir[0] * Math.cos(am), -Math.sin(am), -w.dir[1] * Math.cos(am)], [[0, 0], [1, 0], [1, 0.16], [0, 0.16]]);
  }
  fbox(mb, w, u0 - band, u0, y0 - 0.3, ys, 0, 0.16, [BK.marble, PAL.marbleRed, 0, 0]);
  fbox(mb, w, u1, u1 + band, y0 - 0.3, ys, 0, 0.16, [BK.marble, PAL.marbleRed, 0, 0]);
  // A white keystone at the crown.
  fbox(mb, w, uc - 0.45, uc + 0.45, y1 - 0.1, y1 + band + 0.2, 0, 0.3, trimTag(PAL.trimWhite));
}
