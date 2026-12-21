import { MeshBuilder, normalize, type V3 } from './meshBuilder';

/** Two unit vectors square to `d` and to each other. */
function basis(d: V3): [V3, V3] {
  const up: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = normalize([d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]]);
  const v: V3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  return [u, v];
}

/** A square bar `w` meters thick from a to c (any direction), its ends capped. */
export function strut(b: MeshBuilder, a: V3, c: V3, w: number): void {
  const d = normalize([c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
  const len = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  if (len < 1e-4) return;
  const [u, v] = basis(d);
  const h = w / 2;
  const corner = (p: V3, su: number, sv: number): V3 => [p[0] + (u[0] * su + v[0] * sv) * h, p[1] + (u[1] * su + v[1] * sv) * h, p[2] + (u[2] * su + v[2] * sv) * h];
  const signs: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let k = 0; k < 4; k++) {
    const [s0u, s0v] = signs[k];
    const [s1u, s1v] = signs[(k + 1) % 4];
    const n = normalize([u[0] * (s0u + s1u) + v[0] * (s0v + s1v), u[1] * (s0u + s1u) + v[1] * (s0v + s1v), u[2] * (s0u + s1u) + v[2] * (s0v + s1v)]);
    b.face([corner(a, s0u, s0v), corner(a, s1u, s1v), corner(c, s1u, s1v), corner(c, s0u, s0v)], n, [[0, 0], [w, 0], [w, len], [0, len]]);
  }
  b.face(signs.map(([su, sv]) => corner(c, su, sv)), d, [[0, 0], [w, 0], [w, w], [0, w]]);
  b.face(signs.map(([su, sv]) => corner(a, su, sv)), [-d[0], -d[1], -d[2]], [[0, 0], [w, 0], [w, w], [0, w]]);
}

/**
 * A round dish `radius` across its rim, `depth` deep, its hollow facing `dir`
 * from `center` (the middle of its back). The hollow takes the builder's
 * current tag, the back `backTag`.
 */
export function dish(b: MeshBuilder, center: V3, dir: V3, radius: number, depth: number, segments: number, rings: number, backTag: [number, number, number, number]): void {
  const d = normalize(dir);
  const [u, v] = basis(d);
  const c = depth / (radius * radius);
  const point = (rr: number, t: number): V3 => {
    const ax = Math.cos(t) * rr;
    const ay = Math.sin(t) * rr;
    const z = c * rr * rr;
    return [center[0] + u[0] * ax + v[0] * ay + d[0] * z, center[1] + u[1] * ax + v[1] * ay + d[1] * z, center[2] + u[2] * ax + v[2] * ay + d[2] * z];
  };
  const normal = (rr: number, t: number): V3 => {
    const k = -2 * c * rr;
    const rx = Math.cos(t);
    const ry = Math.sin(t);
    return normalize([d[0] + (u[0] * rx + v[0] * ry) * k, d[1] + (u[1] * rx + v[1] * ry) * k, d[2] + (u[2] * rx + v[2] * ry) * k]);
  };
  const front = b.tag;
  for (const side of [1, -1]) {
    b.tag = side > 0 ? front : backTag;
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * Math.PI * 2;
      const t1 = ((i + 1) / segments) * Math.PI * 2;
      for (let k = 0; k < rings; k++) {
        const r0 = (k / rings) * radius;
        const r1 = ((k + 1) / rings) * radius;
        const p = [point(r0, t0), point(r0, t1), point(r1, t1), point(r1, t0)];
        const n = [normal(r0, t0), normal(r0, t1), normal(r1, t1), normal(r1, t0)].map((m): V3 => [m[0] * side, m[1] * side, m[2] * side]);
        const uv: [number, number][] = p.map((q) => [q[0], q[2]]);
        const facing = n[2];
        if (k > 0) b.triangle(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], uv[2], facing);
        b.triangle(p[0], p[2], p[3], n[0], n[2], n[3], uv[0], uv[2], uv[3], facing);
      }
    }
  }
  b.tag = front;
}

/** A short round drum (a microwave link's radome) `radius` across and `depth` deep, facing `dir` from `center` (its back). */
export function drum(b: MeshBuilder, center: V3, dir: V3, radius: number, depth: number, segments: number): void {
  const d = normalize(dir);
  const [u, v] = basis(d);
  const at = (t: number, z: number): V3 => [
    center[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * radius + d[0] * z,
    center[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * radius + d[1] * z,
    center[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * radius + d[2] * z,
  ];
  const front: V3[] = [];
  const back: V3[] = [];
  for (let i = 0; i < segments; i++) {
    const t0 = (i / segments) * Math.PI * 2;
    const t1 = ((i + 1) / segments) * Math.PI * 2;
    const tm = (t0 + t1) / 2;
    const n: V3 = [u[0] * Math.cos(tm) + v[0] * Math.sin(tm), u[1] * Math.cos(tm) + v[1] * Math.sin(tm), u[2] * Math.cos(tm) + v[2] * Math.sin(tm)];
    b.face([at(t0, 0), at(t1, 0), at(t1, depth), at(t0, depth)], n, [[0, 0], [1, 0], [1, depth], [0, depth]]);
    front.push(at(t0, depth));
    back.push(at(t0, 0));
  }
  b.face(front, d, front.map(() => [0, 0]));
  b.face(back, [-d[0], -d[1], -d[2]], back.map(() => [0, 0]));
}
