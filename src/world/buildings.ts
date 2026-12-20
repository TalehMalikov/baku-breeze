import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, ShapeUtils, Vector2, type Camera } from 'three';
import { FACADE_STYLES, type CityData, type FacadeStyle } from '../data/cityData';
import { QUALITY } from '../render/quality';
import { FacadeProps, updateFacadeProps } from './facadeProps';
import { createFacadeMaterial, FACADE_EXTRA } from './facades/material';
import { STYLE_SPECS, type StyleSpec } from './facades/styles';
import { MODERN_BAY, MODERN_BOX } from './facades/tiles';
import { RooftopClutter } from './rooftops';
import type { Terrain } from './terrain';

const TILE = 250; // meters; buildings are merged per tile so off-screen tiles get culled
const GROUND_CONTACT = 2; // buildings starting below this height block walking
const SINK = 0.1; // meters: walls start a little below the lowest ground under them
const CORNER = Math.cos((35 * Math.PI) / 180); // edges turning more than this start a new facade

/** A building footprint in meters, used for collision. */
export interface Footprint {
  rings: Float64Array[]; // flat [x0, z0, x1, z1, ...], outer first
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

class GeometryBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly facade: number[] = [];
  readonly facade2: number[] = [];
  readonly tint: number[] = [];

  vertex(x: number, y: number, z: number, n: readonly number[], f: readonly number[], f2: readonly number[], c: Color): void {
    this.positions.push(x, y, z);
    this.normals.push(n[0], n[1], n[2]);
    this.facade.push(f[0], f[1], f[2], f[3]);
    this.facade2.push(f2[0], f2[1], f2[2], f2[3]);
    this.tint.push(c.r, c.g, c.b);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    g.setAttribute('facade', new Float32BufferAttribute(this.facade, 4));
    g.setAttribute('facade2', new Float32BufferAttribute(this.facade2, 4));
    g.setAttribute('tint', new Float32BufferAttribute(this.tint, 3));
    g.computeBoundingSphere();
    return g;
  }
}

function hash(id: number): number {
  return Math.imul(id ^ (id >>> 16), 0x45d9f3b) >>> 0;
}

function pick<T>(list: T[], id: number, salt: number): T {
  return list[hash(id * 7 + salt) % list.length];
}

/** Wall and roof colors for one building: a palette color with a little brightness jitter. */
function colors(spec: StyleSpec, id: number, hipped: boolean): { wall: Color; roof: Color } {
  const jitter = 0.95 + ((hash(id * 13) % 1000) / 1000) * 0.1;
  return {
    wall: new Color(pick(spec.walls, id, 1)).multiplyScalar(jitter),
    roof: new Color(pick(hipped ? spec.metalRoofs : spec.roofs, id, 2)),
  };
}

/**
 * Whether a building gets a hipped metal roof rather than a flat one: most of the
 * oil-boom mansions (galvanized or painted sheet over a low hip, as Baku's center
 * looks from above), many low Soviet blocks, and some new residential blocks.
 */
function hippedRoof(style: FacadeStyle, id: number, above: number, floating: boolean): boolean {
  if (floating || above < 5) return false;
  const r = (hash(id * 17 + 5) % 1000) / 1000;
  if (style === 'classic') return r < 0.72;
  if (style === 'soviet') return above < 17 && r < 0.3;
  if (style === 'modern') return above < 40 && r < 0.15;
  return false;
}

/**
 * Rings offset into the building by d (outer rings shrink, courtyards grow), or
 * null if d is more than the footprint allows: an edge folds back on itself or
 * two edges cross.
 */
function insetRings(rings: Float64Array[], d: number): Float64Array[] | null {
  const out: Float64Array[] = [];
  for (const r of rings) {
    const n = r.length / 2;
    const normals: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dx = r[j * 2] - r[i * 2];
      const dz = r[j * 2 + 1] - r[i * 2 + 1];
      const len = Math.hypot(dx, dz);
      normals.push(len > 1e-6 ? [dz / len, -dx / len] : [0, 0]);
    }
    const q = new Float64Array(r.length);
    for (let i = 0; i < n; i++) {
      let na = normals[(i - 1 + n) % n];
      let nb = normals[i];
      if (na[0] === 0 && na[1] === 0) na = nb;
      if (nb[0] === 0 && nb[1] === 0) nb = na;
      let mx = na[0] + nb[0];
      let mz = na[1] + nb[1];
      const ml = Math.hypot(mx, mz);
      if (ml < 1e-6) return null; // a spike folding straight back
      mx /= ml;
      mz /= ml;
      const cos = mx * nb[0] + mz * nb[1];
      if (cos < 0.25) return null; // too sharp a corner to inset cleanly
      q[i * 2] = r[i * 2] - (mx / cos) * d;
      q[i * 2 + 1] = r[i * 2 + 1] - (mz / cos) * d;
    }
    // Every edge keeps its direction (a shorter edge that flips has collapsed).
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ox = r[j * 2] - r[i * 2];
      const oz = r[j * 2 + 1] - r[i * 2 + 1];
      const nx = q[j * 2] - q[i * 2];
      const nz = q[j * 2 + 1] - q[i * 2 + 1];
      if (ox * nx + oz * nz < 0.05 * (ox * ox + oz * oz)) return null;
    }
    out.push(q);
  }
  // No two edges of the inset rings cross.
  const segs: number[][] = [];
  for (const q of out) {
    const n = q.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      segs.push([q[i * 2], q[i * 2 + 1], q[j * 2], q[j * 2 + 1]]);
    }
  }
  const cross = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  for (let a = 0; a < segs.length; a++) {
    const [x1, z1, x2, z2] = segs[a];
    for (let b = a + 1; b < segs.length; b++) {
      const [x3, z3, x4, z4] = segs[b];
      // Neighbours share an end: skip.
      if ((x2 === x3 && z2 === z3) || (x1 === x4 && z1 === z4)) continue;
      const d1 = cross(x3, z3, x4, z4, x1, z1);
      const d2 = cross(x3, z3, x4, z4, x2, z2);
      const d3 = cross(x1, z1, x2, z2, x3, z3);
      const d4 = cross(x1, z1, x2, z2, x4, z4);
      if (d1 * d2 < 0 && d3 * d4 < 0) return null;
    }
  }
  return out;
}

const HIP_PITCH = Math.tan((24 * Math.PI) / 180); // rise per meter in from the eaves
const HIP_INSET = 6.5; // meters: deeper buildings get a flat top between the slopes

/**
 * A hipped roof: slopes rise from every wall (and every courtyard wall) to a
 * ridge or a flat top, as far in as the footprint allows. Its faces carry
 * (meters along the eaves, -2, meters up the slope, style) so the shader lays
 * standing seams down the slopes. Returns false where the footprint is too
 * tangled or narrow for one (the building keeps a flat roof).
 */
/** Where a hipped roof's slopes run: from the walls (eaves) in by `depth` and up by `rise` to the inset rings. */
export interface Hip {
  eaves: number;
  rise: number;
  depth: number;
  top: Float64Array[];
}

function addHippedRoof(out: GeometryBuilder, rings: Float64Array[], eaves: number, styleIndex: number, layout: readonly number[], color: Color): Hip | null {
  let lo = 0;
  let hi = HIP_INSET;
  let best = insetRings(rings, hi);
  if (best) lo = hi;
  else {
    for (let k = 0; k < 9; k++) {
      const mid = (lo + hi) / 2;
      const q = insetRings(rings, mid);
      if (q) {
        lo = mid;
        best = q;
      } else hi = mid;
    }
  }
  if (!best || lo < 1.2) return null;
  // Stop a little short of where the slopes would meet, leaving a narrow ridge.
  const d = lo < HIP_INSET ? lo * 0.94 : lo;
  const top = lo < HIP_INSET ? insetRings(rings, d) : best;
  if (!top) return null;
  const rise = d * HIP_PITCH;
  const slope = Math.hypot(d, rise);
  rings.forEach((r, ri) => {
    const q = top[ri];
    const n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = r[i * 2];
      const az = r[i * 2 + 1];
      const bx = r[j * 2];
      const bz = r[j * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-6) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const ox = uz; // outward, along the ground
      const oz = -ux;
      const nrm = [(ox * rise) / slope, d / slope, (oz * rise) / slope];
      const along = (x: number, z: number) => (x - ax) * ux + (z - az) * uz;
      const p = [
        [ax, eaves, az],
        [bx, eaves, bz],
        [q[j * 2], eaves + rise, q[j * 2 + 1]],
        [q[i * 2], eaves + rise, q[i * 2 + 1]],
      ];
      const f = [
        [0, -2, 0, styleIndex],
        [len, -2, 0, styleIndex],
        [along(q[j * 2], q[j * 2 + 1]), -2, slope, styleIndex],
        [along(q[i * 2], q[i * 2 + 1]), -2, slope, styleIndex],
      ];
      quad(out, p, f, nrm, layout, color);
    }
  });
  // The flat top (or ridge strip), seamed along the building's longest wall.
  const outer = rings[0];
  let mx = 1;
  let mz = 0;
  let longest = 0;
  for (let i = 0; i < outer.length / 2; i++) {
    const j = (i + 1) % (outer.length / 2);
    const dx = outer[j * 2] - outer[i * 2];
    const dz = outer[j * 2 + 1] - outer[i * 2 + 1];
    const l = Math.hypot(dx, dz);
    if (l > longest) [longest, mx, mz] = [l, dx / l, dz / l];
  }
  const contour: Vector2[] = [];
  const holes: Vector2[][] = [];
  top.forEach((q, k) => {
    const pts: Vector2[] = [];
    for (let i = 0; i < q.length; i += 2) pts.push(new Vector2(q[i], q[i + 1]));
    if (k === 0) contour.push(...pts);
    else holes.push(pts);
  });
  const all = contour.concat(...holes);
  const up = [0, 1, 0];
  const y = eaves + rise;
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) {
    const pa = all[a];
    let pb = all[b];
    let pc = all[c];
    if ((pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) < 0) [pb, pc] = [pc, pb];
    for (const pt of [pa, pb, pc]) out.vertex(pt.x, y, pt.y, up, [pt.x * mx + pt.y * mz, -2, slope + 0.5, styleIndex], layout, color);
  }
  return { eaves, rise, depth: d, top };
}

