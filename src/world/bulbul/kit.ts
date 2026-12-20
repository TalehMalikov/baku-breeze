import { fbox, fullPediment, moulding, reveal, Wall, wallFace, wallPolygon, type Opening, type Tag } from '../landmarks/academyKit';
import { MeshBuilder, type V2, type V3 } from '../landmarks/meshBuilder';
import { BK, IRON } from './material';

/**
 * Pieces of the Bülbül fronts, in the frame of one wall (academyKit's Wall: u
 * meters along it, o meters out of its face, y world height): windows with
 * their reveals, surrounds, sills and pediments, balconies with iron
 * railings, shopfronts with signs, string courses and cornices.
 */

export { Wall };
export type { Opening, Tag };

/** The meshes a building is drawn into: stone and glass (the facade material) and iron (cut out, no shadow). */
export interface Builders {
  stone: MeshBuilder;
  iron: MeshBuilder;
  /** Small relief (beads, corbels, consoles, dentils, rustication, air conditioners), drawn near only. */
  detail: MeshBuilder;
}

/** The detail builder, on the same ground and floodlit as the stone. */
export function det(b: Builders): MeshBuilder {
  b.detail.ground = b.stone.ground;
  b.detail.floodlit = b.stone.floodlit;
  return b.detail;
}

let nextId = 1;
/** A fresh window id (its lights and curtains at night follow from it). */
export const windowId = () => nextId++;

export const wallTag = (pal: number, course = 0.42, rustic = 0): Tag => [BK.wall, pal, course, rustic];
export const trimTag = (pal: number): Tag => [BK.trim, pal, 0, 0];
/** The sides of an opening: smooth stone, in the shade of the opening (the shader darkens them). */
export const revealTag = (pal: number): Tag => [BK.wall, pal, 0, 2];

/** The glass in an opening, `depth` back from the face, framed in the shader. */
export function glassPane(mb: MeshBuilder, w: Wall, op: Opening, depth: number, frame: number, shop = false): void {
  const W = op.u1 - op.u0;
  const H = op.y1 - op.y0;
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  const id = windowId();
  mb.tag = shop ? [BK.shop, id, W, H] : [BK.glass, id * 4 + frame, W, H];
  mb.face([w.p3(op.u0, op.y0, -depth), w.p3(op.u1, op.y0, -depth), w.p3(op.u1, op.y1, -depth), w.p3(op.u0, op.y1, -depth)], w.n3, [[0, 0], [W, 0], [W, H], [0, H]]);
  if (op.rise) {
    // The arched head: glass on the same frame, the arch's fan above the transom.
    const steps = 10;
    const pts: V2[] = [[op.u0, op.y1], [op.u1, op.y1]];
    for (let i = 1; i < steps; i++) {
      const t = (i / steps) * Math.PI;
      pts.push([(op.u0 + op.u1) / 2 + (Math.cos(t) * W) / 2, op.y1 + Math.sin(t) * op.rise]);
    }
    wallPolygon(mb, w, pts, mb.tag as Tag, -depth, (u, y) => [u - op.u0, y - op.y0]);
  }
  mb.floodlit = floodlit;
}

/** Round-headed opening outline for wallFace: academyKit's pointed head with a rise of half the width is near round. */
export const roundHead = (u0: number, u1: number, y0: number, y1: number): Opening => ({ u0, u1, y0, y1, rise: (u1 - u0) / 2 });

export interface WindowStyle {
  /** Stone surround: width of the frame band (0 for none), and how far it stands out. */
  surround: number;
  /** 'tri' and 'seg' pediments, 'hood' a straight cornice on consoles, 'key' a keystone only, or none. */
  head: 'tri' | 'seg' | 'hood' | 'key' | 'none';
  /** Glass frame color (FRAME). */
  frame: number;
  /** How deep the glass sits behind the face. */
  depth: number;
  /** A sill under it. */
  sill: boolean;
  /** Palette of the trim. */
  trim: number;
}

