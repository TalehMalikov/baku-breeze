import { BoxGeometry, Color, Euler, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, Quaternion, ShapeUtils, Vector2, Vector3, type BufferGeometry, type Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import { addDrapeCut } from '../drape';
import { at, merge, part } from '../propKit';
import type { Terrain } from '../terrain';
import { litPartsMaterial, paneGlass, steelMaterial } from './highlandMaterials';
import { boxOf, padWalls, type Surface } from './highlandStairs';
import { MeshBuilder, ringArea, type V2, type V3 } from './meshBuilder';
import { rod } from './metroPyramid';
import { nearOnly } from './nearOnly';
import { stoneMaterial } from './stone';

/**
 * The Baku Funicular, from the Boulevard up to Highland Park: 455 m of track,
 * two cars passing on a loop halfway, rebuilt in 2012. Below the hill it runs
 * in a cutting between rusticated limestone walls with stepped copings,
 * stairs climbing beside the track on both sides, under two streets in a
 * tunnel, and out into the top station's cutting. Both stations are glass
 * vaults on a steel grid: the low one at the top, the tall swept one at the
 * foot facing the Boulevard. The dark blue cars run up and down all day.
 *
 * The line follows OpenStreetMap (ways 178464252, 178464250, 178464251,
 * 1124802926 and 1124802924); the stations stand on its station buildings
 * (ways 153134123 and 153134223).
 */

const PTS: V2[] = [
  [-738.7, 842.8], // the top of the line, in the upper station
  [-661.5, 806.5], // the upper tunnel portal
  [-568.4, 756.4], // the lower portal, where the passing loop begins
  [-513.5, 729.5], // the loop's lower end
  [-342.7, 645.7], // the buffers in the lower station
];
const DIRS: V2[] = [];
const LATS: V2[] = [];
const CUM: number[] = [0];
for (let i = 0; i + 1 < PTS.length; i++) {
  const dx = PTS[i + 1][0] - PTS[i][0];
  const dz = PTS[i + 1][1] - PTS[i][1];
  const l = Math.hypot(dx, dz);
  DIRS.push([dx / l, dz / l]);
  LATS.push([dz / l, -dx / l]);
  CUM.push(CUM[i] + l);
}
const UPPER_PORTAL = CUM[1];
const LOWER_PORTAL = CUM[2];
const END = CUM[4];
const TOP_END = -5; // the cutting's upper end, under the top station
const UPPER_STATION = 24; // the top station's downhill end
const LOWER_STATION = 425; // the foot station's back
const FRONT = 450; // its front, on the Boulevard side
const STATION_W = 7.6;

const BED = 1.7; // half the track bed
const H = 3.6; // half the cutting between its walls (single track)
const WALL = 0.6;
const LOOP = 1.55; // each track's offset on the passing loop
const GAUGE = 1.0;
const LOOP_A = LOWER_PORTAL;
const LOOP_B = LOWER_PORTAL + 15;
const LOOP_C = CUM[3] - 15;
const LOOP_D = CUM[3];

const CAR_L = 8.6;
const S_TOP = 8.5; // where the cars stop, car middles
const S_BOTTOM = END - CAR_L / 2 - 0.6;
const DESIGN_GRADE = 0.18; // the cars' bodies are built for this slope
const TRAVEL = 170; // seconds a trip takes
const DWELL = 30;

function segOf(s: number): number {
  return s < CUM[1] ? 0 : s < CUM[2] ? 1 : s < CUM[3] ? 2 : 3;
}

/** The point w meters to the side of the line at s (s beyond either end continues the end segment). */
function along(s: number, w: number): V2 {
  const i = segOf(s);
  const t = s - CUM[i];
  return [PTS[i][0] + DIRS[i][0] * t + LATS[i][0] * w, PTS[i][1] + DIRS[i][1] * t + LATS[i][1] * w];
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

/** How far the cutting widens on each side for the passing loop (straight tapers). */
function loopW(s: number): number {
  if (s <= LOOP_A || s >= LOOP_D) return 0;
  if (s < LOOP_B) return (LOOP * (s - LOOP_A)) / (LOOP_B - LOOP_A);
  if (s <= LOOP_C) return LOOP;
  return (LOOP * (LOOP_D - s)) / (LOOP_D - LOOP_C);
}

/** Each track's offset on the loop (smooth, for the rails and the cars). */
function loopT(s: number): number {
  return LOOP * smoothstep(LOOP_A, LOOP_B, s) * (1 - smoothstep(LOOP_C, LOOP_D, s));
}

const P0 = -8;
const PN = 472;
let profile: Float32Array | null = null;

/** Rail height at s. */
function railAt(s: number): number {
  const p = profile!;
  const f = Math.min(Math.max(s - P0, 0), PN - 1.001);
  const i = Math.floor(f);
  return p[i] + (p[i + 1] - p[i]) * (f - i);
}

/** The stairs beside the track: level treads, a 15 cm riser wherever the track has dropped as much. */
function walkAt(s: number): number {
  return Math.ceil((railAt(Math.min(s, END)) + 0.3) / 0.15 - 1e-6) * 0.15;
}

/**
 * The rails' profile: straight down the top cutting and through the tunnel,
 * then following the hillside (smoothed) a few meters down in the lower
 * cutting, shallower toward the foot.
 */
function buildProfile(terrain: Terrain): Float32Array {
  const out = new Float32Array(PN + 1);
  const depth: [number, number][] = [
    [LOWER_PORTAL, 5.8],
    [252, 4.0],
    [300, 2.5],
    [400, 1.2],
    [430, 0.3],
    [PN + P0, 0.3],
  ];
  const depthAt = (s: number) => {
    for (let k = 0; k + 1 < depth.length; k++) {
      const [a, da] = depth[k];
      const [b, db] = depth[k + 1];
      if (s <= b) return da + ((db - da) * (s - a)) / (b - a);
    }
    return 0.3;
  };
  const smooth = (s: number) => {
    let h = 0;
    for (let k = -8; k <= 8; k += 2) h += terrain.heightAt(...along(Math.min(s + k, END), 0));
    return h / 9;
  };
  const yTop = 94.0;
  const yPortal = 70.5;
  const yLow = 44.5;
  const corr = yLow - (smooth(LOWER_PORTAL) - depthAt(LOWER_PORTAL));
  const first = Math.ceil(LOWER_PORTAL - P0);
  for (let i = 0; i <= PN; i++) {
    const s = P0 + i;
    if (s <= UPPER_PORTAL) out[i] = yTop + ((yPortal - yTop) * s) / UPPER_PORTAL;
    else if (s <= LOWER_PORTAL) out[i] = yPortal + ((yLow - yPortal) * (s - UPPER_PORTAL)) / (LOWER_PORTAL - UPPER_PORTAL);
    else if (s <= END) out[i] = smooth(s) - depthAt(s) + corr * (1 - smoothstep(LOWER_PORTAL, LOWER_PORTAL + 40, s));
    else out[i] = out[i - 1];
    if (i > first && s <= END) out[i] = Math.min(out[i], out[i - 1] - 0.03);
  }
  // Ease the hill's bumps out of the lower part, keeping the tunnel's end where it is.
  const copy = Float32Array.from(out);
  const endI = Math.floor(END - P0);
  for (let i = first + 1; i <= endI; i++) {
    const r = Math.min(5, i - first, endI - i);
    let h = 0;
    for (let k = -r; k <= r; k++) h += copy[i + k];
    out[i] = h / (2 * r + 1);
  }
  for (let i = endI + 1; i <= PN; i++) out[i] = out[endI];
  return out;
}

interface Car {
  mesh: InstancedMesh;
}

let car: Car | null = null;
const m4 = new Matrix4();
const q4 = new Quaternion();
const e4 = new Euler();
const p4 = new Vector3();
const one = new Vector3(1, 1, 1);

/** Places one car with its middle at s, on its own side of the loop. */
function placeCar(k: number, s: number, side: number): void {
  if (!car) return;
  const i = segOf(s);
  const off = side * loopT(s);
  const t = s - CUM[i];
  const x = PTS[i][0] + DIRS[i][0] * t + LATS[i][0] * off;
  const z = PTS[i][1] + DIRS[i][1] * t + LATS[i][1] * off;
  const grade = (railAt(s - 2) - railAt(s + 2)) / 4;
  e4.set(0, Math.atan2(-DIRS[i][1], DIRS[i][0]), Math.atan(DESIGN_GRADE) - Math.atan(grade), 'YXZ');
  q4.setFromEuler(e4);
  p4.set(x, railAt(s), z);
  car.mesh.setMatrixAt(k, m4.compose(p4, q4, one));
}

/** Runs the cars: down and up again, a pause at each end. */
export function updateFunicular(seconds: number): void {
  if (!car) return;
  const cycle = 2 * (TRAVEL + DWELL);
  const t = (seconds + 0.35 * TRAVEL) % cycle;
  const leg = t < TRAVEL + DWELL ? t : t - (TRAVEL + DWELL);
  const p = Math.min(leg / TRAVEL, 1);
  // Gentle starts and stops.
  const e = p < 0.06 ? (p * p) / 0.12 : p > 0.94 ? 1 - ((1 - p) * (1 - p)) / 0.12 : (p - 0.03) / 0.94;
  const f = t < TRAVEL + DWELL ? e : 1 - e;
  const sA = S_TOP + (S_BOTTOM - S_TOP) * f;
  placeCar(0, sA, 1);
  placeCar(1, S_TOP + S_BOTTOM - sA, -1);
  car.mesh.instanceMatrix.needsUpdate = true;
}

export interface Funicular {
  group: Group;
  surfaces: Surface[];
  clear: V2[][];
  /** Lanterns along the stairs beside the track: x, z, heading (degrees). */
  lanterns: [number, number, number][];
}

export function createFunicular(terrain: Terrain, limestone: Material): Funicular {
  profile = buildProfile(terrain);
  const group = new Group();
  group.name = 'funicular';
  const ground = (p: V2) => terrain.heightAt(p[0], p[1]);
  const walls = new MeshBuilder();
  const walk = new MeshBuilder();
  const bed = new MeshBuilder();
  const rails = new MeshBuilder();
  const dark = new MeshBuilder();
  const glass = new MeshBuilder();
  const ends = new MeshBuilder();
  const steel = new MeshBuilder();
  for (const mb of [walls, walk, bed, rails, dark, glass, ends, steel]) mb.ground = 12;
  const up: V3 = [0, 1, 0];
  const lat3 = (s: number, k = 1): V3 => {
    const i = segOf(s);
    return [LATS[i][0] * k, 0, LATS[i][1] * k];
  };
  const dir3 = (s: number, k = 1): V3 => {
    const i = segOf(s);
    return [DIRS[i][0] * k, 0, DIRS[i][1] * k];
  };
  const P3 = (s: number, w: number, y: number): V3 => {
    const p = along(s, w);
    return [p[0], y, p[1]];
  };
  /** A quad given as (s, w, y) corners, normal from its corners turned toward `hint`. */
  const quad = (mb: MeshBuilder, c: [number, number, number][], hint: V3, uvs: V2[]) => {
    const p = c.map(([s, w, y]) => P3(s, w, y));
    const a: V3 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const b: V3 = [p[3][0] - p[1][0], p[3][1] - p[1][1], p[3][2] - p[1][2]];
    let n: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) n = [-n[0], -n[1], -n[2]];
    mb.face(p, n, uvs);
  };
  /** A vertical face along the line between s0 and s1 at w, from bottoms to tops. */
  const side = (mb: MeshBuilder, s0: number, s1: number, w0: number, w1: number, b0: number, b1: number, t0: number, t1: number, n: V3) =>
    quad(mb, [[s0, w0, b0], [s1, w1, b1], [s1, w1, t1], [s0, w0, t0]], n, [[s0, b0], [s1, b1], [s1, t1], [s0, t0]]);
  /** A face across the line at s, from w0 to w1, bottoms to tops. */
  const across = (mb: MeshBuilder, s: number, w0: number, w1: number, b0: number, b1: number, t0: number, t1: number, n: V3) =>
    quad(mb, [[s, w0, b0], [s, w1, b1], [s, w1, t1], [s, w0, t0]], n, [[w0, b0], [w1, b1], [w1, t1], [w0, t0]]);

  // The cuttings, from the top station to the upper portal and from the lower portal to the foot station.
  const yS = walkAt(END); // the foot station's floor
  const sections: [number, number][] = [
    [TOP_END, UPPER_PORTAL],
    [LOWER_PORTAL, END],
  ];
  const lanterns: [number, number, number][] = [];
  for (const [s0, s1] of sections) {
    // Events: every meter, every riser, the wall copings' steps (every 4 m), the loop's knots and the stations.
    const events = new Set<number>();
    for (let s = s0; s < s1; s += 1) events.add(Math.round(s * 100) / 100);
    for (const k of [s1, LOOP_A, LOOP_B, LOOP_C, LOOP_D, CUM[3], UPPER_STATION, LOWER_STATION]) if (k >= s0 && k <= s1) events.add(Math.round(k * 100) / 100);
    for (let s = s0; s < s1 - 0.05; s += 0.05) if (walkAt(s) !== walkAt(s + 0.05)) events.add(Math.round((s + 0.05) * 100) / 100);
    const list = [...events].sort((a, b) => a - b);
    const walled = (s: number) => s < LOWER_STATION;
    const inStation = (s: number) => s < UPPER_STATION;
    // Coping heights per 4 m length of wall, each side: a parapet above the hill, or a rail's height above the stairs.
    const topOf = new Map<string, number>();
    const wallTop = (s: number, sd: number): number => {
      if (inStation(s)) return Math.max(railAt(s) + 3.3, ground(along(s, sd * (H + loopW(s) + WALL + 0.3))) + 0.15);
      const k = Math.floor((s - s0) / 4);
      const key = `${k}:${sd}`;
      let t = topOf.get(key);
      if (t === undefined) {
        t = -Infinity;
        for (let u = s0 + k * 4; u <= Math.min(s0 + k * 4 + 4, LOWER_STATION); u += 0.5) {
          const lw = loopW(u);
          t = Math.max(t, ground(along(u, sd * (H + lw + WALL + 0.3))) + 0.9, ground(along(u, sd * (H + lw + WALL))) + 0.9, walkAt(u) + 1.25);
        }
        topOf.set(key, t);
      }
      return t;
    };
    for (let j = 0; j + 1 < list.length; j++) {
      const sa = list[j];
      const sb = list[j + 1];
      if (sb - sa < 1e-3) continue;
      const sm = (sa + sb) / 2;
      const ra = railAt(sa);
      const rb = railAt(sb);
      const la = loopW(sa);
      const lb = loopW(sb);
      const y = walkAt(sm);
      const station = sm > LOWER_STATION;
      if (sm < END) {
        quad(bed, [[sa, -(BED + la), ra - 0.3], [sa, BED + la, ra - 0.3], [sb, BED + lb, rb - 0.3], [sb, -(BED + lb), rb - 0.3]], up, [[-(BED + la), sa], [BED + la, sa], [BED + lb, sb], [-(BED + lb), sb]]);
      }
      for (const sd of [-1, 1]) {
        const inward = lat3(sm, -sd);
        const outward = lat3(sm, sd);
        const wiA = sd * (BED + la);
        const wiB = sd * (BED + lb);
        const wtA = sd * (H + la);
        const wtB = sd * (H + lb);
        if (sm < END) {
          side(walk, sa, sb, wiA, wiB, ra - 0.3, rb - 0.3, y, y, inward);
          quad(walk, [[sa, wiA, y], [sa, wtA, y], [sb, wtB, y], [sb, wiB, y]], up, [[wiA, sa], [wtA, sa], [wtB, sb], [wiB, sb]]);
          const next = walkAt(sb + 0.01);
          if (sb < END - 1e-3 && next < y - 1e-3) across(walk, sb, wiB, wtB, next, next, y, y, dir3(sb));
        }
        if (station) {
          // In the foot station the stairs end on its floor.
          if (sm < END && y > yS + 0.01) side(walk, sa, sb, wtA, wtB, yS, yS, y, y, outward);
          continue;
        }
        if (!walled(sm)) continue;
        const woA = sd * (H + la + WALL);
        const woB = sd * (H + lb + WALL);
        const tA = wallTop(inStation(sm) ? sa : sm, sd);
        const tB = wallTop(inStation(sm) ? sb : sm, sd);
        const gA = ground(along(sa, woA));
        const gB = ground(along(sb, woB));
        side(walls, sa, sb, wtA, wtB, y - 0.02, y - 0.02, tA, tB, inward);
        side(walls, sa, sb, woA, woB, Math.min(gA, tA) - 0.4, Math.min(gB, tB) - 0.4, tA, tB, outward);
        if (inStation(sm)) {
          quad(walls, [[sa, wtA, tA], [sa, woA, tA], [sb, woB, tB], [sb, wtB, tB]], up, [[0, sa], [WALL, sa], [WALL, sb], [0, sb]]);
        } else {
          // The coping: a slab proud of both faces.
          const ciA = wtA - sd * 0.08;
          const ciB = wtB - sd * 0.08;
          const coA = woA + sd * 0.08;
          const coB = woB + sd * 0.08;
          quad(walls, [[sa, ciA, tA + 0.16], [sa, coA, tA + 0.16], [sb, coB, tB + 0.16], [sb, ciB, tB + 0.16]], up, [[0, sa], [WALL + 0.16, sa], [WALL + 0.16, sb], [0, sb]]);
          side(walls, sa, sb, ciA, ciB, tA, tB, tA + 0.16, tB + 0.16, inward);
          side(walls, sa, sb, coA, coB, tA, tB, tA + 0.16, tB + 0.16, outward);
          quad(walls, [[sa, ciA, tA], [sb, ciB, tB], [sb, wtB, tB], [sa, wtA, tA]], [0, -1, 0], [[0, sa], [0, sb], [0.08, sb], [0.08, sa]]);
          // Where the station's walls end, the step up or down to the coping.
          if (Math.abs(sa - UPPER_STATION) < 1e-3) {
            const st = wallTop(sa - 0.01, sd);
            across(walls, sa, ciA, coA, Math.min(st, tA), Math.min(st, tA), Math.max(st, tA + 0.16), Math.max(st, tA + 0.16), dir3(sa, st > tA ? 1 : -1));
          }
          // Where the coping steps, the higher length's end.
          const tN = sb < Math.min(s1, LOWER_STATION) - 1e-3 ? wallTop(sb + 0.01, sd) : tB;
          if (Math.abs(tN - tB) > 1e-3) {
            const lo = Math.min(tN, tB);
            const hi = Math.max(tN, tB) + 0.16;
            across(walls, sb, ciB, coB, lo, lo, hi, hi, dir3(sb, tN > tB ? -1 : 1));
          }
          if (sb >= LOWER_STATION - 1e-3 && sb <= LOWER_STATION + 1e-3) across(walls, sb, ciB, coB, gB - 0.4, gB - 0.4, tB + 0.16, tB + 0.16, dir3(sb));
        }
      }
    }
    // Lanterns on the stairs, every 18 m, alternating sides.
    let n = 0;
    for (let s = s0 + 6; s < Math.min(s1, LOWER_STATION) - 4; s += 18, n++) {
      const sd = n % 2 ? 1 : -1;
      const p = along(s, sd * (H + loopW(s) - 0.35));
      const l = LATS[segOf(s)];
      lanterns.push([p[0], p[1], (Math.atan2(-sd * l[0], -sd * l[1]) * 180) / Math.PI]);
    }
  }
  // The top of the cutting: a wall across, up to the street.
  {
    const s = TOP_END;
    const r = railAt(s);
    const top = Math.max(r + 3.3, ground(along(s - 0.5, 0)) + 0.15);
    across(walls, s, -(H + WALL), H + WALL, r - 0.3, r - 0.3, top, top, dir3(s));
  }

  // The tunnel portals: a stone headwall with a framed opening, dark inside.
  const portal = (s: number, facing: number) => {
    const r = railAt(s);
    const n = dir3(s, facing);
    let gmax = -Infinity;
    for (let w = -(H + WALL); w <= H + WALL; w += 1) gmax = Math.max(gmax, ground(along(s - facing * 1.5, w)));
    const top = Math.max(gmax + 0.9, r + 5.4);
    const ow = 2.3;
    const oh = r + 4.3;
    const b = r - 0.3;
    const W = H + WALL;
    across(walls, s, -W, -ow, b, b, top, top, n);
    across(walls, s, ow, W, b, b, top, top, n);
    across(walls, s, -ow, ow, oh, oh, top, top, n);
    // A coping, and a frame round the opening standing proud of the wall.
    const back = s - facing * 1.2;
    const fr = s + facing * 0.25;
    const lo = Math.min(s, fr);
    const hi = Math.max(s, fr);
    for (const [w0, w1, y0, y1] of [
      [-ow - 0.5, -ow, b, oh + 0.5],
      [ow, ow + 0.5, b, oh + 0.5],
      [-ow - 0.5, ow + 0.5, oh, oh + 0.5],
    ]) {
      across(walls, fr, w0, w1, y0, y0, y1, y1, n);
      side(walls, lo, hi, w0, w0, y0, y0, y1, y1, lat3(s, -1));
      side(walls, lo, hi, w1, w1, y0, y0, y1, y1, lat3(s, 1));
      quad(walls, [[lo, w0, y1], [hi, w0, y1], [hi, w1, y1], [lo, w1, y1]], up, [[lo, w0], [hi, w0], [hi, w1], [lo, w1]]);
    }
    quad(walls, [[s + facing * 0.1, -W - 0.1, top], [back, -W - 0.1, top], [back, W + 0.1, top], [s + facing * 0.1, W + 0.1, top]], up, [[0, -W], [1.3, -W], [1.3, W], [0, W]]);
    across(walls, s + facing * 0.1, -W - 0.1, W + 0.1, top - 0.2, top - 0.2, top, top, n);
    // Inside: walls, a vault-dark ceiling, the bed, and an end far enough in.
    const deep = s - facing * 12;
    const rd = railAt(deep);
    side(dark, s, deep, -ow, -ow, b, rd - 0.3, oh, rd + 4.3, lat3(s, 1));
    side(dark, s, deep, ow, ow, b, rd - 0.3, oh, rd + 4.3, lat3(s, -1));
    quad(dark, [[s, -ow, oh], [deep, -ow, rd + 4.3], [deep, ow, rd + 4.3], [s, ow, oh]], [0, -1, 0], [[0, 0], [12, 0], [12, 4.6], [0, 4.6]]);
    quad(dark, [[s, -ow, b], [deep, -ow, rd - 0.3], [deep, ow, rd - 0.3], [s, ow, b]], up, [[0, 0], [12, 0], [12, 4.6], [0, 4.6]]);
    across(dark, deep, -ow, ow, rd - 0.3, rd - 0.3, rd + 4.3, rd + 4.3, n);
  };
  portal(UPPER_PORTAL, -1);
  portal(LOWER_PORTAL, 1);

  // The track: concrete sleepers and steel rails, two tracks on the loop.
  const track = (s0: number, s1: number, off: (s: number) => number) => {
    for (let s = Math.ceil(s0); s < s1; s += 1) {
      const p = along(s + 0.5, off(s + 0.5));
      const r = railAt(s + 0.5);
      bed.box(p[0], p[1], r - 0.3, r - 0.16, 0.24, GAUGE + 0.8, Math.atan2(DIRS[segOf(s)][1], DIRS[segOf(s)][0]));
    }
    for (const g of [-GAUGE / 2, GAUGE / 2]) {
      for (let s = s0; s < s1 - 1e-3; s += 1) {
        const sb = Math.min(s + 1, s1);
        const ra = railAt(s);
        const rb = railAt(sb);
        const wa = off(s) + g;
        const wb = off(sb) + g;
        quad(rails, [[s, wa - 0.035, ra], [s, wa + 0.035, ra], [sb, wb + 0.035, rb], [sb, wb - 0.035, rb]], up, [[0, s], [0.07, s], [0.07, sb], [0, sb]]);
        side(rails, s, sb, wa - 0.035, wb - 0.035, ra - 0.16, rb - 0.16, ra, rb, lat3(s, -1));
        side(rails, s, sb, wa + 0.035, wb + 0.035, ra - 0.16, rb - 0.16, ra, rb, lat3(s, 1));
      }
    }
  };
  track(TOP_END + 2, UPPER_PORTAL + 10, () => 0);
  track(LOWER_PORTAL - 10, LOOP_A, () => 0);
  track(LOOP_A, LOOP_D, (s) => loopT(s));
  track(LOOP_A, LOOP_D, (s) => -loopT(s));
  track(LOOP_D, END, () => 0);
  // Buffers at the foot.
  {
    const r = railAt(END);
    across(bed, END, -BED, BED, r - 0.3, r - 0.3, yS, yS, dir3(END, -1));
    const p = along(END - 0.3, 0);
    walls.box(p[0], p[1], r - 0.3, r + 0.9, 2.0, 0.5, Math.atan2(DIRS[3][1], DIRS[3][0]));
  }

  // The foot station: a floor on the Boulevard's level, a swept glass vault over it.
  const local3 = (p: V2): V2 => {
    const dx = p[0] - PTS[3][0];
    const dz = p[1] - PTS[3][1];
    return [CUM[3] + dx * DIRS[3][0] + dz * DIRS[3][1], dx * LATS[3][0] + dz * LATS[3][1]];
  };
  const stationRing = [
    along(LOWER_STATION, -STATION_W),
    along(FRONT, -STATION_W),
    along(FRONT, STATION_W),
    along(LOWER_STATION, STATION_W),
    along(LOWER_STATION, H + WALL),
    along(LOWER_STATION, -(H + WALL)),
  ];
  if (ringArea(stationRing) < 0) stationRing.reverse();
  addDrapeCut([along(LOWER_STATION, -STATION_W), along(FRONT, -STATION_W), along(FRONT, STATION_W), along(LOWER_STATION, STATION_W)].flat());
  padWalls(walls, stationRing, yS, ground, (a, b) => {
    const [s, w] = local3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    return Math.abs(s - LOWER_STATION) < 0.05 && Math.abs(w) < H + WALL - 0.05 ? 'skip' : 'full';
  });
  for (const sd of [-1, 1]) {
    quad(walk, [[LOWER_STATION, sd * H, yS], [END, sd * H, yS], [END, sd * STATION_W, yS], [LOWER_STATION, sd * STATION_W, yS]], up, [[H, 0], [H, 17], [STATION_W, 17], [STATION_W, 0]]);
  }
  quad(walk, [[END, -STATION_W, yS], [FRONT, -STATION_W, yS], [FRONT, STATION_W, yS], [END, STATION_W, yS]], up, [[0, 0], [7.6, 0], [7.6, 15], [0, 15]]);

  // The vaults: a superellipse in section; w and height for a point round it (phi 0..pi).
  const SE = 2.6;
  const round = (phi: number): V2 => {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return [Math.sign(c) * Math.pow(Math.abs(c), 2 / SE), Math.pow(Math.abs(s), 2 / SE)];
  };
  const ACROSS = QUALITY.low ? 10 : 16;
  const vault = (s0: number, s1: number, half: (s: number) => number, base: (s: number) => number, rise: (s: number) => number, steps: number) => {
    const arcLen: number[] = [0];
    for (let i = 1; i <= ACROSS; i++) {
      const a = round((Math.PI * (i - 1)) / ACROSS);
      const b = round((Math.PI * i) / ACROSS);
      arcLen.push(arcLen[i - 1] + Math.hypot((a[0] - b[0]) * half(s0), (a[1] - b[1]) * rise(s0)));
    }
    for (let k = 0; k < steps; k++) {
      const sa = s0 + ((s1 - s0) * k) / steps;
      const sb = s0 + ((s1 - s0) * (k + 1)) / steps;
      for (let i = 0; i < ACROSS; i++) {
        const a = round((Math.PI * i) / ACROSS);
        const b = round((Math.PI * (i + 1)) / ACROSS);
        const pm = round((Math.PI * (i + 0.5)) / ACROSS);
        const c: [number, number, number][] = [
          [sa, a[0] * half(sa), base(sa) + a[1] * rise(sa)],
          [sa, b[0] * half(sa), base(sa) + b[1] * rise(sa)],
          [sb, b[0] * half(sb), base(sb) + b[1] * rise(sb)],
          [sb, a[0] * half(sb), base(sb) + a[1] * rise(sb)],
        ];
        // Outward: away from the vault's axis.
        const l = lat3(sa, pm[0]);
        quad(glass, c, [l[0], pm[1], l[2]], [[arcLen[i], sa - s0], [arcLen[i + 1], sa - s0], [arcLen[i + 1], sb - s0], [arcLen[i], sb - s0]]);
      }
    }
    // Ribs every few meters and along the springing.
    const ribs = Math.max(2, Math.round((s1 - s0) / 4));
    for (let k = 0; k <= ribs; k++) {
      const s = s0 + ((s1 - s0) * k) / ribs;
      for (let i = 0; i < ACROSS; i++) {
        const a = round((Math.PI * i) / ACROSS);
        const b = round((Math.PI * (i + 1)) / ACROSS);
        rod(steel, P3(s, a[0] * half(s), base(s) + a[1] * rise(s)), P3(s, b[0] * half(s), base(s) + b[1] * rise(s)), k === 0 || k === ribs ? 0.11 : 0.06, 5);
      }
    }
    for (const sd of [-1, 1]) {
      for (let k = 0; k < steps; k++) {
        const sa = s0 + ((s1 - s0) * k) / steps;
        const sb = s0 + ((s1 - s0) * (k + 1)) / steps;
        rod(steel, P3(sa, sd * half(sa), base(sa)), P3(sb, sd * half(sb), base(sb)), 0.1, 5);
      }
    }
  };
  /** A vault's end at s: glass in a frame, from `foot` (or the springing) up; an opening (half width, top) for the track. */
  const vaultEnd = (s: number, half: number, base: number, rise: number, foot: number, facing: number, notch: [number, number] | null) => {
    const outline: Vector2[] = [];
    const below = foot < base - 0.01;
    if (below) outline.push(new Vector2(half, foot));
    for (let i = 0; i <= ACROSS; i++) {
      const r = round((Math.PI * i) / ACROSS);
      outline.push(new Vector2(r[0] * half, base + r[1] * rise));
    }
    if (below) outline.push(new Vector2(-half, foot));
    if (notch) {
      outline.push(new Vector2(-notch[0], foot), new Vector2(-notch[0], notch[1]), new Vector2(notch[0], notch[1]), new Vector2(notch[0], foot));
    }
    const n = dir3(s, facing);
    for (const [i, j, k] of ShapeUtils.triangulateShape(outline, [])) {
      const p = [outline[i], outline[j], outline[k]].map((v) => P3(s, v.x, v.y));
      const uv = [outline[i], outline[j], outline[k]].map((v): V2 => [v.x, v.y - foot]);
      ends.triangle(p[0], p[1], p[2], n, n, n, uv[0], uv[1], uv[2], n);
    }
  };
  // The foot station: rising from the back toward the Boulevard.
  {
    const base = yS + 0.6;
    const half = () => STATION_W - 0.2;
    const rise = (s: number) => 4.4 + 5.2 * smoothstep(LOWER_STATION, FRONT, s);
    vault(LOWER_STATION + 0.05, FRONT, half, () => base, rise, 10);
    vaultEnd(FRONT, STATION_W - 0.2, base, rise(FRONT), yS, 1, null);
    vaultEnd(LOWER_STATION + 0.05, STATION_W - 0.2, base, rise(LOWER_STATION), yS, -1, [H, railAt(LOWER_STATION) + 4.1]);
    // The stone plinth the vault springs from, and the doors' frame.
    for (const sd of [-1, 1]) {
      const p = along((LOWER_STATION + FRONT) / 2, sd * (STATION_W - 0.2));
      walls.box(p[0], p[1], yS - 0.05, base, FRONT - LOWER_STATION, 0.45, Math.atan2(DIRS[3][1], DIRS[3][0]));
    }
    for (const w of [-2.6, -0.9, 0.9, 2.6]) rod(steel, P3(FRONT + 0.05, w, yS), P3(FRONT + 0.05, w, yS + 3.2), 0.07, 4);
    rod(steel, P3(FRONT + 0.05, -2.6, yS + 3.2), P3(FRONT + 0.05, 2.6, yS + 3.2), 0.09, 4);
  }
  // The top station: a low vault over the cutting, sloping with the track.
  {
    const half = () => H + WALL;
    const base = (s: number) => railAt(s) + 3.3;
    vault(TOP_END, UPPER_STATION, half, base, () => 2.9, 8);
    vaultEnd(TOP_END, H + WALL, base(TOP_END), 2.9, base(TOP_END), -1, null);
    vaultEnd(UPPER_STATION, H + WALL, base(UPPER_STATION), 2.9, base(UPPER_STATION), 1, [2.0, railAt(UPPER_STATION) + 4.1]);
  }

  const stationGlass = { tint: 0x8fbfc4, pane: [1.9, 1.9] as [number, number], mullion: 0.022, frame: [0.86, 0.88, 0.9] as [number, number, number], night: 0.24, nightFade: 7, nightColor: [0.86, 0.72, 1.0] as [number, number, number] };
  // The floor of it all in one mesh, colored per part: the stairs' pale stone,
  // the grey track bed and sleepers, the dark rails and the tunnels' gloom.
  const floorParts: [MeshBuilder, number][] = [
    [walk, 0xf4ead8],
    [bed, 0x9a958f],
    [rails, 0x55524e],
    [dark, 0x0b0a09],
  ];
  const floorGeometry = mergeGeometries(
    floorParts.filter(([mb]) => mb.vertexCount).map(([mb, hex]) => {
      const geo = mb.build();
      const c = new Color(hex);
      const n = geo.getAttribute('position').count;
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
      return geo;
    }),
  );
  if (floorGeometry) {
    const floorMaterial = stoneMaterial('paving', { roughness: 0.9 });
    floorMaterial.vertexColors = true;
    addLampLight(floorMaterial);
    const floor = new Mesh(floorGeometry, floorMaterial);
    floor.name = 'funicular-floor';
    floor.receiveShadow = true;
    group.add(floor);
  }
  const meshes: [MeshBuilder, Material, string, boolean][] = [
    [walls, limestone, 'funicular-walls', true],
    [glass, paneGlass({ ...stationGlass, diagrid: true }), 'funicular-glass', false],
    [ends, paneGlass({ ...stationGlass, pane: [1.5, 2.2] }), 'funicular-glass-ends', false],
    [steel, steelMaterial(0xd9dde0), 'funicular-steel', true],
  ];
  for (const [mb, material, name, shadow] of meshes) {
    if (!mb.vertexCount) continue;
    const mesh = new Mesh(mb.build(), material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = shadow;
    // Steel ribs only near the camera.
    group.add(name === 'funicular-steel' ? nearOnly(mesh, 700, 300) : mesh);
  }

  // The cars.
  const carMesh = new InstancedMesh(carGeometry(), litPartsMaterial('funicular-car', { roughness: 0.28, metalness: 0.35 }), 2);
  carMesh.name = 'funicular-cars';
  carMesh.castShadow = !QUALITY.low;
  carMesh.receiveShadow = true;
  carMesh.frustumCulled = false;
  group.add(carMesh);
  car = { mesh: carMesh };
  updateFunicular(0);

  // Drapes leave the cuttings bare.
  const ring = (s0: number, s1: number, w0: number, w1: number): V2[] => [along(s0, -w0), along(s1, -w1), along(s1, w1), along(s0, w0)];
  const OUT = H + WALL;
  addDrapeCut(ring(TOP_END, UPPER_PORTAL, OUT, OUT).flat());
  addDrapeCut([along(LOOP_A, -OUT), along(LOOP_B, -OUT - LOOP), along(LOOP_C, -OUT - LOOP), along(LOOP_D, -OUT), along(LOOP_D, OUT), along(LOOP_C, OUT + LOOP), along(LOOP_B, OUT + LOOP), along(LOOP_A, OUT)].flat());
  addDrapeCut(ring(LOOP_D, LOWER_STATION, OUT, OUT).flat());

  const surfaces: Surface[] = [
    {
      box: boxOf([along(TOP_END, -OUT - LOOP), along(TOP_END, OUT + LOOP), along(FRONT, -STATION_W), along(FRONT, STATION_W), along(LOOP_B, OUT + LOOP), along(LOOP_B, -OUT - LOOP)]),
      at(x, z) {
        // The nearest of the line's straight lengths.
        let best = Infinity;
        let s = 0;
        let w = 0;
        for (let i = 0; i < 4; i++) {
          const dx = x - PTS[i][0];
          const dz = z - PTS[i][1];
          const t = dx * DIRS[i][0] + dz * DIRS[i][1];
          const lo = i === 0 ? -Infinity : 0;
          const hi = i === 3 ? Infinity : CUM[i + 1] - CUM[i];
          if (t < lo - 1 || t > hi + 1) continue;
          const ww = dx * LATS[i][0] + dz * LATS[i][1];
          if (Math.abs(ww) < best) {
            best = Math.abs(ww);
            s = CUM[i] + t;
            w = ww;
          }
        }
        if (best === Infinity) return null;
        const aw = Math.abs(w);
        if (s >= LOWER_STATION && s <= FRONT) {
          if (aw > STATION_W) return null;
          if (s <= END && aw <= BED) return railAt(s) - 0.3;
          if (s <= END && aw <= H) return walkAt(s);
          return yS;
        }
        const open = (s >= TOP_END && s <= UPPER_PORTAL) || (s >= LOWER_PORTAL && s < LOWER_STATION);
        if (!open) return null;
        const lw = loopW(s);
        if (aw <= BED + lw) return railAt(s) - 0.3;
        if (aw <= H + lw) return walkAt(s);
        return null;
      },
    },
  ];
  const pad = 1;
  const clear: V2[][] = [
    ring(TOP_END - pad, UPPER_PORTAL + pad, OUT + pad, OUT + pad),
    ring(LOOP_A - pad, LOOP_D + pad, OUT + LOOP + pad, OUT + LOOP + pad),
    ring(LOOP_D - pad, LOWER_STATION + pad, OUT + pad, OUT + pad),
    ring(LOWER_STATION - pad, FRONT + pad, STATION_W + pad, STATION_W + pad),
  ];
  return { group, surfaces, clear, lanterns };
}

/**
 * A car: built level, then sheared to the line's design slope, so its ends
 * stay upright while its floor and roof follow the track. +x is downhill.
 */
function carGeometry(): BufferGeometry {
  const navy = new Color(0.035, 0.05, 0.085);
  const blue = new Color(0.08, 0.38, 0.85);
  const glassC = new Color(0.16, 0.15, 0.13);
  const roof = new Color(0.42, 0.44, 0.46);
  const under = new Color(0.05, 0.05, 0.05);
  const white = new Color(1, 0.96, 0.88);
  const L = CAR_L / 2;
  const parts: BufferGeometry[] = [];
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: Color, lit = 0) =>
    parts.push(part(at(new BoxGeometry(x1 - x0, y1 - y0, z1 - z0), (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), c, lit));
  box(-L + 0.6, L - 0.6, 0.12, 0.55, -1.0, 1.0, under);
  for (const x of [-L + 1.4, L - 1.4]) for (const z of [-0.5, 0.5]) box(x - 0.4, x + 0.4, 0.0, 0.45, z - 0.12, z + 0.12, under);
  box(-L, L, 0.55, 1.5, -1.25, 1.25, navy);
  box(-L + 0.02, L - 0.02, 1.5, 2.85, -1.21, 1.21, glassC, 3.2);
  box(-L, L, 2.85, 3.2, -1.25, 1.25, roof);
  // Window pillars, the bright blue edges and a stripe along the waist.
  const bays = 5;
  for (let k = 0; k <= bays; k++) {
    const x = -L + (CAR_L * k) / bays;
    box(x - 0.07, x + 0.07, 1.5, 2.85, -1.25, 1.25, navy);
  }
  for (const x of [-L, L]) for (const z of [-1.25, 1.25]) box(x - 0.06, x + 0.06, 0.55, 3.2, z - 0.06, z + 0.06, blue, 0.5);
  box(-L, L, 1.46, 1.54, -1.27, 1.27, blue, 0.5);
  // Skylights and a vent on the roof; lamps at both ends.
  for (const x of [-2.4, 0, 2.4]) box(x - 0.8, x + 0.8, 3.2, 3.3, -0.6, 0.6, glassC, 1.5);
  for (const x of [-L - 0.02, L + 0.02]) for (const z of [-0.85, 0.85]) box(x - 0.03, x + 0.03, 0.85, 1.05, z - 0.14, z + 0.14, white, 2.5);
  const g = merge(parts);
  g.applyMatrix4(new Matrix4().set(1, 0, 0, 0, -DESIGN_GRADE, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
  g.computeBoundingSphere();
  return g;
}
