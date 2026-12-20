import { BufferGeometry, Group, Mesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LandmarkData } from '../../data/landmarkData';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { type MeshBuilder, toV2, type V2 } from './meshBuilder';
import { type LedLines, PB } from './portBakuMaterial';
import { glassMaterial, norm2, sculptedTower } from './towerKit';

/**
 * The two Port Baku Towers (Chapman Taylor, 2011-2014), after the photos on
 * Wikimedia Commons: seamless silvery-blue mirror glass ruled by fine
 * vertical mullions, flat roofs, and silhouettes that widen a little as they
 * rise. The South Tower (120 m) is a triangular prism, two flat faces meeting
 * at a narrow glazed edge toward the sea and a curved face to the north; the
 * North Tower (167 m) is a rounded "D", flat to the north and bowed toward the
 * sea. After dark lines of white LEDs trace their corners and roof edges.
 */

/** How much wider a tower is at its roof than at its foot. */
const FLARE = { 'port-baku-north': 0.09, 'port-baku-south': 0.11 } as const;
const PARAPET = 1.4;

/**
 * The towers' glass (one mesh for both); their roofs go into `roof` (drawn in
 * Port Baku's facade material) and their LED outlines into `leds`.
 */
export function createPortBakuTowers(data: LandmarkData, terrain: Terrain, roof: MeshBuilder, leds: LedLines): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'port-baku-towers';
  const footprints: Footprint[] = [];
  const glass = glassMaterial({ tint: 0x7ea8cf, floor: 3.9, occupancy: 0.12, warmth: 0.2, frame: [0.62, 0.7, 0.78], seamless: 0.45, band: 0.018, mullion: 0.05 });
  roof.floodlit = false;
  const parts: BufferGeometry[] = [];
  for (const s of data.sculpted) {
    if (s.kind !== 'port-baku-north' && s.kind !== 'port-baku-south') continue;
    const raw = toV2(s.ring);
    const plan = roundCurves(raw);
    const base = terrain.minHeightUnder(s.ring) - 0.3;
    const flare = FLARE[s.kind];
    const scale = (t: number) => 1 + flare * Math.pow(t, 1.6);
    const anchor: V2 = [plan.reduce((a, p) => a + p[0], 0) / plan.length, plan.reduce((a, p) => a + p[1], 0) / plan.length];
    const height = s.height;
    // Phones get fewer rows and points round the plan (the flare is gentle).
    parts.push(sculptedTower(plan, base, height, { scale, anchor, rows: QUALITY.low ? 20 : 40, samples: QUALITY.low ? 96 : 128, column: 1.35 }));

    // The roof behind its parapet: a plant room and the cradle's track.
    const s1 = scale(1);
    const top = plan.map(([x, z]): V2 => [anchor[0] + (x - anchor[0]) * s1, anchor[1] + (z - anchor[1]) * s1]);
    const inner = top.map(([x, z]): V2 => [anchor[0] + (x - anchor[0]) * 0.97, anchor[1] + (z - anchor[1]) * 0.97]);
    roof.tag = [PB.dark, 0, 0, 0];
    roof.prism(inner.slice().reverse(), base + height - 0.2, base + height + PARAPET);
    roof.tag = [PB.roof, 0, 0, 0];
    roof.cap(inner, base + height + 0.05, true);
    roof.tag = [PB.dark, 0, 0, 0];
    roof.box(anchor[0], anchor[1], base + height, base + height + 4.5, 14, 9, 0);

    // LEDs: up every corner of the plan (where OSM's outline turns sharply) and round the roof's edge.
    const n = raw.length;
    const corners: V2[] = [];
    for (let i = 0; i < n; i++) {
      const a = raw[(i - 1 + n) % n];
      const b = raw[i];
      const c = raw[(i + 1) % n];
      const t1 = norm2([b[0] - a[0], b[1] - a[1]]);
      const t2 = norm2([c[0] - b[0], c[1] - b[1]]);
      if (Math.acos(Math.max(-1, Math.min(1, t1[0] * t2[0] + t1[1] * t2[1]))) > 0.6) corners.push(b);
    }
    for (const c of corners) {
      // The nearest point of the rounded plan, nudged out off the glass.
      let best = plan[0];
      for (const p of plan) if (Math.hypot(p[0] - c[0], p[1] - c[1]) < Math.hypot(best[0] - c[0], best[1] - c[1])) best = p;
      const out = norm2([best[0] - anchor[0], best[1] - anchor[1]]);
      const pts: [number, number, number][] = [];
      const across: [number, number, number][] = [];
      for (let k = 0; k <= 24; k++) {
        const t = k / 24;
        const sc = scale(t);
        pts.push([anchor[0] + (best[0] - anchor[0]) * sc + out[0] * 0.12, base + 1 + t * (height - 1), anchor[1] + (best[1] - anchor[1]) * sc + out[1] * 0.12]);
        across.push([-out[1], 0, out[0]]);
      }
      leds.line(pts, across, [0.75, 0.88, 1.0]);
    }
    const rim: [number, number, number][] = [];
    const rimAcross: [number, number, number][] = [];
    for (let k = 0; k <= top.length; k++) {
      const p = top[k % top.length];
      const out = norm2([p[0] - anchor[0], p[1] - anchor[1]]);
      rim.push([p[0] + out[0] * 0.12, base + height + PARAPET - 0.25, p[1] + out[1] * 0.12]);
      rimAcross.push([0, 1, 0]);
    }
    leds.line(rim, rimAcross, [0.75, 0.88, 1.0]);
    footprints.push(footprintFromRing(raw));
  }
  if (parts.length) {
    // Both towers in one mesh: one draw call.
    const mesh = new Mesh(mergeGeometries(parts)!, glass);
    for (const p of parts) p.dispose();
    mesh.name = 'port-baku-towers-glass';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, footprints };
}

/** Whether the outline turns sharply (a corner of the prism) at vertex i. */
function sharp(ring: V2[], i: number): boolean {
  const n = ring.length;
  const a = ring[(i - 1 + n) % n];
  const b = ring[i];
  const c = ring[(i + 1) % n];
  const t1 = norm2([b[0] - a[0], b[1] - a[1]]);
  const t2 = norm2([c[0] - b[0], c[1] - b[1]]);
  return Math.acos(Math.max(-1, Math.min(1, t1[0] * t2[0] + t1[1] * t2[1]))) > 0.6;
}

/**
 * OSM's outline with its curved faces smoothed (Chaikin on the runs of gently
 * turning points between corners) and its corners kept sharp.
 */
function roundCurves(ring: V2[]): V2[] {
  const n = ring.length;
  const start = ring.findIndex((_, i) => sharp(ring, i));
  if (start < 0) return ring;
  const r = ring.slice(start).concat(ring.slice(0, start));
  const out: V2[] = [];
  let run: V2[] = [r[0]];
  const flush = () => {
    let pts = run;
    for (let it = 0; it < 3 && pts.length > 2; it++) {
      const next: V2[] = [pts[0]];
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (i > 0) next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        if (i + 2 < pts.length) next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      next.push(pts[pts.length - 1]);
      pts = next;
    }
    out.push(...pts.slice(0, -1));
  };
  for (let k = 1; k <= n; k++) {
    const p = r[k % n];
    run.push(p);
    if (sharp(r, k % n)) {
      flush();
      run = [p];
    }
  }
  return out;
}
