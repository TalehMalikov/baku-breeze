import { Group, Mesh, Sphere, Vector2, Vector3, type PerspectiveCamera } from 'three';
import { project } from '../../data/geo';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { clearProps } from '../propClearings';
import type { Terrain } from '../terrain';
import { buildEyeBase } from './bakuEyeBase';
import { buildTulipLamps, PLAZA_LAMP_ROWS } from './bakuEyePlaza';
import { EYE, EyeBuilder, lerp3, type Tag, type V3 } from './bakuEyeKit';
import { bakuEyeDepthMaterial, bakuEyeMaterial, EK, eyeUniforms, SPIN } from './bakuEyeMaterial';

/**
 * The Baku Eye (Şeytan çarxı), the 60 m observation wheel Dutch Wheels built
 * on the Boulevard's pier south of Deniz Mall, opened in March 2014: 30
 * enclosed eight-seat cabins hanging between the two rings of its rim, spokes
 * fanning from a hub capped by round white discs, two A-frames of white tube
 * legs, and a boarding station under a long white membrane roof. Built after
 * photos on Wikimedia Commons (see CREDITS.md); its position is OpenStreetMap's
 * node for it (attraction=big_wheel), and its axle is square to the pier, so it
 * faces the city across the plaza.
 *
 * It turns once every half hour (Wikipedia gives 30 to 40 minutes a turn),
 * in the vertex shader: nothing moves on the CPU. After dark its LEDs play.
 */

/** OSM node 3745028382 (attraction=big_wheel, name:en=Baku Eye). */
const NODE = project(40.3546864, 49.8375447);
/** The axle's bearing: east by south, square to the pier's sides as OSM draws them (about 11.5°). */
const AXLE = 0.2;
/** Seconds a turn. */
const PERIOD = 1800;

/** Where a spoke on side s (1 the city's, -1 the sea's) is along the axle, r meters out. */
function spokeZ(s: number, r: number): number {
  return s * (EYE.flangeZ + ((EYE.rimZ - EYE.flangeZ) * (r - EYE.rHub)) / (EYE.rIn - EYE.rHub));
}

/** A point at radius r and angle a (radians) round the axle, z along it. */
function polar(r: number, a: number, z: number): V3 {
  return [r * Math.cos(a), EYE.hub + r * Math.sin(a), z];
}

const STEP = (Math.PI * 2) / EYE.cabins;

