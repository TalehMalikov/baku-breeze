import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  LatheGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { addLandmarkLamps } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import { at, GLASS, IRON, merge, part, tilted } from '../propKit';
import type { Terrain } from '../terrain';
import { gardenPaths, onPaving } from './sahilGround';
import { C, distToLine, headingTo, inside, local, OUTLINE, PLAZA_R, POOLS, world, type Path } from './sahilLayout';

/**
 * The garden's furniture, as photographed (Commons' "Sahil bağı 01", 2019;
 * "Sahil bağından Üzeyir Hacıbəyov və Bülbül küçələrinin kəsişməsi"):
 * dark green cast-iron lamps of four lanterns (three on scrolled arms round
 * a fluted post, one on top), set in the lawn beside the paths and round the
 * fountain's plaza; park benches of orange-brown slats on black cast-iron
 * frames along the paths, a dark green bin by every third one; and a few tall
 * black poles of police cameras over the plaza and the gates.
 */

const POST = new Color('#26372f');
const SLATS = new Color('#94491f');
const CAM_WHITE = new Color('#e6e6e2');

/** The lanterns' middle, where their light comes from. */
export const LAMP_HEIGHT = 4.3;

export interface Item {
  x: number;
  z: number;
  /** Degrees about +Y turning the model's +Z toward where it faces. */
  heading: number;
}

interface Placed {
  lamps: Item[];
  benches: Item[];
  bins: Item[];
  cams: Item[];
}

let placed: Placed | null = null;
let built = false;

/** The benches as seats for people (centers and headings): none unless the garden is built. */
export function sahilBenches(): readonly Item[] {
  return built && placed ? placed.benches : [];
}

/** Whether the garden, built, furnishes (x, z) itself: the processed props' benches there aren't drawn. */
export function sahilFurnished(x: number, z: number): boolean {
  return built && inside(x, z, OUTLINE);
}

