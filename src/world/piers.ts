import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial } from 'three';
import type { CityData } from '../data/cityData';
import { landTest } from './landTest';
import { DRAPE_LIFT } from './surfaces';
import type { Terrain } from './terrain';

/*
 * Piers and jetties: wherever a mapped path or road runs out over the sea (the
 * yacht club's pontoons off the Boulevard, breakwaters, jetties), the paving
 * ribbon gets a body under it. That means a concrete slab edge, its shaded
 * underside, and posts going down into the water, so the walkways stand on
 * something instead of lying flat on the waves.
 */
const SLAB = 0.35; // slab thickness below the walking surface, m
const PILE_RADIUS = 0.13;
const PILE_SPACING = 5; // m between posts along each edge
const PILE_INSET = 0.3; // posts stand this far in from the slab edge
const PILE_FOOT = -2.5; // posts reach this far down (well under the water)
const WATERLINE = 0.3; // posts are dark and weedy below this height
const STEP = 3; // m: slab edges are cut this finely to follow the ground heights
const MIN_RUN = 3; // m: shorter stretches over water are just a path touching the shore

const CONCRETE = new Color('#9b958a');
const UNDERSIDE = new Color('#4f4b44');
const POST = new Color('#6e695f');
const WET = new Color('#34352c');

class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];

  /** A quad a-b-c-d (each [x, y, z]) facing along (nx, ny, nz); a and b get the top color, c and d the bottom one. */
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], top: Color, bottom = top): void {
    // Wind it so the triangles face along n.
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
    const order = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const p of order) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
      const k = p === a || p === b ? top : bottom;
      this.col.push(k.r, k.g, k.b);
    }
  }

  /** A six-sided post from y0 up to y1, dark below the waterline. */
  post(x: number, z: number, y1: number): void {
    const sides = 6;
    const bands: [number, number, Color, Color][] = [
      [WATERLINE, y1, POST, POST],
      [PILE_FOOT, WATERLINE, WET, WET],
    ];
    for (const [lo, hi, cLo, cHi] of bands) {
      if (hi <= lo) continue;
      for (let k = 0; k < sides; k++) {
        const a0 = (k / sides) * Math.PI * 2;
        const a1 = ((k + 1) / sides) * Math.PI * 2;
        const am = (a0 + a1) / 2;
        const p0 = [x + Math.cos(a0) * PILE_RADIUS, 0, z + Math.sin(a0) * PILE_RADIUS];
        const p1 = [x + Math.cos(a1) * PILE_RADIUS, 0, z + Math.sin(a1) * PILE_RADIUS];
        this.quad([p0[0], hi, p0[2]], [p1[0], hi, p1[2]], [p1[0], lo, p1[2]], [p0[0], lo, p0[2]], [Math.cos(am), 0, Math.sin(am)], cHi, cLo);
      }
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    return g;
  }
}

/** Left and right slab edges at each centerline point, mitered like the road ribbons drawn on top. */
function edges(line: readonly number[], half: number): number[] {
  const n = line.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = line[i * 2];
    const z = line[i * 2 + 1];
    let dx0 = 0;
    let dz0 = 0;
    let dx1 = 0;
    let dz1 = 0;
    if (i > 0) {
      const l = Math.hypot(x - line[i * 2 - 2], z - line[i * 2 - 1]) || 1;
      dx0 = (x - line[i * 2 - 2]) / l;
      dz0 = (z - line[i * 2 - 1]) / l;
    }
    if (i < n - 1) {
      const l = Math.hypot(line[i * 2 + 2] - x, line[i * 2 + 3] - z) || 1;
      dx1 = (line[i * 2 + 2] - x) / l;
      dz1 = (line[i * 2 + 3] - z) / l;
    }
    if (i === 0) [dx0, dz0] = [dx1, dz1];
    if (i === n - 1) [dx1, dz1] = [dx0, dz0];
    let tx = dx0 + dx1;
    let tz = dz0 + dz1;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-6) [tx, tz] = [dx1, dz1];
    else [tx, tz] = [tx / tl, tz / tl];
    const nx = -tz;
    const nz = tx;
    const cos = nx * -dz1 + nz * dx1;
    const miter = Math.min(half / Math.max(cos, 1e-3), half * 2.5);
    out.push(x + nx * miter, z + nz * miter, x - nx * miter, z - nz * miter);
  }
  return out;
}

