import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DataTexture,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Path,
  PlaneGeometry,
  Quaternion,
  RedFormat,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  Vector4,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LandmarkData } from '../../data/landmarkData';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';
import { createFlag } from './flag';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, ringArea, toV2, type ProfilePoint, type V2 } from './meshBuilder';
import { stoneMaterial } from './stone';

const POLE_BASE_RADIUS = 2.85; // 5.7 m across at the foot
const POLE_TOP_RADIUS = 1.03; // 2.06 m across at the top
const POLE_SECTIONS = 10;
const POLE_TOP = 201.1; // meters from the square to the top of the pole
/** The housing at the top of the pole (for the halyard's sheaves), wider than the pole as in photos. */
const HEAD_RADIUS = 1.45;
const HEAD_HEIGHT = 2.8;
/** The pole's white base: a low eight-sided pyramid on a pad, as in aerial photos. */
const BASE_RADIUS = 25; // to the pad's corners
const BASE_RIM = 0.6;
const BASE_RISE = 3.0;
const PEDESTAL = BASE_RIM + BASE_RISE; // where the pole starts
/** The retaining walls around the upper square: tiers, how far each steps out, and how much each drops. */
const TIERS = 3;
const TERRACE = 2.6;
const RISE = 2.5;
const COPING = 0.35;
const LAMP_SPACING = 30; // meters between the square's lamps along its edge
const LAMP_INSET = 9; // meters in from the edge
/**
 * The wind's mean heading: Baku's prevailing wind, the khazri, comes from the north-northwest,
 * so the flag mostly streams out toward the south-southeast (compass bearing 165), swinging
 * slowly either side of it. As an angle in the x/z plane from +x toward +z (+x east, +z south).
 */
const WIND_BEARING = (125 * Math.PI) / 180; // streams SE on a NW khazri, broadside from the city and Boulevard to the north
const WIND_HEADING = Math.atan2(-Math.cos(WIND_BEARING), Math.sin(WIND_BEARING));
/**
 * The two white lattice light masts on the upper square that floodlight the flag at night:
 * compass bearing from the pole (degrees) and distance (meters). Placed across the wind's
 * usual heading so they light the flag's faces, and clear of the main stairs.
 */
const MASTS: [number, number][] = [
  [42, 72],
  [222, 72],
];
const MAST_HEIGHT = 24;
/**
 * The main stairs up to the square from the park on its east side, from the OSM steps:
 * the top, near the pole's base, and the foot at the square's edge.
 */
const STAIRS_TOP: V2 = [709.8, 2401.6];
const STAIRS_FOOT: V2 = [787.8, 2367.6];
/** The flights, as distances from the top (the last runs on out past the lowest tier), with landings between. */
const STAIR_FLIGHTS: [number, number][] = [
  [0, 28.1],
  [34.5, 47.5],
  [56.4, 85],
];
const STAIRS_WIDTH = 28; // through the deck; each tier lower down is a terrace narrower on each side
const STAIR_RISER = 0.16;

/**
 * State Flag Square on the Bayil cape: the paved upper square, the white
 * octagonal base under the pole, the tapered ten-section flagpole and the flag
 * itself, a simulated cloth in the wind, floodlit at night.
 */
