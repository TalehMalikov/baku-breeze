import type { MeshBuilder, V2, V3 } from './meshBuilder';

/** Geometry helpers shared by Port Baku's buildings. */

/** A vertical wall from a to b between y0 and y1, facing `out` (x, z); u runs along it from s0. */
export function wallFacing(b: MeshBuilder, p: V2, q: V2, y0: number, y1: number, out: V2, s0 = 0): void {
  const dx = q[0] - p[0];
  const dz = q[1] - p[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return;
  if (dz * out[0] - dx * out[1] >= 0) b.wall(p[0], p[1], q[0], q[1], y0, y1, y0, y1, s0);
  else b.wall(q[0], q[1], p[0], p[1], y0, y1, y0, y1, s0 + len);
}

/** A polyline resampled every `step` meters: points, outward normals (pointing toward `side` at the middle), and distance along it. */
export function sampleLine(line: V2[], step: number, side: V2): { p: V2[]; n: V2[]; s: number[]; length: number } {
  const lens: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const l = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    lens.push(l);
    total += l;
  }
  const count = Math.max(1, Math.round(total / step));
  const p: V2[] = [];
  const s: number[] = [];
  let seg = 0;
  let acc = 0;
  for (let k = 0; k <= count; k++) {
    const target = (k / count) * total;
    while (seg < lens.length - 1 && acc + lens[seg] < target) acc += lens[seg++];
    const t = lens[seg] > 0 ? Math.min(1, (target - acc) / lens[seg]) : 0;
    const a = line[seg];
    const b = line[seg + 1];
    p.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    s.push(target);
  }
  const n: V2[] = p.map((_, k) => {
    const a = p[Math.max(k - 1, 0)];
    const b = p[Math.min(k + 1, p.length - 1)];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    return [dz / l, -dx / l];
  });
  const mid = Math.floor(p.length / 2);
  if (n[mid][0] * side[0] + n[mid][1] * side[1] < 0) for (const v of n) [v[0], v[1]] = [-v[0], -v[1]];
  return { p, n, s, length: total };
}

/** A tapered strut (a column or brace) from a to b, `sides`-sided, radius r0 at a and r1 at b. */
export function strut(b: MeshBuilder, a: V3, c: V3, r0: number, r1: number, sides = 8): void {
  const axis: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len < 1e-4) return;
  const w: V3 = [axis[0] / len, axis[1] / len, axis[2] / len];
  // Two unit vectors across the axis.
  const ref: V3 = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u: V3 = [w[1] * ref[2] - w[2] * ref[1], w[2] * ref[0] - w[0] * ref[2], w[0] * ref[1] - w[1] * ref[0]];
  const ul = Math.hypot(u[0], u[1], u[2]);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  const v: V3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  const ring = (center: V3, r: number, k: number): V3 => {
    const t = (k / sides) * Math.PI * 2;
    const ct = Math.cos(t) * r;
    const st = Math.sin(t) * r;
    return [center[0] + u[0] * ct + v[0] * st, center[1] + u[1] * ct + v[1] * st, center[2] + u[2] * ct + v[2] * st];
  };
  for (let k = 0; k < sides; k++) {
    const t = ((k + 0.5) / sides) * Math.PI * 2;
    const nrm: V3 = [u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)];
    const p0 = ring(a, r0, k);
    const p1 = ring(a, r0, k + 1);
    const p2 = ring(c, r1, k + 1);
    const p3 = ring(c, r1, k);
    b.face([p0, p1, p2, p3], nrm, [[0, 0], [r0, 0], [r1, len], [0, len]]);
  }
}

/** Smooth 0..1 step. */
export function smooth(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