/** The rim, spokes and hub: everything that turns. */
function buildWheel(b: EyeBuilder, low: boolean): void {
  b.spin = [SPIN.wheel, 0, 0];
  const paint = (r: number, px = 0): Tag => [EK.paint, 0, px, r];
  // The rim: two rings, each one slim white chord with a dark strip of LEDs round its outside.
  const rChord = (EYE.rPivot - EYE.rIn) * 1.0;
  const rLed = (EYE.rOut - EYE.rPivot - rChord) / 2;
  for (const s of [1, -1]) {
    const z = s * EYE.rimZ;
    b.tag = paint(rChord, 0.6);
    b.ring(0, EYE.hub, z, EYE.rPivot, rChord, low ? 4 : 10, low ? 48 : 150);
    b.tag = [EK.ledRim, 0, s > 0 ? 0 : 1, rLed];
    b.ring(0, EYE.hub, z, EYE.rOut - rLed, rLed, low ? 3 : 6, low ? 48 : 150);
  }
  // The cabins' axles across the rim, a bracket at each end.
  b.tag = paint(0.11, 0.2);
  for (let k = 0; k < EYE.cabins; k++) {
    const a = k * STEP;
    b.tube(polar(EYE.rPivot, a, -EYE.rimZ), polar(EYE.rPivot, a, EYE.rimZ), 0.11, low ? 3 : 8);
    if (!low) {
      for (const s of [1, -1]) {
        const z = s * (EYE.rimZ - 0.05);
        b.tube(polar(EYE.rIn - 0.35, a - 0.012, z), polar(EYE.rPivot, a, z), 0.06, 4);
        b.tube(polar(EYE.rIn - 0.35, a + 0.012, z), polar(EYE.rPivot, a, z), 0.06, 4);
      }
    }
  }

  // The spokes, from the hub's two flanges to the two rings: every third a lattice girder, the
  // rest slim tension rods.
  for (const s of [1, -1]) {
    for (let k = 0; k < EYE.cabins; k++) {
      const a = k * STEP;
      const p0 = polar(EYE.rHub, a, spokeZ(s, EYE.rHub));
      const p1 = polar(EYE.rIn, a, spokeZ(s, EYE.rIn));
      if (k % 3 === 0) {
        // Two chords, wider apart at the rim, with zigzag diagonals between them.
        const t: V3 = [-Math.sin(a), Math.cos(a), 0];
        const off = (p: V3, d: number): V3 => [p[0] + t[0] * d, p[1] + t[1] * d, p[2]];
        const c0a = off(p0, 0.3);
        const c0b = off(p1, 0.55);
        const c1a = off(p0, -0.3);
        const c1b = off(p1, -0.55);
        b.tag = paint(0.09, 0.3);
        b.tube(c0a, c0b, 0.09, low ? 3 : 6);
        b.tube(c1a, c1b, 0.09, low ? 3 : 6);
        if (!low) {
          b.tag = paint(0.04, 0.12);
          const bays = 18;
          for (let i = 0; i < bays; i++) {
            const f0 = i / bays;
            const f1 = (i + 1) / bays;
            b.tube(i % 2 ? lerp3(c0a, c0b, f0) : lerp3(c1a, c1b, f0), i % 2 ? lerp3(c1a, c1b, f1) : lerp3(c0a, c0b, f1), 0.04, 4);
          }
        }
      } else {
        b.tag = paint(0.05, 0.16);
        b.tube(p0, p1, 0.05, low ? 3 : 5);
      }
      // Its LED strip, on the face away from the wheel's middle.
      const r0 = EYE.rHub + 0.6;
      const r1 = EYE.rIn - 0.5;
      const code = k + (s > 0 ? 0 : 60);
      b.tube(polar(r0, a, spokeZ(s, r0) + s * 0.17), polar(r1, a, spokeZ(s, r1) + s * 0.17), 0.06, low ? 3 : 4, {
        tagA: [EK.ledSpoke, r0, code, 0.06],
        tagB: [EK.ledSpoke, r1, code, 0.06],
      });
      // The short spoke halfway between, with its own strip.
      const as = a + STEP / 2;
      b.tag = paint(0.07, 0.2);
      b.tube(polar(EYE.rHub, as, spokeZ(s, EYE.rHub)), polar(EYE.rShort, as, spokeZ(s, EYE.rShort)), 0.07, low ? 3 : 5);
      const q1 = EYE.rShort - 0.3;
      b.tube(polar(r0, as, spokeZ(s, r0) + s * 0.14), polar(q1, as, spokeZ(s, q1) + s * 0.14), 0.05, low ? 3 : 4, {
        tagA: [EK.ledSpoke, r0, code + 30, 0.05],
        tagB: [EK.ledSpoke, q1, code + 30, 0.05],
      });
      // A polygon ring ties the spokes' ends together, a crossbar caps each short one.
      if (!low) {
        b.tag = paint(0.05, 0.14);
        b.tube(polar(17.5, a, spokeZ(s, 17.5)), polar(17.5, a + STEP, spokeZ(s, 17.5)), 0.05, 4);
        b.tube(polar(EYE.rShort, as - 0.03, spokeZ(s, EYE.rShort)), polar(EYE.rShort, as + 0.03, spokeZ(s, EYE.rShort)), 0.05, 4);
      }
    }
  }

  // The hub: a drum between two flanges, and a round white disc on each end of the axle.
  b.tag = paint(0);
  const sides = low ? 12 : 28;
  b.tube([0, EYE.hub, -3.0], [0, EYE.hub, 3.0], 1.7, sides, { caps: true });
  for (const s of [1, -1]) {
    b.tube([0, EYE.hub, s * 3.05], [0, EYE.hub, s * 3.35], 3.0, sides, { caps: true });
    b.tag = paint(0);
    b.tube([0, EYE.hub, s * 5.48], [0, EYE.hub, s * 5.72], 2.95, low ? 16 : 40);
    const disc: V3[] = [];
    const back: V3[] = [];
    const n = low ? 16 : 40;
    for (let i = 0; i < n; i++) {
      const t = Math.PI / n + (i / n) * Math.PI * 2;
      disc.push([2.95 * Math.cos(t), EYE.hub + 2.95 * Math.sin(t), s * 5.72]);
      back.push([2.95 * Math.cos(t), EYE.hub + 2.95 * Math.sin(t), s * 5.48]);
    }
    b.tag = [EK.disc, 0, 0, 0];
    b.face(disc, [0, 0, s]);
    b.tag = paint(0);
    b.face(back, [0, 0, -s]);
  }
}