export function createFlagSquare(square: LandmarkData['flagSquare'], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'state-flag-square';
  const [px, pz] = square.pole;
  const ground = terrain.heightAt(px, pz);
  const top = ground + 0.25;

  // The upper square: a granite deck on a fortress of dark split-face stone, three
  // stepped tiers of retaining wall with pale coping, around its real outline and
  // rounded bastions.
  const platform = toV2(square.platform);
  if (ringArea(platform) < 0) platform.reverse();
  // The main stairs climb from the park on the east through a cut in the fortress, in three
  // flights: the cut narrows by a terrace at each tier, as in photos from the park.
  const stairs = new StairCut(platform, top, terrain);
  const deck = new MeshBuilder();
  deck.floodlit = false;
  deck.cap(stairs.cut(platform, 0), top);
  const walls = new MeshBuilder();
  let upper = stairs.cut(platform, 0);
  for (let k = 0; k < TIERS; k++) {
    const whole = k === 0 ? platform : offsetRing(platform, k * TERRACE);
    const ring = stairs.cut(whole, k);
    const yTop = top - k * RISE;
    const low = terrain.minHeightUnder(whole.flat()) - 1;
    const yBottom = k === TIERS - 1 ? low : Math.max(yTop - RISE, low);
    walls.prism(ring, yBottom, yTop - COPING);
    const lip = stairs.cut(offsetRing(whole, 0.15), k, 0.15);
    deck.prism(lip, yTop - COPING, yTop);
    deck.cap(lip, yTop, true, [upper]); // the coping strip (k = 0) or the terrace out to it
    upper = lip;
  }
  stairs.build(deck);
  // The two stone blocks flanking the main stairs, a little below the square; the southern
  // one carries the square's name in big white letters, as in photos.
  let sign: Mesh | null = null;
  (square.blocks ?? []).forEach((stored) => {
    const ring = toV2(stored);
    if (ringArea(ring) < 0) ring.reverse();
    const yTop = top - RISE * 0.5;
    walls.prism(ring, terrain.minHeightUnder(stored) - 1, yTop - COPING);
    const lip = offsetRing(ring, 0.15);
    deck.prism(lip, yTop - COPING, yTop);
    deck.cap(lip, yTop);
    const cz = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    if (sign || cz < pz) return;
    // The face looking most directly away from the pole.
    let best = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, bz - az);
      const n: V2 = [(bz - az) / len, -(bx - ax) / len];
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const score = (n[0] * (mx - px) + n[1] * (mz - pz)) / Math.hypot(mx - px, mz - pz) + len * 0.01;
      if (len < 8 || score <= best) continue;
      best = score;
      const ground = terrain.heightAt(mx, mz);
      sign = nameSign(Math.min(len * 0.8, 26));
      sign.position.set(mx + n[0] * 0.08, Math.max(ground + 1.5, (ground + yTop) / 2 + 0.6), mz + n[1] * 0.08);
      sign.rotation.y = Math.atan2(n[0], n[1]);
    }
  });
  if (sign) group.add(sign);
  const spots = lampSpots(platform);
  const deckMesh = new Mesh(deck.build(), pavingMaterial(platform, spots, [px, pz]));
  deckMesh.receiveShadow = true;
  deckMesh.castShadow = true;
  deckMesh.name = 'flag-square-deck';
  const wallMesh = new Mesh(walls.build(), stoneMaterial('rubble', { roughness: 0.92 }));
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = true;
  wallMesh.name = 'flag-square-walls';
  group.add(deckMesh, wallMesh, squareLamps(spots, top));

  // The pole's base: a white octagonal pad with a low rim, and on it a shallow eight-sided
  // pyramid rising to the pole's foot, as in aerial photos of the square.
  const marble = stoneMaterial('marble', { roughness: 0.45 });
  const base = new MeshBuilder();
  base.ground = top;
  const facets = { faceted: true, phase: Math.PI / 8 };
  const inset = BASE_RADIUS - 1.6;
  const foot = POLE_BASE_RADIUS + 1.3;
  base.lathe(px, pz, [{ r: BASE_RADIUS, y: top - 0.5 }, { r: BASE_RADIUS, y: top + BASE_RIM }], 8, facets);
  base.lathe(px, pz, [{ r: BASE_RADIUS, y: top + BASE_RIM }, { r: inset, y: top + BASE_RIM }], 8, facets);
  base.lathe(px, pz, [{ r: inset, y: top + BASE_RIM }, { r: foot, y: top + PEDESTAL }], 8, facets);
  base.lathe(px, pz, [{ r: foot, y: top + PEDESTAL }, { r: POLE_BASE_RADIUS, y: top + PEDESTAL }], 8, facets);
  const baseMesh = new Mesh(base.build(), marble);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  baseMesh.name = 'flagpole-base';
  group.add(baseMesh);
  // The gilded state emblem lies on the facet facing the main stairs.
  const toStairs = Math.atan2(STAIRS_TOP[1] - pz, STAIRS_TOP[0] - px);
  // The base's corners are at odd multiples of 22.5 degrees, so its facets face multiples of 45.
  const facet = Math.round(toStairs / (Math.PI / 4)) * (Math.PI / 4);
  group.add(baseEmblem(px, pz, facet, { r0: inset, y0: top + BASE_RIM, r1: foot, y1: top + PEDESTAL }));
  const outline: V2[] = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
    outline.push([px + BASE_RADIUS * Math.cos(a), pz + BASE_RADIUS * Math.sin(a)]);
  }

  // The pole: ten sections tapering from 5.7 m to 2.06 m, painted white, with faint seams at
  // the joints, under the wider housing for the halyard's sheaves, a railing and a lightning rod.
  const paint = new MeshStandardMaterial({ color: 0xecedea, metalness: 0.15, roughness: 0.36 });
  addFloodlight(paint, 0.5, 40);
  const pole = new MeshBuilder();
  pole.ground = top + PEDESTAL;
  const headY = top + POLE_TOP - HEAD_HEIGHT + 0.4; // the housing's underside
  const shaft = headY - (top + PEDESTAL);
  pole.lathe(px, pz, poleProfile(top + PEDESTAL, shaft), 28);
  pole.lathe(px, pz, [{ r: POLE_TOP_RADIUS, y: headY }, { r: HEAD_RADIUS - 0.08, y: headY }], 28);
  pole.lathe(px, pz, [{ r: HEAD_RADIUS - 0.08, y: headY }, { r: HEAD_RADIUS, y: headY + 0.1 }], 28);
  pole.lathe(px, pz, [{ r: HEAD_RADIUS, y: headY + 0.1 }, { r: HEAD_RADIUS, y: headY + HEAD_HEIGHT }], 28);
  pole.lathe(px, pz, [{ r: HEAD_RADIUS, y: headY + HEAD_HEIGHT }, { r: 0.12, y: headY + HEAD_HEIGHT }], 28);
  const roof = headY + HEAD_HEIGHT;
  // A low railing around the housing's roof, on eight posts.
  pole.lathe(px, pz, [{ r: HEAD_RADIUS - 0.12, y: roof + 0.5 }, { r: HEAD_RADIUS - 0.05, y: roof + 0.5 }, { r: HEAD_RADIUS - 0.05, y: roof + 0.56 }, { r: HEAD_RADIUS - 0.12, y: roof + 0.56 }], 28);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pole.lathe(px + (HEAD_RADIUS - 0.09) * Math.cos(a), pz + (HEAD_RADIUS - 0.09) * Math.sin(a), [{ r: 0.03, y: roof }, { r: 0.03, y: roof + 0.53 }], 6);
  }
  // The lightning rod on a short stub.
  pole.lathe(px, pz, [{ r: 0.12, y: roof }, { r: 0.12, y: roof + 0.35 }, { r: 0.05, y: roof + 0.45 }, { r: 0.035, y: roof + 2.6 }, { r: 0, y: roof + 2.75 }], 10);
  const poleMesh = new Mesh(pole.build(), paint);
  poleMesh.castShadow = true;
  poleMesh.receiveShadow = true; // the flag's shadow runs down it when the sun is behind the flag
  poleMesh.name = 'flagpole';
  group.add(poleMesh);

  // The light masts, facing the pole; their floodlights light the flag at night.
  const masts = MASTS.map(([bearing, distance]) => {
    const b = (bearing * Math.PI) / 180;
    let d = distance;
    // Keep them on the square, a few meters in from its edge.
    while (d > 10 && !insideRing(offsetRing(platform, -6), px + d * Math.sin(b), pz - d * Math.cos(b))) d -= 2;
    return { x: px + d * Math.sin(b), z: pz - d * Math.cos(b), facing: b + Math.PI };
  });
  group.add(lightMasts(masts, top));

  // The flag hangs from just below the housing on the downwind side.
  const flagTop = headY - 0.6;
  const shaftRadius = (y: number) => POLE_BASE_RADIUS + (POLE_TOP_RADIUS - POLE_BASE_RADIUS) * ((y - top - PEDESTAL) / shaft);
  const floods = masts.map((m) => new Vector3(m.x, top + MAST_HEIGHT * 0.6, m.z));
  group.add(createFlag(new Vector3(px, flagTop, pz), WIND_HEADING, shaftRadius(flagTop), (POLE_BASE_RADIUS - POLE_TOP_RADIUS) / shaft, floods));

  return { group, footprints: [footprintFromRing(outline)] };
}

