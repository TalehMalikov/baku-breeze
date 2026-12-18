import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';
import type { V3 } from './meshBuilder';

/**
 * An indexed mesh builder for Deniz Mall's curved surfaces: grids of shared
 * vertices with smooth normals (the petals, the bud, the glass), with an
 * optional `facade` attribute for towerKit's glass material.
 */
export class SurfaceBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uvs: number[] = [];
  private readonly fac: number[] = [];
  private readonly idx: number[] = [];
  /** Write the `facade` attribute (column, meters up, columns, height) for glassMaterial. */
  constructor(private readonly facade = false) {}

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /** Adds a vertex; returns its index. The normal must be unit length. */
  vertex(p: V3, n: V3, u: number, v: number, facade?: [number, number, number, number]): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    if (this.facade) {
      const f = facade ?? [0, -1, 1, 1];
      this.fac.push(f[0], f[1], f[2], f[3]);
    }
    return this.pos.length / 3 - 1;
  }

  /**
   * A triangle, wound to face along its vertices' normals. Triangles with
   * (nearly) no area are skipped so no shading reads a zero-length edge.
   */
  tri(a: number, b: number, c: number): void {
    const p = this.pos;
    const e1x = p[b * 3] - p[a * 3];
    const e1y = p[b * 3 + 1] - p[a * 3 + 1];
    const e1z = p[b * 3 + 2] - p[a * 3 + 2];
    const e2x = p[c * 3] - p[a * 3];
    const e2y = p[c * 3 + 1] - p[a * 3 + 1];
    const e2z = p[c * 3 + 2] - p[a * 3 + 2];
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    if (cx * cx + cy * cy + cz * cz < 1e-10) return;
    const n = this.nor;
    const nx = n[a * 3] + n[b * 3] + n[c * 3];
    const ny = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1];
    const nz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }

  /** Two triangles over the quad a-b-c-d (in order around it). */
  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /**
   * A grid of (rows + 1) x (cols + 1) vertices from `at(i, j)`, joined into
   * quads; returns the vertex indices, row by row.
   */
  grid(rows: number, cols: number, at: (i: number, j: number) => number): number[][] {
    const ids: number[][] = [];
    for (let i = 0; i <= rows; i++) {
      const row: number[] = [];
      for (let j = 0; j <= cols; j++) row.push(at(i, j));
      ids.push(row);
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) this.quad(ids[i][j], ids[i][j + 1], ids[i + 1][j + 1], ids[i + 1][j]);
    return ids;
  }

  /** Joins two rows of vertex indices (same length) into a strip of quads. */
  strip(a: number[], b: number[]): void {
    for (let j = 0; j + 1 < a.length; j++) this.quad(a[j], a[j + 1], b[j + 1], b[j]);
  }

  /** A flat polygon (convex, in order around it) facing `n`, with its own vertices. */
  flat(points: V3[], n: V3, uv: (p: V3) => [number, number] = (p) => [p[0], p[2]]): void {
    const ids = points.map((p) => {
      const [u, v] = uv(p);
      return this.vertex(p, n, u, v);
    });
    for (let i = 1; i + 1 < ids.length; i++) this.tri(ids[0], ids[i], ids[i + 1]);
  }

  /**
   * A straight bar of square section `w` from a to b (no end caps), its sides
   * turned to face `side` and the perpendicular.
   */
  beam(a: V3, b: V3, w: number, side: V3): void {
    const d = normalize(sub(b, a));
    let s = sub(side, scale(d, dot(side, d)));
    if (Math.hypot(s[0], s[1], s[2]) < 1e-6) s = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    s = normalize(sub(s, scale(d, dot(s, d))));
    const t = cross(d, s);
    const h = w / 2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const faces: [V3, V3][] = [
      [s, t],
      [t, scale(s, -1)],
      [scale(s, -1), scale(t, -1)],
      [scale(t, -1), s],
    ];
    for (const [n, e] of faces) {
      const o = scale(n, h);
      const c0 = add(add(a, o), scale(e, -h));
      const c1 = add(add(a, o), scale(e, h));
      const c2 = add(add(b, o), scale(e, h));
      const c3 = add(add(b, o), scale(e, -h));
      const i0 = this.vertex(c0, n, 0, 0);
      const i1 = this.vertex(c1, n, w, 0);
      const i2 = this.vertex(c2, n, w, len);
      const i3 = this.vertex(c3, n, 0, len);
      this.quad(i0, i1, i2, i3);
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    if (this.facade) g.setAttribute('facade', new Float32BufferAttribute(this.fac, 4));
    g.setIndex(new Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Unit vector; a zero vector comes back as straight up rather than NaN. */
export function normalize(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
}
