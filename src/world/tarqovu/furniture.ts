import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { addLandmarkLamps } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import { thuja } from '../boulevardProps';
import { at, GLASS, merge, part } from '../propKit';
import { propMaterial } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { FURNISHED_FROM, tarqovu, type Run } from './layout';

/**
 * Tarqovu's furniture down the middle of the street, as photographed: every
 * 18 m a slender charcoal lamp post holding a glass lantern between two
 * curved arms (a goblet), a perforated steel bin beside it, a double bench of
 * red-brown slats whose seats sweep up into their backs, back to back on a
 * steel hoop, and halfway to the next lamp a granite planter with a clipped
 * thuja. Computers only: phones keep the generic lamps.
 */

const POST = new Color('#2b2d30');
const STEEL = new Color('#5e6267');
const SLATS = new Color('#7b3d22');
const GRANITE = new Color('#5a5753');
const SOIL = new Color('#2a2119');

export const LAMP_HEIGHT = 4.75; // the lantern's middle, where its light comes from
const SPACING = 18; // meters between lamps
const BENCH_AT = 2.1; // the bench's middle, meters along from its lamp
const PLANTER_AT = SPACING / 2;

/** The goblet lantern on its post, base at the origin. */
function lamp(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const cyl = (top: number, bottom: number, h: number, y: number, sides = 8, color = POST) =>
    parts.push(part(at(new CylinderGeometry(top, bottom, h, sides, 1, false), 0, y + h / 2, 0), color));
  // A fluted plinth, a collar, the tapering post and a ring under the arms.
  cyl(0.12, 0.15, 0.55, 0, 10);
  cyl(0.13, 0.13, 0.05, 0.55, 10);
  cyl(0.085, 0.1, 0.12, 0.6, 8);
  cyl(0.05, 0.072, 3.35, 0.72, 8);
  cyl(0.075, 0.06, 0.1, 4.07, 8);
  cyl(0.06, 0.075, 0.08, 4.17, 8);
  // Two arms curving out and up round the lantern, their tips turning in.
  for (const side of [-1, 1]) {
    const curve = new CatmullRomCurve3([
      new Vector3(0.03 * side, 4.22, 0),
      new Vector3(0.18 * side, 4.36, 0),
      new Vector3(0.29 * side, 4.66, 0),
      new Vector3(0.3 * side, 4.98, 0),
      new Vector3(0.25 * side, 5.2, 0),
      new Vector3(0.19 * side, 5.27, 0),
    ]);
    parts.push(part(new TubeGeometry(curve, 10, 0.022, 5, false), POST));
  }
  // The lantern: clear glass round a frosted core (lit at night), under a dark cap.
  const glass = new LatheGeometry(
    [
      [0.0, 4.34],
      [0.07, 4.36],
      [0.16, 4.48],
      [0.2, 4.7],
      [0.2, 4.95],
      [0.17, 5.06],
      [0.0, 5.07],
    ].map(([r, y]) => new Vector2(r, y)),
    10,
  );
  parts.push(part(glass, GLASS, 1));
  const cap = new LatheGeometry(
    [
      [0.0, 5.04],
      [0.22, 5.04],
      [0.22, 5.08],
      [0.18, 5.17],
      [0.09, 5.24],
      [0.0, 5.26],
    ].map(([r, y]) => new Vector2(r, y)),
    10,
  );
  parts.push(part(cap, POST));
  parts.push(part(at(new SphereGeometry(0.035, 6, 4), 0, 5.29, 0), POST));
  return merge(parts);
}

/**
 * The double bench, its length along x and centered at the origin: on each
 * side a seat of slats that sweeps up into a reclined back, the two backs
 * meeting over a steel hoop in the middle, on steel legs at the ends.
 */
function bench(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // The slats' profile from the seat's front edge up to the top of the back (z out from the middle, y up).
  const profile: [number, number][] = [
    [0.6, 0.41],
    [0.5, 0.43],
    [0.4, 0.44],
    [0.3, 0.44],
    [0.2, 0.47],
    [0.13, 0.55],
    [0.09, 0.65],
    [0.06, 0.75],
    [0.04, 0.84],
  ];
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < profile.length; i++) {
      const [z0, y0] = profile[i];
      const [z1, y1] = profile[i + 1];
      const len = Math.hypot(z1 - z0, y1 - y0);
      const slat = new BoxGeometry(1.8, 0.03, len * 0.82);
      slat.rotateX(-side * Math.atan2(y1 - y0, z1 - z0));
      slat.translate(0, (y0 + y1) / 2, (side * (z0 + z1)) / 2);
      parts.push(part(slat, SLATS));
    }
    // The legs and the bearers under the seat at both ends.
    for (const x of [-0.78, 0.78]) {
      parts.push(part(at(new BoxGeometry(0.04, 0.4, 0.05), x, 0.2, side * 0.48), STEEL));
      parts.push(part(at(new BoxGeometry(0.04, 0.04, 0.5), x, 0.41, side * 0.35), STEEL));
    }
  }
  // The hoop between the backs.
  const hoop = new TorusGeometry(0.3, 0.018, 4, 18);
  hoop.rotateY(Math.PI / 2);
  parts.push(part(at(hoop, 0, 0.52, 0), STEEL));
  return merge(parts);
}