/** A window's trim (the opening itself is cut by the wall face): reveals, glass, surround, sill, head. */
export function windowTrim(b: Builders, w: Wall, op: Opening, s: WindowStyle, wallPal: number): void {
  const mb = b.stone;
  const t = trimTag(s.trim);
  reveal(mb, w, op, s.depth, revealTag(wallPal), false);
  glassPane(mb, w, op, s.depth - 0.02, s.frame);
  const sw = s.surround;
  const top = op.y1 + (op.rise ?? 0);
  if (sw > 0) {
    // The architrave in two steps: a flat band, and a bead standing further out round the opening.
    const o = 0.07;
    const bead = Math.min(0.065, sw * 0.45);
    fbox(mb, w, op.u0 - sw, op.u0, op.y0, op.y1, 0, o, t);
    fbox(mb, w, op.u1, op.u1 + sw, op.y0, op.y1, 0, o, t);
    const dm = det(b);
    fbox(dm, w, op.u0 - bead, op.u0, op.y0, op.y1, o, o + 0.06, t);
    fbox(dm, w, op.u1, op.u1 + bead, op.y0, op.y1, o, o + 0.06, t);
    if (!op.rise) {
      // Eared top corners under the heavier heads.
      const ear = s.head === 'hood' || s.head === 'tri' ? 0.08 : 0;
      fbox(mb, w, op.u0 - sw - ear, op.u1 + sw + ear, op.y1, op.y1 + sw, 0, o, t);
      if (ear) {
        fbox(dm, w, op.u0 - sw - ear, op.u0 - sw, op.y1 - 0.16, op.y1, 0, o, t);
        fbox(dm, w, op.u1 + sw, op.u1 + sw + ear, op.y1 - 0.16, op.y1, 0, o, t);
      }
      fbox(dm, w, op.u0 - bead, op.u1 + bead, op.y1, op.y1 + bead, o, o + 0.06, t);
    } else {
      archBand(mb, w, op, sw, o, t);
      archBand(dm, w, op, bead, o + 0.06, t, o);
    }
  }
  if (s.sill) {
    // A sill on two small corbels.
    fbox(mb, w, op.u0 - sw - 0.1, op.u1 + sw + 0.1, op.y0 - 0.12, op.y0, 0, 0.17, t);
    const dm = det(b);
    fbox(dm, w, op.u0 - sw - 0.06, op.u1 + sw + 0.06, op.y0 - 0.17, op.y0 - 0.12, 0, 0.11, t);
    for (const u of [op.u0 - sw * 0.5, op.u1 + sw * 0.5]) fbox(dm, w, u - 0.075, u + 0.075, op.y0 - 0.38, op.y0 - 0.17, 0, 0.1, t);
  }
  const uc = (op.u0 + op.u1) / 2;
  const hw = (op.u1 - op.u0) / 2 + sw + 0.1;
  const y = top + (sw > 0 && !op.rise ? sw : 0.05);
  const consoles = (dy: number) => {
    // Scrolled consoles at the ends of a head: a deeper block over a slimmer one.
    const dm = det(b);
    for (const u of [uc - hw + 0.09, uc + hw - 0.09]) {
      fbox(dm, w, u - 0.085, u + 0.085, y - 0.18 + dy, y + dy, 0, 0.18, t);
      fbox(dm, w, u - 0.065, u + 0.065, y - 0.46 + dy, y - 0.18 + dy, 0, 0.11, t);
    }
  };
  if (s.head === 'tri') {
    fullPediment(mb, w, uc, hw, y, 0.48, 0.06, 0.22, 0.12, t);
    if (sw > 0 && !op.rise) consoles(0);
  } else if (s.head === 'seg') {
    fbox(mb, w, uc - hw, uc + hw, y, y + 0.12, 0, 0.2, t);
    segmentHood(mb, w, uc, hw, y + 0.12, 0.28, 0.2, t);
  } else if (s.head === 'hood') {
    // A straight cornice: frieze, bed moulding and an overhanging slab, on consoles.
    fbox(mb, w, uc - hw - 0.09, uc + hw + 0.09, y + 0.12, y + 0.26, 0, 0.26, t);
    fbox(mb, w, uc - hw - 0.03, uc + hw + 0.03, y + 0.05, y + 0.12, 0, 0.18, t);
    fbox(mb, w, uc - hw, uc + hw, y, y + 0.05, 0, 0.11, t);
    consoles(0.05);
  } else if (s.head === 'key') {
    // A keystone, wider at the top.
    fbox(mb, w, uc - 0.16, uc + 0.16, top + 0.1, top + 0.3, 0, 0.15, t);
    fbox(det(b), w, uc - 0.12, uc + 0.12, top - 0.06, top + 0.1, 0, 0.12, t);
  }
}

