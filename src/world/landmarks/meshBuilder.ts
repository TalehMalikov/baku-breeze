import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';

export type V2 = [number, number];
export type V3 = [number, number, number];

/** An arched opening in a wall face: from u0 to u1 meters along it, springing and rise above its bottom. */
export interface Arch {
  u0: number;
  u1: number;
  spring: number;
  rise: number;
}

/** A point of a revolved profile: radius and height. */
export interface ProfilePoint {
  r: number;
  y: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function normalize(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Collects triangles for hand-built architecture. UVs are in meters (the stone
 * textures repeat every few meters). Every vertex also records its height above
 * the ground for floodlighting at night (see addFloodlight), or -1 if unlit.
 *
 * Faces take the direction they should face, and their winding is fixed to
 * match, so callers never have to think about vertex order.
 */
export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uvs: number[] = [];
  private readonly glow: number[] = [];
  /** Ground height used for the floodlight falloff of the vertices that follow. */
  ground = 0;
  /** Whether the vertices that follow are floodlit at night. */
  floodlit = true;
  /**
   * The street's level over a space sunk below it (a stairwell), or null: the
   * vertices that follow aren't floodlit, and their glow (below -1.5) tells
   * lamp-lit materials how far the street lamps are above them (see academyMaterial).
   */
  sunk: number | null = null;
  /**
   * Extra data for the vertices that follow, for materials that draw facade
   * details (written as a vec4 `tag` attribute if any vertex had one).
   */
  tag: [number, number, number, number] | null = null;
  private readonly tags: number[] = [];
  private tagged = false;

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  private vertex(p: V3, n: V3, u: number, v: number): void {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    const s = this.sunk;
    this.glow.push(s !== null ? -1.51 - (p[1] >= s ? p[1] - s : 4 * (s - p[1])) : this.floodlit ? Math.max(p[1] - this.ground, 0) : -1);
    const t = this.tag;
    if (t) this.tagged = true;
    this.tags.push(t ? t[0] : 0, t ? t[1] : 0, t ? t[2] : 0, t ? t[3] : 0);
  }

  /**
   * A vertical wall face from `from` to `to` with arched openings cut up from
   * its bottom edge. Arch positions (u0..u1) are meters along the face; spring
   * and rise are measured from `bottom`. The top may slope (top0 at `from`).
   */
  archedWall(from: V2, to: V2, bottom: number, top0: number, top1: number, arches: Arch[], normal: V3, s0 = 0): void {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const eps = 1e-3;
    const contour: Vector2[] = [];
    let u = 0;
    for (const a of arches) {
      if (a.u0 > u + eps) contour.push(new Vector2(u, bottom), new Vector2(a.u0, bottom));
      contour.push(new Vector2(a.u0, bottom + a.spring));
      for (const [au, av] of pointedArch(a.u1 - a.u0, a.rise, 14).slice(1, -1)) {
        contour.push(new Vector2((a.u0 + a.u1) / 2 + au, bottom + a.spring + av));
      }
      contour.push(new Vector2(a.u1, bottom + a.spring));
      u = a.u1;
    }
    if (len > u + eps) contour.push(new Vector2(u, bottom), new Vector2(len, bottom));
    contour.push(new Vector2(len, top1), new Vector2(0, top0));
    const to3 = (p: Vector2): V3 => [from[0] + ((to[0] - from[0]) * p.x) / len, p.y, from[1] + ((to[1] - from[1]) * p.x) / len];
    const n = normalize(normal);
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      const a = contour[i];
      const b = contour[j];
      const c = contour[k];
      this.triangle(to3(a), to3(b), to3(c), n, n, n, [s0 + a.x, a.y], [s0 + b.x, b.y], [s0 + c.x, c.y], n);
    }
  }