/** Storey layout above the ground: ground floor, storey height, start of the top band, wall top. */
function storeys(spec: StyleSpec, above: number): [number, number, number, number] {
  const top = Math.min(spec.top, above * 0.15);
  const avail = above - top;
  if (avail < spec.ground * 1.3) return [Math.max(avail, 0.01), spec.floor, avail, above];
  const floors = Math.max(Math.round((avail - spec.ground) / spec.floor), 1);
  return [spec.ground, (avail - spec.ground) / floors, avail, above];
}

/**
 * Splits a ring into runs of edges that continue in roughly the same direction,
 * so a curved facade drawn as many short edges still gets whole window bays.
 */
function runs(r: Float64Array): number[][] {
  const n = r.length / 2;
  const dir = (i: number) => {
    const j = (i + 1) % n;
    const dx = r[j * 2] - r[i * 2];
    const dz = r[j * 2 + 1] - r[i * 2 + 1];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  const corner = (i: number) => {
    const a = dir((i - 1 + n) % n);
    const b = dir(i);
    return a[0] * b[0] + a[1] * b[1] < CORNER;
  };
  let start = 0;
  while (start < n && !corner(start)) start++;
  if (start === n) start = 0; // a smooth closed curve (a round building): one run all the way around
  const out: number[][] = [];
  let current: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (k > 0 && corner(i)) {
      out.push(current);
      current = [];
    }
    current.push(i);
  }
  out.push(current);
  return out;
}

/**
 * Ledges that stand out of the wall and throw a real shadow line down it, as
 * (distance out from the wall, height above the ground) profiles: the oil-boom
 * mansions' cornice (a bed mould, the dentil course and the corona, where the
 * top band paints them) and the band over their shopfronts, the Old City's
 * stone coping, and the Soviet blocks' roof slab edge.
 */
function ledgeProfiles(style: FacadeStyle, spec: StyleSpec, layout: readonly number[]): [number, number][][] {
  const [ground, , band, top] = layout;
  const out: [number, number][][] = [];
  if (style === 'classic' && top >= 7) {
    const k = (top - band) / spec.top;
    out.push([
      [0, band + 0.3 * k],
      [0.12, band + 0.36 * k],
      [0.12, band + 0.5 * k],
      [0.42, band + 0.55 * k],
      [0.42, band + 0.81 * k],
      [0, band + 0.85 * k],
    ]);
    if (ground < band - 1) {
      out.push([
        [0, ground - 0.36],
        [0.1, ground - 0.32],
        [0.1, ground],
        [0, ground + 0.04],
      ]);
    }
  } else if (style === 'oldcity' && top >= 3) {
    out.push([
      [0, top - 0.19],
      [0.07, top - 0.16],
      [0.07, top + 0.02],
      [-0.06, top + 0.02],
    ]);
  } else if (style === 'soviet' && top >= 6) {
    out.push([
      [0, top - 0.15],
      [0.1, top - 0.14],
      [0.1, top + 0.02],
      [-0.05, top + 0.02],
    ]);
  }
  return out;
}

/** Extrudes the ledge profiles along every wall, mitered at the corners so they wrap around. */
function addLedges(
  out: GeometryBuilder,
  rings: Float64Array[],
  profiles: [number, number][][],
  ground: number,
  layout: readonly number[],
  seeds: Float32Array[],
  styleIndex: number,
  spec: StyleSpec,
  color: Color,
): void {
  // Ledges take the plain wall tile (no bays) at their true height (for the sky, lamp and flood
  // light): pushing the top band out of reach keeps the shader from picking the cornice tile.
  const plain = [layout[0], layout[1], layout[3] + 100, layout[3]];
  rings.forEach((r, ri) => {
    const n = r.length / 2;
    const normals: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dx = r[j * 2] - r[i * 2];
      const dz = r[j * 2 + 1] - r[i * 2 + 1];
      const len = Math.hypot(dx, dz);
      normals.push(len > 1e-6 ? [dz / len, -dx / len] : [0, 0]);
    }
    // Miter at each corner: the offset that keeps both neighbouring faces at the same distance out.
    const miters = normals.map((nb, i) => {
      let na = normals[(i - 1 + n) % n];
      if (na[0] === 0 && na[1] === 0) na = nb;
      const b = nb[0] === 0 && nb[1] === 0 ? na : nb;
      let mx = na[0] + b[0];
      let mz = na[1] + b[1];
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml;
      mz /= ml;
      const cos = Math.max(mx * b[0] + mz * b[1], 0.5);
      return [mx / cos, mz / cos];
    });
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [nx, nz] = normals[i];
      if (nx === 0 && nz === 0) continue;
      const ax = r[i * 2];
      const az = r[i * 2 + 1];
      const bx = r[j * 2];
      const bz = r[j * 2 + 1];
      const ua = u;
      u += Math.hypot(bx - ax, bz - az) / spec.bay;
      // The seed of the wall run under it, so the ledge is floodlit with its wall.
      const seed = seeds[ri][i];
      for (const profile of profiles) {
        for (let m = 0; m + 1 < profile.length; m++) {
          const [o0, y0] = profile[m];
          const [o1, y1] = profile[m + 1];
          const dO = o1 - o0;
          const dY = y1 - y0;
          const len = Math.hypot(dO, dY);
          const no = dY / len;
          const ny = -dO / len;
          const nrm = [nx * no, ny, nz * no];
          const p = (x: number, z: number, mi: number[], o: number, y: number) => [x + mi[0] * o, ground + y, z + mi[1] * o];
          const a0 = p(ax, az, miters[i], o0, y0);
          const b0 = p(bx, bz, miters[j], o0, y0);
          const a1 = p(ax, az, miters[i], o1, y1);
          const b1 = p(bx, bz, miters[j], o1, y1);
          const fa0 = [ua, y0, seed, styleIndex];
          const fb0 = [u, y0, seed, styleIndex];
          const fa1 = [ua, y1, seed, styleIndex];
          const fb1 = [u, y1, seed, styleIndex];
          // Wind the quad to face along its normal.
          const ex = [b0[0] - a0[0], b0[1] - a0[1], b0[2] - a0[2]];
          const ey = [a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]];
          const facing = (ex[1] * ey[2] - ex[2] * ey[1]) * nrm[0] + (ex[2] * ey[0] - ex[0] * ey[2]) * nrm[1] + (ex[0] * ey[1] - ex[1] * ey[0]) * nrm[2];
          const tri = (q: number[][], f: number[][]) => {
            const order = facing >= 0 ? [0, 1, 2] : [0, 2, 1];
            for (const k of order) out.vertex(q[k][0], q[k][1], q[k][2], nrm, f[k], plain, color);
          };
          tri([a0, b0, b1], [fa0, fb0, fb1]);
          tri([a0, b1, a1], [fa0, fb1, fa1]);
        }
      }
    }
  });
}

/** The facade shader's iHash: an integer hash of a wall run's seed (k / 9973) and two whole numbers. */
function iHash(seed: number, a: number, b: number): number {
  let h = (Math.imul(Math.round(Math.fround(seed) * 9973), 0x9e3779b1) ^ Math.imul(a, 0x85ebca77) ^ Math.imul(b, 0xc2b2ae3d)) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return (h >>> 8) / 16777216;
}

/**
 * Which projecting tile the shader's facadeUpper picks for this storey and bay: 0 none, 1 a
 * balcony or shah-nishin (or a Soviet glazed-in loggia), 2 a Soviet open balcony.
 */
