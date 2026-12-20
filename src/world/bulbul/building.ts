import { fbox, Wall } from '../landmarks/academyKit';
import type { V2, V3 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildFront, type FrontSpec } from './facade';
import { glassPane, segmentHood, trimTag, type Builders } from './kit';
import { BK, FRAME } from './material';

/**
 * One building (or one part of a block): its outline, walked with the street
 * on the right; the street fronts along runs of it, each with its facade; plain
 * courtyard walls with painted windows along the rest; a flat roof, and a
 * mansard with dormers over the fronts if asked.
 */
export interface Part {
  ring: V2[];
  /** Courtyards and light wells, walked with the courtyard on the right. */
  holes?: V2[][];
  /** Ground level of the fronts. */
  base: number;
  /** Street fronts: from ring point `from` to `to` (past the end wraps round). */
  fronts: { from: number; to: number; spec: FrontSpec }[];
  /** Roof level where no front sets it. */
  top?: number;
  back: { pal: number; storey: number; bay: number };
  /** Edges (by their first point) the caller draws itself: no courtyard wall there. */
  custom?: number[];
  mansard?: { h: number; d: number; bay: number; pal: number };
}

/** The ground under a run of points, lowest, less a little so no gap shows. */
export function frontBase(terrain: Terrain, pts: V2[]): number {
  let min = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    for (let t = 0; t <= 1; t += 0.125) {
      const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t;
      const z = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
      min = Math.min(min, terrain.heightAt(x, z));
    }
  }
  return min - 0.1;
}

export function insideRing(x: number, z: number, ring: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether walking the ring keeps its inside on the left (the walls' outward side, to the right, faces out). */
function facesOut(ring: V2[]): boolean {
  // The longest edge's middle, a step to its right.
  let best = 0;
  let bi = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const c = ring[(i + 1) % ring.length];
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l > best) [best, bi] = [l, i];
  }
  const a = ring[bi];
  const c = ring[(bi + 1) % ring.length];
  const dx = (c[0] - a[0]) / best;
  const dz = (c[1] - a[1]) / best;
  return !insideRing((a[0] + c[0]) / 2 + dz * 0.05, (a[1] + c[1]) / 2 - dx * 0.05, ring);
}

const run = (ring: V2[], from: number, to: number): V2[] => {
  const out: V2[] = [];
  for (let i = from; i <= to; i++) out.push(ring[i % ring.length]);
  return out;
};

/** Draws a part; returns its roof level. */
export function buildPart(b: Builders, p: Part): number {
  const n = p.ring.length;
  if (import.meta.env.DEV && !facesOut(p.ring)) console.warn('bulbul: a part outline runs the wrong way round', p.ring[0]);
  // Courtyards are walked with the courtyard on the right: their walls face into it.
  const holes = (p.holes ?? []).map((h) => (facesOut(h) ? h.slice().reverse() : h));
  const fronted = new Set<number>();
  let roof = p.top ?? 0;
  const frontWalls: { w: Wall; roof: number }[] = [];
  for (const f of p.fronts) {
    const pts = run(p.ring, f.from, f.to);
    const top = buildFront(b, pts, p.base, f.spec);
    const r = top + f.spec.cornice[f.spec.cornice.length - 1][1] - 0.02;
    roof = Math.max(roof, r);
    for (let i = f.from; i < f.to; i++) {
      fronted.add(i % n);
      frontWalls.push({ w: new Wall(p.ring[i % n], p.ring[(i + 1) % n]), roof: r });
    }
  }
  // Courtyard and party walls.
  const backWall = (a: V2, c: V2, s0: number) => {
    const w = new Wall(a, c, s0);
    const mb = b.stone;
    mb.tag = [BK.back, p.back.pal, p.back.storey, p.back.bay];
    const y0 = p.base - 1.5;
    const y1 = roof + 0.35;
    mb.face([w.p3(0, y0), w.p3(w.len, y0), w.p3(w.len, y1), w.p3(0, y1)], w.n3, [[s0, y0 - p.base], [s0 + w.len, y0 - p.base], [s0 + w.len, y1 - p.base], [s0, y1 - p.base]]);
    // A coping along the top.
    fbox(mb, w, 0, w.len, y1, y1 + 0.08, -0.35, 0.05, trimTag(p.back.pal));
    return w.len;
  };
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (fronted.has(i) || p.custom?.includes(i)) continue;
    s += backWall(p.ring[i], p.ring[(i + 1) % n], s);
  }
  for (const h of holes) {
    for (let i = 0; i < h.length; i++) s += backWall(h[i], h[(i + 1) % h.length], s);
  }
  // The flat roof.
  b.stone.tag = [BK.roof, 0, 0, 0];
  const floodlit = b.stone.floodlit;
  b.stone.floodlit = false;
  b.stone.cap(p.ring, roof, true, holes);
  b.stone.floodlit = floodlit;
  if (p.mansard) for (const { w, roof: r } of frontWalls) mansard(b, w, r, p.mansard);
  return roof;
}