/** Where the garden's lamps, benches, bins and camera poles stand (computed once). */
export function sahilFurniture(): Placed {
  if (placed) return placed;
  const paths = gardenPaths();
  const lamps: Item[] = [];
  const benches: Item[] = [];
  const bins: Item[] = [];
  const cams: Item[] = [];
  const taken: Item[] = [];
  const clear = (x: number, z: number, r: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) > r);
  const inGarden = (x: number, z: number) => inside(x, z, OUTLINE);
  const inPool = (x: number, z: number, m: number) => {
    const [a, b] = local(x, z);
    return POOLS.some((p) => a > p.a0 - m && a < p.a1 + m && Math.abs(b) < p.half + m);
  };
  /** Distance to the nearest path other than `self`, less its half width. */
  const nearOther = (x: number, z: number, self: Path) => {
    let best = Infinity;
    for (const p of paths) if (p !== self) best = Math.min(best, distToLine(x, z, p.pts, p.closed) - p.width / 2);
    return best;
  };
  const onPlaza = (x: number, z: number, m: number) => Math.hypot(x - C[0], z - C[1]) < PLAZA_R + m;

  // Along each path: lamps in the lawn just off its edge, benches on the paving at its edge facing across it.
  for (const p of paths) {
    const main = p.main ?? false;
    const lampStep = main ? 27 : 30;
    const benchStep = p === paths[0] ? 30 : main ? 20 : 19;
    const edge = p === paths[0];
    walk(p, lampStep, main ? 6 : 9, (x, z, tx, tz, k) => {
      const side = edge ? innerSide(x, z, tx, tz) : k % 2 ? 1 : -1;
      const off = p.width / 2 + 0.55;
      const [lx, lz] = [x - tz * side * off, z + tx * side * off];
      if (!inGarden(lx, lz) || onPaving(lx, lz, 0.35, paths) || inPool(lx, lz, 1.2) || onPlaza(lx, lz, 1) || !clear(lx, lz, 9)) return;
      const item = { x: lx, z: lz, heading: headingTo(tz * side, -tx * side) };
      lamps.push(item);
      taken.push(item);
    });
    // The edge walk's benches on its inner side only (its outer side is the street's).
    for (const which of edge ? [0] : [-1, 1]) {
      walk(p, benchStep, which < 0 ? benchStep / 2 + 2 : 3, (x, z, tx, tz) => {
        const side = which || innerSide(x, z, tx, tz);
        const off = p.width / 2 - 0.38;
        const [bx, bz] = [x - tz * side * off, z + tx * side * off];
        if (!inGarden(bx, bz) || nearOther(bx, bz, p) < 2.2 || onPlaza(bx, bz, 2.5) || !clear(bx, bz, 2.6)) return;
        const item = { x: bx, z: bz, heading: headingTo(tz * side, -tx * side) };
        benches.push(item);
        taken.push(item);
        if (benches.length % 3 === 0) {
          // Its bin just beyond its end.
          const [nx, nz] = [bx + tx * 1.25, bz + tz * 1.25];
          if (nearOther(nx, nz, p) > 0.6 && clear(nx, nz, 0.9)) {
            const bin = { x: nx, z: nz, heading: item.heading };
            bins.push(bin);
            taken.push(bin);
          }
        }
      });
    }
  }
  // Round the plaza: lamps in the lawn at its rim between the paths coming in, benches facing the fountain.
  for (let k = 0; k < 48; k++) {
    const t = ((k + 0.5) / 48) * Math.PI * 2;
    const [x, z] = [C[0] + Math.cos(t) * (PLAZA_R + 0.7), C[1] + Math.sin(t) * (PLAZA_R + 0.7)];
    if (onPaving(x, z, 0.4, paths) || !clear(x, z, 11)) continue;
    const item = { x, z, heading: headingTo(C[0] - x, C[1] - z) };
    lamps.push(item);
    taken.push(item);
  }
  for (let k = 0; k < 64; k++) {
    const t = ((k + 0.25) / 64) * Math.PI * 2;
    const r = PLAZA_R - 0.45;
    const [x, z] = [C[0] + Math.cos(t) * r, C[1] + Math.sin(t) * r];
    // Clear of the paths' mouths, with room to walk past.
    if (paths.some((p) => distToLine(x, z, p.pts, p.closed) < p.width / 2 + 1.6)) continue;
    if (!clear(x, z, 6.5)) continue;
    const item = { x, z, heading: headingTo(C[0] - x, C[1] - z) };
    benches.push(item);
    taken.push(item);
  }
  // Camera poles: over the plaza's rim and at the garden's two ends.
  for (const [a, b] of [[14, 13.5], [-15, -12.5], [-112, 2], [108, -1]] as const) {
    const [x, z] = world(a, b);
    if (onPaving(x, z, 0.4, paths) && Math.hypot(x - C[0], z - C[1]) > PLAZA_R + 0.3) continue;
    const item = { x, z, heading: 0 };
    cams.push(item);
    taken.push(item);
  }
  if (import.meta.env.DEV) console.debug(`sahil furniture: ${lamps.length} lamps, ${benches.length} benches, ${bins.length} bins, ${cams.length} camera poles`);
  placed = { lamps, benches, bins, cams };
  return placed;
}

/** Which side of a path (as `walk` gives it) faces away from the garden's outline: +1 or -1. */
function innerSide(x: number, z: number, tx: number, tz: number): 1 | -1 {
  const d = distToLine(x - tz, z + tx, OUTLINE, true);
  return d > distToLine(x, z, OUTLINE, true) ? 1 : -1;
}

/** Calls `fn` every `step` meters along a path (from `start`), with the point, the unit tangent and a count. */
function walk(p: Path, step: number, start: number, fn: (x: number, z: number, tx: number, tz: number, k: number) => void): void {
  const pts = p.pts;
  const n = pts.length;
  const segs = p.closed ? n : n - 1;
  let next = start;
  let s = 0;
  let k = 0;
  for (let i = 0; i < segs; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % n];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-6) continue;
    while (next <= s + l) {
      const t = (next - s) / l;
      fn(ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / l, (bz - az) / l, k++);
      next += step;
    }
    s += l;
  }
}

// ---------------------------------------------------------------------------
// Models.

const lathe = (profile: [number, number][], sides: number) => new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), sides);

