import { fbox, type Opening } from '../landmarks/academyKit';
import type { V2, V3 } from '../landmarks/meshBuilder';
import {
  balcony,
  band,
  det,
  course,
  frenchBalcony,
  glassPane,
  miter,
  PROFILE,
  railing,
  revealTag,
  roundBalcony,
  roundHead,
  sign,
  trimTag,
  Wall,
  wallTag,
  windowId,
  windowTrim,
  type Builders,
  type WindowStyle,
} from './kit';
import { BK, FRAME, IRON, PAL } from './material';

/**
 * A classical street front, bay by bay and storey by storey: a ground floor
 * of shops (or arches, or windows), storeys of windows with their surrounds
 * and pediments, balconies, string courses between the storeys, the main
 * cornice and a parapet. Specs below describe each building's front; a front
 * runs along a polyline whose right side (MeshBuilder's outward side) faces
 * the street.
 */

export interface Win {
  w: number;
  h: number;
  /** Sill height above the storey's floor. */
  sill: number;
  arch?: boolean;
  style: WindowStyle;
}

export type BayKind = 'win' | 'blank' | 'strip' | 'bay' | 'door';

export type BalconyKind = 'full' | 'french' | 'round' | 'wide' | null;

export interface Storey {
  h: number;
  win: Win | null;
  /** The window of odd bays, if they differ (alternating pediments). */
  alt?: Win;
  /** Balconies in this storey (on its floor), bay by bay ('wide' spans the bay). */
  balcony?: (bay: number, bays: number, wall: number) => BalconyKind;
  /** A string course at the foot of this storey. */
  belt?: V2[];
  /** Its own palette and course height (a stone storey over rendered ones, say). */
  pal?: number;
  course?: number;
  /** Pilasters between the bays, capitals under the storey's top. */
  pilasters?: boolean;
}

export interface Ground {
  h: number;
  kind: 'shops' | 'arches' | 'windows';
  /** Sign atlas rows, cycled bay by bay (shops; -1 for none in that bay); none for no signs. */
  signs?: number[];
  awnings?: boolean;
  /** Pilasters between the bays. */
  pilasters?: boolean;
  /** Rusticated (grooved) stone. */
  rustic?: boolean;
  win?: Win;
  /** Its own palette and course height (0: smooth render). */
  pal?: number;
  course?: number;
}

export interface FrontSpec {
  pal: number;
  /** Stone course height (0: smooth render). */
  course: number;
  ground: Ground;
  /** A ground floor of its own on some walls of the front. */
  groundFor?: (wall: number) => Ground | null;
  storeys: Storey[];
  /** Target bay width. */
  bay: number;
  /** Blank pier at each end of each wall. */
  pier: number;
  cornice: V2[];
  parapet: 'balustrade' | 'iron' | 'solid' | 'none';
  parapetH: number;
  /** The balconies' iron (default: the lattice). */
  railing?: number;
  /** What goes in each bay (default: windows). */
  bayKind?: (bay: number, bays: number, wall: number) => BayKind;
  /**
   * One storey's bay, for exceptions: 'skip' leaves the wall blank there (for
   * something drawn over it), 'oculus' puts a round window in it, a Win a
   * window of its own.
   */
  cell?: (bay: number, bays: number, storey: number, wall: number) => 'skip' | 'oculus' | Win | null;
}

const RAILING_H = 0.95;

/** The heights where each storey starts, from the ground floor up, and the wall top. */
export function storeyLevels(spec: FrontSpec, base: number): { floors: number[]; top: number } {
  const floors: number[] = [base];
  let y = base + spec.ground.h;
  for (const s of spec.storeys) {
    floors.push(y);
    y += s.h;
  }
  return { floors, top: y };
}

/**
 * Builds a front along `pts` (each segment a wall), standing on `base`. The
 * corners between segments get mitered courses and cornices. Returns the wall
 * top (where the cornice sits).
 */
export function buildFront(b: Builders, pts: V2[], base: number, spec: FrontSpec): number {
  const walls: Wall[] = [];
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const w = new Wall(pts[i], pts[i + 1], s);
    walls.push(w);
    s += w.len;
  }
  const { floors, top } = storeyLevels(spec, base);
  walls.forEach((w, wi) => {
    const m0 = wi > 0 ? miter(walls[wi - 1], w) : 0;
    const m1 = wi + 1 < walls.length ? -miter(w, walls[wi + 1]) : 0;
    frontWall(b, w, wi, spec, floors, top, m0, m1);
  });
  return top;
}

