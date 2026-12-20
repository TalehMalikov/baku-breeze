import { fbox, wallPolygon } from '../landmarks/academyKit';
import type { MeshBuilder, V2, V3 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildPart, frontBase } from './building';
import { storeyLevels, type FrontSpec } from './facade';
import { PROFILE, trimTag, Wall, wallTag, type Builders, type Tag } from './kit';
import { BK, FRAME, PAL, signIndex } from './material';
import { storeys, win } from './styles';

/**
 * The east side of Bülbül Avenue from Üzeyir Hacıbəyli Street to the hotel,
 * the street wings of OSM's block 3793138 (DriveAtBaku's buildings there give
 * way along them):
 *
 * - Bülbül 10 on the corner (photos: Commons "Bülbül və Üzeyir Hacıbəyov
 *   küçələrinin kəsişməsindəki yaşayış binası", "Building on Bulbul Street
 *   10"): three storeys, the ground and first floors in cream render with
 *   round-arched shopfronts, the top storey in yellow-grey sawn limestone
 *   between pilasters; the two bays either side of the corner stand forward
 *   under attic gables with segmental tops, with iron balconies stacked on
 *   them; a pointed zinc dome over the Bülbül front.
 * - Bülbül 8 south of it (photos: Commons "Bulding on Bulbul Avenue 8"): two
 *   tall storeys of brown-grey limestone, windows under alternating pediments,
 *   balconies on consoles, a low pediment over the pavilion at each end.
 */

const S: V2 = [669.8, -605.3]; // the south end, at the hotel
const C: V2 = [636.9, -674.5]; // the corner on Üzeyir Hacıbəyli Street
const U: V2 = [705.9, -707.0]; // the end of its front along Üzeyir Hacıbəyli
const dB: V2 = [(S[0] - C[0]) / 76.62, (S[1] - C[1]) / 76.62]; // along Bülbül, south
const dU: V2 = [(U[0] - C[0]) / 76.27, (U[1] - C[1]) / 76.27]; // along Üzeyir Hacıbəyli, east (and into the block from Bülbül)
const add = (p: V2, a: V2, k: number, b: V2 = [0, 0], l = 0): V2 => [p[0] + a[0] * k + b[0] * l, p[1] + a[1] * k + b[1] * l];
/** Where Bülbül 8 starts, 32 m up from the hotel. */
const M: V2 = add(S, dB, -32);
const WING = 13;

/** Bülbül 10: the street fronts M -> C -> U, then the wings' inner faces back to M. */
export const BULBUL10: V2[] = [M, C, U, add(U, dB, 14), add(C, dB, 14, dU, WING), add(M, dU, WING)];
/** Bülbül 8: S -> M along the street, back to the hotel's wall. */
export const BULBUL8: V2[] = [S, M, add(M, dU, WING), add(S, dU, WING)];
export const BULBUL10_FRONTS: V2[][] = [[M, C, U]];
export const BULBUL8_FRONTS: V2[][] = [[S, M]];

/** Bays as facade.ts lays them out along a wall. */
function bayList(len: number, spec: FrontSpec): { u0: number; u1: number }[] {
  const usable = len - 2 * spec.pier;
  const n = Math.max(1, Math.round(usable / spec.bay));
  const bw = usable / n;
  return Array.from({ length: n }, (_, i) => ({ u0: spec.pier + i * bw, u1: spec.pier + (i + 1) * bw }));
}