/** A lantern standing on its own base at the origin: a cup, a glass body flaring to the top, a roof and finial (plainer on phones). */
function lantern(low: boolean): BufferGeometry[] {
  if (low) {
    return [
      part(lathe([[0.0, 0.0], [0.08, 0.04], [0.1, 0.09]], 4), POST),
      part(lathe([[0.1, 0.09], [0.155, 0.42], [0.0, 0.42]], 4), GLASS, 1),
      part(lathe([[0.0, 0.41], [0.2, 0.41], [0.12, 0.52], [0.0, 0.62]], 4), POST),
    ];
  }
  return [
    part(lathe([[0.0, 0.0], [0.05, 0.0], [0.08, 0.05], [0.1, 0.09]], 6), POST),
    part(lathe([[0.1, 0.09], [0.12, 0.2], [0.155, 0.42], [0.0, 0.42]], 6), GLASS, 1),
    part(lathe([[0.0, 0.41], [0.2, 0.41], [0.2, 0.44], [0.13, 0.52], [0.05, 0.58], [0.0, 0.6]], 6), POST),
    part(at(new SphereGeometry(0.03, 5, 3), 0, 0.64, 0), POST),
  ];
}

/**
 * The garden's lamp, base at the origin: a fluted plinth, a tapering post with
 * a collar, and at the top three scrolled arms carrying lanterns, a fourth on top.
 */
export function gardenLamp(low = QUALITY.low): BufferGeometry {
  const sides = low ? 6 : 12;
  const parts: BufferGeometry[] = [
    part(
      lathe(
        low
          ? [[0.27, 0.0], [0.27, 0.09], [0.2, 0.17], [0.2, 0.62], [0.25, 0.7], [0.12, 1.02], [0.0, 1.02]]
          : [[0.0, 0.0], [0.27, 0.0], [0.27, 0.09], [0.23, 0.13], [0.2, 0.17], [0.2, 0.62], [0.25, 0.68], [0.25, 0.73], [0.16, 0.85], [0.12, 1.02], [0.0, 1.02]],
        sides,
      ),
      POST,
    ),
    part(lathe([[0.095, 1.0], [0.08, 2.0], [0.065, 3.65], [0.0, 3.65]], low ? 6 : 8), POST),
    part(lathe([[0.0, 1.55], [0.11, 1.55], [0.11, 1.62], [0.0, 1.62]], low ? 6 : 8), POST),
    part(lathe([[0.065, 3.6], [0.12, 3.68], [0.12, 3.74], [0.07, 3.8], [0.06, 4.25], [0.1, 4.3], [0.0, 4.3]], low ? 6 : 8), POST),
  ];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + Math.PI / 6;
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const reach = 0.56;
    const arm = new CatmullRomCurve3([
      new Vector3(0.05 * cx, 3.72, 0.05 * cz),
      new Vector3(0.25 * cx, 3.82, 0.25 * cz),
      new Vector3(0.45 * cx, 3.84, 0.45 * cz),
      new Vector3(reach * cx, 3.9, reach * cz),
      new Vector3(reach * cx, 3.97, reach * cz),
    ]);
    parts.push(part(new TubeGeometry(arm, low ? 5 : 8, 0.022, low ? 4 : 5, false), POST));
    // The scroll under the arm, curling back toward the post.
    if (!low) {
      const scroll = new CatmullRomCurve3([
        new Vector3(0.36 * cx, 3.83, 0.36 * cz),
        new Vector3(0.3 * cx, 3.68, 0.3 * cz),
        new Vector3(0.18 * cx, 3.6, 0.18 * cz),
        new Vector3(0.1 * cx, 3.64, 0.1 * cz),
        new Vector3(0.13 * cx, 3.71, 0.13 * cz),
      ]);
      parts.push(part(new TubeGeometry(scroll, 8, 0.014, 4, false), POST));
    }
    for (const g of lantern(low)) parts.push(at(g, reach * cx, 3.95, reach * cz));
  }
  for (const g of lantern(low)) parts.push(at(g, 0, 4.29, 0));
  return merge(parts);
}

/**
 * A park bench facing +Z, the classic one of the city's gardens: cast-iron
 * side frames with armrests, a seat of five slats and a reclined back of three.
 */