/** A band of stone round an arched head, `sw` wide, `o` out. */
function archBand(mb: MeshBuilder, w: Wall, op: Opening, sw: number, o: number, t: Tag, o0 = 0): void {
  mb.tag = t;
  const W = op.u1 - op.u0;
  const r0 = W / 2;
  const r1 = r0 + sw;
  const uc = (op.u0 + op.u1) / 2;
  const steps = 10;
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI;
    const a1 = ((i + 1) / steps) * Math.PI;
    const p = (a: number, r: number, oo: number): V3 => w.p3(uc + Math.cos(a) * r, op.y1 + Math.sin(a) * r * ((op.rise ?? r0) / r0), oo);
    mb.face([p(a0, r0, o), p(a0, r1, o), p(a1, r1, o), p(a1, r0, o)], w.n3, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const am = (a0 + a1) / 2;
    const nOut: V3 = [w.dir[0] * Math.cos(am), Math.sin(am), w.dir[1] * Math.cos(am)];
    mb.face([p(a0, r1, o0), p(a1, r1, o0), p(a1, r1, o), p(a0, r1, o)], nOut, [[0, 0], [1, 0], [1, o - o0], [0, o - o0]]);
  }
}

/** A segmental hood: a low arc of stone over a window, `o` out. */
export function segmentHood(mb: MeshBuilder, w: Wall, uc: number, hw: number, y: number, rise: number, o: number, t: Tag): void {
  mb.tag = t;
  const steps = 8;
  const r = (hw * hw + rise * rise) / (2 * rise);
  const a = Math.asin(Math.min(1, hw / r));
  const p = (k: number, dy: number, oo: number): V3 => {
    const ang = -a + (2 * a * k) / steps;
    return w.p3(uc + Math.sin(ang) * r, y + Math.cos(ang) * r - (r - rise) + dy, oo);
  };
  for (let k = 0; k < steps; k++) {
    mb.face([p(k, -0.12, o), p(k + 1, -0.12, o), p(k + 1, 0, o), p(k, 0, o)], w.n3, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    mb.face([p(k, 0, 0), p(k + 1, 0, 0), p(k + 1, 0, o), p(k, 0, o)], [0, 1, 0], [[0, 0], [1, 0], [1, o], [0, o]]);
  }
  // Fill under the arc down to the base bar.
  const pts: V2[] = [[uc - hw, y - 0.001], [uc + hw, y - 0.001]];
  for (let k = steps - 1; k >= 1; k--) {
    const ang = -a + (2 * a * k) / steps;
    pts.push([uc + Math.sin(ang) * r, Math.max(y + 0.01, y + Math.cos(ang) * r - (r - rise) - 0.12)]);
  }
  wallPolygon(mb, w, pts, t, o * 0.6);
}

/** A stone string course or cornice: profile points (out, up) from its foot at the wall. */
export const PROFILE = {
  belt: [[0, 0], [0.1, 0], [0.12, 0.06], [0.1, 0.16], [0, 0.18]] as V2[],
  band: [[0, 0], [0.06, 0], [0.06, 0.3], [0, 0.3]] as V2[],
  cornice: [[0, 0], [0.12, 0.02], [0.2, 0.16], [0.24, 0.2], [0.5, 0.3], [0.62, 0.42], [0.66, 0.52], [0.62, 0.58], [0, 0.6]] as V2[],
  bigCornice: [[0, 0], [0.15, 0.04], [0.25, 0.22], [0.32, 0.26], [0.7, 0.42], [0.86, 0.6], [0.9, 0.74], [0.85, 0.8], [0, 0.82]] as V2[],
  plinth: [[0, 0], [0.12, 0], [0.12, 0.6], [0.06, 0.7], [0, 0.72]] as V2[],
};

export function course(b: Builders, w: Wall, u0: number, u1: number, y: number, profile: V2[], pal: number, m0 = 0, m1 = 0): void {
  moulding(b.stone, w, u0, u1, y, profile, trimTag(pal), m0, m1, m0 === 0 && m1 === 0);
}

/** Miter factors for a run meeting the next wall at a corner: the end shifts this much along per meter out. */
export function miter(a: Wall, b: Wall): number {
  // Half the turning angle between the two directions.
  const cross = a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0];
  const dot = a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1];
  const turn = Math.atan2(cross, dot);
  return -Math.tan(turn / 2);
}