/**
 * The state emblem in gilded relief on a facet of the pole's base, after
 * photos: an oval medallion with the eight-pointed star raised on it and a
 * wreath of oak leaves and wheat ears around its lower half. `angle` is the
 * facet's direction from the pole (radians from +x toward +z); the facet
 * slopes from (r0, y0) up to (r1, y1).
 */
function baseEmblem(px: number, pz: number, angle: number, slope: { r0: number; y0: number; r1: number; y1: number }): Mesh {
  const parts: BufferGeometry[] = [];
  const W = 8.4; // the medallion's width
  const Hm = 6.6; // and height, along the slope
  const extrude = (shape: Shape, depth: number, z: number) => {
    const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.04, bevelSegments: 1, curveSegments: 32 });
    g.translate(0, 0, z);
    parts.push(g);
  };
  const oval = (rx: number, ry: number) => {
    const s = new Shape();
    s.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
    return s;
  };
  extrude(oval(W / 2, Hm / 2), 0.12, 0);
  // A raised rim, and the star inside it.
  const rim = oval(W / 2, Hm / 2);
  rim.holes.push(new Path().absellipse(0, 0, W / 2 - 0.35, Hm / 2 - 0.35, 0, Math.PI * 2, true, 0));
  extrude(rim, 0.1, 0.12);
  const star = new Shape();
  for (let k = 0; k < 16; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / 8;
    const r = k % 2 ? 1.05 : 2.45;
    if (k === 0) star.moveTo(r * Math.cos(a), r * Math.sin(a) * 0.86);
    else star.lineTo(r * Math.cos(a), r * Math.sin(a) * 0.86);
  }
  star.closePath();
  extrude(star, 0.22, 0.12);
  // The flame at the star's heart: a small raised disc.
  extrude(oval(0.55, 0.62), 0.14, 0.34);
  // The wreath: leaves along the lower half of the rim, overlapping like scales.
  for (let k = 0; k <= 22; k++) {
    const t = Math.PI * (1.08 + (k / 22) * 0.84);
    for (const off of [0.15, 0.62]) {
      const leaf = new SphereGeometry(0.42, 8, 6);
      leaf.scale(1.35, 0.62, 0.32);
      leaf.rotateZ(t + Math.PI / 2 + (off > 0.3 ? 0.35 : -0.25));
      leaf.translate((W / 2 + off) * Math.cos(t), (Hm / 2 + off) * Math.sin(t), 0.12);
      parts.push(leaf);
    }
  }
  const g = mergeStrip(parts);
  // Lay it on the facet: x across the facet, y up the slope, z out of it. Along the facet's
  // middle the distances from the pole are the corners' radii times cos(22.5 degrees).
  const apothem = Math.cos(Math.PI / 8);
  const run = (slope.r0 - slope.r1) * apothem;
  const rise = slope.y1 - slope.y0;
  const tilt = Math.atan2(rise, run);
  const mid = slope.r1 * apothem + run * 0.48;
  const out = new Vector3(Math.cos(angle), 0, Math.sin(angle));
  const across = new Vector3(-Math.sin(angle), 0, Math.cos(angle));
  const upSlope = out.clone().multiplyScalar(-Math.cos(tilt)).add(new Vector3(0, Math.sin(tilt), 0));
  const normal = new Vector3().crossVectors(across, upSlope);
  if (normal.y < 0) across.negate(), normal.negate();
  const m = new Matrix4().makeBasis(across, upSlope, normal);
  m.setPosition(px + out.x * mid, slope.y0 + rise * 0.52 + 0.02, pz + out.z * mid);
  g.applyMatrix4(m);
  const material = new MeshStandardMaterial({ color: 0xdcae4c, metalness: 1, roughness: 0.36 });
  // At night the floodlit base lights it too, where bare metal would go black.
  patchMaterial(material, 'flagpole-emblem-night', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.1 * cityLights;');
  });
  const mesh = new Mesh(g, material);
  mesh.name = 'flagpole-base-emblem';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * The main stairs: three flights (after the OSM steps and landings) from the
 * pole's base down to the park, in a channel cut through the deck and the
 * three tiers of wall. Each tier's cut is a terrace narrower than the one
 * above, so the channel's sides step back like the fortress's outer face.
 * The ground under the channel is lowered to the stairs, so people walk them.
 */