/** A cabin hanging from its pivot at angle a: a white shell with a band of tinted glass, on two hangers. */
function buildCabin(b: EyeBuilder, a: number, low: boolean): void {
  const P = polar(EYE.rPivot, a, 0);
  b.spin = [SPIN.cabin, P[0], P[1] - EYE.hub];
  const top = P[1] - EYE.hang;
  const floor = top - EYE.cabinH;
  const hx = EYE.cabinX;
  const hz = EYE.cabinZ;
  const rc = 0.32;
  const arc = low ? 1 : 4;
  // The plan: four corner arcs and the four sides between them, each a run of points (x, z, normal x, z, window parameter).
  type Pt = [number, number, number, number, number];
  const runs: Pt[][] = [];
  const corners: [number, number, number][] = [
    [hx - rc, hz - rc, 0],
    [-(hx - rc), hz - rc, Math.PI / 2],
    [-(hx - rc), -(hz - rc), Math.PI],
    [hx - rc, -(hz - rc), (3 * Math.PI) / 2],
  ];
  corners.forEach(([cx, cz, a0], k) => {
    const pts: Pt[] = [];
    for (let i = 0; i <= arc; i++) {
      const t = a0 + (i / arc) * (Math.PI / 2);
      pts.push([cx + Math.cos(t) * rc, cz + Math.sin(t) * rc, Math.cos(t), Math.sin(t), k * 2]);
    }
    runs.push(pts);
    const [nx, nz] = corners[(k + 1) % 4];
    const tEnd = a0 + Math.PI / 2;
    const end = pts[pts.length - 1];
    runs.push([
      [end[0], end[1], Math.cos(tEnd), Math.sin(tEnd), k * 2],
      [nx + Math.cos(tEnd) * rc, nz + Math.sin(tEnd) * rc, Math.cos(tEnd), Math.sin(tEnd), k * 2 + 2],
    ]);
  });
  // Sections up the cabin: height above the floor and inset at the bottom and top, glazed or not.
  const sections: [number, number, number, number, boolean][] = low
    ? [
        [0, 0.12, 0.06, 0, false],
        [0.72, 0.72, 0, 0.03, true],
        [2.02, 2.44, 0.03, 0.22, false],
      ]
    : [
        [0, 0.12, 0.22, 0.07, false],
        [0.12, 0.3, 0.07, 0, false],
        [0.3, 0.72, 0, 0, false],
        [0.72, 2.02, 0.02, 0.05, true],
        [2.02, 2.06, 0.05, 0, false],
        [2.06, 2.24, 0, 0.06, false],
        [2.24, 2.36, 0.06, 0.16, false],
        [2.36, 2.44, 0.16, 0.3, false],
      ];
  for (const [y0, y1, i0, i1, glass] of sections) {
    const dy = y1 - y0;
    for (const run of runs) {
      const first = b.vertexCount;
      for (const [x, z, nx, nz, w] of run) {
        const slope = (i1 - i0) / dy;
        const n: V3 = [nx, slope, nz];
        const l = Math.hypot(nx, slope, nz);
        const nn: V3 = [n[0] / l, n[1] / l, n[2] / l];
        const at = (ins: number, y: number): V3 => [P[0] + x - nx * ins, floor + y, z - nz * ins];
        b.vertex(at(i0, y0), nn, glass ? [EK.window, w, 0, 0] : [EK.cabin, 0, 0, 0]);
        b.vertex(at(i1, y1), nn, glass ? [EK.window, w, 1, 0] : [EK.cabin, 0, 0, 0]);
      }
      for (let i = 0; i + 1 < run.length; i++) {
        const a0 = first + i * 2;
        // Counterclockwise from outside: along the run, then up.
        b.quadIdx(a0, a0 + 1, a0 + 3, a0 + 2);
      }
    }
  }
  // The floor and the roof.
  const plan = (ins: number, y: number): V3[] => runs.filter((_, i) => i % 2 === 0).flatMap((run) => run.map(([x, z, nx, nz]): V3 => [P[0] + x - nx * ins, floor + y, z - nz * ins]));
  b.tag = [EK.cabin, 0, 0, 0];
  b.face(plan(low ? 0.22 : 0.3, 2.44), [0, 1, 0]);
  b.face(plan(low ? 0.06 : 0.22, 0), [0, -1, 0]);
  // Two hangers from the pivot to the roof (too small to see on a phone).
  if (low) return;
  b.tag = [EK.paint, 0, 0, 0.07];
  for (const z of [-0.75, 0.75]) b.tube([P[0], P[1], z], [P[0], top + 0.02, z], 0.07, 6);
}

