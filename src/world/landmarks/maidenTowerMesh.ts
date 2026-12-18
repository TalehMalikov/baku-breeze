import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';
import type { V2, V3 } from './meshBuilder';

/**
 * Indexed triangles for the Maiden Tower's walls, which are fine grids (every
 * stone course is three rows of vertices). Same attributes as MeshBuilder
 * (position, normal, uv, glow) so its output can be appended. Normals are
 * given per vertex, never derived from the triangles, and triangles are wound
 * to face the way their vertex normals point.
 */
export class SurfaceBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uvs: number[] = [];
  private readonly glow: number[] = [];
  private readonly index: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.index.length / 3;
  }

  vertex(p: V3, n: V3, u: number, v: number, glow: number): number {
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 1e-9)) n = [0, 1, 0];
    else n = [n[0] / l, n[1] / l, n[2] / l];
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    this.glow.push(glow);
    return this.pos.length / 3 - 1;
  }

  /** One triangle, skipped if it has no area; wound to face along its vertex normals. */
  tri(a: number, b: number, c: number): void {
    const P = this.pos;
    const N = this.nor;
    const ux = P[b * 3] - P[a * 3];
    const uy = P[b * 3 + 1] - P[a * 3 + 1];
    const uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3];
    const vy = P[c * 3 + 1] - P[a * 3 + 1];
    const vz = P[c * 3 + 2] - P[a * 3 + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (Math.hypot(cx, cy, cz) < 1e-9) return;
    const nx = N[a * 3] + N[b * 3] + N[c * 3];
    const ny = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1];
    const nz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) this.index.push(a, c, b);
    else this.index.push(a, b, c);
  }

  /** A quad a-b-c-d (in order around it). */
  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /**
   * Appends non-indexed MeshBuilder output, rescaling its meter UVs for a
   * texture laid out per tile (u) and per course (v).
   */
  append(geometry: BufferGeometry, uScale = 1, vScale = 1): void {
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const gl = geometry.getAttribute('glow');
    const base = this.vertexCount;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.uvs.push(uv.getX(i) * uScale, uv.getY(i) * vScale);
      this.glow.push(gl ? gl.getX(i) : -1);
      this.index.push(base + i);
    }
    geometry.dispose();
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('glow', new Float32BufferAttribute(this.glow, 1));
    g.setIndex(new Uint32BufferAttribute(this.index, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Deterministic random numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sampled plan line: points, outward horizontal normals, meters along, and where faces break (hard corners). */
export interface PlanLine {
  pts: V2[];
  normals: V2[];
  s: number[];
  /** breakAfter[i]: no wall between point i and i + 1 (they are the two copies of a hard corner). */
  breakAfter: boolean[];
}

const sub2 = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len2 = (a: V2) => Math.hypot(a[0], a[1]);
const norm2 = (a: V2): V2 => {
  const l = len2(a) || 1;
  return [a[0] / l, a[1] / l];
};
/** Outward normal of a direction for lines traversed with the inside on the left in x/z (as offsetRing). */
const outward = (d: V2): V2 => [d[1], -d[0]];

/**
 * Samples an open polyline of corner points into a plan line. Each corner gets
 * a fillet of its radius (0 = a hard corner, split into two copies so each face
 * keeps its own normal). `steps[i]` samples the straight run from corner i to
 * i + 1, `arcSteps` each fillet: the counts never depend on the corners'
 * positions, so lines built at different heights line up as a grid.
 */
export function planLine(corners: V2[], radii: number[], steps: number[], arcSteps: number): PlanLine {
  const n = corners.length;
  // Fillet tangent points per corner: [in, out, center, arc start angle, sweep].
  type Fillet = { a: V2; b: V2; c: V2 | null; r: number };
  const fil: Fillet[] = corners.map((p, i) => {
    if (i === 0 || i === n - 1 || radii[i] <= 0) return { a: p, b: p, c: null, r: 0 };
    const d1 = norm2(sub2(p, corners[i - 1]));
    const d2 = norm2(sub2(corners[i + 1], p));
    const cos = Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1]));
    const turn = Math.acos(cos);
    if (turn < 1e-3) return { a: p, b: p, c: null, r: 0 };
    const cross = d1[0] * d2[1] - d1[1] * d2[0];
    const lim = Math.min(len2(sub2(p, corners[i - 1])), len2(sub2(corners[i + 1], p))) * 0.45;
    const t = Math.min(radii[i] * Math.tan(turn / 2), lim);
    const r = t / Math.tan(turn / 2);
    const a: V2 = [p[0] - d1[0] * t, p[1] - d1[1] * t];
    const b: V2 = [p[0] + d2[0] * t, p[1] + d2[1] * t];
    // Center: from a, perpendicular to d1 toward the turn.
    const side = cross > 0 ? 1 : -1;
    const c: V2 = [a[0] - d1[1] * r * side, a[1] + d1[0] * r * side];
    return { a, b, c, r };
  });
  const pts: V2[] = [];
  const normals: V2[] = [];
  const breakAfter: boolean[] = [];
  const push = (p: V2, nrm: V2, brk = false) => {
    pts.push(p);
    normals.push(nrm);
    breakAfter.push(brk);
  };
  for (let i = 0; i < n - 1; i++) {
    const from = fil[i].b;
    const to = fil[i + 1].a;
    const d = norm2(sub2(corners[i + 1], corners[i]));
    const nrm = outward(d);
    const k = Math.max(steps[i], 1);
    for (let j = 0; j < k; j++) {
      const t = j / k;
      push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t], nrm);
    }
    // The corner at i + 1: a fillet arc, a hard corner (two copies), or the end.
    const f = fil[i + 1];
    if (i + 1 === n - 1) {
      push(to, nrm);
    } else if (f.c) {
      const c = f.c;
      const a0 = Math.atan2(f.a[1] - c[1], f.a[0] - c[0]);
      let a1 = Math.atan2(f.b[1] - c[1], f.b[0] - c[0]);
      while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
      while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
      const dNext = norm2(sub2(corners[i + 2], corners[i + 1]));
      for (let j = 0; j < arcSteps; j++) {
        const t = j / arcSteps;
        const ang = a0 + (a1 - a0) * t;
        const p: V2 = [c[0] + Math.cos(ang) * f.r, c[1] + Math.sin(ang) * f.r];
        // Normal blends from this face's to the next face's (exact for a circular fillet).
        const nb = norm2([nrm[0] * (1 - t) + outward(dNext)[0] * t, nrm[1] * (1 - t) + outward(dNext)[1] * t]);
        push(p, nb);
      }
    } else {
      push(to, nrm, true);
      // The copy that starts the next face is pushed by the next run (its j = 0).
    }
  }
  // Smooth the normals at the joins between straight runs and arcs (not across breaks).
  const s: number[] = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + (breakAfter[i - 1] ? 0 : len2(sub2(pts[i], pts[i - 1]))));
  return { pts, normals, s, breakAfter };
}

/** Intersection of lines p + t * d and q + u * e (assumed not parallel). */
export function intersect(p: V2, d: V2, q: V2, e: V2): V2 {
  const den = d[0] * e[1] - d[1] * e[0];
  const t = Math.abs(den) < 1e-12 ? 0 : ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}