export function buildBulbul10(b: Builders, terrain: Terrain): void {
  // Which bays are the corner's: the last two on Bülbül (wall 0, the corner at its end), the first two on Üzeyir Hacıbəyli.
  const corner = (bay: number, bays: number, wall: number) => (wall === 0 ? bay >= bays - 2 : bay <= 1);
  const next = (bay: number, bays: number, wall: number) => (wall === 0 ? bay === bays - 2 : bay === 1);
  const R = PAL.cream;
  const T = PAL.sand;
  const spec10: FrontSpec = {
    pal: PAL.sand,
    course: 0.38,
    ground: {
      h: 5.2,
      kind: 'arches',
      pal: R,
      course: 0,
      signs: [signIndex('BANK'), -1, signIndex('MARKET'), -1, signIndex('APTEK'), -1, -1, signIndex('FOTO'), -1, signIndex('QƏNNADI'), -1, -1, signIndex('XALÇA'), -1],
    },
    storeys: [
      ...storeys(1, 4.3, () => ({
        win: win('hood', R, 1.25, 2.35, 0.85, { frame: FRAME.brown, surround: 0.14 }),
        alt: win('hood', R, 1.25, 2.35, 0.85, { frame: FRAME.brown, surround: 0.14 }),
        pal: R,
        course: 0,
        balcony: (bay, bays, wall) => (next(bay, bays, wall) ? 'wide' : (wall === 0 ? bays - 1 - bay : bay) % 4 === 3 ? 'full' : null),
      })),
      ...storeys(1, 4.4, () => ({
        win: win('key', T, 1.3, 2.45, 0.8, { frame: FRAME.brown, surround: 0.2 }),
        alt: win('seg', T, 1.3, 2.45, 0.8, { frame: FRAME.brown, surround: 0.2 }),
        belt: PROFILE.belt,
        pilasters: true,
        balcony: (bay, bays, wall) => (next(bay, bays, wall) && wall === 1 ? 'wide' : next(bay, bays, wall) ? 'full' : null),
      })),
    ],
    bay: 3.4,
    pier: 1.1,
    cornice: PROFILE.bigCornice,
    parapet: 'solid',
    parapetH: 0.5,
    // Triangular pediments over the first floor's corner windows.
    cell: (bay, bays, storey, wall) =>
      storey === 0 && corner(bay, bays, wall) ? win('tri', R, 1.25, 2.35, 0.85, { frame: FRAME.brown, surround: 0.16 }) : null,
  };
  const base10 = frontBase(terrain, [M, C, U]);
  b.stone.ground = base10;
  buildPart(b, { ring: BULBUL10, base: base10, fronts: [{ from: 0, to: 2, spec: spec10 }], back: { pal: R, storey: 4.3, bay: 3.4 } });
  const { top } = storeyLevels(spec10, base10);
  const roof = top + PROFILE.bigCornice[PROFILE.bigCornice.length - 1][1] - 0.02;
  const wB = new Wall(M, C);
  const wU = new Wall(C, U);
  const bB = bayList(wB.len, spec10);
  const bU = bayList(wU.len, spec10);
  // The corner bays stand forward a little: quoins up their edges.
  const quoins = (w: Wall, u: number) => fbox(b.stone, w, u - 0.3, u + 0.3, base10 + 5.0, top, 0, 0.16, trimTag(T));
  quoins(wB, bB[bB.length - 2].u0 - 0.1);
  quoins(wU, bU[1].u1 + 0.1);
  // The attic gables over them, and the far gable at the east end of the Üzeyir Hacıbəyli front.
  attic(b.stone, wB, bB[bB.length - 2].u0 - 0.3, wB.len - 1.3, roof, T);
  attic(b.stone, wU, 1.3, bU[1].u1 + 0.3, roof, T);
  attic(b.stone, wU, bU[bU.length - 2].u0 - 0.2, bU[bU.length - 1].u1 + 0.2, roof, T);
  // The zinc dome over the fifth and sixth bays from the corner on Bülbül.
  const k = bB.length - 6;
  const uc = (bB[k].u0 + bB[k + 1].u1) / 2;
  dome(b.stone, wB.at(uc, -3.2), wB.dir, 2.7, roof - 0.1);

}