class StairCut {
  /** Unit vector down the stairs, and across them. */
  private readonly along: V2;
  private readonly across: V2;
  /** Distances from the top: the flights' starts and ends, and the foot beyond the lowest tier. */
  private readonly flights: [number, number][];
  private readonly foot: number;
  private readonly top: number;
  private readonly bottom: number;

  constructor(
    platform: V2[],
    top: number,
    private readonly terrain: Terrain,
  ) {
    const dx = STAIRS_FOOT[0] - STAIRS_TOP[0];
    const dz = STAIRS_FOOT[1] - STAIRS_TOP[1];
    const len = Math.hypot(dx, dz);
    this.along = [dx / len, dz / len];
    this.across = [-dz / len, dx / len];
    // Where the stairs leave the platform's outline, then out past the lowest tier's face.
    let edge = len;
    for (let d = 0; d < len + 30; d += 0.5) {
      if (!insideRing(platform, ...this.point(d, 0))) {
        edge = d;
        break;
      }
    }
    this.foot = edge + (TIERS - 1) * TERRACE + 0.6;
    this.flights = STAIR_FLIGHTS.map(([a, b], i) => [a, i === STAIR_FLIGHTS.length - 1 ? this.foot : b]);
    this.top = top;
    this.bottom = terrain.heightAt(...this.point(this.foot + 3, 0)) + 0.05;
    this.lowerGround();
  }

  private point(d: number, t: number): V2 {
    return [STAIRS_TOP[0] + this.along[0] * d + this.across[0] * t, STAIRS_TOP[1] + this.along[1] * d + this.across[1] * t];
  }

  /** Half the width of the cut through tier k (0 at the deck), and how far from the top it starts. */
  private half(k: number): number {
    return STAIRS_WIDTH / 2 - k * TERRACE;
  }

  private start(k: number): number {
    return k * 3;
  }

  /** The height of the stairs' treads at distance d from the top. */
  height(d: number): number {
    const total = this.flights.reduce((a, [s, e]) => a + (e - s), 0);
    let run = 0;
    for (const [s, e] of this.flights) run += Math.min(Math.max(d - s, 0), e - s);
    return this.top - (this.top - this.bottom) * (run / total);
  }

  /** Half the width of the channel at a height: the cut of the tier whose wall reaches it. */
  private halfAt(y: number): number {
    for (let k = 0; k < TIERS - 1; k++) if (y > this.top - (k + 1) * RISE - 1e-3) return this.half(k);
    return this.half(TIERS - 1);
  }