function bays(w: Wall, spec: FrontSpec): { u0: number; u1: number }[] {
  const usable = w.len - 2 * spec.pier;
  const n = Math.max(1, Math.round(usable / spec.bay));
  if (usable < 1.2) return [];
  const bw = usable / n;
  const out: { u0: number; u1: number }[] = [];
  for (let i = 0; i < n; i++) out.push({ u0: spec.pier + i * bw, u1: spec.pier + (i + 1) * bw });
  return out;
}

function frontWall(b: Builders, w: Wall, wi: number, spec: FrontSpec, floors: number[], top: number, m0: number, m1: number): void {
  const list = bays(w, spec);
  const kinds = list.map((_, i) => spec.bayKind?.(i, list.length, wi) ?? 'win');
  const g = spec.groundFor?.(wi) ?? spec.ground;
  const base = floors[0];
  const pal = spec.pal;
  const gpal = g.pal ?? pal;

  // Ground floor.
  const gTop = base + g.h;
  const holes: Opening[] = [];
  list.forEach((bay, i) => {
    const k = kinds[i];
    const uc = (bay.u0 + bay.u1) / 2;
    const bw = bay.u1 - bay.u0;
    if (k === 'blank') return;
    if (g.kind === 'windows' && g.win && k !== 'door') {
      const win = g.win;
      const op: Opening = { u0: uc - win.w / 2, u1: uc + win.w / 2, y0: base + win.sill, y1: base + win.sill + win.h };
      if (win.arch) op.rise = win.w / 2;
      holes.push(op);
      windowTrim(b, w, op, win.style, gpal);
      return;
    }
    // Shops (or doors): a tall opening of glass with a sign band over it.
    const inset = g.pilasters ? 0.38 : 0.3;
    const y1 = g.kind === 'arches' ? gTop - 0.5 - bw / 2 + inset : gTop - 1.05;
    const op: Opening = { u0: bay.u0 + inset, u1: bay.u1 - inset, y0: base + 0.12, y1 };
    if (g.kind === 'arches') op.rise = (op.u1 - op.u0) / 2;
    holes.push(op);
    shopfront(b, w, op, g, i, gpal, k === 'door');
  });
  // Rusticated: stone strips standing out of the wall with real grooves between, round the openings.
  const gCourse = g.rustic ? RUSTIC_ROW : g.course ?? (spec.course || 0.42);
  band(b, w, 0, w.len, base - 1.5, gTop, holes, gpal, gCourse);
  if (g.rustic) rustication(b, w, base + 0.12, gTop - 0.32, holes, gpal);
  // A plinth along the foot, and the band over the ground floor.
  course(b, w, 0, w.len, base - 0.6, PROFILE.plinth, gpal, m0, m1);
  course(b, w, 0, w.len, gTop - 0.32, PROFILE.cornice.map(([o, y]) => [o * 0.7, y * 0.6] as V2), gpal, m0, m1);
  if (g.pilasters) {
    list.forEach((bay) => {
      for (const u of [bay.u0, bay.u1]) {
        fbox(b.stone, w, u - 0.32, u + 0.32, base + 0.6, gTop - 0.35, 0, 0.12, trimTag(gpal));
        fbox(b.stone, w, u - 0.4, u + 0.4, gTop - 0.62, gTop - 0.35, 0, 0.2, trimTag(gpal));
      }
    });
  }

  // The storeys above.
  spec.storeys.forEach((st, si) => {
    const y0 = floors[si + 1];
    const y1 = y0 + st.h;
    const spal = st.pal ?? pal;
    const holes: Opening[] = [];
    list.forEach((bay, i) => {
      const k = kinds[i];
      const uc = (bay.u0 + bay.u1) / 2;
      if (k === 'blank') return;
      const c = spec.cell?.(i, list.length, si, wi) ?? null;
      if (c === 'skip') return;
      if (c === 'oculus') {
        oculus(b, w, uc, (y0 + y1) / 2 + 0.1, 0.75);
        return;
      }
      if (k === 'strip') {
        // A slot of curtain glass running up the front, a pane per storey.
        const hw = Math.min(0.8, (bay.u1 - bay.u0) / 2 - 0.3);
        const op: Opening = { u0: uc - hw, u1: uc + hw, y0: y0 + 0.02, y1: y1 - 0.02 };
        holes.push(op);
        glassPane(b.stone, w, op, 0.35, FRAME.graphite);
        reveal4(b, w, op, 0.35, pal);
        return;
      }
      if (k === 'bay') {
        // A glazed bay window standing out of the wall, two panes high per storey.
        const hw = Math.min(1.5, (bay.u1 - bay.u0) / 2 - 0.25);
        bayWindow(b, w, uc - hw, uc + hw, y0 + 0.15, y1 - 0.15, 0.75, pal);
        return;
      }
      const win = c ?? (i % 2 === 1 && st.alt ? st.alt : st.win);
      if (!win) return;
      const op: Opening = { u0: uc - win.w / 2, u1: uc + win.w / 2, y0: y0 + win.sill, y1: y0 + win.sill + win.h };
      if (win.arch) op.rise = win.w / 2;
      holes.push(op);
      windowTrim(b, w, op, win.style, spal);
      const bk = st.balcony?.(i, list.length, wi) ?? null;
      if (bk === 'french') frenchBalcony(b, w, op.u0, op.u1, y0 + 0.02, win.style.trim);
      else if (bk === 'round') roundBalcony(b, w, uc, Math.min(1.9, (bay.u1 - bay.u0) / 2 - 0.15), y0 + 0.02, 0.85, win.style.trim, spec.railing ?? IRON.balusters);
      else if (bk === 'full') balcony(b, w, op.u0 - 0.45, op.u1 + 0.45, y0 + 0.02, 0.9, win.style.trim, spec.railing ?? IRON.lattice);
      else if (bk === 'wide') balcony(b, w, bay.u0 + 0.12, bay.u1 - 0.12, y0 + 0.02, 1.15, win.style.trim, spec.railing ?? IRON.lattice);
      // Air conditioners on the pier beside some windows, as on every Baku front.
      if (!st.pilasters && i + 1 < list.length && kinds[i + 1] === 'win' && bk !== 'wide' && st.balcony?.(i + 1, list.length, wi) !== 'wide' && hash3(w.a[0] + w.a[1], si, i) < 0.17) {
        airCon(b, w, bay.u1, op.y0 + 0.9);
      }
    });
    band(b, w, 0, w.len, y0, y1, holes, spal, st.course ?? spec.course);
    if (st.belt) course(b, w, 0, w.len, y0 - 0.02, st.belt, spal, m0, m1);
    if (st.pilasters && list.length) {
      const t = trimTag(spal);
      for (const u of [list[0].u0, ...list.map((bay) => bay.u1)]) {
        fbox(b.stone, w, u - 0.24, u + 0.24, y0 + 0.2, y1 - 0.42, 0, 0.1, t);
        fbox(b.stone, w, u - 0.32, u + 0.32, y1 - 0.42, y1 - 0.12, 0, 0.17, t);
        fbox(b.stone, w, u - 0.3, u + 0.3, y0 + 0.02, y0 + 0.2, 0, 0.14, t);
      }
    }
  });

  // The cornice, and the parapet over it.
  course(b, w, 0, w.len, top - 0.02, spec.cornice, pal, m0, m1);
  corniceBrackets(b, w, top - 0.02, spec.cornice, pal);
  const ch = spec.cornice[spec.cornice.length - 1][1];
  const py = top + ch - 0.02;
  if (spec.parapet === 'solid' || spec.parapet === 'balustrade') {
    band(b, w, 0, w.len, py, py + spec.parapetH, [], pal, 0);
    fbox(b.stone, w, 0, w.len, py + spec.parapetH - 0.12, py + spec.parapetH, -0.1, 0.12, trimTag(pal));
    if (spec.parapet === 'balustrade') {
      // Pedestals over the piers, a balustrade (iron-free: stone balusters drawn as a lattice of blocks) between.
      list.forEach((bay) => fbox(b.stone, w, bay.u0 - 0.25, bay.u0 + 0.25, py, py + spec.parapetH + 0.15, 0, 0.08, trimTag(pal)));
    }
    // Its back, seen from the roof.
    band(b, new Wall(w.b, w.a), 0, w.len, py, py + spec.parapetH, [], pal, 0);
  } else if (spec.parapet === 'iron') {
    const p = (u: number): V3 => w.p3(u, py, -0.2);
    railing(b.iron, p(0.1), p(w.len - 0.1), spec.parapetH, IRON.plain, 1.4);
  }
}