/**
 * A mansard over a front wall: a steep slate slope rising back from behind the
 * parapet, a flat top, arched dormers standing out of the slope every bay.
 */
function mansard(b: Builders, w: Wall, y: number, m: NonNullable<Part['mansard']>): void {
  const mb = b.stone;
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  const o0 = -0.45;
  const o1 = o0 - m.d;
  const top = y + m.h;
  const back = o1 - 2.2;
  const L = w.len;
  // Inset at the ends so neighbouring walls' mansards don't cross.
  const e0 = Math.min(m.d, L * 0.2);
  const q = (u: number, yy: number, o: number): V3 => w.p3(u, yy, o);
  const slope = Math.hypot(m.d, m.h);
  const n: V3 = [w.out[0] * (m.h / slope), m.d / slope, w.out[1] * (m.h / slope)];
  mb.tag = [BK.roof, 2, 0, 0];
  mb.face([q(0, y, o0), q(L, y, o0), q(L - e0, top, o1), q(e0, top, o1)], n, [[0, 0], [L, 0], [L - e0, slope], [e0, slope]]);
  // Hips at the ends.
  const sideN = (sgn: number): V3 => [-w.dir[0] * sgn * 0.8, 0.6, -w.dir[1] * sgn * 0.8];
  mb.face([q(0, y, o0), q(e0, top, o1), q(e0, top, back), q(0, y, back)], sideN(1), [[0, 0], [slope, 0], [slope, 2.2], [0, 2.2]]);
  mb.face([q(L, y, o0), q(L, y, back), q(L - e0, top, back), q(L - e0, top, o1)], sideN(-1), [[0, 0], [2.2, 0], [2.2, slope], [0, slope]]);
  // The flat top.
  mb.tag = [BK.roof, 1, 0, 0];
  mb.face([q(e0, top, o1), q(L - e0, top, o1), q(L - e0, top, back), q(e0, top, back)], [0, 1, 0], [[e0, 0], [L - e0, 0], [L - e0, 2.2], [e0, 2.2]]);
  // Its back, down to the roof.
  mb.tag = [BK.back, m.pal, 50, 50];
  mb.face([q(L, y, back), q(0, y, back), q(e0, top, back), q(L - e0, top, back)], [-w.out[0], 0, -w.out[1]], [[0, 0], [L, 0], [L - e0, m.h], [e0, m.h]]);
  mb.floodlit = floodlit;
  // Dormers.
  const usable = L - 2 * e0 - 1.0;
  const count = Math.floor(usable / m.bay);
  if (count < 1) return;
  const gap = usable / count;
  const t = trimTag(m.pal);
  for (let i = 0; i < count; i++) {
    const uc = e0 + 0.5 + gap * (i + 0.5);
    const of = o0 - m.d * 0.18;
    const y0 = y + m.h * 0.12;
    const y1 = y + m.h * 0.72;
    const hw = 0.75;
    // The dormer's cheeks and face: a box reaching back into the slope.
    fbox(mb, w, uc - hw, uc + hw, y0, y1, o1 - 0.2, of, t);
    const face = new Wall(w.at(uc - hw, of), w.at(uc + hw, of));
    glassPane(mb, face, { u0: 0.22, u1: 2 * hw - 0.22, y0: y0 + 0.25, y1: y1 - 0.5, rise: hw - 0.22 }, -0.01, FRAME.white);
    // An arched hood on top, and its little roof running back.
    segmentHood(mb, face, hw, hw + 0.08, y1, 0.42, 0.12, t);
    mb.tag = [BK.roof, 1, 0, 0];
    const fq = (u: number, yy: number, o: number): V3 => w.p3(uc + u, yy, o);
    mb.face([fq(-hw, y1, of), fq(hw, y1, of), fq(hw, y1 + 0.3, o1 - 0.2), fq(-hw, y1 + 0.3, o1 - 0.2)], [0, 1, 0], [[0, 0], [1.5, 0], [1.5, 1], [0, 1]]);
  }
}
