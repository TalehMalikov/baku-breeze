import { DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Material } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { createGovernmentFlag } from './governmentFlag';
import { createMaidenTowerSite } from './maidenTowerSite';
import { intersect, planLine, rng, SurfaceBuilder, type PlanLine } from './maidenTowerMesh';
import { maidenStoneMaterial, PERIOD_M, TILE_COURSES, TILE_METERS } from './maidenTowerStone';
import { MeshBuilder, offsetRing, type ProfilePoint, type V2, type V3 } from './meshBuilder';
import { stoneMaterial } from './stone';

/**
 * The Maiden Tower (Qız Qalası), after photos and the measured plan and
 * section on Wikimedia Commons: a 29.5 m drum of yellow-ochre limestone 16.5 m
 * across, with a long buttress running out to the east-southeast. The buttress
 * is a wedge: its north face leaves the drum almost at its northern edge and
 * closes in toward a flat end face 4.5 m wide, which leans back as it rises.
 * Its lower 18 m is a squared block of later, flatter masonry with sharp
 * corners; above a ledge the old wall goes on with rounded shoulders.
 *
 * The masonry is modeled course by course: every course of small stones stands
 * out at its lower edge and slopes back into a deep joint at its top, which
 * gives the tower its ribbed look (strongest high up, flatter toward the foot),
 * and the courses wander a few centimeters, as they do on the real wall. At
 * the top: a band of flatter stone, a rounded roll molding, the parapet with
 * its rounded coping and safety railing round the roof terrace, the stair
 * hut, and the flag.
 */
const COLUMNS = 160; // around the drum: one column is one window slit wide (0.33 m)
const PLAN_R = 8.25; // the drum's radius in the plan the buttress below is measured from
/**
 * The buttress at ground level in the tower's own frame: a = meters from the
 * drum's center toward the buttress end, p = meters across (+ toward the south
 * side). Taken from the measured plan and scaled with the drum.
 */
const N1: V2 = [2.5, -7.85]; // the north face leaves the drum
const N2: V2 = [21.0, -2.1]; // north corner of the end face
const S3: V2 = [20.3, 2.1]; // south corner of the end face
const S2: V2 = [15.0, 0.85]; // the south face flares out toward the end from here
const S1: V2 = [8.2, 0.75]; // the south face meets the drum
const BATTER = 1.6; // the end face leans back this far between the ground and the roof
const MASSIF = 18; // meters: the squared lower part of the buttress
const INSET = 0.12; // the old wall above it stands back this far behind its ledge
/** Levels below the top of the parapet. */
const TOP_BAND = 2.35;
const TORUS = 1.0;
const COPING = 0.14;
const DECK = 1.0;
const PARAPET = 0.66; // thickness

/**
 * One period of the wall, about 0.45 m: a row of stones set back, and above
 * it a row standing proud of it by `b`, its top edge weathered round.
 */
interface Course {
  y0: number;
  y1: number;
  b: number;
  /** The band it belongs to stands out this much (the top band and parapet). */
  proj: number;
  /** How far its bottom joint wanders up and down. */
  wob: number;
  ph: [number, number, number, number];
  /** Offset into the texture, so courses that share a texture row don't repeat. */
  du: number;
}

/** Window slits: compass bearing, height above the ground (snapped to a course), courses tall. */
const SLITS: [number, number, number][] = [
  [166, 12.3, 2], [166, 15.0, 2], [167, 17.7, 2], [168, 27.3, 2],
  [124, 20.5, 2], [122, 23.0, 2], [124, 25.4, 2], [126, 27.3, 2],
  [205, 6.5, 2], [214, 19.6, 2], [200, 24.6, 2],
  [252, 9.0, 2], [258, 14.6, 2], [250, 21.2, 2], [255, 27.3, 2],
  [300, 11.8, 2], [296, 24.0, 2], [302, 27.3, 2],
  [340, 7.5, 2], [345, 17.0, 2], [338, 27.3, 2],
  [12, 13.0, 2], [8, 22.0, 2], [15, 27.3, 2],
];
const ARCH_WINDOW: [number, number] = [118, 15.4]; // the pointed-arch window beside the buttress
const DOOR_BEARING = 137; // the entrance passage comes out to the south-east

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

