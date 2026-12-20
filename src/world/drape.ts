import { BufferGeometry, Float32BufferAttribute, type Color } from 'three';
import type { Terrain } from './terrain';

const MAX_POINTS = 16; // a triangle clipped by a cell and its diagonal has at most 8 corners

/** Ground another model covers (the DriveAtBaku district): drapes leave it bare. */
export interface DrapeHole {
  box: { x0: number; z0: number; x1: number; z1: number };
  /** The parts of a convex polygon (flat x, z) outside the hole, as convex polygons of the same winding. */
  outside(poly: number[]): number[][];
}
let hole: DrapeHole | null = null;

/** Leaves the hole out of every drape built from now on (null for none). */
export function setDrapeHole(h: DrapeHole | null): void {
  hole = h;
}

/** The hole drapes leave now, so a landmark laying its own ground inside it can lift it and put it back. */
export function drapeHole(): DrapeHole | null {
  return hole;
}

/**
 * Ground a landmark digs into (a cutting below the terrain, such as the
 * funicular's): drapes leave these convex polygons bare, and the landmark
 * draws its own floor and walls there.
 */
const cuts: { poly: number[]; x0: number; z0: number; x1: number; z1: number }[] = [];

/** Leaves a convex polygon (flat x, z, either winding) out of every drape built from now on. */
export function addDrapeCut(poly: readonly number[]): void {
  const n = poly.length / 2;
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += poly[j * 2] * poly[i * 2 + 1] - poly[i * 2] * poly[j * 2 + 1];
  // Counterclockwise, so each edge has the cut on its left.
  const ccw: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = area < 0 ? n - 1 - k : k;
    ccw.push(poly[i * 2], poly[i * 2 + 1]);
  }
  const xs = ccw.filter((_, i) => i % 2 === 0);
  const zs = ccw.filter((_, i) => i % 2 === 1);
  cuts.push({ poly: ccw, x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) });
}

function bounds(poly: ArrayLike<number>, n: number): [number, number, number, number] {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (let k = 0; k < n; k++) {
    x0 = Math.min(x0, poly[k * 2]);
    x1 = Math.max(x1, poly[k * 2]);
    z0 = Math.min(z0, poly[k * 2 + 1]);
    z1 = Math.max(z1, poly[k * 2 + 1]);
  }
  return [x0, z0, x1, z1];
}

function nearCut(poly: ArrayLike<number>, n: number): boolean {
  if (!cuts.length) return false;
  const [x0, z0, x1, z1] = bounds(poly, n);
  return cuts.some((c) => x1 > c.x0 && x0 < c.x1 && z1 > c.z0 && z0 < c.z1);
}

function nearDistrict(poly: ArrayLike<number>, n: number): boolean {
  if (!hole) return false;
  const [x0, z0, x1, z1] = bounds(poly, n);
  return x1 > hole.box.x0 && x0 < hole.box.x1 && z1 > hole.box.z0 && z0 < hole.box.z1;
}

function nearHole(poly: ArrayLike<number>, n: number): boolean {
  return nearDistrict(poly, n) || nearCut(poly, n);
}

/** The parts of a convex polygon outside every cut, as convex polygons of the same winding. */
function outsideCuts(poly: number[]): number[][] {
  let pieces = [poly];
  for (const c of cuts) {
    const next: number[][] = [];
    for (const piece of pieces) {
      const [x0, z0, x1, z1] = bounds(piece, piece.length / 2);
      if (!(x1 > c.x0 && x0 < c.x1 && z1 > c.z0 && z0 < c.z1)) {
        next.push(piece);
        continue;
      }
      // Outside the first edge, or inside it and outside the second, and so on; what is inside them all goes.
      let rest = piece;
      const n = c.poly.length / 2;
      for (let k = 0; k < n && rest.length >= 6; k++) {
        const ax = c.poly[k * 2];
        const az = c.poly[k * 2 + 1];
        const q = (k + 1) % n;
        const ex = c.poly[q * 2] - ax;
        const ez = c.poly[q * 2 + 1] - az;
        // Inside (on the left): ex * (z - az) - ez * (x - ax) >= 0.
        const out = clipArray(rest, ez, -ex, ex * az - ez * ax);
        if (out.length >= 6) next.push(out);
        rest = clipArray(rest, -ez, ex, ez * ax - ex * az);
      }
    }
    pieces = next;
  }
  return pieces;
}