/** The structure under every path and road that crosses open water, as one mesh (or null if there are none). */
export function createPiers(data: CityData, terrain: Terrain): Mesh | null {
  const s = 1 / data.precision;
  const onLand = landTest(data);
  const b = new Builder();
  const top = (x: number, z: number) => terrain.heightAt(x, z) + DRAPE_LIFT;

  for (const [, widthDm, stored, , shiftDm] of data.roads) {
    if (shiftDm) continue; // one half of a divided avenue: never a pier
    const line = stored.map((v) => v * s);
    const half = (widthDm * s) / 2;
    const n = line.length / 2;

    // Cut the line into short pieces and keep the ones over water.
    type Piece = { l0: number[]; l1: number[]; r0: number[]; r1: number[]; len: number; wet: boolean };
    const e = edges(line, half);
    const pieces: Piece[] = [];
    for (let i = 0; i < n - 1; i++) {
      const len = Math.hypot(line[i * 2 + 2] - line[i * 2], line[i * 2 + 3] - line[i * 2 + 1]);
      const k = Math.max(1, Math.ceil(len / STEP));
      for (let j = 0; j < k; j++) {
        const t0 = j / k;
        const t1 = (j + 1) / k;
        const tm = (t0 + t1) / 2;
        const at = (o: number, t: number) => [e[i * 4 + o] + (e[i * 4 + 4 + o] - e[i * 4 + o]) * t, e[i * 4 + o + 1] + (e[i * 4 + 5 + o] - e[i * 4 + o + 1]) * t];
        const cx = line[i * 2] + (line[i * 2 + 2] - line[i * 2]) * tm;
        const cz = line[i * 2 + 1] + (line[i * 2 + 3] - line[i * 2 + 1]) * tm;
        pieces.push({ l0: at(0, t0), l1: at(0, t1), r0: at(2, t0), r1: at(2, t1), len: len / k, wet: !onLand(cx, cz) });
      }
    }

    // Each run of wet pieces long enough to be a pier gets a slab and posts.
    let a = 0;
    while (a < pieces.length) {
      if (!pieces[a].wet) {
        a++;
        continue;
      }
      let end = a;
      let runLength = 0;
      while (end < pieces.length && pieces[end].wet) runLength += pieces[end++].len;
      if (runLength >= MIN_RUN) {
        let sincePost = PILE_SPACING / 2;
        for (let p = a; p < end; p++) {
          const { l0, l1, r0, r1, len } = pieces[p];
          const p3 = (q: number[], dy = 0) => [q[0], top(q[0], q[1]) + dy, q[1]];
          // Outward normal of the left edge: from the right edge toward the left one.
          let ox = l0[0] + l1[0] - r0[0] - r1[0];
          let oz = l0[1] + l1[1] - r0[1] - r1[1];
          const ol = Math.hypot(ox, oz) || 1;
          ox /= ol;
          oz /= ol;
          b.quad(p3(l0), p3(l1), p3(l1, -SLAB), p3(l0, -SLAB), [ox, 0, oz], CONCRETE, UNDERSIDE);
          b.quad(p3(r0), p3(r1), p3(r1, -SLAB), p3(r0, -SLAB), [-ox, 0, -oz], CONCRETE, UNDERSIDE);
          b.quad(p3(l0, -SLAB), p3(l1, -SLAB), p3(r1, -SLAB), p3(r0, -SLAB), [0, -1, 0], UNDERSIDE);

          // Posts in pairs across the slab.
          sincePost += len;
          if (sincePost >= PILE_SPACING || p === end - 1) {
            sincePost = 0;
            for (const [q, w] of [
              [l1, r1],
              [r1, l1],
            ]) {
              const d = Math.hypot(w[0] - q[0], w[1] - q[1]) || 1;
              const inset = Math.min(PILE_INSET, d / 3);
              const x = q[0] + ((w[0] - q[0]) / d) * inset;
              const pz = q[1] + ((w[1] - q[1]) / d) * inset;
              b.post(x, pz, top(x, pz) - SLAB);
            }
          }
        }
        // Close the slab where the line ends out over the water.
        const cap = (l: number[], r: number[], dir: number[]) =>
          b.quad([l[0], top(l[0], l[1]), l[1]], [r[0], top(r[0], r[1]), r[1]], [r[0], top(r[0], r[1]) - SLAB, r[1]], [l[0], top(l[0], l[1]) - SLAB, l[1]], [dir[0], 0, dir[1]], CONCRETE, UNDERSIDE);
        const dirOf = (from: number[], to: number[]) => {
          const dx = to[0] - from[0];
          const dz = to[1] - from[1];
          const d = Math.hypot(dx, dz) || 1;
          return [dx / d, dz / d];
        };
        if (a === 0) {
          const f = pieces[0];
          cap(f.l0, f.r0, dirOf([(f.l1[0] + f.r1[0]) / 2, (f.l1[1] + f.r1[1]) / 2], [(f.l0[0] + f.r0[0]) / 2, (f.l0[1] + f.r0[1]) / 2]));
        }
        if (end === pieces.length) {
          const l = pieces[end - 1];
          cap(l.l1, l.r1, dirOf([(l.l0[0] + l.r0[0]) / 2, (l.l0[1] + l.r0[1]) / 2], [(l.l1[0] + l.r1[0]) / 2, (l.l1[1] + l.r1[1]) / 2]));
        }
      }
      a = end;
    }
  }

  if (!b.pos.length) return null;
  const mesh = new Mesh(b.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }));
  mesh.name = 'piers';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