/** Bülbül 8: two tall storeys of brown-grey limestone. */
export function buildBulbul8(b: Builders, terrain: Terrain): void {
  const P = PAL.brownStone;
  const pav = (bay: number, bays: number) => bay === 0 || bay === bays - 1;
  const spec8: FrontSpec = {
    pal: P,
    course: 0.34,
    ground: {
      h: 5.4,
      kind: 'windows',
      rustic: true,
      win: win('key', P, 1.5, 2.9, 1.0, { surround: 0, frame: FRAME.brown, depth: 0.32, arch: true }),
    },
    storeys: storeys(1, 5.4, () => ({
      win: win('tri', P, 1.5, 3.1, 0.9, { surround: 0.2, frame: FRAME.brown, depth: 0.3 }),
      alt: win('seg', P, 1.5, 3.1, 0.9, { surround: 0.2, frame: FRAME.brown, depth: 0.3 }),
      belt: PROFILE.belt,
      balcony: (bay, bays) => (bay === 2 || bay === bays - 3 ? 'full' : null),
    })),
    bay: 2.9,
    pier: 0.9,
    cornice: PROFILE.bigCornice,
    parapet: 'solid',
    parapetH: 0.9,
    bayKind: (bay, bays) => (bay === Math.floor(bays / 2) ? 'door' : 'win'),
    cell: (bay, bays, storey) => (storey === 0 && pav(bay, bays) ? win('key', P, 1.5, 2.9, 0.9, { surround: 0.22, frame: FRAME.brown, depth: 0.3, arch: true }) : null),
  };
  const base8 = frontBase(terrain, [S, M]);
  b.stone.ground = base8;
  buildPart(b, { ring: BULBUL8, base: base8, fronts: [{ from: 0, to: 1, spec: spec8 }], back: { pal: P, storey: 5.4, bay: 2.9 } });
  const top8 = storeyLevels(spec8, base8).top + PROFILE.bigCornice[PROFILE.bigCornice.length - 1][1] - 0.02 + spec8.parapetH;
  const w8 = new Wall(S, M);
  const b8 = bayList(w8.len, spec8);
  for (const bay of [b8[0], b8[b8.length - 1]]) {
    const c = (bay.u0 + bay.u1) / 2;
    fbox(b.stone, w8, bay.u0 - 0.35, bay.u1 + 0.35, top8 - spec8.parapetH, top8 + 0.6, -0.5, 0.05, wallTag(P, 0.34), true);
    gable(b.stone, w8, c, (bay.u1 - bay.u0) / 2 + 0.55, top8 + 0.6, 1.1, trimTag(P));
  }
}

/**
 * An attic gable over a front's bays from u0 to u1, standing on the roof at
 * y: a base of stone the full width under a ledge, quarter-round shoulders
 * sweeping up to a narrower panel with a segmental top under a moulded edge,
 * short pilasters at its sides and a cartouche in the middle.
 */
function attic(mb: MeshBuilder, w: Wall, u0: number, u1: number, y: number, pal: number): void {
  const wt = wallTag(pal, 0.38);
  const t = trimTag(pal);
  const yb = y + 1.0;
  slab(mb, w, [[u0, y], [u1, y], [u1, yb], [u0, yb]], -0.5, 0.04, wt);
  fbox(mb, w, u0 - 0.12, u1 + 0.12, yb, yb + 0.18, -0.6, 0.16, t, true);
  const y1 = yb + 0.18;
  const sh = Math.min(0.9, (u1 - u0) * 0.14);
  const a0 = u0 + sh;
  const a1 = u1 - sh;
  // The shoulders.
  for (const [ua, s] of [
    [a0, -1],
    [a1, 1],
  ] as const) {
    const q: V2[] = [[ua, y1]];
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      q.push([ua + s * Math.cos(a) * sh, y1 + Math.sin(a) * sh]);
    }
    slab(mb, w, q, -0.45, 0.02, wt);
  }
  // The panel and its segmental top.
  const h = 1.45;
  const rise = 0.85;
  const uc = (a0 + a1) / 2;
  const hw = (a1 - a0) / 2;
  const arc = (r: number, steps = 10): V2[] => {
    const half = hw + r;
    const rad = (half * half + rise * rise) / (2 * rise);
    const a = Math.asin(Math.min(1, half / rad));
    const out: V2[] = [];
    for (let i = 0; i <= steps; i++) {
      const th = -a + (2 * a * i) / steps;
      out.push([uc + Math.sin(th) * rad, y1 + h + Math.cos(th) * rad - (rad - rise)]);
    }
    return out;
  };
  slab(mb, w, [[a0, y1], [a1, y1], ...arc(0).reverse()], -0.5, 0.04, wt);
  // The moulded edge along the top.
  const edge = arc(0.14);
  for (let i = 0; i + 1 < edge.length; i++) {
    const [p0, q0] = edge[i];
    const [p1, q1] = edge[i + 1];
    slab(mb, w, [[p0, q0 - 0.22], [p1, q1 - 0.22], [p1, q1], [p0, q0]], -0.6, 0.18, t);
  }
  for (const u of [a0 + 0.22, a1 - 0.22]) fbox(mb, w, u - 0.22, u + 0.22, y1, y1 + h - 0.05, 0, 0.12, t);
  // A cartouche: an oval panel in a frame, a little crest over it.
  const cy = y1 + h * 0.5;
  const oval: V2[] = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    oval.push([uc + Math.cos(a) * 0.5, cy + Math.sin(a) * 0.62]);
  }
  slab(mb, w, oval, 0, 0.14, t);
  fbox(mb, w, uc - 0.14, uc + 0.14, cy + 0.55, cy + 0.95, 0, 0.18, t);
}

