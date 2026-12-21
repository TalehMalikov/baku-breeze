import { BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, Quaternion, Shape, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../treeCrowns';
import { curtainBand } from './curtain';
import type { LedBuilder } from './leds';
import { decorPart } from './materials';

/**
 * The kind of New Year tree Baku has put on the Azneft roundabout since 2023
 * (after photos of 2025's going up and lit, reported 38 m): no boughs but a
 * cone of white steel, a mast up the middle and ribs from a ring on the lawn
 * to the top, braced by rings, hung tier on tier with skirts of cool-white
 * drop strings, each tier's skirt ending a little above the next ring down so
 * the frame shows between them. The ribs and rings carry warm rope lights,
 * giant red baubles hang inside, magenta neon diamonds ride on the skirts and
 * a gold eight-pointed star crowns it. Geometry is local: the foot at the
 * origin, y up.
 */

export interface LightConeSpec {
  /** Meters from the lawn to the top of the frame (the star stands above). */
  height: number;
  /** The base ring's radius. */
  radius: number;
  /** Ribs from the base ring to the top. */
  ribs: number;
  /** Heights of the bracing rings, bottom to top (the skirts hang between consecutive rings). */
  rings: number[];
  /** Share of each tier the skirt covers, from its upper ring down. */
  skirt: number;
  /** Radial segments of the skirts and rings. */
  segments: number;
  /** Giant baubles hung inside (0: none). */
  baubles: number;
  /** Magenta diamonds per tier on the skirts (0: none). */
  diamonds: number;
  /** Meters between the rope lights' bulbs on the ribs and rings (0: none). */
  rope: number;
  /** The star's height. */
  star: number;
  seed: number;
  /** Coarser tubes and rings, no footings, spokes or bauble hangers (phones). */
  coarse?: boolean;
}

export interface LightConeParts {
  /** Frame, baubles and star body (decor material). */
  frame: BufferGeometry;
  /** The curtain skirts (curtain materials). */
  curtain: BufferGeometry;
  /** The cone's radius at a height. */
  radiusAt: (y: number) => number;
}

const STEEL = new Color(0.86, 0.84, 0.8);
const RED = new Color(0.42, 0.012, 0.018);
const GOLD = new Color(1.0, 0.72, 0.33);

/** A straight tube from a to b (radius r0 at a, r1 at b). */
function tube(a: Vector3, b: Vector3, r0: number, r1: number, sides: number): BufferGeometry {
  const len = a.distanceTo(b);
  const g = new CylinderGeometry(r1, r0, len, sides, 1, true);
  g.translate(0, len / 2, 0);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

/** An eight-pointed star, long points up, down and to the sides, standing in the xy plane round the origin. */
function star8(height: number): BufferGeometry {
  const s = new Shape();
  const n = 16;
  for (let k = 0; k < n; k++) {
    const a = Math.PI / 2 + (k * Math.PI * 2) / n;
    const r = k % 2 ? 0.16 : k % 4 === 0 ? 0.5 : 0.34;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (k) s.lineTo(x, y);
    else s.moveTo(x, y);
  }
  const g = new ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.03, bevelSegments: 1, steps: 1 });
  g.translate(0, 0, -0.02);
  g.scale(height, height, height);
  g.computeVertexNormals();
  return g;
}

