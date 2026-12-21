import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';

/** The wheel, in the mesh's own frame: x along the wheel, y up from the ground at its foot, z along the axle toward the city. */
export const EYE = {
  hub: 32.3,
  /** The rim: the outside of its LED strip, the inside of its chord (where the spokes meet it), and its middle, where the cabins hang. */
  rOut: 27.6,
  rIn: 26.75,
  rPivot: 27.0,
  /** The rim's two rings stand this far either side of the middle. */
  rimZ: 1.75,
  /** The spokes start from the hub's flanges at this radius, this far out along the axle. */
  rHub: 2.8,
  flangeZ: 3.2,
  /** The short spokes reach this far. */
  rShort: 14.2,
  cabins: 30,
  /** A cabin: half its width (round the wheel) and length (along the axle), its height, and its hanger. */
  cabinX: 0.875,
  cabinZ: 1.3,
  cabinH: 2.44,
  hang: 0.35,
} as const;
/** The boarding deck's height: a cabin's floor at the bottom of its round. */
export const DECK = EYE.hub - EYE.rPivot - EYE.hang - EYE.cabinH;

export type V3 = [number, number, number];
export type Tag = [number, number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Two unit vectors square to `d` and to each other (the first in the x/y plane where it can be). */
export function basis(d: V3): [V3, V3] {
  const ref: V3 = Math.abs(d[2]) < 0.95 ? [0, 0, 1] : [1, 0, 0];
  const u = norm(cross(d, ref));
  return [u, cross(d, u)];
}

/**
 * Indexed triangles for the Baku Eye, lean on memory: position, normal, a
 * `tag` (kind and parameters, see bakuEyeMaterial) and a `spin` (how the
 * vertex moves as the wheel turns) per vertex, with no UVs.
 */
export class EyeBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly tags: number[] = [];
  private readonly spins: number[] = [];
  private readonly idx: number[] = [];
  /** The tag of the vertices that follow. */
  tag: Tag = [0, 0, 0, 0];
  /** The spin of the vertices that follow: mode, pivot x and y from the axle. */
  spin: V3 = [0, 0, 0];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  vertex(p: V3, n: V3, tag: Tag = this.tag): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.tags.push(tag[0], tag[1], tag[2], tag[3]);
    this.spins.push(this.spin[0], this.spin[1], this.spin[2]);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Two triangles a-b-c-d, counterclockwise as seen from the side they face. */
  quadIdx(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /** A flat polygon (convex, fanned from the first point) facing `n`; winding fixed to match. */
  face(points: V3[], n: V3): void {
    const nn = norm(n);
    const c = cross(sub(points[1], points[0]), sub(points[2], points[0]));
    const flip = c[0] * nn[0] + c[1] * nn[1] + c[2] * nn[2] < 0;
    const ids = (flip ? [...points].reverse() : points).map((p) => this.vertex(p, nn));
    for (let i = 1; i + 1 < ids.length; i++) this.tri(ids[0], ids[i], ids[i + 1]);
  }

  /**
   * A round bar from a to b, `r` thick (rb at b), smooth-shaded, `sides` round.
   * Its vertices carry `tagA` at a and `tagB` at b (the tags' parameters
   * interpolate along it). Caps close the ends if asked.
   */
  tube(a: V3, b: V3, r: number, sides: number, o: { rb?: number; tagA?: Tag; tagB?: Tag; caps?: boolean; phase?: number } = {}): void {
    const d = norm(sub(b, a));
    const [u, v] = basis(d);
    const rb = o.rb ?? r;
    const ta = o.tagA ?? this.tag;
    const tb = o.tagB ?? ta;
    const phase = o.phase ?? Math.PI / sides;
    const first = this.vertexCount;
    for (let i = 0; i < sides; i++) {
      const t = phase + (i / sides) * Math.PI * 2;
      const n: V3 = [u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)];
      this.vertex([a[0] + n[0] * r, a[1] + n[1] * r, a[2] + n[2] * r], n, ta);
      this.vertex([b[0] + n[0] * rb, b[1] + n[1] * rb, b[2] + n[2] * rb], n, tb);
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.quadIdx(first + i * 2, first + j * 2, first + j * 2 + 1, first + i * 2 + 1);
    }
    if (o.caps) {
      const ringAt = (p: V3, rr: number) =>
        Array.from({ length: sides }, (_, i): V3 => {
          const t = phase + (i / sides) * Math.PI * 2;
          return [p[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * rr, p[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * rr, p[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * rr];
        });
      const keep = this.tag;
      this.tag = [ta[0], ta[1], ta[2], 0];
      this.face(ringAt(a, r), [-d[0], -d[1], -d[2]]);
      this.tag = [tb[0], tb[1], tb[2], 0];
      this.face(ringAt(b, rb), d);
      this.tag = keep;
    }
  }

  /**
   * A closed ring of bar in the x/y plane at depth z, round (cx, cy): `radius`
   * to the bar's middle, the bar `r` thick and `sides` round, in `segments`.
   * tag.y runs 0..1 round it (the seam is doubled so it doesn't wrap back).
   */
  ring(cx: number, cy: number, z: number, radius: number, r: number, sides: number, segments: number, phase = 0): void {
    const first = this.vertexCount;
    const t = this.tag;
    for (let s = 0; s <= segments; s++) {
      const f = s / segments;
      const a = phase + f * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      for (let i = 0; i < sides; i++) {
        const b = Math.PI / sides + (i / sides) * Math.PI * 2;
        // The bar's cross-section: outward in the plane and along z.
        const n: V3 = [ca * Math.cos(b), sa * Math.cos(b), Math.sin(b)];
        this.vertex([cx + ca * (radius + Math.cos(b) * r), cy + sa * (radius + Math.cos(b) * r), z + Math.sin(b) * r], n, [t[0], f, t[2], t[3]]);
      }
    }
    for (let s = 0; s < segments; s++) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const a0 = first + s * sides;
        const a1 = a0 + sides;
        this.quadIdx(a0 + i, a1 + i, a1 + j, a0 + j);
      }
    }
  }

  /** A box from its middle and three half-axes (any orientation), flat-shaded; faces optional by index (+x,-x,+y,-y,+z,-z). */
  box(c: V3, ax: V3, ay: V3, az: V3, skip: number[] = []): void {
    const p = (sx: number, sy: number, sz: number): V3 => [
      c[0] + ax[0] * sx + ay[0] * sy + az[0] * sz,
      c[1] + ax[1] * sx + ay[1] * sy + az[1] * sz,
      c[2] + ax[2] * sx + ay[2] * sy + az[2] * sz,
    ];
    const faces: [V3, V3[]][] = [
      [ax, [p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)]],
      [[-ax[0], -ax[1], -ax[2]], [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)]],
      [ay, [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)]],
      [[-ay[0], -ay[1], -ay[2]], [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)]],
      [az, [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)]],
      [[-az[0], -az[1], -az[2]], [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)]],
    ];
    faces.forEach(([n, pts], i) => {
      if (!skip.includes(i)) this.face(pts, n);
    });
  }

  /** An axis-aligned box from (x0, y0, z0) to (x1, y1, z1). */
  aabb(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip: number[] = []): void {
    this.box([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [(x1 - x0) / 2, 0, 0], [0, (y1 - y0) / 2, 0], [0, 0, (z1 - z0) / 2], skip);
  }

  /**
   * A surface from a grid of points f(i, j) (i in 0..nu, j in 0..nv), smooth
   * normals from neighbouring points, facing toward `side` (a direction the
   * surface's front roughly faces) and tagged per point if `tagAt` is given.
   */
  surface(nu: number, nv: number, f: (i: number, j: number) => V3, side: V3, tagAt?: (i: number, j: number) => Tag): void {
    const pts: V3[][] = [];
    for (let i = 0; i <= nu; i++) {
      pts.push([]);
      for (let j = 0; j <= nv; j++) pts[i].push(f(i, j));
    }
    const at = (i: number, j: number) => pts[Math.min(Math.max(i, 0), nu)][Math.min(Math.max(j, 0), nv)];
    // Which way round the grid winds toward `side`.
    const c0 = cross(sub(at(1, 0), at(0, 0)), sub(at(0, 1), at(0, 0)));
    const flip = c0[0] * side[0] + c0[1] * side[1] + c0[2] * side[2] < 0;
    const first = this.vertexCount;
    for (let i = 0; i <= nu; i++) {
      for (let j = 0; j <= nv; j++) {
        let n = norm(cross(sub(at(i + 1, j), at(i - 1, j)), sub(at(i, j + 1), at(i, j - 1))));
        if (flip) n = [-n[0], -n[1], -n[2]];
        this.vertex(pts[i][j], n, tagAt ? tagAt(i, j) : this.tag);
      }
    }
    const id = (i: number, j: number) => first + i * (nv + 1) + j;
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        if (flip) this.quadIdx(id(i, j), id(i, j + 1), id(i + 1, j + 1), id(i + 1, j));
        else this.quadIdx(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1));
      }
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('tag', new Float32BufferAttribute(this.tags, 4));
    g.setAttribute('spin', new Float32BufferAttribute(this.spins, 3));
    g.setIndex(new Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