export function createMaidenTower(d: LandmarkData['maidenTower'], terrain: Terrain, dark: Material): { group: Group; footprints: Footprint[] } {
  const [cx, cz] = d.center;
  const R = d.radius;
  const K = R / PLAN_R;
  const outlineFlat = d.outline;
  const g = terrain.minHeightUnder(outlineFlat);
  const H = g + d.height;
  const ground = (x: number, z: number) => terrain.heightAt(x, z);
  const glowAt = (x: number, y: number, z: number) => Math.max(y - ground(x, z), 0);
  const Rat = (y: number) => R + 0.1 - 0.15 * Math.min(Math.max((y - g) / (H - g), 0), 1);

  // The tower's frame: u along the buttress, v across it (toward its south side).
  const bx = d.buttressEnd[0] - cx;
  const bz = d.buttressEnd[1] - cz;
  const bl = Math.hypot(bx, bz);
  const ux = bx / bl;
  const uz = bz / bl;
  const axisAngle = Math.atan2(uz, ux);
  const W = (a: number, p: number): V2 => [cx + (a * ux - p * uz) * K, cz + (a * uz + p * ux) * K];

  const stone = maidenStoneMaterial();
  const massifStone = maidenStoneMaterial({ ashlar: true });
  const paving = stoneMaterial('paving', { tint: 0xe9dfcc });
  const coping = stoneMaterial('limestone', { tint: 0xa9a59c });
  const metal = new MeshStandardMaterial({ color: 0x2f3031, metalness: 0.6, roughness: 0.45 });
  const glass = new MeshStandardMaterial({ color: 0x1d2629, metalness: 0.2, roughness: 0.08 });

  const walls = new SurfaceBuilder(); // the tower's masonry
  const massif = new SurfaceBuilder(); // the squared lower buttress
  const holes = new MeshBuilder(); // dark openings
  holes.floodlit = false;
  holes.ground = g;
  const extra = new MeshBuilder(); // stone parts with meter UVs, appended to `walls`
  extra.ground = g;
  const deck = new MeshBuilder(); // roof decks and the stair hut (paving)
  deck.ground = g;
  const cope = new MeshBuilder();
  cope.ground = g;
  const iron = new MeshBuilder();
  iron.floodlit = false;
  const glassB = new MeshBuilder();
  glassB.floodlit = false;
  const meterU = 1 / TILE_METERS;
  const meterV = 1 / (PERIOD_M * TILE_COURSES);

  // ---- Courses, from below the ground to the coping ----
  const random = rng(29);
  const courses: Course[] = [];
  const addCourse = (y0: number, y1: number, b: number, proj: number, wob: number) =>
    courses.push({ y0, y1, b, proj, wob, ph: [random() * 6.283, random() * 6.283, random() * 6.283, random() * 6.283], du: random() });
  {
    const yBase = g - 1.2;
    const yBand = H - TOP_BAND;
    const n = Math.round((yBand - yBase) / PERIOD_M);
    const hs = Array.from({ length: n }, () => PERIOD_M - 0.05 + random() * 0.1);
    const k = (yBand - yBase) / hs.reduce((s, h) => s + h, 0);
    let y = yBase;
    for (const h0 of hs) {
      const h = h0 * k;
      const above = y + h / 2 - g;
      const amp = 0.018 + 0.057 * smooth(3.5, 13, above);
      const b = amp * (0.7 + 0.6 * random());
      addCourse(y, y + h, b, 0, y > g + 0.4 ? 0.022 : 0);
      y += h;
    }
    const band = (TOP_BAND - (TORUS + 0.12)) / 3;
    for (let i = 0; i < 3; i++) addCourse(yBand + i * band, yBand + (i + 1) * band, 0.022, 0.05, 0);
    addCourse(H - TORUS - 0.12, H - TORUS + 0.12, 0.005, 0.05, 0); // behind the roll molding
    const par = (TORUS - 0.12 - COPING) / 2;
    for (let i = 0; i < 2; i++) addCourse(H - TORUS + 0.12 + i * par, H - TORUS + 0.12 + (i + 1) * par, 0.018, 0.03, 0);
  }
  const KC = courses.length;
  const courseAt = (y: number) => {
    let best = 0;
    for (let k = 0; k < KC; k++) if (Math.abs(courses[k].y0 - y) < Math.abs(courses[best].y0 - y)) best = k;
    return best;
  };
  // The buttress roof sits on the first joint above the top band's first course.
  const kRoof = courseAt(H - TOP_BAND + 0.42);
  const ROWS = 4; // vertex rows per period on the ribbed walls
  const Hb = courses[kRoof].y0;
  const kMassif = courseAt(g + MASSIF);
  const Ys = courses[kMassif].y0;

  /** Rows of one period: [height, offset out of the wall, normal tilt up (rad), fraction up the period]. */
  type Row = [number, number, number, number];
  /**
   * The ribbed wall: the recessed row's face (darkening toward the top, in the
   * shade of the row above), the proud row's underside, and its face rounding
   * back at the top into the next recess. The last row of a period and the
   * first of the next share their position, not their normal.
   */
  const rows = (k: number, w0: number, w1: number, m: number): Row[] => {
    const c = courses[k];
    const next = courses[k + 1];
    const f = Math.min(Math.max(c.b / 0.06, 0.2), 1);
    const h = c.y1 - c.y0;
    const rec = c.proj - 0.4 * c.b;
    const recNext = next ? next.proj - 0.4 * next.b : rec;
    return [
      [c.y0 + w0, rec, 0.12 * f, 0],
      [c.y0 + w0 + 0.45 * h, rec, -0.75 * f, 0.45],
      [c.y0 + w0 + 0.45 * h + Math.min(0.03, 0.08 * h), c.proj + 0.6 * c.b * m, -0.12 * f, 0.5],
      [c.y1 + w1, recNext, 0.8 * f, 1],
    ];
  };
  /** Plain ashlar (the squared lower buttress): one course per period, joints only. */
  const rowsFlat = (k: number): Row[] => {
    const c = courses[k];
    const h = c.y1 - c.y0;
    return [
      [c.y0, -0.01, -0.45, 0],
      [c.y0 + Math.min(0.15 * h, 0.06), 0.004, -0.08, 0.15],
      [c.y1, -0.01, 0.35, 1],
    ];
  };
  const wobC = (k: number, th: number) => {
    const c = courses[k];
    return c ? c.wob * (0.6 * Math.sin(2 * th + c.ph[0]) + 0.4 * Math.sin(5 * th + c.ph[1])) : 0;
  };
  const varC = (k: number, th: number) => {
    const c = courses[k];
    return 1 + 0.35 * Math.sin(3 * th + c.ph[2]) + 0.2 * Math.sin(11 * th + c.ph[3]);
  };
  const wobB = (k: number, s: number) => {
    const c = courses[k];
    return c ? c.wob * (0.6 * Math.sin(0.33 * s + c.ph[0]) + 0.4 * Math.sin(0.83 * s + c.ph[1])) : 0;
  };
  const varB = (k: number, s: number) => {
    const c = courses[k];
    return 1 + 0.35 * Math.sin(0.5 * s + c.ph[2]) + 0.2 * Math.sin(1.7 * s + c.ph[3]);
  };

  // ---- The drum ----
  const dTh = (Math.PI * 2) / COLUMNS;
  const th0 = axisAngle; // the texture seam is hidden inside the buttress
  const tileC = (Math.PI * 2 * R) / Math.max(Math.round((Math.PI * 2 * R) / TILE_METERS), 1);
  const angleOf = (bearing: number) => Math.atan2(-Math.cos((bearing * Math.PI) / 180), Math.sin((bearing * Math.PI) / 180));
  const cellOf = (bearing: number) => {
    let t = (angleOf(bearing) - th0) / dTh;
    t = ((t % COLUMNS) + COLUMNS) % COLUMNS;
    return Math.floor(t);
  };
  // The drum behind the buttress (below its roof) is never seen.
  const rel = (p: V2) => Math.atan2(p[1], p[0]);
  const phiN = rel(N1) + 2 * dTh;
  const phiS = rel(S1) - 2 * dTh;
  const covered: boolean[] = [];
  for (let i = 0; i < COLUMNS; i++) {
    const a0 = Math.atan2(Math.sin(i * dTh), Math.cos(i * dTh));
    const a1 = Math.atan2(Math.sin((i + 1) * dTh), Math.cos((i + 1) * dTh));
    covered.push(a0 > phiN && a1 < phiS && a0 < a1);
  }
  const skip = new Set<number>(); // course * COLUMNS + cell
  const drumRows: number[][] = []; // vertex index rows: [course * 3 + row][column]
  const drumPos: V3[][] = [];
  for (let k = 0; k < KC; k++) {
    for (let r = 0; r < ROWS; r++) {
      const idx: number[] = [];
      const ps: V3[] = [];
      for (let i = 0; i <= COLUMNS; i++) {
        const th = th0 + i * dTh;
        const [y, off, tilt, t] = rows(k, wobC(k, th), wobC(k + 1, th), varC(k, th))[r];
        const rr = Rat(y) + off;
        const c = Math.cos(th);
        const s = Math.sin(th);
        const p: V3 = [cx + rr * c, y, cz + rr * s];
        const ct = Math.cos(tilt);
        idx.push(walls.vertex(p, [c * ct, Math.sin(tilt), s * ct], (i * dTh * R) / tileC + courses[k].du, (k + t) / TILE_COURSES, glowAt(p[0], y, p[2])));
        ps.push(p);
      }
      drumRows.push(idx);
      drumPos.push(ps);
    }
  }

  // ---- Openings: slits, the arched window, the door ----
  const opening = (i0: number, cells: number, k0: number, k1: number, depth: number, kind: 'slit' | 'arch' | 'door') => {
    for (let k = k0; k <= k1; k++) for (let i = i0; i < i0 + cells; i++) skip.add(k * COLUMNS + ((i + COLUMNS) % COLUMNS));
    const thL = th0 + i0 * dTh;
    const thR = th0 + (i0 + cells) * dTh;
    const inner = (th: number, y: number): V3 => {
      const rr = Rat(y) - depth;
      return [cx + rr * Math.cos(th), y, cz + rr * Math.sin(th)];
    };
    const colPos = (row: number, i: number) => drumPos[row][((i % COLUMNS) + COLUMNS) % COLUMNS];
    // Jambs, following the courses' profile at the wall face.
    for (const [i, th, sign] of [[i0, thL, 1], [i0 + cells, thR, -1]] as const) {
      const n: V3 = [-Math.sin(th) * sign, 0, Math.cos(th) * sign];
      let prevO = -1;
      let prevI = -1;
      for (let k = k0; k <= k1; k++) {
        for (let r = 0; r < ROWS; r++) {
          const row = k * ROWS + r;
          const po = colPos(row, i);
          const t = rows(k, 0, 0, 1)[r][3];
          const v = (k + t) / TILE_COURSES;
          const o = walls.vertex(po, n, 0, v, glowAt(po[0], po[1], po[2]));
          const pi = inner(th, po[1]);
          const ii = walls.vertex(pi, n, depth * meterU, v, glowAt(po[0], po[1], po[2]));
          if (prevO >= 0) walls.quad(prevO, o, ii, prevI);
          prevO = o;
          prevI = ii;
        }
      }
    }
    // Sill and head: strips from the wall face back to the chord between the jambs' inner edges.
    for (const [row, up] of [[k0 * ROWS, true], [k1 * ROWS + ROWS - 1, false]] as const) {
      const yL = colPos(row, i0)[1];
      const yR = colPos(row, i0 + cells)[1];
      const pL = inner(thL, yL);
      const pR = inner(thR, yR);
      const n: V3 = [0, up ? 1 : -1, 0];
      for (let i = i0; i < i0 + cells; i++) {
        const fa = (i - i0) / cells;
        const fb = (i + 1 - i0) / cells;
        const oa = colPos(row, i);
        const ob = colPos(row, i + 1);
        const ia: V3 = [pL[0] + (pR[0] - pL[0]) * fa, oa[1], pL[2] + (pR[2] - pL[2]) * fa];
        const ib: V3 = [pL[0] + (pR[0] - pL[0]) * fb, ob[1], pL[2] + (pR[2] - pL[2]) * fb];
        const gl = glowAt(oa[0], oa[1], oa[2]);
        walls.quad(
          walls.vertex(oa, n, 0, ((i - i0) * 0.33) / 2, gl),
          walls.vertex(ob, n, 0, ((i + 1 - i0) * 0.33) / 2, gl),
          walls.vertex(ib, n, depth * meterU, ((i + 1 - i0) * 0.33) / 2, gl),
          walls.vertex(ia, n, depth * meterU, ((i - i0) * 0.33) / 2, gl),
        );
      }
    }
    // The back: dark for a slit; a stone panel with a pointed arch for the window and the door.
    const yB = (colPos(k0 * ROWS, i0)[1] + colPos(k0 * ROWS, i0 + cells)[1]) / 2;
    const yT = (colPos(k1 * ROWS + ROWS - 1, i0)[1] + colPos(k1 * ROWS + ROWS - 1, i0 + cells)[1]) / 2;
    const thM = (thL + thR) / 2;
    const out: V3 = [Math.cos(thM), 0, Math.sin(thM)];
    const at = (th: number, y: number, extraDepth: number): V3 => {
      const p = inner(th, y);
      return [p[0] - out[0] * extraDepth, y, p[2] - out[2] * extraDepth];
    };
    if (kind === 'slit') {
      holes.face([at(thL, yB, 0), at(thR, yB, 0), at(thR, yT, 0), at(thL, yT, 0)], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      return;
    }
    const pl = inner(thL, yB);
    const pr = inner(thR, yB);
    const len = Math.hypot(pr[0] - pl[0], pr[2] - pl[2]);
    const margin = kind === 'door' ? 0.12 : 0.07;
    const wA = len - 2 * margin;
    const rise = wA * (kind === 'door' ? 0.55 : 0.62);
    const spring = yT - yB - rise - (kind === 'door' ? 0.16 : 0.08);
    extra.archedWall([pl[0], pl[2]], [pr[0], pr[2]], yB, yT, yT, [{ u0: margin, u1: len - margin, spring, rise }], out);
    holes.face([at(thL, yB, 0.04), at(thR, yB, 0.04), at(thR, yT, 0.04), at(thL, yT, 0.04)], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };
  for (const [bearing, h, n] of SLITS) {
    const k0 = courseAt(g + h);
    opening(cellOf(bearing), 1, k0, Math.min(k0 + n - 1, KC - 1), 0.45, 'slit');
  }
  {
    const k0 = courseAt(g + ARCH_WINDOW[1]);
    opening(cellOf(ARCH_WINDOW[0]), 2, k0, k0 + 2, 0.4, 'arch');
  }
  // The door: its sill on the first joint at or above the ground in front of it.
  const doorAngle = angleOf(DOOR_BEARING);
  const dx = Math.cos(doorAngle);
  const dz = Math.sin(doorAngle);
  const doorGround = ground(cx + dx * (R + 1.2), cz + dz * (R + 1.2));
  let kDoor = 0;
  while (kDoor < KC - 1 && courses[kDoor].y0 < doorGround + 0.05) kDoor++;
  const doorCell = cellOf(DOOR_BEARING) - 1;
  opening(doorCell, 4, kDoor, kDoor + 5, 0.6, 'door');
  const sill = courses[kDoor].y0;

  // Drum walls, cell by cell.
  for (let k = 0; k < KC; k++) {
    const behind = courses[k].y1 <= Hb + 1e-6;
    for (let r = 0; r < ROWS - 1; r++) {
      const lo = drumRows[k * ROWS + r];
      const hi = drumRows[k * ROWS + r + 1];
      for (let i = 0; i < COLUMNS; i++) {
        if (behind && covered[i]) continue;
        if (skip.has(k * COLUMNS + i)) continue;
        walls.quad(lo[i], lo[i + 1], hi[i + 1], hi[i]);
      }
    }
  }

  // The roll molding, the coping and the roof terrace.
  const Rt = Rat(H);
  const roll: ProfilePoint[] = [];
  for (let j = 0; j <= 10; j++) {
    const a = -Math.PI / 2 + (j / 10) * Math.PI;
    roll.push({ r: Rt + 0.05 + 0.04 + Math.cos(a) * 0.13, y: H - TORUS + Math.sin(a) * 0.13 });
  }
  extra.lathe(cx, cz, [{ r: Rt + 0.03, y: H - TORUS - 0.13 }, ...roll, { r: Rt + 0.03, y: H - TORUS + 0.13 }], COLUMNS);
  // The coping: a bullnose that stands out a little over the parapet's face.
  const top: ProfilePoint[] = [{ r: Rt + 0.03 - 0.012, y: H - COPING }];
  for (let j = 0; j <= 8; j++) {
    const a = -Math.PI / 2 + (j / 8) * Math.PI;
    top.push({ r: Rt + 0.03 + Math.cos(a) * 0.07, y: H - 0.07 + Math.sin(a) * 0.07 });
  }
  top.push({ r: Rt - PARAPET + 0.04, y: H }, { r: Rt - PARAPET, y: H - 0.04 }, { r: Rt - PARAPET, y: H - DECK });
  extra.lathe(cx, cz, top, COLUMNS);
  {
    const ring = (r: number, n: number): V2[] => Array.from({ length: n }, (_, i): V2 => [cx + Math.cos((i / n) * Math.PI * 2) * r, cz + Math.sin((i / n) * Math.PI * 2) * r]);
    deck.cap(ring(Rt - PARAPET, 96), H - DECK, true, [ring(1.45, 48).reverse()]);
  }
  // The skylight over the shaft in the middle, in a stone curb.
  deck.lathe(cx, cz, [{ r: 1.45, y: H - DECK }, { r: 1.45, y: H - DECK + 0.32 }, { r: 1.25, y: H - DECK + 0.32 }, { r: 1.25, y: H - DECK + 0.26 }], 48);
  glassB.lathe(cx, cz, [{ r: 1.25, y: H - DECK + 0.26 }, { r: 0.6, y: H - DECK + 0.3 }, { r: 0.001, y: H - DECK + 0.31 }], 48);

  // ---- The buttress ----
  const back = (y: number) => BATTER * Math.min(Math.max((y - g) / (Hb - g), 0), 1);
  const alongN: V2 = [N2[0] - N1[0], N2[1] - N1[1]];
  const alongS: V2 = [S3[0] - S2[0], S3[1] - S2[1]];
  /** The plan's corners at height y (world x/z), from inside the drum round to inside it again. */
  const corners = (y: number): V2[] => {
    const t = back(y);
    const n2 = intersect(N1, alongN, [N2[0] - t, N2[1]], [0, 1]);
    const s3 = intersect(S2, alongS, [S3[0] - t, S3[1]], [0, 1]);
    const lN = Math.hypot(alongN[0], alongN[1]);
    const n0: V2 = [N1[0] - (alongN[0] / lN) * 0.9, N1[1] - (alongN[1] / lN) * 0.9];
    const dS: V2 = [S1[0] - S2[0], S1[1] - S2[1]];
    const lS = Math.hypot(dS[0], dS[1]);
    const s0: V2 = [S1[0] + (dS[0] / lS) * 0.9, S1[1] + (dS[1] / lS) * 0.9];
    return [n0, n2, s3, S2, s0].map(([a, p]) => W(a, p));
  };
  const massifLine = (y: number) => planLine(corners(y), [0, 0, 0, 1.6, 0], [8, 3, 3, 4], 4);
  const upperLine = (y: number) => planLine(offsetRing(corners(y), -INSET, false), [0, 1.1, 1.1, 2.6, 0], [34, 6, 9, 13], 8);

  /** Walls along a plan line for periods k0 (inclusive) to k1 (exclusive). */
  const buttressWalls = (sb: SurfaceBuilder, lineAt: (y: number) => PlanLine, k0: number, k1: number, flat: boolean, uScale: number): PlanLine[] => {
    const grid: number[][] = [];
    const lines: PlanLine[] = [];
    const nr = flat ? 3 : ROWS;
    const rowsAt = (k: number, s: number) => (flat ? rowsFlat(k) : rows(k, wobB(k, s), wobB(k + 1, s), varB(k, s)));
    let cols = 0;
    for (let k = k0; k < k1; k++) {
      // The line is the same for all rows of a period but for the batter; build it at each row's height.
      for (let r = 0; r < nr; r++) {
        const yRow = rowsAt(k, 0)[r][0];
        const line = lineAt(yRow);
        lines.push(line);
        cols = line.pts.length;
        const idx: number[] = [];
        for (let i = 0; i < cols; i++) {
          const s = line.s[i];
          const [y, off, tilt, t] = rowsAt(k, s)[r];
          const [nx, nz] = line.normals[i];
          const p: V3 = [line.pts[i][0] + nx * off, y, line.pts[i][1] + nz * off];
          const ct = Math.cos(tilt);
          idx.push(sb.vertex(p, [nx * ct, Math.sin(tilt), nz * ct], s * uScale + courses[k].du, (k + t) / TILE_COURSES, glowAt(p[0], y, p[2])));
        }
        grid.push(idx);
      }
    }
    for (let k = 0; k < k1 - k0; k++) {
      for (let r = 0; r < nr - 1; r++) {
        const lo = grid[k * nr + r];
        const hi = grid[k * nr + r + 1];
        const line = lines[k * nr + r];
        for (let i = 0; i + 1 < cols; i++) {
          if (line.breakAfter[i]) continue;
          sb.quad(lo[i], lo[i + 1], hi[i + 1], hi[i]);
        }
      }
    }
    return lines;
  };
  buttressWalls(massif, massifLine, 0, kMassif, true, meterU);
  buttressWalls(walls, upperLine, kMassif, kRoof, false, meterU);

  // The massif's ledge, the buttress roof with its coping.
  const ringOf = (line: PlanLine) => line.pts.filter((_, i) => !line.breakAfter[i]);
  extra.cap(ringOf(massifLine(Ys)), Ys + 0.001, true);
  {
    const line = upperLine(Hb);
    const at = (i: number, off: number): V2 => [line.pts[i][0] + line.normals[i][0] * off, line.pts[i][1] + line.normals[i][1] * off];
    const n = line.pts.length;
    for (let i = 0; i + 1 < n; i++) {
      if (line.breakAfter[i]) continue;
      const a = at(i, 0.07);
      const b2 = at(i + 1, 0.07);
      const ai = at(i, -0.32);
      const bi = at(i + 1, -0.32);
      const s0 = line.s[i];
      const s1 = line.s[i + 1];
      cope.quad([a[0], Hb - 0.08, a[1]], [b2[0], Hb - 0.08, b2[1]], [b2[0], Hb + 0.17, b2[1]], [a[0], Hb + 0.17, a[1]], [[s0, 0], [s1, 0], [s1, 0.25], [s0, 0.25]]);
      cope.face([[a[0], Hb + 0.17, a[1]], [b2[0], Hb + 0.17, b2[1]], [bi[0], Hb + 0.17, bi[1]], [ai[0], Hb + 0.17, ai[1]]], [0, 1, 0], [[s0, 0], [s1, 0], [s1, 0.39], [s0, 0.39]]);
      cope.face([[a[0], Hb - 0.08, a[1]], [b2[0], Hb - 0.08, b2[1]], [line.pts[i + 1][0], Hb - 0.08, line.pts[i + 1][1]], [line.pts[i][0], Hb - 0.08, line.pts[i][1]]], [0, -1, 0], [[s0, 0], [s1, 0], [s1, 0.07], [s0, 0.07]]);
    }
    const inner = line.pts.map((_, i) => at(i, -0.32)).filter((_, i) => !line.breakAfter[i]);
    for (let i = 0; i + 1 < inner.length; i++) {
      const a = inner[i];
      const b2 = inner[i + 1];
      cope.quad([b2[0], Hb + 0.09, b2[1]], [a[0], Hb + 0.09, a[1]], [a[0], Hb + 0.17, a[1]], [b2[0], Hb + 0.17, b2[1]], [[0, 0], [1, 0], [1, 0.08], [0, 0.08]]);
    }
    deck.cap(inner, Hb + 0.09, true);
  }

  // ---- Footing: a skirt of big stones round the foot, following the ground ----
  {
    const ring: { p: V2; n: V2 }[] = [];
    for (let i = 0; i <= COLUMNS; i++) {
      const th = th0 + i * dTh;
      const ia = ((i % COLUMNS) + COLUMNS) % COLUMNS;
      const prevCovered = covered[(ia - 1 + COLUMNS) % COLUMNS];
      if (covered[ia] && prevCovered) {
        ring.push({ p: [NaN, NaN], n: [0, 0] });
        continue;
      }
      ring.push({ p: [cx + Math.cos(th) * Rat(g), cz + Math.sin(th) * Rat(g)], n: [Math.cos(th), Math.sin(th)] });
    }
    footing(walls, ring, ground, meterU);
    const line = massifLine(g);
    footing(
      massif,
      line.pts.map((p, i) => ({ p, n: line.normals[i] })),
      ground,
      meterU,
      line.breakAfter,
    );
  }

  // ---- Roof furniture: the stair hut, the railing, the flag ----
  const deckY = H - DECK;
  const polar = (bearing: number, r: number): V2 => {
    const a = angleOf(bearing);
    return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
  };
  {
    // The stair comes up in a small stone hut against the parapet on the east, with a pitched metal lid.
    const a = angleOf(96);
    const [hx, hz] = polar(96, Rt - PARAPET - 0.85);
    const rot = a + Math.PI / 2;
    deck.box(hx, hz, deckY, deckY + 2.0, 2.4, 1.7, rot);
    const t: V2 = [-Math.sin(a), Math.cos(a)];
    const o: V2 = [Math.cos(a), Math.sin(a)];
    const corner = (u: number, v: number, y: number): V3 => [hx + t[0] * u + o[0] * v, y, hz + t[1] * u + o[1] * v];
    // Lid sloping down toward the middle of the roof.
    iron.quad(corner(-1.3, 0.95, deckY + 2.18), corner(1.3, 0.95, deckY + 2.18), corner(1.3, -0.95, deckY + 1.98), corner(-1.3, -0.95, deckY + 1.98), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    iron.quad(corner(1.3, 0.95, deckY + 2.12), corner(-1.3, 0.95, deckY + 2.12), corner(-1.3, -0.95, deckY + 1.92), corner(1.3, -0.95, deckY + 1.92), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    // Its door, facing the middle of the roof.
    holes.face([corner(-0.45, -0.86, deckY + 0.02), corner(0.45, -0.86, deckY + 0.02), corner(0.45, -0.86, deckY + 1.85), corner(-0.45, -0.86, deckY + 1.85)], [-o[0], 0, -o[1]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  {
    // A steel safety railing on the parapet: posts, a handrail and a middle rail.
    const rr = Rt - PARAPET / 2;
    const posts = Math.round((Math.PI * 2 * rr) / 1.6);
    for (let i = 0; i < posts; i++) {
      const a = (i / posts) * Math.PI * 2;
      iron.box(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, H, H + 1.05, 0.045, 0.045, a);
    }
    for (const y of [H + 1.05, H + 0.55]) {
      iron.lathe(cx, cz, [{ r: rr - 0.025, y: y - 0.04 }, { r: rr + 0.025, y: y - 0.04 }, { r: rr + 0.025, y }, { r: rr - 0.025, y }, { r: rr - 0.025, y: y - 0.04 }], 120);
    }
  }

  const group = new Group();
  group.name = 'maiden-tower';
  walls.append(extra.build(), meterU, meterV);
  const parts: [string, SurfaceBuilder | MeshBuilder, Material][] = [
    ['maiden-tower-walls', walls, stone],
    ['maiden-tower-buttress', massif, massifStone],
    ['maiden-tower-openings', holes, dark],
    ['maiden-tower-roof', deck, paving],
    ['maiden-tower-coping', cope, coping],
    ['maiden-tower-iron', iron, metal],
    ['maiden-tower-skylight', glassB, glass],
  ];
  for (const [name, builder, material] of parts) {
    const mesh = new Mesh(builder.build(), material);
    mesh.name = name;
    // The ribbed walls are too fine for the shadow map: a plain stand-in casts their shadow.
    mesh.castShadow = builder !== walls && builder !== massif;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  {
    const proxy = new MeshBuilder();
    proxy.floodlit = false;
    proxy.lathe(cx, cz, [{ r: R - 0.15, y: g - 1 }, { r: R - 0.15, y: H }], 48);
    const plan = offsetRing(ringOf(massifLine(g)), -0.15);
    proxy.prism(plan, g - 1, Hb);
    proxy.cap(plan, Hb, true);
    const shadow = new Mesh(proxy.build(), new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide }));
    shadow.name = 'maiden-tower-shadow';
    shadow.castShadow = true;
    group.add(shadow);
  }

  // The flag on a short pole at the east side of the roof.
  {
    const [fx, fz] = polar(70, Rt - PARAPET - 0.6);
    const heading: V2 = [0.55, 0.83]; // streaming south-south-east on the north wind
    const flag = createGovernmentFlag([0, 0], 0, [-heading[0], -heading[1]], [0, 0]);
    flag.scale.setScalar(0.27);
    flag.position.set(fx, deckY, fz);
    flag.name = 'maiden-tower-flag';
    group.add(flag);
  }

  // The steps up to the door.
  const site = createMaidenTowerSite({
    center: [cx, cz],
    radius: R,
    ground: g,
    terrain,
    door: { x: cx + dx * (R + 0.1), z: cz + dz * (R + 0.1), dx, dz, sill, width: 4 * dTh * R },
    frame: W,
    outline: outlineFlat,
  });
  group.add(site.group);

  const drum: V2[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    drum.push([cx + Math.cos(a) * (R + 0.4), cz + Math.sin(a) * (R + 0.4)]);
  }
  const buttressPlan = ringOf(massifLine(g));
  return { group, footprints: [footprintFromRing(drum), footprintFromRing(buttressPlan), ...site.footprints] };
}

/**
 * A low skirt of big stones round the foot of a wall: an upright face and a
 * sloped top back to the wall, its height following the ground. Points with NaN
 * positions (and breaks) leave gaps.
 */
function footing(sb: SurfaceBuilder, ring: { p: V2; n: V2 }[], ground: (x: number, z: number) => number, uScale: number, breaks: boolean[] = []): void {
  const out = 0.3;
  let s = 0;
  let prev: number[] | null = null;
  let prevP: V2 | null = null;
  for (let i = 0; i < ring.length; i++) {
    const { p, n } = ring[i];
    if (!Number.isFinite(p[0])) {
      prev = null;
      prevP = null;
      continue;
    }
    const o: V2 = [p[0] + n[0] * out, p[1] + n[1] * out];
    const t = ground(o[0], o[1]);
    if (prevP) s += Math.hypot(p[0] - prevP[0], p[1] - prevP[1]);
    const u = s * uScale;
    const slope: V3 = [n[0] * 0.5, 0.87, n[1] * 0.5];
    const cur = [
      sb.vertex([o[0], t - 0.7, o[1]], [n[0], 0, n[1]], u, 0, 0),
      sb.vertex([o[0], t + 0.24, o[1]], [n[0], 0, n[1]], u, 0.06, 0.24),
      sb.vertex([o[0], t + 0.24, o[1]], slope, u, 0.06, 0.24),
      sb.vertex([p[0] - n[0] * 0.06, t + 0.42, p[1] - n[1] * 0.06], slope, u, 0.1, 0.42),
    ];
    if (prev && !breaks[i - 1]) {
      sb.quad(prev[0], cur[0], cur[1], prev[1]);
      sb.quad(prev[2], cur[2], cur[3], prev[3]);
    }
    prev = cur;
    prevP = p;
  }
}