/** A low triangular pediment, base at y from uc - hw to uc + hw, apex h above, with its back. */
function gable(mb: MeshBuilder, w: Wall, uc: number, hw: number, y: number, h: number, t: Tag): void {
  slab(mb, w, [[uc - hw, y], [uc + hw, y], [uc, y + h]], -0.5, 0.05, t);
  // The raking cornices standing out over it.
  for (const s of [-1, 1]) {
    const a: V2 = [uc + s * (hw + 0.15), y - 0.05];
    const c: V2 = [uc, y + h + 0.12];
    slab(mb, w, [a, c, [c[0], c[1] - 0.22], [a[0] - s * 0.25, a[1]]], -0.6, 0.18, t);
  }
  fbox(mb, w, uc - hw - 0.15, uc + hw + 0.15, y - 0.2, y, -0.55, 0.18, t);
}

/** A (u, y) outline on the wall extruded between o0 and o1 out: front, back and its sides. */
function slab(mb: MeshBuilder, w: Wall, pts: V2[], o0: number, o1: number, tag: Tag): void {
  wallPolygon(mb, w, pts, tag, o1);
  wallPolygon(mb, w, pts, tag, o0, undefined, [-w.out[0], 0, -w.out[1]]);
  mb.tag = tag;
  // Winding: the sides face away from the outline's middle.
  let cu = 0;
  let cy = 0;
  for (const [u, y] of pts) {
    cu += u / pts.length;
    cy += y / pts.length;
  }
  for (let i = 0; i < pts.length; i++) {
    const [ua, ya] = pts[i];
    const [ub, yb] = pts[(i + 1) % pts.length];
    const l = Math.hypot(ub - ua, yb - ya);
    if (l < 1e-4) continue;
    let nu = (yb - ya) / l;
    let ny = -(ub - ua) / l;
    if (nu * ((ua + ub) / 2 - cu) + ny * ((ya + yb) / 2 - cy) < 0) {
      nu = -nu;
      ny = -ny;
    }
    const n: V3 = [w.dir[0] * nu, ny, w.dir[1] * nu];
    mb.face([w.p3(ua, ya, o0), w.p3(ub, yb, o0), w.p3(ub, yb, o1), w.p3(ua, ya, o1)], n, [[0, 0], [l, 0], [l, o1 - o0], [0, o1 - o0]]);
  }
}

/**
 * A pointed dome of zinc over a square drum centered at p (one side along
 * `dir`): the drum, then four bell-curved faces rising to a finial.
 */