function projects(style: FacadeStyle, seed: number, fl: number, col: number, bays: number): number {
  const perColumn = iHash(seed, Math.min(col, bays - 1 - col), 2);
  const perWindow = iHash(seed, fl * 256 + col, 3);
  if (style === 'oldcity') return perWindow >= 0.3 && perColumn < 0.16 && fl < 1.5 ? 1 : 0;
  if (style === 'classic') return perColumn < 0.3 && fl < 2.5 && bays > 2 && col > 0 && col < bays - 1 ? 1 : 0;
  if (style === 'soviet') return perColumn < 0.4 ? 0 : perWindow < 0.62 ? 1 : 2;
  return 0;
}

/**
 * What the facade paints on a storey for the facade clutter: 0 a window, 1 or 2 a balcony,
 * -1 a blank wall or (on computers) a limestone French window behind a low iron rail.
 */
function storeyKind(style: FacadeStyle, seed: number, fl: number, col: number, bays: number, scheme = 0): number {
  if (style === 'modern') {
    // On modern buildings, 1 is a glazed balcony box and 3 a bay window box.
    const k = modernKind(seed, fl, col, bays, scheme);
    return k === MK.loggia ? 1 : k === MK.bay ? 3 : k === MK.arch ? -1 : 0;
  }
  if (style === 'oldcity' && iHash(seed, fl * 256 + col, 3) < 0.3) return -1;
  const kind = projects(style, seed, fl, col, bays);
  if (FACADE_EXTRA && style === 'classic' && !kind && iHash(seed, fl * 256 + Math.min(col, bays - 1 - col), 12) < 0.15) return -1;
  return kind;
}

/**
 * The shader's facadeGround: which ground-floor tile a bay gets (0 a shopfront, 1 a door; on
 * computers 2 a limestone building's rectangular shopfront, 3 a Soviet flat behind grilles).
 */
function groundVariant(style: FacadeStyle, seed: number, col: number): number {
  const r = iHash(seed, col, 5);
  if (FACADE_EXTRA && style === 'classic') return r < 0.45 ? 0 : r < 0.78 ? 2 : 1;
  if (FACADE_EXTRA && style === 'soviet') return r < 0.42 ? 0 : r < 0.6 ? 3 : 1;
  const share = style === 'oldcity' ? 0.5 : style === 'classic' ? 0.78 : style === 'soviet' ? 0.6 : 0.75;
  return r < share ? 0 : 1;
}

/** Limestone buildings with wrought-iron balconies instead of stone balustrades (computers only). */
function ironBalconies(style: FacadeStyle, id: number): boolean {
  return FACADE_EXTRA && style === 'classic' && hash(id * 13 + 5) % 100 < 55;
}

/**
 * Where a tile paints something that stands out of the wall, as fractions of
 * the tile: its sides (x), and heights (y, in tile meters) of its parts.
 */
const PROJECTIONS = {
  // The limestone balcony: slab (0.2 to 0.38), stone balustrade up to its coping at 1.32, end posts.
  classic: { x0: 0.1324, x1: 0.8676, post: 0.047, depth: 0.62 },
  // The shah-nishin: wooden box from 0.62 to 2.98 under a dark cap up to 3.14.
  oldcity: { x0: 0.1094, x1: 0.8906, post: 0.02, depth: 0.55 },
  // The Soviet balcony, glazed in (cladding to 1.05, glass to 2.65, a cap to 2.77) or open
  // (slab edge to 0.19, railing to 1.1): both stand out on a slab across 0.18 to 3.02 of 3.2 m.
  soviet: { x0: 0.0563, x1: 0.9437, post: 0.035, depth: 0.85 },
} as const;
type Projecting = keyof typeof PROJECTIONS;

/** Emits a quad (two triangles) wound to face along n. */
function quad(out: GeometryBuilder, p: number[][], f: number[][], n: number[], layout: readonly number[], color: Color): void {
  const ex = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const ey = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
  const facing = (ex[1] * ey[2] - ex[2] * ey[1]) * n[0] + (ex[2] * ey[0] - ex[0] * ey[2]) * n[1] + (ex[0] * ey[1] - ex[1] * ey[0]) * n[2];
  const order = facing >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  for (const k of order) out.vertex(p[k][0], p[k][1], p[k][2], n, f[k], layout, color);
}

/**
 * The 3D part of a balcony or shah-nishin painted at (storey fl, bay col) of a
 * wall run, on the straight edge a -> b. Its faces show the very tile behind
 * them (same u, v, seed and code), so the shader paints the balustrade or the
 * latticed windows onto the front, and the slab or wood onto the rest.
 */
function addProjection(
  out: GeometryBuilder,
  style: Projecting,
  variant: number,
  edge: { ax: number; az: number; ux: number; uz: number; cum: number },
  run: { total: number; unit: number; seed: number; code: number },
  col: number,
  base: number,
  storey: number,
  ground: number,
  layout: readonly number[],
  color: Color,
  stack = 1,
  rail: GeometryBuilder | null = null,
): void {
  const spec = STYLE_SPECS[style];
  const P = PROJECTIONS[style];
  const k = storey / spec.floor;
  const { ax, az, ux, uz, cum } = edge;
  const nx = uz;
  const nz = -ux;
  // Along-edge offsets of the sides, from u = (total - s) / unit.
  const sAt = (u: number) => run.total - u * run.unit - cum;
  const uAt = (s: number) => (run.total - cum - s) / run.unit;
  const s0 = sAt(col + P.x1);
  const s1 = sAt(col + P.x0);
  const pt = (s: number, d: number, y: number) => [ax + ux * s + nx * d, ground + y, az + uz * s + nz * d];
  const fa = (u: number, v: number) => [u, v, run.seed, run.code];
  const up = [0, 1, 0];
  const down = [0, -1, 0];
  const outward = [nx, 0, nz];
  const inward = [-nx, 0, -nz];
  const left = [-ux, 0, -uz];
  const right = [ux, 0, uz];
  const D = P.depth;
  const q = (p: number[][], f: number[][], n: number[]) => quad(out, p, f, n, layout, color);
  // A box face spanning s from sa to sb at depth d, heights y0 to y1, showing heights v0 to v1.
  const front = (sa: number, sb: number, d: number, y0: number, y1: number, n: number[]) =>
    q([pt(sa, d, y0), pt(sb, d, y0), pt(sb, d, y1), pt(sa, d, y1)], [fa(uAt(sa), y0), fa(uAt(sb), y0), fa(uAt(sb), y1), fa(uAt(sa), y1)], n);
  // A level face from the wall (d0) to d1 at height y, showing one row of the tile (v).
  const level = (sa: number, sb: number, d0: number, d1: number, y: number, v: number, n: number[]) =>
    q([pt(sa, d0, y), pt(sb, d0, y), pt(sb, d1, y), pt(sa, d1, y)], [fa(uAt(sa), v), fa(uAt(sb), v), fa(uAt(sb), v), fa(uAt(sa), v)], n);
  // A side face at s from the wall out to d1, showing one column of the tile (u).
  const side = (s: number, d1: number, y0: number, y1: number, u: number, n: number[]) =>
    q([pt(s, 0, y0), pt(s, d1, y0), pt(s, d1, y1), pt(s, 0, y1)], [fa(u, y0), fa(u, y0), fa(u, y1), fa(u, y1)], n);
  const uPost0 = col + P.x1 - P.post;
  const uPost1 = col + P.x0 + P.post;

  if (style === 'classic' && rail) {
    // A wrought-iron balcony: the stone slab, and the railing, front and returns, as thin
    // see-through panels (both faces) showing the railing tile (code style 6).
    const y0 = base + 0.2 * k;
    const yS = base + 0.38 * k;
    const yR = base + 1.32 * k;
    level(s0, s1, 0, D, y0, y0 + 0.05 * k, down);
    front(s0, s1, D, y0, yS, outward);
    side(s0, D, y0, yS, uPost0, left);
    side(s1, D, y0, yS, uPost1, right);
    level(s0, s1, 0, D, yS, yS - 0.05 * k, up);
    const railCode = 6 + (run.code - (run.code % 8));
    const ra = (u: number, v: number) => [u, v, run.seed, railCode];
    const e = 0.02;
    const d = D - 0.04;
    const r = (p: number[][], f: number[][], n: number[]) => quad(rail, p, f, n, layout, color);
    const ua = col + P.x1;
    const ub = col + P.x0;
    const du = d / run.unit;
    for (const n of [outward, inward]) {
      const outside = n === outward;
      r([pt(s0 + e, d, yS), pt(s1 - e, d, yS), pt(s1 - e, d, yR), pt(s0 + e, d, yR)], [ra(ua, yS), ra(ub, yS), ra(ub, yR), ra(ua, yR)], n);
      // The returns to the wall show the railing's ends, running in from its corners.
      r([pt(s0 + e, 0, yS), pt(s0 + e, d, yS), pt(s0 + e, d, yR), pt(s0 + e, 0, yR)], [ra(ua - du, yS), ra(ua, yS), ra(ua, yR), ra(ua - du, yR)], outside ? left : right);
      r([pt(s1 - e, 0, yS), pt(s1 - e, d, yS), pt(s1 - e, d, yR), pt(s1 - e, 0, yR)], [ra(ub + du, yS), ra(ub, yS), ra(ub, yR), ra(ub + du, yR)], outside ? right : left);
    }
  } else if (style === 'classic') {
    const y0 = base + 0.2 * k;
    const yS = base + 0.38 * k;
    const yR = base + 1.32 * k;
    const t = 0.12;
    // The slab: underside, front edge, ends, and the floor inside the balustrade.
    level(s0, s1, 0, D, y0, y0 + 0.05 * k, down);
    front(s0, s1, D, y0, yS, outward);
    side(s0, D, y0, yS, uPost0, left);
    side(s1, D, y0, yS, uPost1, right);
    level(s0 + t, s1 - t, 0, D - t, yS, yS - 0.05 * k, up);
    // The balustrade: front (outer and inner faces, coping), and its two returns to the wall.
    front(s0, s1, D, yS, yR, outward);
    front(s0 + t, s1 - t, D - t, yS, yR, inward);
    level(s0, s1, D - t, D, yR, yR - 0.05 * k, up);
    for (const [s, sIn, u, n, nIn] of [
      [s0, s0 + t, uPost0, left, right],
      [s1, s1 - t, uPost1, right, left],
    ] as const) {
      side(s, D, yS, yR, u, n);
      side(sIn, D - t, yS, yR, u, nIn);
      level(Math.min(s, sIn), Math.max(s, sIn), 0, D, yR, yR - 0.05 * k, up);
    }
  } else if (style === 'soviet') {
    const y0 = base + 0.05 * k;
    if (variant === 1) {
      // Glazed in: a box of cladding and glass on its slab; the sides show the end panes. A stack
      // of them, one above the other, is one tall box; the bands between show as slab edges.
      const y1 = base + (stack - 1) * storey + 2.77 * k;
      const uSide0 = col + P.x1 - 0.06;
      const uSide1 = col + P.x0 + 0.06;
      level(s0, s1, 0, D, y0, y0 + 0.02 * k, down);
      front(s0, s1, D, y0, y1, outward);
      side(s0, D, y0, y1, uSide0, left);
      side(s1, D, y0, y1, uSide1, right);
      level(s0, s1, 0, D, y1, base + 2.71 * k, up);
    } else {
      // Open: the slab and a solid front with its railing painted on (the door stays on the wall);
      // only the faces you can see from outside.
      const yS = base + 0.19 * k;
      const yR = base + 1.1 * k;
      const t = 0.05;
      level(s0, s1, 0, D, y0, y0 + 0.02 * k, down);
      front(s0, s1, D, y0, yR, outward);
      level(s0, s1, D - t, D, yR, yR - 0.03 * k, up);
      level(s0, s1, 0, D - t, yS, yS - 0.03 * k, up);
      side(s0, D, y0, yR, uPost0, left);
      side(s1, D, y0, yR, uPost1, right);
    }
  } else {
    const y0 = base + 0.62 * k;
    const y1 = base + 2.98 * k;
    const yc = base + 3.14 * k;
    const c = 0.08; // the cap's overhang
    level(s0, s1, 0, D, y0, y0 + 0.05 * k, down);
    front(s0, s1, D, y0, y1, outward);
    side(s0, D, y0, y1, uPost0, left);
    side(s1, D, y0, y1, uPost1, right);
    // The cap: a dark board a little wider and deeper than the box.
    const vc = (y1 + yc) / 2;
    level(s0 - c, s1 + c, 0, D + c, y1, vc, down);
    front(s0 - c, s1 + c, D + c, y1, yc, outward);
    side(s0 - c, D + c, y1, yc, uPost0, left);
    side(s1 + c, D + c, y1, yc, uPost1, right);
    level(s0 - c, s1 + c, 0, D + c, yc, vc, up);
  }
}