function clipArray(poly: number[], a: number, b: number, c: number): number[] {
  const n = poly.length / 2;
  const src = Float64Array.from(poly);
  const dst = new Float64Array((n + 2) * 2);
  const m = clip(src, n, a, b, c, dst);
  return Array.from(dst.subarray(0, m * 2));
}

/**
 * Lays flat shapes (given in x/z) onto the terrain. Each triangle is cut along
 * the terrain's grid lines and cell diagonals, so every piece lies in one
 * terrain triangle and sits exactly on (or a fixed lift above) the surface.
 */
export class DrapeBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  /** Per vertex: surface kind (see GROUND_KIND), meters along a road, -1..1 across it, half its width. */
  readonly surface: number[] = [];
  private kind = 0;
  private half = 0;
  /** The triangle being draped and its road coordinates, for interpolating them at every piece's corners. */
  private readonly tri = new Float64Array(6);
  private readonly triUV = new Float64Array(6);
  private hasUV = false;
  private r = 1;
  private g = 1;
  private b = 1;
  private readonly bufA = new Float64Array(MAX_POINTS * 2);
  private readonly bufB = new Float64Array(MAX_POINTS * 2);
  private readonly strip = new Float64Array(MAX_POINTS * 2);
  private readonly cell = new Float64Array(MAX_POINTS * 2);
  private readonly piece = new Float64Array(MAX_POINTS * 2);
  private readonly nrm: number[] = [0, 0, 0];

  constructor(
    private readonly terrain: Terrain,
    private readonly lift: number,
    private readonly withColors: boolean,
  ) {}

  setColor(c: Color): void {
    this.r = c.r;
    this.g = c.g;
    this.b = c.b;
  }

  /** Surface kind for the following triangles, and the half width of the road they belong to. */
  setSurface(kind: number, half = 0): void {
    this.kind = kind;
    this.half = half;
  }

  /** Drapes a road triangle with (along, across) coordinates at its corners. */
  roadTriangle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, uv: readonly number[]): void {
    this.tri.set([ax, az, bx, bz, cx, cz]);
    this.triUV.set(uv);
    this.hasUV = true;
    this.triangle(ax, az, bx, bz, cx, cz);
    this.hasUV = false;
  }

  /** Drapes one triangle (any winding); the result faces up. */
  triangle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): void {
    const t = this.terrain;
    const tri = this.bufA;
    tri[0] = ax;
    tri[1] = az;
    // Wind so the y component of (b - a) x (c - a) is positive (facing up).
    if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) >= 0) {
      tri[2] = bx;
      tri[3] = bz;
      tri[4] = cx;
      tri[5] = cz;
    } else {
      tri[2] = cx;
      tri[3] = cz;
      tri[4] = bx;
      tri[5] = bz;
    }

    const j0 = t.row(Math.min(az, bz, cz));
    const j1 = t.row(Math.max(az, bz, cz));
    for (let j = j0; j <= j1; j++) {
      // Rows at the grid's edge keep whatever lies beyond it.
      let n = 3;
      let src = tri;
      if (j > 0) {
        n = clip(src, n, 0, 1, -t.zs[j], this.bufB);
        src = this.bufB;
      }
      if (j < t.nz - 2) {
        n = clip(src, n, 0, -1, t.zs[j + 1], this.strip);
        src = this.strip;
      } else if (src !== this.strip) {
        this.strip.set(src.subarray(0, n * 2));
      }
      if (n < 3) continue;

      let minX = Infinity;
      let maxX = -Infinity;
      for (let k = 0; k < n; k++) {
        minX = Math.min(minX, this.strip[k * 2]);
        maxX = Math.max(maxX, this.strip[k * 2]);
      }
      const i0 = t.col(minX);
      const i1 = t.col(maxX);
      for (let i = i0; i <= i1; i++) {
        let m = n;
        let s = this.strip;
        if (i > 0) {
          m = clip(s, m, 1, 0, -t.xs[i], this.bufB);
          s = this.bufB;
        }
        if (i < t.nx - 2) {
          m = clip(s, m, -1, 0, t.xs[i + 1], this.cell);
        } else {
          this.cell.set(s.subarray(0, m * 2));
        }
        if (m < 3) continue;
        this.cellPolygon(i, j, this.cell, m);
      }
    }
  }

  /** A whole terrain cell as its two triangles. */
  fullCell(i: number, j: number): void {
    const { xs, zs } = this.terrain;
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const z0 = zs[j];
    const z1 = zs[j + 1];
    const quad = [x0, z0, x0, z1, x1, z1, x1, z0];
    if (nearHole(quad, 4)) {
      this.cellPolygon(i, j, Float64Array.from(quad), 4);
      return;
    }
    this.emitTriangle(i, j, x0, z0, x1, z1, x1, z0);
    this.emitTriangle(i, j, x0, z0, x0, z1, x1, z1);
  }

  /** A convex polygon (facing up) inside cell (i, j): split along the diagonal, then emitted. */
  private cellPolygon(i: number, j: number, poly: Float64Array, n: number): void {
    if (nearHole(poly, n)) {
      const flat = Array.from(poly.subarray(0, n * 2));
      for (const part of hole && nearDistrict(poly, n) ? hole.outside(flat) : [flat]) {
        for (const piece of cuts.length ? outsideCuts(part) : [part]) {
          if (piece.length >= 6 && piece.length <= MAX_POINTS * 2) this.cellPiece(i, j, Float64Array.from(piece), piece.length / 2);
        }
      }
      return;
    }
    this.cellPiece(i, j, poly, n);
  }

  private cellPiece(i: number, j: number, poly: Float64Array, n: number): void {
    const { xs, zs } = this.terrain;
    const dx = xs[i + 1] - xs[i];
    const dz = zs[j + 1] - zs[j];
    // u - v >= 0 on the (i, j)-(i+1, j)-(i+1, j+1) side.
    const a = 1 / dx;
    const b = -1 / dz;
    const c = -xs[i] / dx + zs[j] / dz;
    for (const side of [1, -1]) {
      const m = clip(poly, n, a * side, b * side, c * side, this.piece);
      for (let k = 1; k + 1 < m; k++) {
        this.emitTriangle(i, j, this.piece[0], this.piece[1], this.piece[k * 2], this.piece[k * 2 + 1], this.piece[k * 2 + 2], this.piece[k * 2 + 3]);
      }
    }
  }

  private emitTriangle(i: number, j: number, ax: number, az: number, bx: number, bz: number, cx: number, cz: number): void {
    // Skip slivers left by clipping along a line.
    if (Math.abs((bz - az) * (cx - ax) - (bx - ax) * (cz - az)) < 1e-6) return;
    this.vertex(i, j, ax, az);
    this.vertex(i, j, bx, bz);
    this.vertex(i, j, cx, cz);
  }

  private vertex(i: number, j: number, x: number, z: number): void {
    const t = this.terrain;
    this.positions.push(x, t.heightIn(i, j, x, z) + this.lift, z);
    t.normalIn(i, j, x, z, this.nrm, 0);
    this.normals.push(this.nrm[0], this.nrm[1], this.nrm[2]);
    if (this.withColors) this.colors.push(this.r, this.g, this.b);
    let u = 0;
    let v = 0;
    if (this.hasUV) {
      // Barycentric coordinates of (x, z) in the original triangle.
      const [ax, az, bx, bz, cx, cz] = this.tri;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) > 1e-12) {
        const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
        const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
        const wc = 1 - wa - wb;
        const q = this.triUV;
        u = wa * q[0] + wb * q[2] + wc * q[4];
        v = wa * q[1] + wb * q[3] + wc * q[5];
      }
    }
    this.surface.push(this.kind, u, v, this.half);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    if (this.withColors) g.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    g.setAttribute('surface', new Float32BufferAttribute(this.surface, 4));
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Clips a convex polygon to the half-plane a*x + b*z + c >= 0 (Sutherland-Hodgman).
 * Returns the number of points written to dst.
 */
function clip(src: Float64Array, n: number, a: number, b: number, c: number, dst: Float64Array): number {
  let m = 0;
  for (let k = 0; k < n; k++) {
    const px = src[k * 2];
    const pz = src[k * 2 + 1];
    const q = k + 1 === n ? 0 : k + 1;
    const qx = src[q * 2];
    const qz = src[q * 2 + 1];
    const dp = a * px + b * pz + c;
    const dq = a * qx + b * qz + c;
    if (dp >= 0) {
      dst[m * 2] = px;
      dst[m * 2 + 1] = pz;
      m++;
    }
    if (dp >= 0 !== dq >= 0) {
      const s = dp / (dp - dq);
      dst[m * 2] = px + (qx - px) * s;
      dst[m * 2 + 1] = pz + (qz - pz) * s;
      m++;
    }
  }
  return m;
}
