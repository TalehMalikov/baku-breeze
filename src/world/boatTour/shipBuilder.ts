import { BufferAttribute, BufferGeometry, Color, Float32BufferAttribute } from 'three';

/**
 * Collects the tour boat's (and its pier's) triangles for one draw call: every
 * vertex carries its own color, surface (roughness, metalness) and light (an
 * emission color with its strength by day and at night), read by
 * shipMaterial.ts. Faces take the direction they should face and are wound to
 * match, as in the landmarks' MeshBuilder.
 */
export type P3 = [number, number, number];

/** A surface: base color (sRGB hex), roughness, metalness, and its light (sRGB hex, strength by day, at night). */
export interface Finish {
  color: number;
  rough: number;
  metal?: number;
  emit?: number;
  day?: number;
  night?: number;
}

const tmp = new Color();
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function norm(v: P3): P3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export class ShipBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly surf: number[] = [];
  private readonly emit: number[] = [];
  private f: Finish = { color: 0xffffff, rough: 0.5 };
  private readonly c = [1, 1, 1];
  private readonly e = [0, 0, 0];

  get triangles(): number {
    return this.pos.length / 9;
  }

  /** The finish for the faces that follow. */
  use(f: Finish): this {
    this.f = f;
    tmp.set(f.color); // linear, from sRGB hex
    this.c[0] = tmp.r;
    this.c[1] = tmp.g;
    this.c[2] = tmp.b;
    tmp.set(f.emit ?? 0);
    this.e[0] = tmp.r;
    this.e[1] = tmp.g;
    this.e[2] = tmp.b;
    return this;
  }

  private vertex(p: P3, n: P3): void {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(this.c[0], this.c[1], this.c[2]);
    this.surf.push(this.f.rough, this.f.metal ?? 0, this.f.night ?? 0, this.f.day ?? 0);
    this.emit.push(this.e[0], this.e[1], this.e[2]);
  }

  /** A triangle with per-vertex normals, wound to face `facing`. */
  tri(a: P3, b: P3, c: P3, na: P3, nb: P3, nc: P3, facing: P3): void {
    if (dot(cross(sub(b, a), sub(c, a)), facing) < 0) {
      [b, c] = [c, b];
      [nb, nc] = [nc, nb];
    }
    this.vertex(a, na);
    this.vertex(b, nb);
    this.vertex(c, nc);
  }

  /** A flat triangle facing `facing` (its own normal, flipped toward `facing`). */
  flat3(a: P3, b: P3, c: P3, facing?: P3): void {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (facing && dot(n, facing) < 0) n = [-n[0], -n[1], -n[2]];
    this.tri(a, b, c, n, n, n, n);
  }

  /** A flat quad a-b-c-d (in order round its edge) facing `facing`. */
  quad(a: P3, b: P3, c: P3, d: P3, facing?: P3): void {
    let n = norm(cross(sub(c, a), sub(d, b)));
    if (facing && dot(n, facing) < 0) n = [-n[0], -n[1], -n[2]];
    if (!facing && Math.hypot(...n) < 0.5) return;
    this.tri(a, b, c, n, n, n, n);
    this.tri(a, c, d, n, n, n, n);
  }

  /** A quad with a normal per corner (smooth shading), wound to face `facing`. */
  smoothQuad(a: P3, b: P3, c: P3, d: P3, na: P3, nb: P3, nc: P3, nd: P3, facing: P3): void {
    this.tri(a, b, c, na, nb, nc, facing);
    this.tri(a, c, d, na, nc, nd, facing);
  }

  /** A box, axis-aligned in a frame turned `yaw` about Y, centered at c with full sizes s. */
  box(c: P3, s: P3, yaw = 0, faces = 63): void {
    const [hx, hy, hz] = [s[0] / 2, s[1] / 2, s[2] / 2];
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const P = (x: number, y: number, z: number): P3 => [c[0] + x * cs + z * sn, c[1] + y, c[2] - x * sn + z * cs];
    const N = (x: number, y: number, z: number): P3 => [x * cs + z * sn, y, -x * sn + z * cs];
    const corners = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz), P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz)];
    const [a, b, cc, d, e, f, g, h] = corners;
    if (faces & 1) this.quad(b, f, g, cc, N(1, 0, 0));
    if (faces & 2) this.quad(a, d, h, e, N(-1, 0, 0));
    if (faces & 4) this.quad(d, cc, g, h, N(0, 1, 0));
    if (faces & 8) this.quad(a, e, f, b, N(0, -1, 0));
    if (faces & 16) this.quad(e, h, g, f, N(0, 0, 1));
    if (faces & 32) this.quad(a, b, cc, d, N(0, 0, -1));
  }

  /** A square-section bar from a to b (`w` across), the cheapest railing tube. */
  bar(a: P3, b: P3, w: number, ends = false): void {
    const d = norm(sub(b, a));
    // Two axes across the bar.
    const up: P3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(d, up));
    const v = norm(cross(u, d));
    const h = w / 2;
    const off = (p: P3, su: number, sv: number): P3 => [p[0] + (u[0] * su + v[0] * sv) * h, p[1] + (u[1] * su + v[1] * sv) * h, p[2] + (u[2] * su + v[2] * sv) * h];
    const ring = [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ];
    for (let k = 0; k < 4; k++) {
      const [s0, t0] = ring[k];
      const [s1, t1] = ring[(k + 1) % 4];
      const n = norm([u[0] * (s0 + s1) + v[0] * (t0 + t1), u[1] * (s0 + s1) + v[1] * (t0 + t1), u[2] * (s0 + s1) + v[2] * (t0 + t1)]);
      this.quad(off(a, s0, t0), off(a, s1, t1), off(b, s1, t1), off(b, s0, t0), n);
    }
    if (ends) {
      this.quad(off(b, 1, 1), off(b, -1, 1), off(b, -1, -1), off(b, 1, -1), d);
      this.quad(off(a, 1, 1), off(a, -1, 1), off(a, -1, -1), off(a, 1, -1), [-d[0], -d[1], -d[2]]);
    }
  }

  /** A round tube from a to b with `sides` sides (smooth shaded), radius r0 at a and r1 at b. */
  tube(a: P3, b: P3, r0: number, r1 = r0, sides = 6, caps = false): void {
    const d = norm(sub(b, a));
    const up: P3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(d, up));
    const v = norm(cross(u, d));
    const at = (p: P3, r: number, ang: number): P3 => [p[0] + (u[0] * Math.cos(ang) + v[0] * Math.sin(ang)) * r, p[1] + (u[1] * Math.cos(ang) + v[1] * Math.sin(ang)) * r, p[2] + (u[2] * Math.cos(ang) + v[2] * Math.sin(ang)) * r];
    const nAt = (ang: number): P3 => [u[0] * Math.cos(ang) + v[0] * Math.sin(ang), u[1] * Math.cos(ang) + v[1] * Math.sin(ang), u[2] * Math.cos(ang) + v[2] * Math.sin(ang)];
    for (let k = 0; k < sides; k++) {
      const a0 = (k / sides) * Math.PI * 2;
      const a1 = ((k + 1) / sides) * Math.PI * 2;
      const n0 = nAt(a0);
      const n1 = nAt(a1);
      const mid = nAt((a0 + a1) / 2);
      this.smoothQuad(at(a, r0, a0), at(a, r0, a1), at(b, r1, a1), at(b, r1, a0), n0, n1, n1, n0, mid);
      if (caps) {
        this.flat3(b, at(b, r1, a0), at(b, r1, a1), d);
        this.flat3(a, at(a, r0, a1), at(a, r0, a0), [-d[0], -d[1], -d[2]]);
      }
    }
  }

  /** A low sphere (lamps, domes): `rings` bands from the top down to `toLat` (radians below the equator, PI/2 = full). */
  sphere(c: P3, r: number, sides = 8, rings = 4, toLat = Math.PI / 2): void {
    const pt = (lat: number, lon: number): P3 => [c[0] + Math.cos(lat) * Math.cos(lon) * r, c[1] + Math.sin(lat) * r, c[2] + Math.cos(lat) * Math.sin(lon) * r];
    const nr = (lat: number, lon: number): P3 => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
    for (let j = 0; j < rings; j++) {
      const l0 = Math.PI / 2 - (j / rings) * (Math.PI / 2 + toLat);
      const l1 = Math.PI / 2 - ((j + 1) / rings) * (Math.PI / 2 + toLat);
      for (let k = 0; k < sides; k++) {
        const o0 = (k / sides) * Math.PI * 2;
        const o1 = ((k + 1) / sides) * Math.PI * 2;
        this.smoothQuad(pt(l0, o0), pt(l0, o1), pt(l1, o1), pt(l1, o0), nr(l0, o0), nr(l0, o1), nr(l1, o1), nr(l1, o0), nr((l0 + l1) / 2, (o0 + o1) / 2));
      }
    }
  }

  /** A flat polygon (convex or not, no holes) in a plane, facing `facing`; points in order. */
  polygon(points: P3[], facing: P3, triangulate: (pts: P3[]) => number[][]): void {
    for (const [i, j, k] of triangulate(points)) this.flat3(points[i], points[j], points[k], facing);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new BufferAttribute(Int8Array.from(this.nor, (v) => Math.round(v * 127)), 3, true));
    g.setAttribute('color', new BufferAttribute(Uint8Array.from(this.col, (v) => Math.round(Math.min(Math.max(v, 0), 1) * 255)), 3, true));
    g.setAttribute('aSurf', new BufferAttribute(Uint8Array.from(this.surf, (v, i) => Math.round(Math.min(Math.max(v / (i % 4 >= 2 ? 8 : 1), 0), 1) * 255)), 4, true));
    g.setAttribute('aEmit', new BufferAttribute(Uint8Array.from(this.emit, (v) => Math.round(Math.min(Math.max(v, 0), 1) * 255)), 3, true));
    g.computeBoundingSphere();
    return g;
  }
}