function gardenBench(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const recline = -0.28;
  for (const x of [-0.84, 0.84]) {
    parts.push(part(tilted(0.05, 0.42, 0.06, -0.08, x, 0.21, 0.2), IRON));
    parts.push(part(tilted(0.05, 0.44, 0.06, 0.12, x, 0.22, -0.2), IRON));
    parts.push(part(tilted(0.05, 0.5, 0.05, recline, x, 0.68, -0.29), IRON));
    // The seat rail and the armrest on its post (phones leave them to the slats and legs).
    if (QUALITY.low) continue;
    parts.push(part(tilted(0.05, 0.05, 0.5, 0.06, x, 0.41, 0), IRON));
    parts.push(part(tilted(0.06, 0.04, 0.5, 0, x, 0.66, 0.02), IRON));
    parts.push(part(tilted(0.04, 0.22, 0.04, 0, x, 0.54, 0.22), IRON));
  }
  for (let k = 0; k < 5; k++) parts.push(part(tilted(1.8, 0.032, 0.075, 0.06, 0, 0.455 - k * 0.006, 0.2 - k * 0.095), SLATS));
  for (let k = 0; k < 3; k++) {
    const h = 0.58 + k * 0.13;
    parts.push(part(tilted(1.8, 0.085, 0.028, recline, 0, h, -0.235 - (h - 0.58) * Math.tan(-recline)), SLATS));
  }
  return merge(parts);
}

/** A dark green cast-iron bin with a domed lid. */
function gardenBin(): BufferGeometry {
  const sides = QUALITY.low ? 7 : 10;
  return merge([
    part(lathe([[0.0, 0.0], [0.17, 0.0], [0.2, 0.06], [0.21, 0.62], [0.23, 0.66], [0.23, 0.7], [0.0, 0.7]], sides), POST),
    part(lathe([[0.0, 0.7], [0.21, 0.7], [0.17, 0.76], [0.06, 0.8], [0.0, 0.81]], sides), POST),
    part(at(new BoxGeometry(0.16, 0.05, 0.02), 0, 0.6, 0.215), IRON),
  ]);
}

/** A police camera pole: a tall black mast, a white box and two domes on a short arm. */
function cameraPole(): BufferGeometry {
  return merge([
    part(at(new CylinderGeometry(0.16, 0.18, 0.35, 8), 0, 0.175, 0), IRON),
    part(at(new CylinderGeometry(0.06, 0.09, 6.6, 8), 0, 3.65, 0), IRON),
    part(at(new BoxGeometry(0.32, 0.42, 0.24), 0, 6.75, 0.08), CAM_WHITE),
    part(at(new CylinderGeometry(0.03, 0.03, 0.7, 5), 0, 6.3, 0.3, Math.PI / 2, 0), IRON),
    part(at(new SphereGeometry(0.1, 8, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0, 6.27, 0.62), CAM_WHITE),
    part(at(new BoxGeometry(0.12, 0.12, 0.3), 0.18, 6.55, 0.25), CAM_WHITE),
  ]);
}

/**
 * The furniture in place, for the garden's one mesh of small things (with the
 * clipped shrubs: sahilGarden); registers the lanterns' light for the lamp map.
 */
export function sahilFurnitureParts(terrain: Terrain): BufferGeometry[] {
  const { lamps, benches, bins, cams } = sahilFurniture();
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const one = new Vector3(1, 1, 1);
  const pos = new Vector3();
  const place = (item: Item, lift: number) => {
    q.setFromAxisAngle(up, (item.heading * Math.PI) / 180);
    return m.compose(pos.set(item.x, terrain.heightAt(item.x, item.z) + lift, item.z), q, one);
  };
  const models = { lamp: gardenLamp(), bench: gardenBench(), bin: gardenBin(), cam: cameraPole() };
  const parts: BufferGeometry[] = [];
  for (const l of lamps) parts.push(models.lamp.clone().applyMatrix4(place(l, -0.03)));
  for (const b of benches) parts.push(models.bench.clone().applyMatrix4(place(b, 0)));
  for (const b of bins) parts.push(models.bin.clone().applyMatrix4(place(b, 0)));
  for (const c of cams) parts.push(models.cam.clone().applyMatrix4(place(c, -0.05)));
  addLandmarkLamps(lamps.map((l) => ({ x: l.x, z: l.z, kind: 0, heading: 0 })));
  built = true;
  return parts;
}