  /**
   * The ring with the cut for tier k taken out of it (a channel |t| < half, d > start that
   * runs out past the ring's edge). `inset` moves the cut's sides and end into the channel
   * (for the copings, which overhang it).
   */
  cut(ring: V2[], k: number, inset = 0): V2[] {
    const half = this.half(k) - inset;
    const from = this.start(k) + inset;
    const local = ([x, z]: V2): V2 => {
      const dx = x - STAIRS_TOP[0];
      const dz = z - STAIRS_TOP[1];
      return [dx * this.along[0] + dz * this.along[1], dx * this.across[0] + dz * this.across[1]];
    };
    const inside = ([d, t]: V2) => d > from && Math.abs(t) < half;
    // A position along the cut's U-shaped boundary: down the +t side, across the end, up the -t side.
    const along = ([d, t]: V2) => (Math.abs(t - half) < 1e-6 ? -d : Math.abs(t + half) < 1e-6 ? -from + 2 * half + (d - from) : -from + (half - t));
    const corners: [number, V2][] = [
      [-from, [from, half]],
      [-from + 2 * half, [from, -half]],
    ];
    // Start at a corner outside the cut, so every crossing into it is followed by one out.
    const first = ring.findIndex((r) => !inside(local(r)));
    if (first < 0) return ring;
    const loop = ring.slice(first).concat(ring.slice(0, first));
    const out: V2[] = [];
    let entry: V2 | null = null;
    for (let i = 0; i < loop.length; i++) {
      const p = local(loop[i]);
      const q = local(loop[(i + 1) % loop.length]);
      let isIn = inside(p);
      if (!isIn) out.push(loop[i]);
      // Where the edge crosses the cut's sides and end, in order along it.
      const hits: number[] = [];
      for (const side of [half, -half]) {
        const s = (side - p[1]) / (q[1] - p[1]);
        if (s > 0 && s < 1 && p[0] + (q[0] - p[0]) * s > from) hits.push(s);
      }
      {
        const s = (from - p[0]) / (q[0] - p[0]);
        if (s > 0 && s < 1 && Math.abs(p[1] + (q[1] - p[1]) * s) < half) hits.push(s);
      }
      hits.sort((a, b) => a - b);
      for (const s of hits) {
        const h: V2 = [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s];
        // Snap onto the boundary line it crossed, for along().
        if (Math.abs(Math.abs(h[1]) - half) < 1e-4) h[1] = Math.sign(h[1]) * half;
        else h[0] = from;
        if (!isIn) {
          entry = h;
        } else if (entry) {
          const a = along(entry);
          const b = along(h);
          out.push(this.point(entry[0], entry[1]));
          for (const [c, corner] of a < b ? corners : [...corners].reverse()) {
            if ((c - a) * (c - b) < 0) out.push(this.point(corner[0], corner[1]));
          }
          out.push(this.point(h[0], h[1]));
          entry = null;
        }
        isIn = !isIn;
      }
    }
    return out;
  }

  /** The steps and landings: solid blocks of the deck's granite, each as wide as the channel at its height. */
  build(mesh: MeshBuilder): void {
    const angle = Math.atan2(this.along[1], this.along[0]);
    const base = this.bottom - 1.5;
    const block = (d0: number, d1: number, y: number) => {
      const [x, z] = this.point((d0 + d1) / 2, 0);
      mesh.box(x, z, base, y, d1 - d0, this.halfAt(y) * 2, angle);
    };
    let d = 0;
    for (const [s, e] of this.flights) {
      if (s > d) block(d, s, this.height(s)); // the landing before this flight
      const rise = this.height(s) - this.height(e);
      const steps = Math.max(1, Math.round(rise / STAIR_RISER));
      for (let k = 0; k < steps; k++) {
        const d0 = s + ((e - s) * k) / steps;
        const d1 = s + ((e - s) * (k + 1)) / steps;
        block(d0, d1, this.height(s) - (rise / steps) * (k + 1));
      }
      d = e;
    }
  }

  /** Lowers the ground under the channel to just below the stairs (it was raised to the deck). */
  private lowerGround(): void {
    const t = this.terrain;
    const margin = 4;
    const half = this.half(0) + margin;
    for (let j = 0; j < t.nz; j++) {
      for (let i = 0; i < t.nx; i++) {
        const [d, a] = [
          (t.xs[i] - STAIRS_TOP[0]) * this.along[0] + (t.zs[j] - STAIRS_TOP[1]) * this.along[1],
          (t.xs[i] - STAIRS_TOP[0]) * this.across[0] + (t.zs[j] - STAIRS_TOP[1]) * this.across[1],
        ];
        if (Math.abs(a) > half || d < -margin || d > this.foot) continue;
        const k = j * t.nx + i;
        t.heights[k] = Math.min(t.heights[k], this.height(Math.max(d, 0)) - 0.35);
      }
    }
  }
}

/** Whether (x, z) is inside a ring. */
function insideRing(ring: V2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** A round strut (open cylinder) from a to b. */
function strut(list: BufferGeometry[], a: Vector3, b: Vector3, r: number, sides = 6): void {
  const len = a.distanceTo(b);
  if (len < 1e-4) return;
  const g = new CylinderGeometry(r, r, len, sides, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).divideScalar(len)));
  g.translate(a.x, a.y, a.z);
  list.push(g);
}

/** Merges geometries after dropping their uvs and indices. */
function mergeStrip(list: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)).map((x) => (x.deleteAttribute('uv'), x)));
  if (!g) throw new Error('Could not merge the flag square parts');
  return g;
}

/**
 * The light masts on the upper square, after photos of the rebuilt square: a white
 * three-legged lattice spire whose legs curve in to a solid pointed tip, with
 * bracing zigzagging up each face and seven platforms carrying pairs of
 * floodlights on the side facing the pole, which glow after dark.
 */
