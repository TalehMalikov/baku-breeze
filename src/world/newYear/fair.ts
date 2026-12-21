import { BufferGeometry, Color, Group, Matrix4, Mesh, MeshBasicMaterial, type Object3D, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import { rng } from '../treeCrowns';
import type { Terrain } from '../terrain';
import { DecorBuilder, frameAt } from './decorBuilder';
import { sagAt, walkCanopy } from './fairCanopy';
import { glowGeometry, glowMaterial } from './fairGlow';
import { mainGate, mascot, paintSigns, phoneFir, SignQuads, stepHouse, whiteGate } from './fairFeatures';
import { fairLayout, type FairLayout } from './fairLayout';
import { GOLD, ICING, Lights, POLE, hex, snowflake, star5 } from './fairParts';
import { booth, chalet, container, restaurant } from './fairStalls';
import { buildFir, type FirSpec } from './firTree';
import { LedBuilder, ledMaterial } from './leds';
import { decorMaterial, firMaterial } from './materials';
import { nearAround } from './near';

/**
 * The "Soyuq Əllər, İsti Ürək" fair on Fountain Square (laid out in
 * fairLayout.ts), built after the Nargis Fund's and the press's photos of its
 * 2026-27 edition: blue wooden houses with white snow eaves cut in waves,
 * white stars on their gables, iced counters and a white neon outline;
 * colored containers with their flaps raised; three two-storey restaurants
 * with terraces; yellow and blue pennants and festoon bulbs strung across the
 * walks; the 18 m tree hung with warm lights, red bows, gold stars and white
 * snowflakes, light strings fanning from its star to the poles round it, and
 * a red house with steps at its foot to step into; the navy arch of the main
 * gate with the fair's name along it, the white gate with its round sign,
 * and the bear and penguin mascots. Everything solid is one mesh in the
 * trees' decor material, every bulb one mesh of LEDs. Phones get the houses,
 * containers, restaurants and the tree, plain and unlit.
 */

/** The fair's tree: a dense fir about 18 m to its star, as on the square every winter. */
const FAIR_FIR: FirSpec = {
  height: 17,
  radius: 3.9,
  skirt: 0.9,
  tiers: 21,
  bough: 1.3,
  seed: 2627,
  strings: 0,
  ledSpacing: 0.18,
  baubles: 0.16,
  baubleSize: [0.16, 0.26],
  palette: [
    [new Color(0.5, 0.02, 0.03), 0.7],
    [new Color(1.0, 0.7, 0.3), 0.3],
  ],
  swagEvery: 0,
  star: 1.8,
};

const BOW_RED = new Color(0.55, 0.012, 0.02);

/** A point in a frame, in world coordinates. */
function toWorld(f: Matrix4 | null, x: number, y: number, z: number): [number, number, number] {
  const v = new Vector3(x, y, z);
  if (f) v.applyMatrix4(f);
  return [v.x, v.y, v.z];
}

export interface Fair {
  group: Group;
  /** Drawn only after dark (the bulbs' light on the paving). */
  nightOnly: Object3D | null;
  /** The tree's foot, for its music. */
  tree: { x: number; z: number };
}

/** Builds the fair (null when Fountain Square isn't laid out). */
export function createFair(terrain: Terrain): Fair | null {
  const layout: FairLayout = fairLayout();
  if (!layout.stalls.length) return null;
  const low = QUALITY.low;
  const rand = rng(2026);
  const group = new Group();
  group.name = 'new-year-fair';
  const b = new DecorBuilder();
  const leds = new LedBuilder();
  const L = low ? null : new Lights(leds, rand);
  const signs = low ? null : new SignQuads();
  const ground = (x: number, z: number) => terrain.heightAt(x, z);

  for (const s of layout.stalls) {
    const f = frameAt(s.x, ground(s.x, s.z) - 0.02, s.z, s.fx, s.fz);
    b.frame = f;
    if (L) L.frame = f;
    if (s.kind === 'container') container(b, L, s, rand, low);
    else if (s.kind === 'restaurant') restaurant(b, L, s, rand, low);
    else if (s.kind === 'booth') booth(b, L, s, low);
    else chalet(b, L, s, rand, low);
  }

  // The tree, its trimmings, and the house at its foot.
  const t = layout.tree;
  const foot = new Vector3(t.x, ground(t.x, t.z), t.z);
  const extra: BufferGeometry[] = [];
  const fir = low ? null : buildFir(FAIR_FIR, leds, foot);
  if (!fir) {
    // Phones: a tree of cones in the decor mesh (one draw for the whole fair), not the fir's needled boughs.
    const { height, radius, skirt } = FAIR_FIR;
    b.frame = frameAt(foot.x, foot.y, foot.z, 1, 0);
    phoneFir(b, FAIR_FIR, (y) => Math.max(0.4, radius * Math.max(0, 1 - (y - skirt) / (height - skirt)) ** 0.9));
  } else {
    const foliage = new Mesh(fir.foliage, firMaterial());
    foliage.name = 'fair-tree-foliage';
    foliage.position.copy(foot);
    foliage.castShadow = true;
    foliage.receiveShadow = true;
    group.add(nearAround(foliage, 1500, 450));
  }
  if (fir?.decor) extra.push(fir.decor.translate(foot.x, foot.y, foot.z));
  if (fir?.star) extra.push(fir.star.translate(foot.x, foot.y, foot.z));
  if (fir) {
    // As on the fair's tree in the photos: big red bows, white snowflakes lit from within, gold stars and
    // red bottles over the boughs, evenly round it (by the area at each height), and thousands of warm
    // fairy lights sprinkled all over its face.
    const H = FAIR_FIR.height;
    const pickY = (y0: number, y1: number): number => {
      for (;;) {
        const y = y0 + rand() * (y1 - y0);
        if (rand() < fir.envelope(y) / FAIR_FIR.radius) return y;
      }
    };
    for (let k = 0; k < 170; k++) {
      const y = pickY(1.2, H - 2.2);
      const a = rand() * Math.PI * 2;
      const r = fir.envelope(y) * 0.92 + 0.06;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      b.frame = frameAt(foot.x + ca * r, foot.y + y, foot.z + sa * r, ca, sa);
      const pick = k % 4;
      const size = 0.8 + (1 - y / H) * 0.55;
      if (pick === 0) {
        // A bow: two loops, a knot and two tails.
        for (const sd of [-1, 1]) {
          b.sphere(sd * 0.17 * size, 0.03, 0, 0.18 * size, 0.12 * size, 0.07, BOW_RED, 0.45, 0.08, 0, 0, sd * 0.35, true);
          b.panel(sd * 0.07 * size, -0.24 * size, 0.03, 0.09 * size, 0.38 * size, BOW_RED, 0.45, 0.08, 0, sd * 0.28);
        }
        b.sphere(0, 0.02, 0.03, 0.07 * size, 0.07 * size, 0.06, BOW_RED, 0.45, 0.08, 0, 0, 0, true);
      } else if (pick === 1) {
        star5(b, 0.26 * size, GOLD, 0.85, 0.35);
      } else if (pick === 2) {
        // A snowflake of white LED tubes.
        const rr = 0.27 * size;
        snowflake(b, 0, 0, 0, rr, ICING, 0.5);
        for (let arm = 0; arm < 6; arm++) {
          const aa = (arm * Math.PI) / 3;
          for (let i = 1; i <= 2; i++) leds.add(...toWorld(b.frame, Math.cos(aa) * rr * (i / 2.2), Math.sin(aa) * rr * (i / 2.2), 0.03), 5, rand());
        }
      } else {
        // A red bottle hung on the boughs.
        b.cylinder(0, 0, 0.05, 0.075 * size, 0.3 * size, BOW_RED, 0.8, 0.1, 6);
        b.cylinder(0, 0.2 * size, 0.05, 0.03 * size, 0.12 * size, BOW_RED, 0.8, 0.1, 6);
        b.box(0, 0, 0.13 * size, 0.1 * size, 0.08 * size, 0.01, ICING, 0.3, 0.3);
      }
    }
    for (let k = 0; k < 4200; k++) {
      const y = pickY(0.7, H - 0.5);
      const a = rand() * Math.PI * 2;
      const r = fir.envelope(y) * (0.8 + 0.22 * rand()) + 0.04;
      leds.add(foot.x + Math.cos(a) * r, foot.y + y, foot.z + Math.sin(a) * r, rand() < 0.08 ? 1 : 0, rand());
    }
  }
  b.frame = frameAt(foot.x + t.fx * 3.6, foot.y, foot.z + t.fz * 3.6, t.fx, t.fz);
  if (L) L.frame = b.frame;
  stepHouse(b, L, low);

  // The gates and the fence by the main one.
  layout.arches.forEach((a, i) => {
    const f = frameAt(a.x, ground(a.x, a.z) - 0.02, a.z, a.fx, a.fz);
    b.frame = f;
    if (L) L.frame = f;
    if (i === 0) mainGate(b, L, signs, f, a.width, low);
    else whiteGate(b, L, signs, f, a.width, low);
  });
  b.frame = null;
  if (!low) {
    const FENCE = hex(0x2a4fa0);
    for (const [ax, az, bx, bz] of layout.fences) {
      const len = Math.hypot(bx - ax, bz - az);
      const yaw = Math.atan2(-(bz - az), bx - ax);
      const n = Math.round(len / 0.16);
      for (let i = 0; i <= n; i++) {
        const x = ax + ((bx - ax) * i) / n;
        const z = az + ((bz - az) * i) / n;
        const y = ground(x, z);
        b.box(x, y + 0.5, z, 0.08, 1.0, 0.025, FENCE, 0.3, 0.05, yaw);
        b.box(x, y + 1.02, z, 0.057, 0.057, 0.025, FENCE, 0.3, 0.05, yaw, 0, Math.PI / 4);
      }
      const y = ground((ax + bx) / 2, (az + bz) / 2);
      for (const h of [0.3, 0.8]) b.box((ax + bx) / 2, y + h, (az + bz) / 2, len, 0.07, 0.03, FENCE, 0.3, 0.05, yaw);
    }

    // The mascots.
    for (const m of layout.mascots) {
      b.frame = frameAt(m.x, ground(m.x, m.z), m.z, m.fx, m.fz);
      mascot(b, m.kind);
    }
    b.frame = null;

    // Poles, and the cords between them: pennants or festoon bulbs.
    const tops = layout.poles.map(([x, z, h]) => new Vector3(x, ground(x, z) + h, z));
    layout.poles.forEach(([x, z, h], i) => {
      const y = ground(x, z);
      b.cylinder(x, y + h / 2, z, 0.055, h, POLE, 0.55, 0, 6);
      b.cylinder(x, y + 0.1, z, 0.13, 0.2, POLE, 0.55, 0, 6);
      b.sphere(x, tops[i].y + 0.06, z, 0.07, 0.07, 0.07, POLE, 0.6, 0, 0, 0, 0, true);
    });
    // The canopy of cords over the walks: pennants and festoon bulbs.
    const gate = layout.arches[0];
    const gateFrame = frameAt(gate.x, ground(gate.x, gate.z) - 0.02, gate.z, gate.fx, gate.fz);
    const R = gate.width / 2 + 0.45;
    const shoulders = [-1, 1].map((sd) => new Vector3(sd * R * Math.cos(0.5), 3.3 + R * Math.sin(0.5), 0.47).applyMatrix4(gateFrame));
    walkCanopy(b, leds, layout, tops, rand, shoulders);
    const p = new Vector3();

    // The light strings fanning from the star to the poles round the tree, and the cords between those poles.
    const crown = new Vector3(foot.x, foot.y + FAIR_FIR.height - 0.4, foot.z);
    const ring = layout.canopy.map((i) => ({ i, a: Math.atan2(layout.poles[i][1] - t.z, layout.poles[i][0] - t.x) })).sort((u, w2) => u.a - w2.a);
    const fans = 84;
    for (let k = 0; k < ring.length; k++) {
      const P = ring[k];
      const Q = ring[(k + 1) % ring.length];
      let gap = Q.a - P.a;
      if (gap <= 0) gap += Math.PI * 2;
      if (gap > 1.3 || ring.length < 3) continue;
      const A = tops[P.i];
      const B = tops[Q.i];
      const len = A.distanceTo(B);
      const sag = 0.3 + 0.03 * len;
      const nb = Math.floor(len / 0.26);
      for (let i = 0; i <= nb; i++) {
        sagAt(A, B, sag, i / nb, p);
        leds.add(p.x, p.y - 0.05, p.z, 7, rand());
      }
      // The radial strings landing on this cord: where each direction from the tree crosses it.
      const first = Math.ceil((P.a / (Math.PI * 2)) * fans);
      for (let j = first; ; j++) {
        let ang = (j / fans) * Math.PI * 2;
        let d = ang - P.a;
        if (d < 0) d += Math.PI * 2;
        if (d >= gap) break;
        ang = P.a + d;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        // Ray from the tree against the segment A-B (in plan).
        const ex = B.x - A.x;
        const ez = B.z - A.z;
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-6) continue;
        const u = ((A.x - t.x) * dz - (A.z - t.z) * dx) / den;
        if (u < 0 || u > 1) continue;
        const E = sagAt(A, B, sag, u, new Vector3());
        const sl = crown.distanceTo(E);
        const ssag = 0.5 + 0.02 * sl;
        const n = Math.floor(sl / 0.26);
        for (let i = 2; i <= n; i++) {
          sagAt(crown, E, ssag, i / n, p);
          leds.add(p.x, p.y, p.z, 7, rand());
        }
      }
    }
  }

  const decor = b.build();
  const merged = decor ? mergeGeometries(extra.length ? [decor, ...extra] : [decor]) : null;
  if (merged) {
    const mesh = new Mesh(merged, decorMaterial());
    mesh.name = 'fair-decor';
    mesh.castShadow = !low;
    mesh.receiveShadow = true;
    group.add(nearOnly(mesh, 700, 320));
  }
  const bulbs = leds.build();
  if (bulbs) {
    const mesh = new Mesh(bulbs, ledMaterial());
    mesh.name = 'fair-leds';
    mesh.renderOrder = 2;
    group.add(nearOnly(mesh, 1500, 0));
  }
  const signGeo = signs?.build();
  if (signGeo) {
    const mesh = new Mesh(signGeo, new MeshBasicMaterial({ map: paintSigns(), alphaTest: 0.45, toneMapped: true }));
    mesh.name = 'fair-signs';
    group.add(nearOnly(mesh, 400, 0));
  }
  let nightOnly: Object3D | null = null;
  const glow = low ? null : glowGeometry(layout, ground);
  if (glow) {
    const mesh = new Mesh(glow, glowMaterial());
    mesh.name = 'fair-ground-glow';
    mesh.renderOrder = 1;
    nightOnly = nearOnly(mesh, 600, 0);
    group.add(nightOnly);
  }
  return { group, nightOnly, tree: { x: t.x, z: t.z } };
}