  /**
   * The inside of an arched opening through a wall: the two jambs and the
   * arch's underside, between the outer face (outFrom->outTo) and the inner
   * face (inFrom->inTo). Positions along both faces use the same fraction.
   */
  archPassage(outFrom: V2, outTo: V2, inFrom: V2, inTo: V2, bottom: number, a: Arch): void {
    const len = Math.hypot(outTo[0] - outFrom[0], outTo[1] - outFrom[1]);
    const depth = Math.hypot(inFrom[0] - outFrom[0], inFrom[1] - outFrom[1]);
    const ptOut = (u: number, y: number): V3 => [outFrom[0] + ((outTo[0] - outFrom[0]) * u) / len, y, outFrom[1] + ((outTo[1] - outFrom[1]) * u) / len];
    const ptIn = (u: number, y: number): V3 => [inFrom[0] + ((inTo[0] - inFrom[0]) * u) / len, y, inFrom[1] + ((inTo[1] - inFrom[1]) * u) / len];
    const along: V3 = [(outTo[0] - outFrom[0]) / len, 0, (outTo[1] - outFrom[1]) / len];
    const ys = bottom + a.spring;
    this.face([ptOut(a.u0, bottom), ptIn(a.u0, bottom), ptIn(a.u0, ys), ptOut(a.u0, ys)], along, [[0, bottom], [depth, bottom], [depth, ys], [0, ys]]);
    this.face([ptOut(a.u1, bottom), ptIn(a.u1, bottom), ptIn(a.u1, ys), ptOut(a.u1, ys)], [-along[0], 0, -along[2]], [[0, bottom], [depth, bottom], [depth, ys], [0, ys]]);
    const curve = pointedArch(a.u1 - a.u0, a.rise, 14);
    const mid = (a.u0 + a.u1) / 2;
    for (let m = 0; m + 1 < curve.length; m++) {
      const [u0, v0] = curve[m];
      const [u1, v1] = curve[m + 1];
      // Facing down and in, toward the middle of the opening.
      const nu = v1 - v0;
      const nv = -(u1 - u0);
      const ext = Math.hypot(u1 - u0, v1 - v0);
      this.face(
        [ptOut(mid + u0, ys + v0), ptOut(mid + u1, ys + v1), ptIn(mid + u1, ys + v1), ptIn(mid + u0, ys + v0)],
        normalize([along[0] * nu, nv, along[2] * nu]),
        [[0, 0], [ext, 0], [ext, depth], [0, depth]],
      );
    }
  }

  /** One triangle with per-vertex normals, wound to face `facing`. */
  triangle(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, ua: V2, ub: V2, uc: V2, facing: V3): void {
    if (dot(cross(sub(b, a), sub(c, a)), facing) < 0) {
      [b, c] = [c, b];
      [nb, nc] = [nc, nb];
      [ub, uc] = [uc, ub];
    }
    this.vertex(a, na, ua[0], ua[1]);
    this.vertex(b, nb, ub[0], ub[1]);
    this.vertex(c, nc, uc[0], uc[1]);
  }

  /** A flat convex polygon (fanned from its first point) facing `normal`. */
  face(points: V3[], normal: V3, uvs: V2[]): void {
    const n = normalize(normal);
    for (let i = 1; i + 1 < points.length; i++) {
      this.triangle(points[0], points[i], points[i + 1], n, n, n, uvs[0], uvs[i], uvs[i + 1], n);
    }
  }

  /** A flat quad given counterclockwise as seen from the side it faces; normal from its corners. */
  quad(a: V3, b: V3, c: V3, d: V3, uvs: [V2, V2, V2, V2]): void {
    const n = normalize(cross(sub(c, a), sub(d, b)));
    this.face([a, b, c, d], n, uvs);
  }