/** Emits a quad (two triangles) with a normal per corner, wound to face along their average. */
function quadN(out: GeometryBuilder, p: number[][], f: number[][], n: number[][], layout: readonly number[], color: Color): void {
  const ex = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
  const ey = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
  const m = [0, 1, 2].map((i) => n[0][i] + n[1][i] + n[2][i] + n[3][i]);
  const facing = (ex[1] * ey[2] - ex[2] * ey[1]) * m[0] + (ex[2] * ey[0] - ex[0] * ey[2]) * m[1] + (ex[0] * ey[1] - ex[1] * ey[0]) * m[2];
  const order = facing >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  for (const k of order) out.vertex(p[k][0], p[k][1], p[k][2], n[k], f[k], layout, color);
}

/**
 * A modern tower's glazed balcony or bay window stack at (storey fl, bay col): a box on its
 * slab standing out of the wall, as tall as the stack, whose faces show the tile behind them
 * (so the shader paints the parapets, glass and slab edges, floor by floor, on the front and
 * the end panes on the sides).
 */
function addTowerBox(
  out: GeometryBuilder,
  box: { x0: number; x1: number; depth: number },
  edge: { ax: number; az: number; ux: number; uz: number; cum: number },
  run: { total: number; unit: number; seed: number; code: number },
  col: number,
  base: number,
  storey: number,
  stack: number,
  ground: number,
  layout: readonly number[],
  color: Color,
): void {
  const k = storey / STYLE_SPECS.modern.floor;
  const { ax, az, ux, uz, cum } = edge;
  const nx = uz;
  const nz = -ux;
  const sAt = (u: number) => run.total - u * run.unit - cum;
  const uAt = (s: number) => (run.total - cum - s) / run.unit;
  const s0 = sAt(col + box.x1);
  const s1 = sAt(col + box.x0);
  const D = box.depth;
  const pt = (s: number, d: number, y: number) => [ax + ux * s + nx * d, ground + y, az + uz * s + nz * d];
  const fa = (u: number, v: number) => [u, v, run.seed, run.code];
  const q = (p: number[][], f: number[][], n: number[]) => quad(out, p, f, n, layout, color);
  const y0 = base + 0.02 * k;
  const y1 = base + (stack - 1) * storey + 3.26 * k;
  // Front, the two sides (end panes), the soffit and the top.
  q([pt(s0, D, y0), pt(s1, D, y0), pt(s1, D, y1), pt(s0, D, y1)], [fa(uAt(s0), y0), fa(uAt(s1), y0), fa(uAt(s1), y1), fa(uAt(s0), y1)], [nx, 0, nz]);
  const uS0 = col + box.x1 - 0.03;
  const uS1 = col + box.x0 + 0.03;
  q([pt(s0, 0, y0), pt(s0, D, y0), pt(s0, D, y1), pt(s0, 0, y1)], [fa(uS0, y0), fa(uS0, y0), fa(uS0, y1), fa(uS0, y1)], [-ux, 0, -uz]);
  q([pt(s1, 0, y0), pt(s1, D, y0), pt(s1, D, y1), pt(s1, 0, y1)], [fa(uS1, y0), fa(uS1, y0), fa(uS1, y1), fa(uS1, y1)], [ux, 0, uz]);
  const vb = base + 0.06 * k;
  q([pt(s0, 0, y0), pt(s1, 0, y0), pt(s1, D, y0), pt(s0, D, y0)], [fa(uAt(s0), vb), fa(uAt(s1), vb), fa(uAt(s1), vb), fa(uAt(s0), vb)], [0, -1, 0]);
  const vt = y1 - 0.08 * k;
  q([pt(s0, 0, y1), pt(s1, 0, y1), pt(s1, D, y1), pt(s0, D, y1)], [fa(uAt(s0), vt), fa(uAt(s1), vt), fa(uAt(s1), vt), fa(uAt(s0), vt)], [0, 1, 0]);
}

/** Domes on new-build towers: green, silver-grey, bronze and dark sheet metal. */
const DOME_COLORS = ['#56806e', '#8d9496', '#9b7d4c', '#6e7378', '#5f8a76'].map((c) => new Color(c));

/**
 * A small dome on a drum on a tower's roof: the drum in the wall's cladding, the dome in
 * standing-seam sheet metal (the hipped roofs' shading: seams down the meridians), a finial.
 */