/**
 * An iron railing panel from (u0, y) to (u1, y), `h` tall, `o` out from the
 * wall (on its own, a free run from point to point if `w` is null).
 */
export function railing(mb: MeshBuilder, a: V3, b: V3, h: number, pattern: number, panel = 1.2): void {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (len < 0.05) return;
  const n = Math.max(1, Math.round(len / panel));
  mb.tag = [pattern, len / n, h, 0];
  const nx = (b[2] - a[2]) / len;
  const nz = -(b[0] - a[0]) / len;
  mb.face([[a[0], a[1], a[2]], [b[0], b[1], b[2]], [b[0], b[1] + h, b[2]], [a[0], a[1] + h, a[2]]], [nx, 0, nz], [[0, 0], [len, 0], [len, h], [0, h]]);
}

/** A balcony: a stone slab on two consoles, `depth` out, with an iron railing round its edge. */
export function balcony(b: Builders, w: Wall, u0: number, u1: number, y: number, depth: number, pal: number, pattern: number = IRON.lattice): void {
  const t = trimTag(pal);
  fbox(b.stone, w, u0, u1, y - 0.16, y, 0, depth, t, false);
  // A moulding under the slab's edge.
  const dm = det(b);
  fbox(dm, w, u0 + 0.05, u1 - 0.05, y - 0.25, y - 0.16, 0, depth - 0.06, t);
  // Scrolled consoles: stepped blocks tapering back to the wall, a third under the wide ones.
  const us = [u0 + 0.3, u1 - 0.3];
  if (u1 - u0 > 2.6) us.push((u0 + u1) / 2);
  for (const u of us) {
    fbox(b.stone, w, u - 0.11, u + 0.11, y - 0.45, y - 0.25, 0, depth * 0.85, t);
    fbox(dm, w, u - 0.1, u + 0.1, y - 0.64, y - 0.45, 0, depth * 0.52, t);
    fbox(dm, w, u - 0.08, u + 0.08, y - 0.8, y - 0.64, 0, 0.22, t);
  }
  const h = 0.95;
  const p = (u: number, o: number): V3 => w.p3(u, y, o);
  railing(b.iron, p(u0 + 0.04, 0.02), p(u0 + 0.04, depth - 0.04), h, pattern);
  railing(b.iron, p(u0 + 0.04, depth - 0.04), p(u1 - 0.04, depth - 0.04), h, pattern);
  railing(b.iron, p(u1 - 0.04, depth - 0.04), p(u1 - 0.04, 0.02), h, pattern);
}