function dome(mb: MeshBuilder, p: V2, dir: V2, hw: number, y: number): void {
  const side: V2 = [dir[1], -dir[0]];
  const at = (a: number, b: number, yy: number): V3 => [p[0] + dir[0] * a + side[0] * b, yy, p[1] + dir[1] * a + side[1] * b];
  const floodlit = mb.floodlit;
  // The drum: a stone box with a cornice round its top.
  const drumTop = y + 1.3;
  const t = trimTag(PAL.sand);
  for (const [sa, sb] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    // Each wall of the drum: across the side, facing out.
    const n: V3 = [dir[0] * sa + side[0] * sb, 0, dir[1] * sa + side[1] * sb];
    const c0 = sa !== 0 ? at(sa * hw, -hw, y) : at(-hw, sb * hw, y);
    const c1 = sa !== 0 ? at(sa * hw, hw, y) : at(hw, sb * hw, y);
    mb.tag = wallTag(PAL.sand, 0.38);
    mb.face([c0, c1, [c1[0], drumTop, c1[2]], [c0[0], drumTop, c0[2]]], n, [[0, y], [2 * hw, y], [2 * hw, drumTop], [0, drumTop]]);
    // A ledge round the top.
    const e0 = sa !== 0 ? at(sa * (hw + 0.25), -hw - 0.25, drumTop) : at(-hw - 0.25, sb * (hw + 0.25), drumTop);
    const e1 = sa !== 0 ? at(sa * (hw + 0.25), hw + 0.25, drumTop) : at(hw + 0.25, sb * (hw + 0.25), drumTop);
    mb.tag = t;
    mb.face([e0, e1, [e1[0], drumTop + 0.3, e1[2]], [e0[0], drumTop + 0.3, e0[2]]], n, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  mb.tag = t;
  mb.face([at(-hw - 0.25, -hw - 0.25, drumTop), at(hw + 0.25, -hw - 0.25, drumTop), at(hw + 0.25, hw + 0.25, drumTop), at(-hw - 0.25, hw + 0.25, drumTop)], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // The bell: half-widths and heights up the profile, a slight swell then a long concave rise to the point.
  const prof: V2[] = [
    [hw + 0.2, 0],
    [hw + 0.05, 0.7],
    [hw * 0.78, 1.6],
    [hw * 0.5, 2.7],
    [hw * 0.24, 3.8],
    [0.06, 4.9],
  ];
  const y0 = drumTop + 0.3;
  mb.floodlit = false;
  mb.tag = [BK.roof, 1, 0, 0];
  const corners: V2[] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let s = 0; s < 4; s++) {
    const [a0, b0] = corners[s];
    const [a1, b1] = corners[(s + 1) % 4];
    let run = 0;
    for (let k = 0; k + 1 < prof.length; k++) {
      const [r0, h0] = prof[k];
      const [r1, h1] = prof[k + 1];
      const q00 = at(a0 * r0, b0 * r0, y0 + h0);
      const q01 = at(a1 * r0, b1 * r0, y0 + h0);
      const q11 = at(a1 * r1, b1 * r1, y0 + h1);
      const q10 = at(a0 * r1, b0 * r1, y0 + h1);
      // Outward normal: the face's middle direction tilted up by the slope.
      const ma = (a0 + a1) / 2;
      const mbb = (b0 + b1) / 2;
      const dr = r0 - r1;
      const dh = h1 - h0;
      const l = Math.hypot(dr, dh);
      const n: V3 = [(dir[0] * ma + side[0] * mbb) * (dh / l), dr / l, (dir[1] * ma + side[1] * mbb) * (dh / l)];
      const len = Math.hypot(dr, dh);
      mb.face([q00, q01, q11, q10], n, [[0, run], [2 * r0, run], [r0 + r1, run + len], [r0 - r1, run + len]]);
      run += len;
    }
  }
  // The finial: a ball and a spike.
  mb.tag = [BK.metal, PAL.graphite, 0, 0];
  const top = y0 + prof[prof.length - 1][1];
  for (let s = 0; s < 4; s++) {
    const [a0, b0] = corners[s];
    const [a1, b1] = corners[(s + 1) % 4];
    const ma = (a0 + a1) / 2;
    const mbb = (b0 + b1) / 2;
    const n: V3 = [dir[0] * ma + side[0] * mbb, 0.25, dir[1] * ma + side[1] * mbb];
    mb.face([at(a0 * 0.07, b0 * 0.07, top - 0.05), at(a1 * 0.07, b1 * 0.07, top - 0.05), at(0, 0, top + 1.1)], n, [[0, 0], [1, 0], [0.5, 1]]);
  }
  mb.floodlit = floodlit;
}