function addDome(out: GeometryBuilder, cx: number, cz: number, r: number, base: number, ground: number, styleIndex: number, layout: readonly number[], wall: Color, metal: Color): void {
  const SEG = 16;
  const RINGS = 5;
  const plain = [layout[0], layout[1], layout[3] + 100, layout[3]];
  const dh = 1.0 + 0.3 * r;
  const bay = STYLE_SPECS.modern.bay;
  const at = (i: number) => (i / SEG) * Math.PI * 2;
  for (let i = 0; i < SEG; i++) {
    const a0 = at(i);
    const a1 = at(i + 1);
    const c0 = Math.cos(a0);
    const z0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const z1 = Math.sin(a1);
    const yb = base - ground;
    quadN(
      out,
      [[cx + c0 * r, base, cz + z0 * r], [cx + c1 * r, base, cz + z1 * r], [cx + c1 * r, base + dh, cz + z1 * r], [cx + c0 * r, base + dh, cz + z0 * r]],
      [[(a0 * r) / bay, yb, 0.5, styleIndex], [(a1 * r) / bay, yb, 0.5, styleIndex], [(a1 * r) / bay, yb + dh, 0.5, styleIndex], [(a0 * r) / bay, yb + dh, 0.5, styleIndex]],
      [[c0, 0, z0], [c1, 0, z1], [c1, 0, z1], [c0, 0, z0]],
      plain,
      wall,
    );
  }
  // The dome: a little taller than a hemisphere, from the drum's top (with a small lip).
  const y0 = base + dh;
  const h = r * 1.12;
  const R = r * 1.04;
  const ring = (j: number) => {
    const phi = (j / RINGS) * (Math.PI / 2);
    return { rho: R * Math.cos(phi), y: y0 + h * Math.sin(phi), ny: Math.sin(phi) / h, nr: Math.cos(phi) / R };
  };
  let slope = 0;
  for (let j = 0; j < RINGS; j++) {
    const a = ring(j);
    const b = ring(j + 1);
    const seg = Math.hypot(a.rho - b.rho, b.y - a.y);
    for (let i = 0; i < SEG; i++) {
      const a0 = at(i);
      const a1 = at(i + 1);
      const nA = (ang: number, g: { nr: number; ny: number }) => {
        const l = Math.hypot(g.nr, g.ny) || 1;
        return [(Math.cos(ang) * g.nr) / l, g.ny / l, (Math.sin(ang) * g.nr) / l];
      };
      const p = [
        [cx + Math.cos(a0) * a.rho, a.y, cz + Math.sin(a0) * a.rho],
        [cx + Math.cos(a1) * a.rho, a.y, cz + Math.sin(a1) * a.rho],
        [cx + Math.cos(a1) * b.rho, b.y, cz + Math.sin(a1) * b.rho],
        [cx + Math.cos(a0) * b.rho, b.y, cz + Math.sin(a0) * b.rho],
      ];
      const f = [
        [a0 * R, -2, slope, styleIndex],
        [a1 * R, -2, slope, styleIndex],
        [a1 * R, -2, slope + seg, styleIndex],
        [a0 * R, -2, slope + seg, styleIndex],
      ];
      const top = j + 1 === RINGS;
      const n = [nA(a0, a), nA(a1, a), top ? [0, 1, 0] : nA(a1, b), top ? [0, 1, 0] : nA(a0, b)];
      if (top) {
        // The last band closes on the apex: one triangle per segment.
        const m = [0, 1, 2].map((c) => n[0][c] + n[1][c] + n[2][c]);
        const ex = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
        const ey = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
        const facing = (ex[1] * ey[2] - ex[2] * ey[1]) * m[0] + (ex[2] * ey[0] - ex[0] * ey[2]) * m[1] + (ex[0] * ey[1] - ex[1] * ey[0]) * m[2];
        for (const kk of facing >= 0 ? [0, 1, 2] : [0, 2, 1]) out.vertex(p[kk][0], p[kk][1], p[kk][2], n[kk], f[kk], layout, metal);
      } else quadN(out, p, f, n, layout, metal);
    }
    slope += seg;
  }
  // A slim finial on the top.
  addSpike(out, cx, cz, y0 + h - 0.05, 0.12, 1.5, ground, styleIndex, layout, metal, true);
}


/**
 * A four-sided spike from (x, y, z) up by `height`: a finial on a dome (sheet metal) or an
 * obelisk on a parapet's corner (stone: the wall's plain cladding).
 */
function addSpike(out: GeometryBuilder, x: number, z: number, y: number, half: number, height: number, ground: number, styleIndex: number, layout: readonly number[], color: Color, metal: boolean, yaw = 0): void {
  const plain = [layout[0], layout[1], layout[3] + 100, layout[3]];
  const corners = [0, 1, 2, 3].map((k) => {
    const a = yaw + Math.PI / 4 + (k * Math.PI) / 2;
    return [x + Math.cos(a) * half * Math.SQRT2, z + Math.sin(a) * half * Math.SQRT2];
  });
  const sl = Math.hypot(half, height);
  for (let k = 0; k < 4; k++) {
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    const mx = (a[0] + b[0]) / 2 - x;
    const mz = (a[1] + b[1]) / 2 - z;
    const ml = Math.hypot(mx, mz) || 1;
    const n = [((mx / ml) * height) / sl, half / sl, ((mz / ml) * height) / sl];
    const p = [[a[0], y, a[1]], [b[0], y, b[1]], [x, y + height, z]];
    const w = 2 * half;
    const v = y - ground;
    const f = metal
      ? [[0, -2, 0, styleIndex], [w, -2, 0, styleIndex], [w / 2, -2, sl, styleIndex]]
      : [[0, v, 0.5, styleIndex], [w / 3, v, 0.5, styleIndex], [w / 6, v + height, 0.5, styleIndex]];
    const ex = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const ey = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const facing = (ex[1] * ey[2] - ex[2] * ey[1]) * n[0] + (ex[2] * ey[0] - ex[0] * ey[2]) * n[1] + (ex[0] * ey[1] - ex[1] * ey[0]) * n[2];
    for (const kk of facing >= 0 ? [0, 1, 2] : [0, 2, 1]) out.vertex(p[kk][0], p[kk][1], p[kk][2], n, f[kk], metal ? layout : plain, color);
  }
}

/** Stone obelisks with a plinth on a tower's corners (convex ones that turn sharply), on top of the parapet. */
function addFinials(out: GeometryBuilder, ring: Float64Array, top: number, ground: number, styleIndex: number, layout: readonly number[], color: Color): void {
  const n = ring.length / 2;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
  }
  const plain = [layout[0], layout[1], layout[3] + 100, layout[3]];
  const bay = STYLE_SPECS.modern.bay;
  let placed = 0;
  for (let i = 0; i < n && placed < 8; i++) {
    const h = (i - 1 + n) % n;
    const j = (i + 1) % n;
    const ax = ring[i * 2] - ring[h * 2];
    const az = ring[i * 2 + 1] - ring[h * 2 + 1];
    const bx = ring[j * 2] - ring[i * 2];
    const bz = ring[j * 2 + 1] - ring[i * 2 + 1];
    const la = Math.hypot(ax, az);
    const lb = Math.hypot(bx, bz);
    if (la < 4 || lb < 4) continue;
    const cross = (ax * bz - az * bx) / (la * lb);
    if (cross * area <= 0 || Math.abs(cross) < 0.6) continue;
    // In from the corner along the bisector of the two outward normals.
    const nx = az / la + bz / lb;
    const nz = -ax / la - bx / lb;
    const nl = Math.hypot(nx, nz) || 1;
    const x = ring[i * 2] - (nx / nl) * 0.75;
    const z = ring[i * 2 + 1] - (nz / nl) * 0.75;
    const yaw = Math.atan2(bz, bx);
    // The plinth: four sides and a cap.
    const s = 0.42;
    const ph = 0.9;
    const c = [0, 1, 2, 3].map((k) => {
      const a = yaw + Math.PI / 4 + (k * Math.PI) / 2;
      return [x + Math.cos(a) * s * Math.SQRT2, z + Math.sin(a) * s * Math.SQRT2];
    });
    const v = top - ground;
    for (let k = 0; k < 4; k++) {
      const a = c[k];
      const b = c[(k + 1) % 4];
      const mx = (a[0] + b[0]) / 2 - x;
      const mz = (a[1] + b[1]) / 2 - z;
      const ml = Math.hypot(mx, mz) || 1;
      quad(out, [[a[0], top, a[1]], [b[0], top, b[1]], [b[0], top + ph, b[1]], [a[0], top + ph, a[1]]], [[0, v, 0.5, styleIndex], [(2 * s) / bay, v, 0.5, styleIndex], [(2 * s) / bay, v + ph, 0.5, styleIndex], [0, v + ph, 0.5, styleIndex]], [mx / ml, 0, mz / ml], plain, color);
    }
    quad(out, [[c[0][0], top + ph, c[0][1]], [c[1][0], top + ph, c[1][1]], [c[2][0], top + ph, c[2][1]], [c[3][0], top + ph, c[3][1]]], [[0, v + ph, 0.5, styleIndex], [0.2, v + ph, 0.5, styleIndex], [0.2, v + ph, 0.5, styleIndex], [0, v + ph, 0.5, styleIndex]], [0, 1, 0], plain, color);
    addSpike(out, x, z, top + ph, 0.3, 2.6, ground, styleIndex, layout, color, false, yaw);
    placed++;
  }
}

/** A random number in [0, 1) for building `id` and salt `k`, well mixed (unlike `hash` on nearby inputs). */
function rand(id: number, k: number): number {
  let h = Math.imul(id ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca77) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return (h >>> 8) / 16777216;
}