function lightMasts(spots: { x: number; z: number; facing: number }[], y: number): Group {
  const H = MAST_HEIGHT;
  const R0 = 2.4; // from the axis to each leg at the foot
  const TIP = H - 3.4; // where the legs meet the solid tip
  const radius = (h: number) => R0 * Math.pow(Math.max(1 - Math.pow(h / H, 2.2), 0), 0.72);
  // Leg directions in plan: two at the front (+z, toward the pole) and one at the back.
  const legs: V2[] = [
    [-Math.sin(Math.PI / 3), 0.5],
    [0, -1],
    [Math.sin(Math.PI / 3), 0.5],
  ];
  const at = (leg: number, h: number) => new Vector3(legs[leg][0] * radius(h), h, legs[leg][1] * radius(h));
  const frame: BufferGeometry[] = [];
  const lamps: BufferGeometry[] = [];
  const lenses: BufferGeometry[] = [];
  for (let l = 0; l < 3; l++) {
    const steps = 14;
    for (let k = 0; k < steps; k++) strut(frame, at(l, (k / steps) * TIP), at(l, ((k + 1) / steps) * TIP), 0.1);
  }
  const levels = 7;
  const level = (k: number) => 1.6 + (k * (TIP - 2.6)) / (levels - 1);
  for (let k = 0; k < levels; k++) {
    const h = level(k);
    for (let l = 0; l < 3; l++) strut(frame, at(l, h), at((l + 1) % 3, h), 0.055);
    // Bracing up each face to the next level (or the tip), alternating direction.
    const h1 = k + 1 < levels ? level(k + 1) : TIP;
    for (let l = 0; l < 3; l++) {
      const [a, b] = (k + l) % 2 ? [l, (l + 1) % 3] : [(l + 1) % 3, l];
      strut(frame, at(a, h), at(b, h1), 0.04);
    }
    // A pair of floodlights on the front face, tilted up toward the flag.
    const w = radius(h) * Math.sin(Math.PI / 3);
    for (const s of [-0.45, 0.45]) {
      const box = new BoxGeometry(Math.min(0.62, w * 0.7), 0.42, 0.5);
      box.rotateX(-0.95);
      box.translate(s * w, h + 0.32, radius(h) * 0.5 + 0.05);
      lamps.push(box);
      const lens = new PlaneGeometry(Math.min(0.56, w * 0.64), 0.36);
      lens.translate(0, 0, 0.255);
      lens.rotateX(-0.95);
      lens.translate(s * w, h + 0.32, radius(h) * 0.5 + 0.05);
      lenses.push(lens);
    }
  }
  // The solid tip: a three-sided point.
  const tip = new CylinderGeometry(0, radius(TIP) + 0.06, H - TIP, 3, 1);
  tip.rotateY(Math.PI / 2);
  tip.translate(0, TIP + (H - TIP) / 2, 0);
  frame.push(tip);
  // A short plinth at the foot of each leg.
  for (let l = 0; l < 3; l++) frame.push(new BoxGeometry(0.5, 0.4, 0.5).translate(legs[l][0] * R0, 0.2, legs[l][1] * R0));

  const white = new MeshStandardMaterial({ color: 0xe9eae6, metalness: 0.25, roughness: 0.42 });
  const housing = new MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.5, roughness: 0.45 });
  const glow = new MeshStandardMaterial({ color: 0x4a4e55, metalness: 0.2, roughness: 0.3 });
  patchMaterial(glow, 'mast-floodlights', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 0.92, 0.96, 1.0 ) * 4.0 * cityLights;');
  });
  const group = new Group();
  group.name = 'flag-square-masts';
  const parts: [BufferGeometry, MeshStandardMaterial, boolean][] = [
    [mergeStrip(frame), white, true],
    [mergeStrip(lamps), housing, true],
    [mergeStrip(lenses), glow, false],
  ];
  const m = new Matrix4();
  for (const [geometry, material, shadow] of parts) {
    const mesh = new InstancedMesh(geometry, material, spots.length);
    spots.forEach((p, i) => {
      // Local +z (the front) toward the pole.
      m.makeRotationY(Math.atan2(Math.sin(p.facing), -Math.cos(p.facing))).setPosition(p.x, y, p.z);
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    group.add(mesh);
  }
  return group;
}

/** "DÖVLƏT BAYRAĞI MEYDANI" (State Flag Square) in white capitals on two lines, `width` meters across. */
function nameSign(width: number): Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 250px Georgia, "Times New Roman", serif';
  ctx.fillText('DÖVLƏT BAYRAĞI', 1024, 175, 2000);
  ctx.fillText('MEYDANI', 1024, 470, 2000);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new MeshStandardMaterial({ map: texture, alphaTest: 0.5, roughness: 0.4, metalness: 0.2, color: 0xe8e8e4 });
  const mesh = new Mesh(new PlaneGeometry(width, (width * 640) / 2048), material);
  mesh.name = 'flag-square-name';
  return mesh;
}

/**
 * A ring moved outward by d meters (inward if negative), mitered at the
 * corners. The ring is counterclockwise in x/z, so edge normals (dz, -dx) point out.
 */