const RUSTIC_ROW = 0.5;

/** A steady pseudo-random number in [0, 1) from three numbers. */
function hash3(a: number, b: number, c: number): number {
  const x = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return x - Math.floor(x);
}

/** An air conditioner on the wall, its top at yTop: an off-white box with a dark fan grille. */
function airCon(b: Builders, w: Wall, uc: number, yTop: number): void {
  const mb = det(b);
  fbox(mb, w, uc - 0.38, uc + 0.38, yTop - 0.52, yTop, 0, 0.27, [BK.metal, PAL.trimWhite, 0, 0]);
  mb.tag = [BK.dark, 0, 0, 0];
  const q = (u: number, y: number) => w.p3(u, y, 0.275);
  mb.face([q(uc - 0.33, yTop - 0.47), q(uc + 0.05, yTop - 0.47), q(uc + 0.05, yTop - 0.07), q(uc - 0.33, yTop - 0.07)], w.n3, [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

/**
 * Rustication from y0 to y1: rows of stone strips 4.5 cm proud of the wall,
 * grooves between them, cut back round the openings (following arched heads).
 * The rows keep to multiples of RUSTIC_ROW so the wall's joints fall in the grooves.
 */
function rustication(b: Builders, w: Wall, y0: number, y1: number, holes: Opening[], pal: number): void {
  const t = wallTag(pal, RUSTIC_ROW, 0);
  const gap = 0.05;
  for (let k = Math.ceil(y0 / RUSTIC_ROW); (k + 1) * RUSTIC_ROW <= y1 + 1e-3; k++) {
    const ya = k * RUSTIC_ROW + gap / 2;
    const yb = (k + 1) * RUSTIC_ROW - gap / 2;
    const cuts: [number, number][] = [];
    for (const h of holes) {
      const hTop = h.y1 + (h.rise ?? 0);
      if (h.y0 >= yb || hTop <= ya) continue;
      if (h.rise && ya > h.y1) {
        const half = ((h.u1 - h.u0) / 2) * Math.sqrt(Math.max(0, 1 - ((ya - h.y1) / h.rise) ** 2));
        const uc = (h.u0 + h.u1) / 2;
        cuts.push([uc - half - 0.02, uc + half + 0.02]);
      } else cuts.push([h.u0 - 0.02, h.u1 + 0.02]);
    }
    cuts.sort((a, c) => a[0] - c[0]);
    let u = 0;
    for (const [c0, c1] of [...cuts, [w.len, w.len] as [number, number]]) {
      if (c0 - u > 0.08) fbox(det(b), w, u, Math.min(c0, w.len), ya, yb, 0, 0.045, t);
      u = Math.max(u, c1);
    }
  }
}

/** Dentils and modillions under the deep cornices (the profiles' soffits rest on them). */
function corniceBrackets(b: Builders, w: Wall, y: number, cornice: V2[], pal: number): void {
  const s = cornice === PROFILE.bigCornice ? 1 : cornice === PROFILE.cornice ? 0.72 : 0;
  if (!s || w.len < 1.2) return;
  const t = trimTag(pal);
  const dm = det(b);
  const dn = Math.floor((w.len - 0.5) / 0.24);
  const d0 = (w.len - (dn - 1) * 0.24) / 2;
  for (let i = 0; i < dn; i++) {
    const u = d0 + i * 0.24;
    fbox(dm, w, u - 0.06, u + 0.06, y + 0.04 * s, y + 0.145 * s, 0, 0.26 * s, t);
  }
  const mn = Math.floor((w.len - 0.8) / 0.72);
  const m0 = (w.len - (mn - 1) * 0.72) / 2;
  for (let i = 0; i < mn; i++) {
    const u = m0 + i * 0.72;
    fbox(dm, w, u - 0.085, u + 0.085, y + 0.21 * s, y + 0.395 * s, 0, 0.64 * s, t);
    fbox(dm, w, u - 0.07, u + 0.07, y + 0.15 * s, y + 0.21 * s, 0, 0.34 * s, t);
  }
}

/** A round window: dark glass in a ring of polished stone, standing on the wall. */
export function oculus(b: Builders, w: Wall, uc: number, yc: number, r: number, ring: number = PAL.marbleDark): void {
  const mb = b.stone;
  const steps = 20;
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  const id = windowId();
  mb.tag = [BK.glass, id * 4 + FRAME.graphite, 2 * r, 2 * r];
  const c = w.p3(uc, yc, 0.03);
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI * 2;
    const a1 = ((i + 1) / steps) * Math.PI * 2;
    mb.face([c, w.p3(uc + Math.cos(a0) * r, yc + Math.sin(a0) * r, 0.03), w.p3(uc + Math.cos(a1) * r, yc + Math.sin(a1) * r, 0.03)], w.n3, [[r, r], [r + Math.cos(a0) * r, r + Math.sin(a0) * r], [r + Math.cos(a1) * r, r + Math.sin(a1) * r]]);
  }
  mb.floodlit = floodlit;
  mb.tag = [BK.marble, ring, 0, 0];
  const r1 = r + 0.28;
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI * 2;
    const a1 = ((i + 1) / steps) * Math.PI * 2;
    const p = (a: number, rr: number, o: number) => w.p3(uc + Math.cos(a) * rr, yc + Math.sin(a) * rr, o);
    mb.face([p(a0, r, 0.1), p(a0, r1, 0.1), p(a1, r1, 0.1), p(a1, r, 0.1)], w.n3, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const am = (a0 + a1) / 2;
    mb.face([p(a0, r1, 0), p(a1, r1, 0), p(a1, r1, 0.1), p(a0, r1, 0.1)], [w.dir[0] * Math.cos(am), Math.sin(am), w.dir[1] * Math.cos(am)], [[0, 0], [1, 0], [1, 0.1], [0, 0.1]]);
    mb.face([p(a0, r, 0.03), p(a1, r, 0.03), p(a1, r, 0.1), p(a0, r, 0.1)], [-w.dir[0] * Math.cos(am), -Math.sin(am), -w.dir[1] * Math.cos(am)], [[0, 0], [1, 0], [1, 0.1], [0, 0.1]]);
  }
}

/** The four sides of a plain opening's reveal (for glass slots, which have no sill trim). */
function reveal4(b: Builders, w: Wall, op: Opening, depth: number, pal: number): void {
  const mb = b.stone;
  mb.tag = revealTag(pal);
  const q = (u: number, y: number, o: number) => w.p3(u, y, o);
  mb.face([q(op.u0, op.y0, 0), q(op.u0, op.y0, -depth), q(op.u0, op.y1, -depth), q(op.u0, op.y1, 0)], w.d3, [[0, 0], [depth, 0], [depth, 1], [0, 1]]);
  mb.face([q(op.u1, op.y0, 0), q(op.u1, op.y0, -depth), q(op.u1, op.y1, -depth), q(op.u1, op.y1, 0)], [-w.d3[0], 0, -w.d3[2]], [[0, 0], [depth, 0], [depth, 1], [0, 1]]);
  mb.face([q(op.u0, op.y1, 0), q(op.u1, op.y1, 0), q(op.u1, op.y1, -depth), q(op.u0, op.y1, -depth)], [0, -1, 0], [[0, 0], [1, 0], [1, depth], [0, depth]]);
  mb.face([q(op.u0, op.y0, 0), q(op.u1, op.y0, 0), q(op.u1, op.y0, -depth), q(op.u0, op.y0, -depth)], [0, 1, 0], [[0, 0], [1, 0], [1, depth], [0, depth]]);
}

/** A glazed bay window: stone sides, top and bottom, glass across the front and its returns. */
export function bayWindow(b: Builders, w: Wall, u0: number, u1: number, y0: number, y1: number, out: number, pal: number): void {
  const t = trimTag(pal);
  fbox(b.stone, w, u0 - 0.1, u1 + 0.1, y0 - 0.25, y0, 0, out + 0.12, t);
  fbox(b.stone, w, u0 - 0.1, u1 + 0.1, y1, y1 + 0.3, 0, out + 0.15, t);
  fbox(b.stone, w, u0 - 0.1, u0 + 0.12, y0, y1, 0, out, t);
  fbox(b.stone, w, u1 - 0.12, u1 + 0.1, y0, y1, 0, out, t);
  const front = new Wall(w.at(u0 + 0.12, out), w.at(u1 - 0.12, out));
  glassPane(b.stone, front, { u0: 0, u1: front.len, y0: y0 + 0.02, y1: y1 - 0.02 }, -0.02, FRAME.graphite);
}

/** A shop opening: glass (or a door), a sign over it inside the opening's head, an awning if asked. */
function shopfront(b: Builders, w: Wall, op: Opening, g: Ground, i: number, pal: number, door: boolean): void {
  const mb = b.stone;
  const depth = 0.3;
  // Reveals.
  mb.tag = revealTag(pal);
  const q = (u: number, y: number, o: number) => w.p3(u, y, o);
  mb.face([q(op.u0, op.y0, 0), q(op.u0, op.y0, -depth), q(op.u0, op.y1, -depth), q(op.u0, op.y1, 0)], w.d3, [[0, 0], [depth, 0], [depth, 1], [0, 1]]);
  mb.face([q(op.u1, op.y0, 0), q(op.u1, op.y0, -depth), q(op.u1, op.y1, -depth), q(op.u1, op.y1, 0)], [-w.d3[0], 0, -w.d3[2]], [[0, 0], [depth, 0], [depth, 1], [0, 1]]);
  if (!op.rise) mb.face([q(op.u0, op.y1, 0), q(op.u1, op.y1, 0), q(op.u1, op.y1, -depth), q(op.u0, op.y1, -depth)], [0, -1, 0], [[0, 0], [1, 0], [1, depth], [0, depth]]);
  const signH = 0.55;
  // A sign of -1 leaves that bay's opening without one.
  const hasSign = !!g.signs?.length && !door && g.signs[i % g.signs.length] >= 0;
  const glassTop = hasSign && !op.rise ? op.y1 - signH - 0.05 : op.y1;
  glassPane(mb, w, { u0: op.u0, u1: op.u1, y0: op.y0, y1: glassTop, rise: op.rise }, depth - 0.02, FRAME.bronze, true);
  if (hasSign && !op.rise) {
    // The fascia: dark metal across the opening's head, the shop's name on it.
    fbox(mb, w, op.u0, op.u1, glassTop, op.y1, -depth, -depth + 0.05, [BK.metal, 12, 0, 0]);
    const sg = g.signs![i % g.signs!.length];
    sign(mb, w, op.u0 + 0.15, op.u1 - 0.15, glassTop + 0.06, op.y1 - 0.06, -depth + 0.12, sg);
  } else if (hasSign && op.rise) {
    // Under an arch, the name hangs on a board across the springing.
    const sg = g.signs![i % g.signs!.length];
    sign(mb, w, op.u0 + 0.1, op.u1 - 0.1, op.y1 - 0.3, op.y1 + 0.2, -depth + 0.1, sg);
  }
  if (g.awnings && !door) {
    // A sloping fabric awning over the opening.
    const y = op.y1 + (op.rise ?? 0) * 0.4;
    mb.tag = [BK.awning, 13, 0, 0];
    const a0 = q(op.u0, y, 0.02);
    const a1 = q(op.u1, y, 0.02);
    const c0 = q(op.u0, y - 0.55, 1.1);
    const c1 = q(op.u1, y - 0.55, 1.1);
    const n: V3 = [w.out[0] * 0.45, 0.9, w.out[1] * 0.45];
    mb.face([a0, a1, c1, c0], n, [[0, 0], [op.u1 - op.u0, 0], [op.u1 - op.u0, 1], [0, 1]]);
    mb.face([c0, c1, q(op.u1, y - 0.85, 1.1), q(op.u0, y - 0.85, 1.1)], w.n3, [[0, 0], [op.u1 - op.u0, 0], [op.u1 - op.u0, 0.3], [0, 0.3]]);
  }
}

export { RAILING_H, roundHead };