/**
 * Soviet panel blocks rarely went past 12 to 16 storeys: in central Baku the taller
 * residential towers are the 2000s-2020s new-builds, so they take the modern style (all of
 * them from 50 m up, about half from 40 m).
 */
function refineStyle(style: FacadeStyle, id: number, above: number): FacadeStyle {
  if (style !== 'soviet') return style;
  if (above >= 50 || (above >= 40 && rand(id, 31) < 0.5)) return 'modern';
  return style;
}

/** code = style + 8 * iron + 16 * bays (up to 255) + SCHEME * scheme: the facade attribute's fourth value. */
const SCHEME = 4096;
/** Belt courses every so many storeys, by the scheme's belt bits (as the shader reads them). */
const BELTS = [0, 4, 5, 7];

/**
 * A modern or glass building's look, the same on all its walls, as bits the facade shader
 * reads: for modern ones the pattern of its columns (0 glazed balcony stacks, 1 bay windows,
 * 2 arched loggias, 3 plain windows), its accent (0 none, 1 terracotta, 2 graphite, 3 white),
 * its window frames (dark or white), LED lines on its edges at night, and belt courses; for
 * glass towers the curtain wall (0 spandrel bands, 1 fins, 2 flush) and the LED lines.
 */
function towerScheme(style: FacadeStyle, id: number, above: number): number {
  const u = (k: number) => rand(id, 40 + k);
  if (style === 'glass') return Math.min(Math.floor(u(1) * 3), 2) + (above >= 30 && u(4) < 0.45 ? 32 : 0);
  if (style !== 'modern') return 0;
  const tall = above >= 24;
  const rp = u(1);
  const pattern = tall ? (rp < 0.33 ? 0 : rp < 0.58 ? 1 : rp < 0.75 ? 2 : 3) : rp < 0.45 ? 3 : rp < 0.75 ? 0 : 2;
  const ra = u(2);
  const accent = ra < 0.35 ? 0 : ra < 0.6 ? 1 : ra < 0.85 ? 2 : 3;
  const frames = u(3) < 0.6 ? 0 : 1;
  const led = tall && u(4) < 0.4 ? 1 : 0;
  const rb = u(5);
  const belts = !tall || rb < 0.45 ? 0 : rb < 0.7 ? 1 : rb < 0.88 ? 2 : 3;
  return pattern + 4 * accent + 16 * frames + 32 * led + 64 * belts;
}

/** Modern upper-storey tiles: the layer kinds the shader's modernUpper picks. */
const MK = { single: 0, loggia: 1, pair: 2, bay: 14, french: 15, arch: 16 } as const;

/**
 * Which tile a modern facade paints at (storey fl, bay col) of a wall run, exactly as the
 * shader picks it: stacks of glazed balconies, bay windows or arched loggias in symmetric
 * columns by the building's pattern, and windows alone, in pairs or French between them.
 */
function modernKind(seed: number, fl: number, col: number, bays: number, scheme: number): number {
  const pattern = scheme % 4;
  const m = Math.min(col, bays - 1 - col);
  const pc = iHash(seed, m, 2);
  const pw = iHash(seed, m, 13);
  let k = -1;
  if (bays > 2.5) {
    if (pattern === 0) {
      if (pc < 0.42) k = MK.loggia;
    } else if (pattern === 1) {
      if (m > 0 && pc < 0.36) k = fl > 0 ? MK.bay : MK.single;
      else if (m === 0 && pc < 0.55) k = MK.loggia;
    } else if (pattern === 2) {
      if (pc < 0.45) k = MK.arch;
    }
  }
  if (k < 0) k = pattern === 3 ? (pw < 0.6 ? MK.single : MK.pair) : pw < 0.4 ? MK.single : pw < 0.78 ? MK.pair : MK.french;
  if (!FACADE_EXTRA) k = k === MK.arch || k === MK.bay ? MK.loggia : k === MK.french ? MK.single : k;
  return k;
}

/** A modern tower's crown on computers: 0 a cornice only, 1 a setback attic, 2 a dome, 3 corner obelisks. */
function crownFor(style: FacadeStyle, id: number, above: number): number {
  if (style !== 'modern' || !FACADE_EXTRA || above < 30) return 0;
  const r = rand(id, 60);
  return r < 0.35 ? 0 : r < 0.65 ? 1 : r < 0.82 ? 2 : 3;
}

function ringArea(r: Float64Array): number {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  return Math.abs(a) / 2;
}

/** The area-weighted center of a ring, and its distance to the nearest edge (-1 if it falls outside). */
function roofCenter(r: Float64Array): { x: number; z: number; clear: number } {
  const n = r.length / 2;
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const k = r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
    a += k;
    cx += (r[j * 2] + r[i * 2]) * k;
    cz += (r[j * 2 + 1] + r[i * 2 + 1]) * k;
  }
  if (Math.abs(a) < 1e-6) return { x: 0, z: 0, clear: -1 };
  cx /= 3 * a;
  cz /= 3 * a;
  let inside = false;
  let clear = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2];
    const zi = r[i * 2 + 1];
    const xj = r[j * 2];
    const zj = r[j * 2 + 1];
    if (zi > cz !== zj > cz && cx < ((xj - xi) * (cz - zi)) / (zj - zi) + xi) inside = !inside;
    const dx = xi - xj;
    const dz = zi - zj;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.min(Math.max(((cx - xj) * dx + (cz - zj) * dz) / l2, 0), 1);
    clear = Math.min(clear, Math.hypot(cx - xj - t * dx, cz - zj - t * dz));
  }
  return { x: cx, z: cz, clear: inside ? clear : -1 };
}

/**
 * A modern building's ledges on computers: a canopy over the podium's shopfronts, belt
 * courses every few storeys, and the cornice under the crown's frieze and the coping on top.
 * `cut` (meters above the ground) is where a setback attic starts: the walls below stop there
 * under a cornice.
 */
function modernLedges(layout: readonly number[], scheme: number, cut: number | null): [number, number][][] {
  const [g, storey, band, top] = layout;
  const out: [number, number][][] = [];
  if (top < 8) return out;
  const end = cut ?? band;
  if (g < end - 2) out.push([[0, g - 0.46], [0.55, g - 0.42], [0.55, g - 0.3], [0, g - 0.26]]);
  const every = BELTS[(scheme >> 6) & 3];
  if (every) {
    for (let f = every - 1; g + (f + 1) * storey < end - storey * 0.5; f += every) {
      const y = g + (f + 1) * storey;
      out.push([[0, y - 0.3], [0.1, y - 0.28], [0.1, y - 0.04], [0, y - 0.02]]);
    }
  }
  if (cut !== null) {
    // The terrace's edge in front of the setback attic.
    out.push([[0, cut - 0.34], [0.32, cut - 0.26], [0.32, cut + 0.02], [-0.05, cut + 0.02]]);
  } else {
    out.push([[0, band - 0.02], [0.28, band + 0.06], [0.28, band + 0.24], [0, band + 0.28]]);
    out.push([[0, top - 0.12], [0.07, top - 0.1], [0.07, top + 0.03], [-0.05, top + 0.03]]);
  }
  return out;
}