function offsetRing(ring: V2[], d: number): V2[] {
  const n = ring.length;
  return ring.map(([x, z], i) => {
    const [ax, az] = ring[(i + n - 1) % n];
    const [bx, bz] = ring[(i + 1) % n];
    const l0 = Math.hypot(x - ax, z - az) || 1;
    const l1 = Math.hypot(bx - x, bz - z) || 1;
    const n0: V2 = [(z - az) / l0, -(x - ax) / l0];
    const n1: V2 = [(bz - z) / l1, -(bx - x) / l1];
    let mx = n0[0] + n1[0];
    let mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    const k = d / Math.max(mx * n1[0] + mz * n1[1], 0.4);
    return [x + mx * k, z + mz * k];
  });
}

interface LampSpot {
  x: number;
  z: number;
  angle: number;
}

/** Where the square's lamps stand: every LAMP_SPACING meters along a line a few meters in from its edge. */
function lampSpots(platform: V2[]): LampSpot[] {
  const spots: LampSpot[] = [];
  const edge = offsetRing(platform, -LAMP_INSET);
  let carry = LAMP_SPACING / 2;
  for (let i = 0; i < edge.length; i++) {
    const [ax, az] = edge[i];
    const [bx, bz] = edge[(i + 1) % edge.length];
    const len = Math.hypot(bx - ax, bz - az);
    while (carry < len) {
      const t = carry / len;
      spots.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, angle: -Math.atan2(bz - az, bx - ax) });
      carry += LAMP_SPACING;
    }
    carry -= len;
  }
  return spots;
}

/**
 * The square's paving: pale grey granite slabs crossed by a grid of darker
 * bands, as seen from above in photos. After dark, the pools of light under
 * the square's lamps, baked once into a small map over the square (a texel
 * per meter), light it.
 */