  /**
   * A vertical wall from (ax, az) to (bx, bz), visible from its right side
   * (direction (dz, -dx)), with separate bottom and top heights at each end.
   * u runs along the wall from `s0`; v is the world height.
   */
  wall(ax: number, az: number, bx: number, bz: number, a0: number, a1: number, b0: number, b1: number, s0 = 0): void {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) return;
    const n: V3 = [(bz - az) / len, 0, -(bx - ax) / len];
    const s1 = s0 + len;
    this.face(
      [[ax, a0, az], [bx, b0, bz], [bx, b1, bz], [ax, a1, az]],
      n,
      [[s0, a0], [s1, b0], [s1, b1], [s0, a1]],
    );
  }

  /** A horizontal polygon (with optional holes) at height y, facing up or down; uv = world x/z. */
  cap(ring: V2[], y: number, up = true, holes: V2[][] = []): void {
    const contour = ring.map(([x, z]) => new Vector2(x, z));
    const hs = holes.map((h) => h.map(([x, z]) => new Vector2(x, z)));
    const all = contour.concat(...hs);
    const n: V3 = [0, up ? 1 : -1, 0];
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, hs)) {
      const a = all[i];
      const b = all[j];
      const c = all[k];
      this.triangle([a.x, y, a.y], [b.x, y, b.y], [c.x, y, c.y], n, n, n, [a.x, a.y], [b.x, b.y], [c.x, c.y], n);
    }
  }

  /**
   * Vertical walls around a ring (counterclockwise in x/z faces outward;
   * clockwise faces inward), from y0 to y1, u along the perimeter.
   */
  prism(ring: V2[], y0: number, y1: number, closed = true): void {
    let s = 0;
    const n = ring.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % n];
      this.wall(ax, az, bx, bz, y0, y1, y0, y1, s);
      s += Math.hypot(bx - ax, bz - az);
    }
  }

  /** A box centered at (x, z), from y0 to y1, turned by `angle` about Y; bottom face optional. */
  box(x: number, z: number, y0: number, y1: number, w: number, d: number, angle = 0, bottom = false): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const corner = (u: number, v: number): V2 => [x + u * c - v * s, z + u * s + v * c];
    const ring = [corner(-w / 2, -d / 2), corner(w / 2, -d / 2), corner(w / 2, d / 2), corner(-w / 2, d / 2)];
    // Make it counterclockwise in x/z so the walls face outward.
    if (ringArea(ring) < 0) ring.reverse();
    this.prism(ring, y0, y1);
    this.cap(ring, y1, true);
    if (bottom) this.cap(ring, y0, false);
  }

  /**
   * Revolves a profile (bottom to top) around a vertical axis. Smooth normals
   * by default; `faceted` gives flat facets (for an octagonal dome or a
   * many-sided drum). `segments` may be as low as 4.
   */
  lathe(cx: number, cz: number, profile: ProfilePoint[], segments: number, opts: { faceted?: boolean; phase?: number } = {}): void {
    const phase = opts.phase ?? 0;
    const ang = (i: number) => phase + (i / segments) * Math.PI * 2;
    // Profile normals (in r/y) from neighbouring points.
    const pn: V2[] = profile.map((_, k) => {
      const a = profile[Math.max(k - 1, 0)];
      const b = profile[Math.min(k + 1, profile.length - 1)];
      const dr = b.r - a.r;
      const dy = b.y - a.y;
      const l = Math.hypot(dr, dy) || 1;
      return [dy / l, -dr / l];
    });
    // Arc length along the profile for v.
    const pv: number[] = [0];
    for (let k = 1; k < profile.length; k++) {
      pv.push(pv[k - 1] + Math.hypot(profile[k].r - profile[k - 1].r, profile[k].y - profile[k - 1].y));
    }
    for (let i = 0; i < segments; i++) {
      const t0 = ang(i);
      const t1 = ang(i + 1);
      const tm = (t0 + t1) / 2;
      for (let k = 0; k + 1 < profile.length; k++) {
        const p0 = profile[k];
        const p1 = profile[k + 1];
        if (p0.r < 1e-6 && p1.r < 1e-6) continue;
        const pt = (p: ProfilePoint, t: number): V3 => [cx + p.r * Math.cos(t), p.y, cz + p.r * Math.sin(t)];
        const nrm = (n: V2, t: number): V3 => normalize([n[0] * Math.cos(t), n[1], n[0] * Math.sin(t)]);
        const a = pt(p0, t0);
        const b = pt(p0, t1);
        const c = pt(p1, t1);
        const d = pt(p1, t0);
        // u: arc length around at this radius (so stone courses keep their size); v: along the profile.
        const ua: V2 = [p0.r * t0, pv[k]];
        const ub: V2 = [p0.r * t1, pv[k]];
        const uc: V2 = [p1.r * t1, pv[k + 1]];
        const ud: V2 = [p1.r * t0, pv[k + 1]];
        let na: V3, nb: V3, nc: V3, nd: V3;
        if (opts.faceted) {
          const nk: V2 = [(pn[k][0] + pn[k + 1][0]) / 2, (pn[k][1] + pn[k + 1][1]) / 2];
          na = nb = nc = nd = nrm(nk, tm);
        } else {
          na = nrm(pn[k], t0);
          nb = nrm(pn[k], t1);
          nc = nrm(pn[k + 1], t1);
          nd = nrm(pn[k + 1], t0);
        }
        const out = nrm([(pn[k][0] + pn[k + 1][0]) / 2, (pn[k][1] + pn[k + 1][1]) / 2], tm);
        if (p0.r > 1e-6) this.triangle(a, b, c, na, nb, nc, ua, ub, uc, out);
        if (p1.r > 1e-6) this.triangle(a, c, d, na, nc, nd, ua, uc, ud, out);
      }
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('glow', new Float32BufferAttribute(this.glow, 1));
    if (this.tagged) g.setAttribute('tag', new Float32BufferAttribute(this.tags, 4));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Shoelace area in x/z (positive = counterclockwise in x/z, the outward-facing order). */
export function ringArea(ring: V2[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

/** Flat [x0, z0, x1, z1, ...] to points. */
export function toV2(flat: number[]): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/**
 * Points along a pointed (two-centered) arch from the left springing point
 * (-width/2, 0) over the apex (0, rise) to the right one, in the arch's plane.
 * Each half is a circular arc centered on the springing line.
 */
export function pointedArch(width: number, rise: number, steps: number): V2[] {
  const h = width / 2;
  const r = (h * h + rise * rise) / (2 * h);
  const c = r - h; // left arc's center is at x = c, the right one's at x = -c
  const apex = Math.atan2(rise, -c);
  const out: V2[] = [];
  const half = Math.max(Math.ceil(steps / 2), 1);
  for (let i = 0; i <= half; i++) {
    const a = Math.PI + (apex - Math.PI) * (i / half);
    out.push([c + r * Math.cos(a), r * Math.sin(a)]);
  }
  for (let i = half - 1; i >= 0; i--) {
    const [x, y] = out[i];
    out.push([-x, y]);
  }
  return out;
}

/**
 * Offsets a ring (counterclockwise in x/z) outward by `d` meters (inward if
 * negative), mitering the corners (capped so sharp corners don't spike).
 */
export function offsetRing(ring: V2[], d: number, closed = true): V2[] {
  const n = ring.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[closed ? (i - 1 + n) % n : Math.max(i - 1, 0)];
    const cur = ring[i];
    const next = ring[closed ? (i + 1) % n : Math.min(i + 1, n - 1)];
    // Outward normals (dz, -dx) of the edges either side.
    const n1 = edgeNormal(prev, cur);
    const n2 = edgeNormal(cur, next);
    let mx = n1[0] + n2[0];
    let mz = n1[1] + n2[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-9) {
      mx = n2[0];
      mz = n2[1];
    } else {
      mx /= ml;
      mz /= ml;
    }
    // Miter length 1 / cos(half angle), capped.
    const cos = mx * n2[0] + mz * n2[1];
    const k = d / Math.max(cos, 0.35);
    out.push([cur[0] + mx * k, cur[1] + mz * k]);
  }
  return out;
}

function edgeNormal(a: V2, b: V2): V2 {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l = Math.hypot(dx, dz);
  return l < 1e-9 ? [0, 0] : [dz / l, -dx / l];
}