function addBuilding(
  out: GeometryBuilder,
  detail: GeometryBuilder,
  rail: GeometryBuilder,
  props: FacadeProps,
  rooftops: RooftopClutter,
  covered: (x: number, z: number, self: number) => number,
  key: string,
  rings: Float64Array[],
  height: number,
  minHeight: number,
  floating: boolean,
  ground: number,
  id: number,
  style: FacadeStyle,
): void {
  const spec = STYLE_SPECS[style];
  const styleIndex = FACADE_STYLES.indexOf(style);
  const above = height - ground;
  const layout = storeys(spec, above);
  const scheme = towerScheme(style, id, above);
  // A hipped roof starts at the top of the walls; otherwise a parapet hides the flat roof,
  // except on small or floating structures.
  let hipped = hippedRoof(style, id, above, floating);
  const hipColors = hipped ? colors(spec, id, true) : null;
  const hip = hipped && hipColors ? addHippedRoof(out, rings, height, styleIndex, layout, hipColors.roof) : null;
  if (hip && hipColors) rooftops.addHipped(rings, hip, style, id, hipColors.roof);
  else hipped = false;
  const { wall: wallColor, roof: roofColor } = hipped && hipColors ? hipColors : colors(spec, id, false);
  const parapet = !hipped && !floating && above > 4 ? Math.min(spec.parapet, above * 0.2) : 0;
  const iron = ironBalconies(style, id);
  const roofY = height - parapet;

  // A modern tower's crown (computers only): a setback attic holding the top storeys, a dome,
  // or obelisks on the corners, over a cornice.
  const crown = hipped || floating ? 0 : crownFor(style, id, above);
  let setback: { rings: Float64Array[]; cut: number } | null = null;
  if (crown === 1) {
    const cut = layout[2] - (above >= 55 ? 2 : 1) * layout[1];
    const inset = cut > layout[0] + 3 * layout[1] ? insetRings(rings, 2.0) : null;
    if (inset && ringArea(inset[0]) > 80) setback = { rings: inset, cut };
  }
  const boxes = style === 'modern' && FACADE_EXTRA && !floating;

  // Walls. Outer rings are counterclockwise in x/z and holes clockwise, so (dz, -dx) points outward.
  // u counts bays from the right end of each run as seen from outside, so tiles aren't mirrored.
  let runIndex = 0;
  /**
   * The walls of `rs` from lo to hi (world y), with the parapet's back down to roofY if `backs`;
   * the main walls (`main`) carry the balconies and the facade clutter up to `upTo` meters above
   * the ground. Returns each edge's run seed, for the ledges.
   */
  const walls = (rs: Float64Array[], lo: number, hi: number, backs: boolean, main: boolean, upTo: number): Float32Array[] => {
    const seeds = rs.map((r) => new Float32Array(r.length / 2));
    rs.forEach((r, ri) => {
      const n = r.length / 2;
      for (const run of runs(r)) {
        const lengths = run.map((i) => {
          const j = (i + 1) % n;
          return Math.hypot(r[j * 2] - r[i * 2], r[j * 2 + 1] - r[i * 2 + 1]);
        });
        const total = lengths.reduce((a, b) => a + b, 0);
        const bays = total >= spec.bay * 0.6 ? Math.max(Math.round(total / spec.bay), 1) : 0;
        const unit = bays ? total / bays : spec.bay;
        const seed = (hash(id * 31 + runIndex++) % 9973) / 9973;
        const cb = Math.min(bays, 255);
        const code = styleIndex + 8 * (iron ? 1 : 0) + 16 * cb + SCHEME * scheme;
        let s = 0;
        run.forEach((i, k) => {
          seeds[ri][i] = seed;
          const j = (i + 1) % n;
          const ax = r[i * 2];
          const az = r[i * 2 + 1];
          const bx = r[j * 2];
          const bz = r[j * 2 + 1];
          const len = lengths[k];
          if (len < 1e-6) return;
          const nrm = [(bz - az) / len, 0, -(bx - ax) / len];
          const ua = (total - s) / unit;
          const ub = (total - s - len) / unit;
          s += len;
          const v0 = lo - ground;
          const v1 = hi - ground;
          // Two triangles: (a0, b1, b0) and (a0, a1, b1), counterclockwise seen from outside.
          out.vertex(ax, lo, az, nrm, [ua, v0, seed, code], layout, wallColor);
          out.vertex(bx, hi, bz, nrm, [ub, v1, seed, code], layout, wallColor);
          out.vertex(bx, lo, bz, nrm, [ub, v0, seed, code], layout, wallColor);
          out.vertex(ax, lo, az, nrm, [ua, v0, seed, code], layout, wallColor);
          out.vertex(ax, hi, az, nrm, [ua, v1, seed, code], layout, wallColor);
          out.vertex(bx, hi, bz, nrm, [ub, v1, seed, code], layout, wallColor);
          if (backs && parapet > 0) {
            // The back of the parapet, facing the roof: a blank wall (no bays, low in the ground zone).
            const inward = [-nrm[0], 0, -nrm[2]];
            const pa0 = [(ua * unit) / spec.bay, 0.01, seed, styleIndex];
            const pb0 = [(ub * unit) / spec.bay, 0.01, seed, styleIndex];
            const pa1 = [pa0[0], 0.01 + Math.min(parapet, layout[0] * 0.9), seed, styleIndex];
            const pb1 = [pb0[0], pa1[1], seed, styleIndex];
            out.vertex(ax, roofY, az, inward, pa0, layout, wallColor);
            out.vertex(bx, roofY, bz, inward, pb0, layout, wallColor);
            out.vertex(bx, hi, bz, inward, pb1, layout, wallColor);
            out.vertex(ax, roofY, az, inward, pa0, layout, wallColor);
            out.vertex(bx, hi, bz, inward, pb1, layout, wallColor);
            out.vertex(ax, hi, az, inward, pa1, layout, wallColor);
          }
        });
        if (!main) continue;
        // Storeys with balconies and clutter: those below the top band (or the setback attic).
        const floors = layout[2] > layout[0] + 0.5 ? Math.round((layout[2] - layout[0]) / layout[1]) : 0;
        const upper = Math.max(Math.min(floors, Math.floor((upTo - layout[0]) / layout[1] + 1e-6)), 0);
        // Balconies and shah-nishins where the tiles paint them, on straight stretches only.
        if ((style === 'classic' || style === 'oldcity' || style === 'soviet' || boxes) && bays > 0 && upper > 0 && !floating) {
          const P = style === 'modern' ? MODERN_BOX : PROJECTIONS[style as Projecting];
          for (let col = 0; col < bays; col++) {
            // The run's edge holding this bay's projection from side to side.
            const sa = total - (col + P.x1) * unit;
            const sb = total - (col + P.x0) * unit;
            let cum = 0;
            let k = 0;
            while (k < run.length && cum + lengths[k] < sb - 0.05) cum += lengths[k++];
            if (k === run.length || sa < cum - 0.05) continue;
            const i = run[k];
            const j = (i + 1) % n;
            const len = lengths[k];
            if (len < 0.5) continue;
            const edge = { ax: r[i * 2], az: r[i * 2 + 1], ux: (r[j * 2] - r[i * 2]) / len, uz: (r[j * 2 + 1] - r[i * 2 + 1]) / len, cum };
            if (style === 'modern') {
              // Glazed balconies and bay windows, each stack one box.
              for (let fl = 0; fl < upper; fl++) {
                const kind = modernKind(seed, fl, col, cb, scheme);
                if (kind !== MK.loggia && kind !== MK.bay) continue;
                let stack = 1;
                while (fl + stack < upper && modernKind(seed, fl + stack, col, cb, scheme) === kind) stack++;
                addTowerBox(detail, kind === MK.bay ? MODERN_BAY : MODERN_BOX, edge, { total, unit, seed, code }, col, layout[0] + fl * layout[1], layout[1], stack, ground, layout, wallColor);
                fl += stack - 1;
              }
              continue;
            }
            const top = style === 'soviet' ? upper : Math.min(upper, 3);
            for (let fl = 0; fl < top; fl++) {
              const variant = projects(style, seed, fl, col, cb);
              if (!variant) continue;
              // Soviet glazed-in loggias stacked one above another become one box.
              let stack = 1;
              if (style === 'soviet' && variant === 1) while (fl + stack < top && projects(style, seed, fl + stack, col, cb) === 1) stack++;
              addProjection(detail, style as Projecting, variant, edge, { total, unit, seed, code }, col, layout[0] + fl * layout[1], layout[1], ground, layout, wallColor, stack, iron ? rail : null);
              fl += stack - 1;
            }
          }
        }
        // Air conditioners, dishes, signs and awnings, on bays that lie on one straight edge.
        if (props.enabled && bays > 0 && !floating && above > 2.5) {
          for (let col = 0; col < bays; col++) {
            const sa = total - (col + 0.95) * unit;
            const sb = total - (col + 0.05) * unit;
            let cum = 0;
            let k = 0;
            while (k < run.length && cum + lengths[k] < sb - 0.05) cum += lengths[k++];
            if (k === run.length || sa < cum - 0.05) continue;
            const i = run[k];
            const j = (i + 1) % n;
            const len = lengths[k];
            if (len < 1) continue;
            const ux = (r[j * 2] - r[i * 2]) / len;
            const uz = (r[j * 2 + 1] - r[i * 2 + 1]) / len;
            const sc = total - (col + 0.5) * unit - cum;
            const x = r[i * 2] + ux * sc;
            const z = r[i * 2 + 1] + uz * sc;
            const frame = { x, z, ground, ux, uz, sx: unit / spec.bay, ky: layout[1] / spec.floor, kg: layout[0] / spec.ground };
            // Up to where a building next door covers this wall. Courtyards (holes) get no shops.
            const clear = covered(x + uz * 0.6, z - ux * 0.6, id) - ground;
            props.bay(key, style, frame, layout, upper, (fl) => storeyKind(style, seed, fl, col, cb, scheme), ri === 0 ? groundVariant(style, seed, col) : -1, seed + col * 0.013, clear);
          }
        }
      }
    });
    return seeds;
  };

  const wallTop = setback ? ground + setback.cut : height;
  const seeds = walls(rings, minHeight, wallTop, !setback, true, setback ? setback.cut : layout[2]);
  const topSeeds = setback ? walls(setback.rings, wallTop, height, true, false, 0) : null;

  if (!floating && above > 3) {
    const profiles = style === 'modern' ? (FACADE_EXTRA ? modernLedges(layout, scheme, setback ? setback.cut : null) : []) : ledgeProfiles(style, spec, layout);
    if (profiles.length) addLedges(out, rings, profiles, ground, layout, seeds, styleIndex, spec, wallColor);
    if (setback && topSeeds) addLedges(out, setback.rings, modernLedges(layout, 0, null).slice(-2), ground, layout, topSeeds, styleIndex, spec, wallColor);
  }

  if (hipped) return;
  // Flat roofs (and a floor if the building floats, like a canopy): the setback's terrace and
  // its own roof, or the one roof.
  const flat = (rs: Float64Array[], y: number, bottom: boolean) => {
    const contour: Vector2[] = [];
    const holes: Vector2[][] = [];
    rs.forEach((r, k) => {
      const pts: Vector2[] = [];
      for (let i = 0; i < r.length; i += 2) pts.push(new Vector2(r[i], r[i + 1]));
      if (k === 0) contour.push(...pts);
      else holes.push(pts);
    });
    const all = contour.concat(...holes);
    const up = [0, 1, 0];
    const down = [0, -1, 0];
    const roofFacade = [0, -1, 0, styleIndex];
    for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) {
      const pa = all[a];
      let pb = all[b];
      let pc = all[c];
      // Make the triangle face up: the y component of (b - a) x (c - a) must be positive.
      if ((pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) < 0) [pb, pc] = [pc, pb];
      out.vertex(pa.x, y, pa.y, up, roofFacade, layout, roofColor);
      out.vertex(pb.x, y, pb.y, up, roofFacade, layout, roofColor);
      out.vertex(pc.x, y, pc.y, up, roofFacade, layout, roofColor);
      if (bottom) {
        out.vertex(pa.x, minHeight, pa.y, down, roofFacade, layout, roofColor);
        out.vertex(pc.x, minHeight, pc.y, down, roofFacade, layout, roofColor);
        out.vertex(pb.x, minHeight, pb.y, down, roofFacade, layout, roofColor);
      }
    }
  };
  const top = setback ? setback.rings : rings;
  if (setback) flat(rings, wallTop, false);
  flat(top, roofY, floating);
  if (!(parapet > 0)) return;
  // A dome on a drum, or obelisks on the corners.
  const keepOut: [number, number, number][] = [];
  if (crown === 2) {
    const c = roofCenter(top[0]);
    const r = Math.min(c.clear - 1.2, 3.2 + rand(id, 61) * 2.2);
    if (top.length === 1 && r >= 2.2) {
      addDome(out, c.x, c.z, r, roofY, ground, styleIndex, layout, wallColor, DOME_COLORS[Math.floor(rand(id, 62) * DOME_COLORS.length)]);
      keepOut.push([c.x, c.z, r + 0.4]);
    }
  } else if (crown === 3) addFinials(out, top[0], height, ground, styleIndex, layout, wallColor);
  rooftops.add(top, roofY, above, style, id, keepOut);
}