let built = false;

export function createBakuEye(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const low = QUALITY.low;
  const group = new Group();
  group.name = 'baku-eye';
  const c = Math.cos(AXLE);
  const s = Math.sin(AXLE);
  // The mesh's x runs along the wheel (south by west), its z along the axle toward the city.
  const psi = Math.atan2(-c, -s);
  const toWorld = (x: number, z: number): [number, number] => [NODE.x + x * Math.cos(psi) + z * Math.sin(psi), NODE.z - x * Math.sin(psi) + z * Math.cos(psi)];
  const slab: [number, number][] = [[-31.5, -12.5], [31.5, -12.5], [31.5, 12.5], [-31.5, 12.5]].map(([x, z]) => toWorld(x, z));
  const ground = Math.min(...slab.map(([x, z]) => terrain.heightAt(x, z)), terrain.heightAt(NODE.x, NODE.z));

  const b = new EyeBuilder();
  const base = buildEyeBase(b, low);
  // The plaza's tulip lamps, on desktops only.
  const lamps = low ? [] : buildTulipLamps(b);
  buildWheel(b, low);
  for (let k = 0; k < EYE.cabins; k++) buildCabin(b, k * STEP, low);
  const geometry = b.build();
  // The turning wheel stays within this ball whatever its angle.
  geometry.boundingSphere = new Sphere(new Vector3(0, 20, 22), 55);

  eyeUniforms.eyeHub.value = EYE.hub;
  const mesh = new Mesh(geometry, bakuEyeMaterial());
  mesh.name = 'baku-eye';
  mesh.position.set(NODE.x, ground, NODE.z);
  mesh.rotation.y = psi;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = bakuEyeDepthMaterial();
  const size = new Vector2();
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const fov = (camera as PerspectiveCamera).fov;
    if (!fov) return;
    renderer.getDrawingBufferSize(size);
    eyeUniforms.eyePx.value = (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(size.y, 1);
  };
  group.add(mesh);
  built = true;

  // The pier's own lamps, benches and bins give way to the station and its plaza.
  clearProps(slab.flat(), { trees: true, lamps: true, promenade: true });
  if (!low) {
    for (const [x0, z0, x1, z1] of PLAZA_LAMP_ROWS) {
      clearProps([toWorld(x0, z0), toWorld(x1, z0), toWorld(x1, z1), toWorld(x0, z1)].flat(), { trees: true, lamps: true, promenade: true });
    }
  }
  const footprints = [...base.blocks, ...lamps].map((ring) => footprintFromRing(ring.map(([x, z]) => toWorld(x, z))));
  return { group, footprints };
}

/** Turns the wheel and runs its LED show; `seconds` since the page loaded. */
export function updateBakuEye(seconds: number): void {
  if (!built) return;
  const a = 1.3 + (seconds / PERIOD) * Math.PI * 2;
  eyeUniforms.eyeRot.value.set(Math.cos(a), Math.sin(a));
  eyeUniforms.eyeTime.value = seconds;
}