export function buildLightCone(spec: LightConeSpec, leds: LedBuilder | null, at: Vector3): LightConeParts {
  const rand = rng(spec.seed);
  const { height: H, radius: R, ribs, rings, segments } = spec;
  const coarse = spec.coarse === true;
  const top = 0.28; // the frame's radius where the ribs meet the mast
  const radiusAt = (y: number): number => top + (R - top) * Math.max(0, 1 - y / H);
  const parts: BufferGeometry[] = [];

  // The mast, and the ribs from the base ring to its top.
  parts.push(decorPart(tube(new Vector3(0, 0, 0), new Vector3(0, H + 0.6, 0), 0.24, 0.1, coarse ? 6 : 10), STEEL, 0.45, 0.04));
  const ribAt: Vector3[] = [];
  for (let k = 0; k < ribs; k++) {
    const a = (k / ribs) * Math.PI * 2;
    const foot = new Vector3(Math.cos(a) * R, 0.35, Math.sin(a) * R);
    const head = new Vector3(Math.cos(a) * top, H - 0.2, Math.sin(a) * top);
    ribAt.push(foot);
    parts.push(decorPart(tube(foot, head, 0.085, 0.05, coarse ? 4 : 6), STEEL, 0.45, 0.04));
    // A footing plate on the lawn.
    if (!coarse) parts.push(decorPart(new CylinderGeometry(0.28, 0.32, 0.35, 8).translate(foot.x, 0.17, foot.z), STEEL.clone().multiplyScalar(0.55), 0.3, 0));
    if (leds && spec.rope > 0) {
      const len = foot.distanceTo(head);
      for (let s = 0.3; s < len; s += spec.rope) {
        const p = foot.clone().lerp(head, s / len);
        const out = 0.09 / Math.hypot(p.x, p.z);
        leds.add(at.x + p.x * (1 + out), at.y + p.y, at.z + p.z * (1 + out), 3, rand());
      }
    }
  }
  // The rings, and spokes from the mast to each (seen through the skirts).
  for (const y of rings) {
    const r = radiusAt(y);
    parts.push(decorPart(new TorusGeometry(r, y < 0.6 ? 0.1 : 0.065, coarse ? 3 : 6, coarse ? Math.max(16, segments / 2) : segments).rotateX(Math.PI / 2).translate(0, y, 0), STEEL, 0.45, 0.04));
    if (y > 1 && !coarse) {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + y;
        parts.push(decorPart(tube(new Vector3(0, y, 0), new Vector3(Math.cos(a) * r, y, Math.sin(a) * r), 0.04, 0.04, 5), STEEL, 0.45, 0.03));
      }
    }
    if (leds && spec.rope > 0) {
      const n = Math.max(12, Math.round((2 * Math.PI * r) / spec.rope));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        leds.add(at.x + Math.cos(a) * (r + 0.09), at.y + y + 0.03, at.z + Math.sin(a) * (r + 0.09), 3, rand());
      }
    }
  }

  // The skirts: from each ring down most of the way to the ring below, a little outside the frame.
  const bands: BufferGeometry[] = [];
  for (let i = rings.length - 1; i > 0; i--) {
    const y0 = rings[i];
    const y1 = y0 - (rings[i] - rings[i - 1]) * spec.skirt;
    bands.push(curtainBand(radiusAt(y0) + 0.12, y0 - 0.05, radiusAt(y1) + 0.16, y1, segments));
  }
  // The leader: strings from the top of the mast down to the top ring.
  const last = rings[rings.length - 1];
  bands.push(curtainBand(0.2, H + 0.3, radiusAt(last) + 0.12, last + 0.05, Math.max(24, segments / 2)));
  const curtain = mergeGeometries(bands);
  if (!curtain) throw new Error('Could not merge the curtain');
  curtain.computeBoundingSphere();

  // Giant red baubles inside, hung in the gaps between the skirts, and magenta diamonds on the skirts.
  if (spec.baubles > 0) {
    const sphere = coarse ? new SphereGeometry(1, 9, 6) : new SphereGeometry(1, 14, 10);
    const cap = new CylinderGeometry(0.14, 0.17, 0.2, coarse ? 5 : 8);
    for (let k = 0; k < spec.baubles; k++) {
      const tier = 1 + (k % (rings.length - 1));
      const yGap = rings[tier - 1] + (rings[tier] - rings[tier - 1]) * (1 - spec.skirt) * 0.5 + 0.4;
      const rr = (0.55 + rand() * 0.45) * Math.min(1.1, radiusAt(yGap) * 0.22);
      const a = rand() * Math.PI * 2;
      const d = Math.max(0, radiusAt(yGap) - rr - 0.35) * (0.55 + rand() * 0.4);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      parts.push(decorPart(sphere.clone().scale(rr, rr, rr).translate(x, yGap, z), RED, 1, 0.1));
      parts.push(decorPart(cap.clone().scale(rr, rr, rr).translate(x, yGap + rr * 1.02, z), GOLD, 0.9, 0.2));
      if (!coarse) parts.push(decorPart(tube(new Vector3(x, yGap + rr * 1.1, z), new Vector3(x, rings[tier] - 0.05, z), 0.012, 0.012, 3), STEEL, 0.3, 0));
    }
  }
  if (leds && spec.diamonds > 0) {
    for (let i = 1; i < rings.length; i++) {
      const y0 = rings[i];
      const y1 = y0 - (rings[i] - rings[i - 1]) * spec.skirt;
      const mid = (y0 + y1) / 2;
      const size = Math.min(1.5, (y0 - y1) * 0.36);
      const phase = rand() * Math.PI * 2;
      const n = Math.max(3, Math.round((spec.diamonds * radiusAt(mid)) / R + 2));
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2;
        const r = radiusAt(mid) + 0.22;
        const [cx, cz, tx, tz] = [Math.cos(a) * r, Math.sin(a) * r, -Math.sin(a), Math.cos(a)];
        // A rhombus outline, its points up, down and to the sides.
        const corners: [number, number][] = [[0, size], [size * 0.7, 0], [0, -size], [-size * 0.7, 0], [0, size]];
        for (let c = 0; c < 4; c++) {
          const [u0, v0] = corners[c];
          const [u1, v1] = corners[c + 1];
          for (let t = 0; t < 1; t += 0.07) {
            const u = u0 + (u1 - u0) * t;
            const v = v0 + (v1 - v0) * t;
            leds.add(at.x + cx + tx * u, at.y + mid + v, at.z + cz + tz * u, 4, rand());
          }
        }
      }
    }
  }

  // The star on the mast, and its gold bulbs.
  const starAt = H + 0.6 + spec.star * 0.45;
  for (const yaw of [0, Math.PI / 2]) parts.push(decorPart(star8(spec.star).rotateY(yaw).translate(0, starAt, 0), GOLD, 0.8, 1));
  if (leds) {
    for (let k = 0; k < 16; k++) {
      const a = Math.PI / 2 + (k * Math.PI * 2) / 16;
      const r = (k % 2 ? 0.16 : k % 4 === 0 ? 0.5 : 0.34) * spec.star;
      const a2 = Math.PI / 2 + ((k + 1) * Math.PI * 2) / 16;
      const r2 = ((k + 1) % 2 ? 0.16 : (k + 1) % 4 === 0 ? 0.5 : 0.34) * spec.star;
      for (let t = 0; t < 1; t += 0.25) {
        const x = Math.cos(a) * r * (1 - t) + Math.cos(a2) * r2 * t;
        const y = Math.sin(a) * r * (1 - t) + Math.sin(a2) * r2 * t;
        for (const zz of [-0.09, 0.09]) leds.add(at.x + x, at.y + starAt + y, at.z + zz, 2, rand());
        for (const zz of [-0.09, 0.09]) leds.add(at.x + zz, at.y + starAt + y, at.z + x, 2, rand());
      }
    }
  }

  const frame = mergeGeometries(parts);
  if (!frame) throw new Error('Could not merge the frame');
  frame.computeBoundingSphere();
  return { frame, curtain, radiusAt };
}