/** A perforated steel bin with a dark lid. */
function bin(): BufferGeometry {
  return merge([
    part(at(new BoxGeometry(0.34, 0.72, 0.26), 0, 0.38, 0), STEEL),
    part(at(new BoxGeometry(0.37, 0.04, 0.29), 0, 0.76, 0), POST),
    part(at(new BoxGeometry(0.05, 0.04, 0.05), 0, 0.02, 0), POST),
  ]);
}

/** A square granite planter heaped with soil and a clipped thuja. */
function planterBox(): BufferGeometry {
  const tree = thuja().toNonIndexed();
  tree.scale(0.75, 0.75, 0.75);
  tree.translate(0, 0.5, 0);
  return merge([
    part(at(new BoxGeometry(0.95, 0.55, 0.95), 0, 0.275, 0), GRANITE),
    part(at(new BoxGeometry(1.01, 0.05, 1.01), 0, 0.57, 0), GRANITE),
    part(at(new BoxGeometry(0.85, 0.02, 0.85), 0, 0.6, 0), SOIL),
    tree,
  ]);
}

/** One stretch of the street's furniture: a lamp with its bin and bench, and a planter beyond. Faces +x along the street. */
function station(): BufferGeometry {
  const g = merge([
    lamp(),
    at(bin(), 0.45, 0, 0.18),
    at(bench(), BENCH_AT, 0, 0),
    at(planterBox(), PLANTER_AT, 0, 0),
  ]);
  g.computeBoundingSphere();
  return g;
}

/**
 * The point `s` meters along a run's center line, with the run's direction there. The furniture stands
 * on the center line itself (OSM's way, within a meter or two of midway between the facades), where
 * people walking the street part either side of it (pedestrians.ts).
 */
function pointAt(run: Run, s: number): { x: number; z: number; dx: number; dz: number } {
  const st = run.stations;
  let i = 0;
  while (i + 1 < st.length - 1 && st[i + 1].s < s) i++;
  const a = st[i];
  const b = st[Math.min(i + 1, st.length - 1)];
  const t = b.s > a.s ? Math.min(Math.max((s - a.s) / (b.s - a.s), 0), 1) : 0;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: a.dx, dz: a.dz };
}

/** The lamp stations along each run: positions and headings. Empty on phones. */
export function tarqovuStations(): { x: number; z: number; dx: number; dz: number }[][] {
  const street = tarqovu();
  if (!street || QUALITY.low) return [];
  return street.runs.map((run, r) => {
    // Clear of the fountain in the square at the west end.
    const first = r === 0 ? FURNISHED_FROM : 6;
    const out: { x: number; z: number; dx: number; dz: number }[] = [];
    const s0 = run.stations[0].s;
    for (let s = first; s + PLANTER_AT + 1 < run.length; s += SPACING) out.push(pointAt(run, s0 + s));
    return out;
  });
}

/** The benches as seats for people: center, and heading (degrees) of each seat's front, two per bench. */
export function tarqovuBenches(): { x: number; z: number; heading: number }[] {
  const out: { x: number; z: number; heading: number }[] = [];
  for (const run of tarqovuStations()) {
    for (const p of run) {
      const x = p.x + p.dx * BENCH_AT;
      const z = p.z + p.dz * BENCH_AT;
      // The seats face across the street, either way, 0.35 m out from the middle.
      for (const side of [-1, 1]) {
        const fx = -p.dz * side;
        const fz = p.dx * side;
        out.push({ x: x + fx * 0.3, z: z + fz * 0.3, heading: (Math.atan2(fx, fz) * 180) / Math.PI });
      }
    }
  }
  return out;
}

/** The street's furniture, near the camera only; registers the lanterns' light for the lamp map. */
export function createTarqovuFurniture(terrain: Terrain): Group | null {
  const runs = tarqovuStations();
  if (!runs.length) return null;
  const group = new Group();
  group.name = 'tarqovu-furniture';
  const geometry = station();
  const material = propMaterial();
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const one = new Vector3(1, 1, 1);
  const lamps: { x: number; z: number; kind: number; heading: number }[] = [];
  runs.forEach((list, r) => {
    if (!list.length) return;
    const mesh = new InstancedMesh(geometry, material, list.length);
    mesh.name = `tarqovu-stations-${r}`;
    list.forEach((p, k) => {
      // Local +x along the street.
      q.setFromAxisAngle(up, Math.atan2(-p.dz, p.dx));
      m.compose(new Vector3(p.x, terrain.heightAt(p.x, p.z) - 0.03, p.z), q, one);
      mesh.setMatrixAt(k, m);
      lamps.push({ x: p.x, z: p.z, kind: 0, heading: 0 });
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(nearOnly(mesh, 320, 0));
  });
  addLandmarkLamps(lamps);
  return group;
}