function pavingMaterial(platform: V2[], lamps: LampSpot[], pole: V2): MeshStandardMaterial {
  const material = stoneMaterial('paving', { roughness: 0.6 });
  const TEXEL = 1;
  const MARGIN = 24;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const [x, z] of platform) {
    x0 = Math.min(x0, x - MARGIN);
    z0 = Math.min(z0, z - MARGIN);
    x1 = Math.max(x1, x + MARGIN);
    z1 = Math.max(z1, z + MARGIN);
  }
  const w = Math.ceil((x1 - x0) / TEXEL);
  const h = Math.ceil((z1 - z0) / TEXEL);
  const field = new Float32Array(w * h);
  const HEIGHT = 7.9; // the lamp heads
  const REACH = 17;
  for (const l of lamps) {
    const r = Math.ceil(REACH / TEXEL);
    const gi = Math.floor((l.x - x0) / TEXEL);
    const gj = Math.floor((l.z - z0) / TEXEL);
    for (let j = Math.max(gj - r, 0); j <= Math.min(gj + r, h - 1); j++) {
      for (let i = Math.max(gi - r, 0); i <= Math.min(gi + r, w - 1); i++) {
        const d2 = (x0 + (i + 0.5) * TEXEL - l.x) ** 2 + (z0 + (j + 0.5) * TEXEL - l.z) ** 2;
        const t = Math.sqrt(d2) / REACH;
        if (t >= 1) continue;
        // A point source over flat ground (cosine over distance squared), fading out at the reach.
        field[j * w + i] += ((HEIGHT * HEIGHT) / (HEIGHT * HEIGHT + d2)) ** 1.5 * (t < 0.6 ? 1 : 1 - ((t - 0.6) / 0.4) ** 2);
      }
    }
  }
  const data = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) data[k] = Math.round(255 * Math.min(field[k] / 1.3, 1));
  const light = new DataTexture(data, w, h, RedFormat, UnsignedByteType);
  light.magFilter = LinearFilter;
  light.minFilter = LinearMipmapLinearFilter;
  light.generateMipmaps = true;
  light.unpackAlignment = 1;
  light.needsUpdate = true;
  // The bands run along and across the main stairs' axis, which is the square's own.
  const axis = Math.atan2(STAIRS_TOP[1] - STAIRS_FOOT[1], STAIRS_TOP[0] - STAIRS_FOOT[0]);
  patchMaterial(material, 'flag-square-paving', (shader) => {
    shader.uniforms.squareLight = { value: light };
    shader.uniforms.squareRect = { value: new Vector4(x0, z0, 1 / (w * TEXEL), 1 / (h * TEXEL)) };
    // Under its own name: the stone's floodlight patch declares cityLights too.
    shader.uniforms.squareCityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSquareWorld;\nvarying float vSquareUp;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSquareWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvSquareUp = normal.y;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D squareLight;\nuniform vec4 squareRect;\nuniform float squareCityLights;\nvarying vec3 vSquareWorld;\nvarying float vSquareUp;',
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	if ( vSquareUp > 0.5 ) {
		// Bands of darker granite every 7.2 m, 0.3 m wide.
		vec2 q = vSquareWorld.xz - vec2( ${pole[0].toFixed(2)}, ${pole[1].toFixed(2)} );
		vec2 g = vec2( dot( q, vec2( ${Math.cos(axis).toFixed(5)}, ${Math.sin(axis).toFixed(5)} ) ), dot( q, vec2( ${(-Math.sin(axis)).toFixed(5)}, ${Math.cos(axis).toFixed(5)} ) ) ) / 7.2;
		vec2 d = abs( fract( g + 0.5 ) - 0.5 ) * 7.2;
		vec2 aa = fwidth( g ) * 7.2 + 1e-4;
		float band = max( smoothstep( 0.15 + aa.x, 0.15 - aa.x, d.x ), smoothstep( 0.15 + aa.y, 0.15 - aa.y, d.y ) );
		// Fading out with distance, before the lines get finer than a pixel and shimmer.
		diffuseColor.rgb *= 1.0 - 0.2 * band * ( 1.0 - smoothstep( 0.04, 0.15, max( aa.x, aa.y ) ) );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( squareCityLights > 0.0 ) {
		float pool = texture( squareLight, ( vSquareWorld.xz - squareRect.xy ) * squareRect.zw ).r;
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.86, 0.68 ) * pool * ( vSquareUp > 0.5 ? 0.12 : 0.06 ) * ( squareCityLights / 0.7 );
	}`,
      );
  });
  return material;
}

/**
 * The square's lamps: a dark post that opens into a heart-shaped loop, with an
 * arm on each side carrying a flat lamp head, as on the State Flag Square.
 * Lined up a few meters in from the upper square's edge.
 */
function squareLamps(spots: LampSpot[], y: number): Group {
  const metal: BufferGeometry[] = [];
  const tube = (pts: [number, number][], r: number) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = new Vector3(pts[i][0], pts[i][1], 0);
      const b = new Vector3(pts[i + 1][0], pts[i + 1][1], 0);
      const len = a.distanceTo(b);
      const g = new CylinderGeometry(r, r, len + r, 6, 1, true);
      g.translate(0, len / 2, 0);
      g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
      g.translate(a.x, a.y, a.z);
      metal.push(g);
    }
  };
  tube([[0, 0], [0, 6.4]], 0.1);
  metal.push(new CylinderGeometry(0.2, 0.24, 0.8, 8).translate(0, 0.4, 0));
  for (const s of [-1, 1]) {
    // One lobe of the heart: out from the post's top and back in to meet above it.
    const lobe: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const a = -Math.PI / 2 + t * Math.PI * 1.25;
      lobe.push([s * (0.32 + 0.32 * Math.cos(a)) * (1 - 0.35 * (1 - t)), 7.1 + 0.62 * Math.sin(a) + 0.08 * t]);
    }
    lobe[0] = [0, 6.4];
    tube(lobe, 0.045);
    // The arm reaching out from the top of the lobe, rising slightly.
    tube([[s * 0.3, 7.7], [s * 0.9, 7.85], [s * 1.55, 7.95]], 0.045);
  }
  const heads: BufferGeometry[] = [-1, 1].map((s) => new BoxGeometry(0.85, 0.12, 0.3).translate(s * 1.7, 7.95, 0));
  const strip = (list: BufferGeometry[]) => {
    const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)).map((x) => (x.deleteAttribute('uv'), x)));
    if (!g) throw new Error('Could not build the square lamps');
    return g;
  };

  const posts = new InstancedMesh(strip(metal), new MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.6, roughness: 0.45 }), spots.length);
  const glow = new MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.4, roughness: 0.4 });
  patchMaterial(glow, 'square-lamp-heads', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        // The heads glow after dark.
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.86, 0.66 ) * 6.0 * cityLights;',
      );
  });
  const lights = new InstancedMesh(strip(heads), glow, spots.length);
  const m = new Matrix4();
  spots.forEach((p, i) => {
    m.makeRotationY(p.angle).setPosition(p.x, y, p.z);
    posts.setMatrixAt(i, m);
    lights.setMatrixAt(i, m);
  });
  posts.castShadow = true;
  posts.receiveShadow = true;
  const group = new Group();
  group.name = 'flag-square-lamps';
  group.add(posts, lights);
  return group;
}

function poleProfile(y0: number, len: number): ProfilePoint[] {
  const radius = (y: number) => POLE_BASE_RADIUS + (POLE_TOP_RADIUS - POLE_BASE_RADIUS) * (y / len);
  const p: ProfilePoint[] = [
    { r: POLE_BASE_RADIUS + 0.9, y: y0 },
    { r: POLE_BASE_RADIUS + 0.9, y: y0 + 1.2 },
    { r: POLE_BASE_RADIUS + 0.35, y: y0 + 1.6 },
    { r: radius(2.2), y: y0 + 2.2 },
  ];
  // The joints between sections: a faint seam, as in close photos (no flanges show).
  for (let k = 1; k < POLE_SECTIONS; k++) {
    const y = (k / POLE_SECTIONS) * len;
    const r = radius(y);
    p.push({ r, y: y0 + y - 0.12 }, { r: r + 0.025, y: y0 + y - 0.06 }, { r: r + 0.025, y: y0 + y + 0.06 }, { r, y: y0 + y + 0.12 });
  }
  p.push({ r: POLE_TOP_RADIUS, y: y0 + len });
  return p;
}