/** A French balcony: a shallow iron grille across the lower part of a tall window, on a thin ledge. */
export function frenchBalcony(b: Builders, w: Wall, u0: number, u1: number, y: number, pal: number, pattern: number = IRON.lattice): void {
  fbox(b.stone, w, u0 - 0.1, u1 + 0.1, y - 0.12, y, 0, 0.3, trimTag(pal));
  const p = (u: number, o: number): V3 => w.p3(u, y, o);
  railing(b.iron, p(u0 - 0.05, 0.02), p(u0 - 0.05, 0.27), 0.9, pattern);
  railing(b.iron, p(u0 - 0.05, 0.27), p(u1 + 0.05, 0.27), 0.9, pattern);
  railing(b.iron, p(u1 + 0.05, 0.27), p(u1 + 0.05, 0.02), 0.9, pattern);
}

/** A curved (half-oval) balcony centered at uc on the wall: slab, soffit and a railing round it. */
export function roundBalcony(b: Builders, w: Wall, uc: number, hw: number, y: number, depth: number, pal: number, pattern: number = IRON.balusters): void {
  const mb = b.stone;
  mb.tag = trimTag(pal);
  const steps = 12;
  const pt = (k: number, o: number, yy: number, grow = 0): V3 => {
    const a = (k / steps) * Math.PI;
    return w.p3(uc + Math.cos(a) * (hw + grow), yy, Math.sin(a) * (depth + grow) + o);
  };
  const center = (yy: number): V3 => w.p3(uc, yy, 0);
  for (let k = 0; k < steps; k++) {
    // Top and soffit.
    mb.face([center(y), pt(k, 0, y), pt(k + 1, 0, y)], [0, 1, 0], [[0, 0], [1, 0], [1, 1]]);
    mb.face([center(y - 0.2), pt(k, 0, y - 0.2), pt(k + 1, 0, y - 0.2)], [0, -1, 0], [[0, 0], [1, 0], [1, 1]]);
    // The slab's edge, facing out.
    const am = ((k + 0.5) / steps) * Math.PI;
    const nOut: V3 = [w.dir[0] * Math.cos(am) * depth + w.out[0] * Math.sin(am) * hw, 0, w.dir[1] * Math.cos(am) * depth + w.out[1] * Math.sin(am) * hw];
    mb.face([pt(k, 0, y - 0.2), pt(k + 1, 0, y - 0.2), pt(k + 1, 0, y), pt(k, 0, y)], nOut, [[0, 0], [1, 0], [1, 0.2], [0, 0.2]]);
  }
  for (let k = 0; k < steps; k++) railing(b.iron, pt(k, 0, y, -0.05), pt(k + 1, 0, y, -0.05), 1.0, pattern, 0.6);
}

/** A flat wall band from u0 to u1, y0 to y1, with openings cut out (the stone between the windows). */
export function band(b: Builders, w: Wall, u0: number, u1: number, y0: number, y1: number, holes: Opening[], pal: number, courseH = 0.42, rustic = 0): void {
  wallFace(b.stone, w, u0, u1, y0, y1, holes, wallTag(pal, courseH, rustic));
}

/** A shop sign: a box on the wall from u0 to u1, y0 to y1, `o` out, showing atlas sign `sign`. */
export function sign(mb: MeshBuilder, w: Wall, u0: number, u1: number, y0: number, y1: number, o: number, index: number): void {
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  // The box behind the face (its front a few centimeters back, so the two never fight for depth).
  fbox(mb, w, u0 - 0.03, u1 + 0.03, y0 - 0.03, y1 + 0.03, Math.min(0, o - 0.12), o - 0.03, [BK.metal, 11, 0, 0]);
  mb.tag = [BK.sign, index, 0, 0];
  // Seen from the street, u runs to the left: the texture runs from u1 to u0.
  mb.face([w.p3(u0, y0, o), w.p3(u1, y0, o), w.p3(u1, y1, o), w.p3(u0, y1, o)], w.n3, [[1, 0], [0, 0], [0, 1], [1, 1]]);
  mb.floodlit = floodlit;
}