/** Balconies, loggias and shah-nishins standing out of the walls: drawn only near the camera. */
const detailTiles: { mesh: Mesh; cx: number; cz: number }[] = [];
const DETAIL_RANGE = 350; // meters from the camera to a tile's edge; beyond, the painted tiles alone look the same

/** Shows the buildings' projecting parts on tiles near the camera only (far off they'd be a pixel deep). */
export function updateBuildingDetail(camera: Camera, altitude: number): void {
  updateFacadeProps(camera, altitude);
  const { x, z } = camera.position;
  const above = Math.max(altitude - 30, 0);
  for (const t of detailTiles) {
    const dx = Math.max(Math.abs(x - t.cx) - TILE / 2, 0);
    const dz = Math.max(Math.abs(z - t.cz) - TILE / 2, 0);
    t.mesh.visible = Math.hypot(dx, dz, above) < DETAIL_RANGE;
  }
}

/** Building footprints on a grid, to tell where a wall is hidden by the building next door. */
class Neighbours {
  private readonly cells = new Map<string, { id: number; ring: Float64Array; top: number }[]>();
  private static readonly CELL = 40;

  add(id: number, ring: Float64Array, top: number, minX: number, minZ: number, maxX: number, maxZ: number): void {
    const C = Neighbours.CELL;
    for (let gx = Math.floor(minX / C); gx <= Math.floor(maxX / C); gx++) {
      for (let gz = Math.floor(minZ / C); gz <= Math.floor(maxZ / C); gz++) {
        const key = `${gx},${gz}`;
        let list = this.cells.get(key);
        if (!list) this.cells.set(key, (list = []));
        list.push({ id, ring, top });
      }
    }
  }

  /** The top (world y) of the tallest other building standing over (x, z), or -Infinity. */
  cover(x: number, z: number, self: number): number {
    const C = Neighbours.CELL;
    let top = -Infinity;
    for (const b of this.cells.get(`${Math.floor(x / C)},${Math.floor(z / C)}`) ?? []) {
      if (b.id === self || b.top <= top) continue;
      const r = b.ring;
      const n = r.length / 2;
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const zi = r[i * 2 + 1];
        const zj = r[j * 2 + 1];
        if (zi > z !== zj > z && x < ((r[j * 2] - r[i * 2]) * (z - zi)) / (zj - zi) + r[i * 2]) inside = !inside;
      }
      if (inside) top = b.top;
    }
    return top;
  }
}

/** Builds every building except those in `skip` (drawn elsewhere, like the landmarks). */
export function createBuildings(
  data: CityData,
  terrain: Terrain,
  skip: ReadonlySet<number> = new Set(),
): { group: Group; footprints: Footprint[] } {
  const s = 1 / data.precision;
  const tiles = new Map<string, { main: GeometryBuilder; detail: GeometryBuilder; rail: GeometryBuilder }>();
  const footprints: Footprint[] = [];
  const rooftops = new RooftopClutter();
  // Phones keep the lighter city: no facade clutter.
  const props = new FacadeProps(!QUALITY.low);

  // Every footprint first (the skipped ones too: landmarks and the district stand there), so
  // signs and awnings stay off walls the building next door covers.
  const neighbours = new Neighbours();
  const all = data.buildings.map(([id, h, mh, , polygon]) => {
    const rings = polygon.map((r) => Float64Array.from(r, (v) => v * s));
    const outer = rings[0];
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      minX = Math.min(minX, outer[i]);
      maxX = Math.max(maxX, outer[i]);
      minZ = Math.min(minZ, outer[i + 1]);
      maxZ = Math.max(maxZ, outer[i + 1]);
    }
    // Heights are above the ground, measured from its lowest point under the footprint.
    const base = terrain.minHeightUnder(outer) - SINK;
    if (mh * s < GROUND_CONTACT) neighbours.add(id, outer, base + h * s, minX, minZ, maxX, maxZ);
    return { rings, minX, minZ, maxX, maxZ, base };
  });
  const covered = (x: number, z: number, self: number) => neighbours.cover(x, z, self);

  data.buildings.forEach(([id, h, mh, , , styleIndex], index) => {
    if (skip.has(id)) return;
    const { rings, minX, minZ, maxX, maxZ, base } = all[index];
    const key = `${Math.floor((minX + maxX) / 2 / TILE)},${Math.floor((minZ + maxZ) / 2 / TILE)}`;
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = { main: new GeometryBuilder(), detail: new GeometryBuilder(), rail: new GeometryBuilder() }));
    const style = refineStyle(FACADE_STYLES[styleIndex] ?? 'classic', id, h * s - SINK);
    addBuilding(tile.main, tile.detail, tile.rail, props, rooftops, covered, key, rings, base + h * s, base + mh * s, mh > 0, base + SINK, id, style);

    if (mh * s < GROUND_CONTACT) footprints.push({ rings, minX, minZ, maxX, maxZ });
  });

  const material = createFacadeMaterial();
  let railMaterial: ReturnType<typeof createFacadeMaterial> | undefined;
  const group = new Group();
  group.name = 'buildings';
  for (const [key, { main, detail, rail }] of tiles) {
    const mesh = new Mesh(main.build(), material);
    mesh.name = `buildings-${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (!detail.positions.length) continue;
    const near = new Mesh(detail.build(), material);
    near.name = `buildings-detail-${key}`;
    near.castShadow = true;
    near.receiveShadow = true;
    near.renderOrder = -1; // drawn before the walls, so the wall behind each box isn't shaded for nothing
    group.add(near);
    const [gx, gz] = key.split(',').map(Number);
    detailTiles.push({ mesh: near, cx: (gx + 0.5) * TILE, cz: (gz + 0.5) * TILE });
    if (!rail.positions.length) continue;
    // The iron railings: cut out in the shader, so they cast no (solid) shadow.
    const railing = new Mesh(rail.build(), (railMaterial ??= createFacadeMaterial(true)));
    railing.name = `buildings-rail-${key}`;
    railing.receiveShadow = true;
    railing.renderOrder = -1;
    group.add(railing);
    detailTiles.push({ mesh: railing, cx: (gx + 0.5) * TILE, cz: (gz + 0.5) * TILE });
  }
  group.add(rooftops.build(), props.build());
  return { group, footprints };
}
