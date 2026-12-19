import {
  Color,
  Euler,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Material,
} from 'three';
import { BUS_ROAD_CLASSES, type BusStopsData } from '../data/busStopsData';
import { laneCount, type CityData } from '../data/cityData';
import { BUS_AXLES, BUS_FRONT_DOOR, BUS_LENGTH, BUS_WIDTH, createTrafficBusGeometry } from '../player/models/bus';
import { createTrafficCarGeometry, type BodyStyle } from '../player/models/car';
import { InstanceRing } from '../render/instanceRing';
import { addLampLight } from '../render/lampLight';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import { buildNetwork, laneDirection, sampleLane, type Lane } from './network';
import type { Terrain } from './terrain';

/** Cruising speed (m/s) and how many cars a class gets per meter, relative to the others. */
const CLASSES: Record<string, { speed: number; weight: number }> = {
  trunk: { speed: 17, weight: 4 },
  trunk_link: { speed: 11, weight: 1.5 },
  primary: { speed: 14, weight: 3 },
  primary_link: { speed: 10, weight: 1.5 },
  secondary: { speed: 12, weight: 2 },
  secondary_link: { speed: 9, weight: 1 },
  tertiary: { speed: 10, weight: 1.5 },
  tertiary_link: { speed: 8, weight: 1 },
  residential: { speed: 7.5, weight: 0.5 },
  unclassified: { speed: 7, weight: 0.5 },
  living_street: { speed: 4, weight: 0.15 },
};

const COUNT = QUALITY.cars;
const LIVE = 1300; // meters from the camera beyond which a car is moved somewhere closer
const SPAWN_MIN = 250; // respawned cars appear on stretches this far away or more...
const SPAWN_MAX = 1100; // ...and no further than this
const NEAR = 115; // closer than this a car uses the detailed mesh...
const MIDDLE = 300; // ...closer than this the simpler one, and beyond it a few blocks
const CAR_LENGTH = 4.6;
const JUNCTION_ZONE = 14; // meters before a junction where a car asks to cross it
const MERGE_COS = Math.cos((35 * Math.PI) / 180); // lanes meeting closer to parallel than this merge or fork
const MERGE_ZONE = 35; // meters either side of a merge or fork where cars on the other lane count as ahead
const GIVE_UP = 7; // seconds a car waits at a junction before going anyway

/** A stop line at traffic lights: meters along the lane, and which light (crossroads.ts) it obeys. */
export interface SignalStop {
  at: number;
  group: number;
}
const DWELL = [10, 20]; // seconds a bus waits at a stop, at least and at most
const SKIP_STOP = 0.15; // share of stops a bus passes by (nobody waiting, nobody getting off)
const PULL_IN = 30; // meters before a stop where a bus starts drifting over to the curb...
const PULL_OUT = 20; // ...and after it where it is back in its lane
const CURB_GAP = 0.3; // meters between a stopped bus's side and the curb
const PASS_BEHIND = 35; // meters behind a bus at a stop where a car moves over to pass it

// Intelligent driver model.
const ACCEL = 1.8;
const BRAKE = 2.6;
const MIN_GAP = 2.2;
const HEADWAY = 1.3;

/** Baku's car colors: lots of white, black and silver, some dark blue, red and beige. */
const PALETTE: [string, number][] = [
  ['#e9eaeb', 26],
  ['#101113', 16],
  ['#9ea3a8', 14],
  ['#5d6166', 10],
  ['#1d2a44', 7],
  ['#7d1317', 5],
  ['#c9b99a', 5],
  ['#2b3a2c', 2],
];
/**
 * Body styles and their shares: sedans, many big SUVs, compact hatchbacks, the aubergine London-style
 * cabs, and BakuBus buses on the main roads.
 */
const STYLES: { style: BodyStyle | 'bus'; share: number }[] = [
  { style: 'sedan', share: 0.47 },
  { style: 'suv', share: 0.27 },
  { style: 'hatch', share: 0.16 },
  { style: 'cab', share: 0.07 },
  { style: 'bus', share: 0.03 },
];
const CAB_COLOR = new Color('#3f2244');
/** BakuBus red, and the green of the newer electric buses. */
const BUS_COLORS = [new Color('#a3121c'), new Color('#23853a')];
/** Road classes a bus keeps to. */
const BUS_ROADS = new Set(BUS_ROAD_CLASSES);

interface Car {
  id: number; // index into the cars
  lane: number;
  sub: number;
  s: number;
  seg: number;
  v: number;
  factor: number;
  next: number;
  claimed: number;
  claimLane: number;
  wait: number;
  style: number; // index into STYLES
  bus: boolean;
  len: number; // meters, bumper to bumper
  // A bus at its stops: the stop it is pulling in for (its lane, where its middle halts, its index),
  // the last one it served or passed by, seconds it still waits, how far it has drifted over to the
  // curb (0-1) and how far that is (meters right of its lane).
  stopLane: number;
  stopS: number;
  stopAt: number;
  stopId: number;
  served: number;
  dwell: number;
  dwellAll: number;
  pull: number;
  curbShift: number;
  // Moving over to the next lane along a stretch: the sideways offset still to make up (meters,
  // right of the new lane) and the lane being left (-1 once clear of it).
  lat: number;
  fromSub: number;
  // Near the end of its stretch: the lane it will take in the next one, and the point just past
  // the junction it is headed for (NaN when not near the end).
  nsub: number;
  qx: number;
  qz: number;
  // The lane it came from and its lane there (for a bus's rear axle, still trailing back along it).
  prevLane: number;
  prevSub: number;
  color: Color;
  x: number;
  z: number;
  y: number;
  heading: number;
  pitch: number;
}

/** Where the lanes run, meters right of the lane's line: as many as the markings show. */
function laneOffsets(lane: Lane): number[] {
  const h = lane.half;
  const n = laneCount(h, lane.oneway);
  if (lane.oneway) return Array.from({ length: n }, (_, k) => -h + ((k + 0.5) * 2 * h) / n + lane.shift);
  return Array.from({ length: n }, (_, k) => Math.max(((k + 0.5) * h) / n, 0.95));
}

/**
 * Lamps that glow brighter after dark: emissive scaled from `day` to `night`.
 * Far away they dim, so a queue of headlights in the distance stays a row of
 * points instead of blooming into a blob.
 */
function nightGlow(material: Material, day: number, night: number): void {
  patchMaterial(material, `night-glow-${day}-${night}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix( ${day.toFixed(2)}, ${night.toFixed(2)}, clamp( cityLights / 0.7, 0.0, 1.0 ) ) * mix( 1.0, 0.25, smoothstep( 120.0, 600.0, length( vViewPosition ) ) );`,
      );
  });
}

/** Only the paint takes the instance color. */
function untinted(material: Material): Material {
  patchMaterial(material, 'no-instance-color', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '');
  });
  return material;
}

function createMaterials(): Material[] {
  const paint = new MeshPhysicalMaterial({ color: '#ffffff', metalness: 0.2, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05 });
  const glass = new MeshPhysicalMaterial({ color: '#0b1015', metalness: 0, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03 });
  const trim = new MeshStandardMaterial({ color: '#141516', roughness: 0.6 });
  const lens = new MeshStandardMaterial({ color: '#22272d', metalness: 0.6, roughness: 0.15, emissive: '#fff1d6', emissiveIntensity: 1 });
  nightGlow(lens, 0, 2.2);
  // Deep red: brighter, tone mapping washes it out to salmon.
  const tail = new MeshStandardMaterial({ color: '#5e0a0a', emissive: '#b00804', emissiveIntensity: 1, roughness: 0.15 });
  nightGlow(tail, 0.6, 1.4);
  const chrome = new MeshStandardMaterial({ color: '#b9bdc2', metalness: 1, roughness: 0.24 });
  addSkyReflection(paint, 0.7);
  addSkyReflection(glass, 0.9);
  addSkyReflection(chrome, 0.75);
  const plate = new MeshStandardMaterial({ color: '#e6e6e0', roughness: 0.5 });
  const lamp = new MeshStandardMaterial({ color: '#ffffff', emissive: '#fff6e6', emissiveIntensity: 1, roughness: 0.2 });
  nightGlow(lamp, 1.6, 4);
  // A bus's windows: the same dark glass, lit from inside by the cabin's cool strip lights after dark.
  const cabin = new MeshPhysicalMaterial({ color: '#0b1015', roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, emissive: '#dfe8ff', emissiveIntensity: 0.01 });
  addSkyReflection(cabin, 0.9);
  nightGlow(cabin, 0, 1);
  for (const m of [paint, trim, plate]) addLampLight(m, { perVertex: true, strength: 0.8 });
  return [paint, ...[glass, trim, lens, tail, chrome, plate, lamp, cabin].map(untinted)];
}

function pickStyle(rand: number): number {
  for (let i = 0; i < STYLES.length; i++) if ((rand -= STYLES[i].share) <= 0) return i;
  return 0;
}

function pickColor(rand: number): Color {
  const total = PALETTE.reduce((t, [, w]) => t + w, 0);
  let r = rand * total;
  for (const [hex, w] of PALETTE) {
    if ((r -= w) <= 0) return new Color(hex);
  }
  return new Color(PALETTE[0][0]);
}

/** One level of detail: an instanced mesh whose matrices and colors are rewritten every frame. */
class CarLayer {
  readonly mesh: InstancedMesh;
  private readonly matrices = new InstanceRing(COUNT, 16);
  private readonly colors = new InstanceRing(COUNT, 3);
  count = 0;

  constructor(geometry: BufferGeometry, materials: Material[], name: string, shadows: boolean) {
    this.mesh = new InstancedMesh(geometry, materials, COUNT);
    this.mesh.instanceMatrix = this.matrices.current;
    this.mesh.instanceColor = this.colors.current;
    this.mesh.frustumCulled = false; // cars are culled one by one
    this.mesh.castShadow = shadows;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.name = name;
  }

  add(matrix: Matrix4, color: Color): void {
    matrix.toArray(this.matrices.array, this.count * 16);
    color.toArray(this.colors.array, this.count * 3);
    this.count++;
  }

  finish(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix = this.matrices.advance(this.count);
    this.mesh.instanceColor = this.colors.advance(this.count);
    this.count = 0;
  }
}

/**
 * City traffic: cars that follow the road network, keep to the right in
 * marked lanes, respect one-way streets, keep their distance, slow for turns
 * and take turns crossing junctions. They live around the camera; cars that
 * fall too far behind reappear on roads ahead.
 */
export class Traffic {
  readonly group = new Group();
  private readonly lanes: Lane[];
  private readonly offsets: number[][];
  private readonly speeds: Float32Array;
  private readonly weights: Float32Array;
  private readonly degree: Int32Array;
  /** Per lane: start direction x, z, end direction x, z. */
  private readonly dirs: Float32Array;
  private readonly cars: Car[] = [];
  private readonly mid: CarLayer[]; // per body style
  private readonly low: CarLayer[];
  private readonly far: CarLayer; // too far for the style to show
  private readonly farBus: CarLayer;
  private readonly openBus: CarLayer; // near, waiting at a stop with its doors open
  /** Per lane: whether a bus may drive it (a main road). */
  private readonly busLane: Uint8Array;
  /** Per lane: its bus stops, in order: where a stopping bus's middle halts, and meters right of the lane's line it halts at. */
  private readonly stopsOn: { s: number; at: number; id: number }[][];

  // Per-lane chains of the cars on it, rebuilt every frame.
  private readonly head: Int32Array;
  private readonly chain = new Int32Array(COUNT);
  private readonly chainPrev = new Int32Array(COUNT);
  private readonly chainLane = new Int32Array(COUNT).fill(-1);

  // Junction crossing: how many cars hold each node, from which lane, since when.
  private readonly hold: Int16Array;
  private readonly holdLane: Int32Array;
  private readonly holdSince: Float32Array;
  /** Per node: how far its junction box reaches from the node, from the widest road meeting there. */
  private readonly radius: Float32Array;
  /** Per node: whether cars must take turns there (lanes come in from more than one direction). */
  private readonly crossing: Uint8Array;
  /** Per lane: the lanes running into its end node alongside it (a merge). */
  private readonly merges: number[][];
  /** Per lane: the lanes running out of its start node alongside it (a fork). */
  private readonly forks: number[][];
  /** Per lane: which flow it joins at its end junction (lanes that merge share one). */
  private readonly flow: Int32Array;

  private readonly spawnLanes: number[] = [];
  private readonly spawnCum: number[] = [];
  private spawnAge = Infinity;
  private time = 0;
  private gap = Infinity;
  private leadSpeed = 0;
  private lead = -1;
  private busCap = Infinity;
  /** Whether two sub-lanes' paths touch near the node they share (see `touching`), worked out once per pair. */
  private readonly touchCache = new Map<number, boolean>();
  private signalStops: SignalStop[][] = [];
  private signalState: Uint8Array | null = null;

  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly projScreen = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly pos = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly sample = { x: 0, z: 0, dx: 0, dz: 0 };

  constructor(
    data: CityData,
    private readonly terrain: Terrain,
  ) {
    const network = buildNetwork(data, new Set(Object.keys(CLASSES)), true);
    this.lanes = network.lanes;
    this.degree = network.degree;
    this.offsets = this.lanes.map(laneOffsets);
    this.speeds = Float32Array.from(this.lanes, (l) => CLASSES[data.roadClasses[l.cls]].speed);
    this.busLane = Uint8Array.from(this.lanes, (l) => (BUS_ROADS.has(data.roadClasses[l.cls]) ? 1 : 0));
    this.weights = Float32Array.from(this.lanes, (l, i) => CLASSES[data.roadClasses[l.cls]].weight * this.offsets[i].length);
    this.dirs = new Float32Array(this.lanes.length * 4);
    this.lanes.forEach((l, i) => this.dirs.set([...laneDirection(l, false), ...laneDirection(l, true)], i * 4));
    this.head = new Int32Array(this.lanes.length).fill(-1);
    this.stopsOn = this.lanes.map(() => []);
    const nodes = this.degree.length;
    this.hold = new Int16Array(nodes);
    this.holdLane = new Int32Array(nodes).fill(-1);
    this.holdSince = new Float32Array(nodes);
    this.radius = new Float32Array(nodes);
    for (const l of this.lanes) {
      const r = l.half + Math.abs(l.shift);
      this.radius[l.from] = Math.max(this.radius[l.from], r);
      this.radius[l.to] = Math.max(this.radius[l.to], r);
    }
    const into: number[][] = Array.from({ length: nodes }, () => []);
    const outOf: number[][] = Array.from({ length: nodes }, () => []);
    this.lanes.forEach((l, i) => {
      into[l.to].push(i);
      outOf[l.from].push(i);
    });
    const d = this.dirs;
    this.merges = this.lanes.map(() => []);
    this.forks = this.lanes.map(() => []);
    for (let n = 0; n < nodes; n++) {
      for (const a of into[n]) for (const b of into[n]) {
        if (a !== b && d[a * 4 + 2] * d[b * 4 + 2] + d[a * 4 + 3] * d[b * 4 + 3] > MERGE_COS) this.merges[a].push(b);
      }
      for (const a of outOf[n]) for (const b of outOf[n]) {
        if (a !== b && d[a * 4] * d[b * 4] + d[a * 4 + 1] * d[b * 4 + 1] > MERGE_COS) this.forks[a].push(b);
      }
    }
    // Two lanes that both fork and merge (parallel ways between the same nodes) only merge, so
    // the order between cars on them is never both ways round.
    this.forks = this.forks.map((f, a) => f.filter((b) => !this.merges[a].includes(b)));
    this.flow = Int32Array.from(this.lanes, (_, i) => i);
    for (let pass = 0; pass < 3; pass++) {
      for (let a = 0; a < this.lanes.length; a++) for (const b of this.merges[a]) this.flow[a] = Math.min(this.flow[a], this.flow[b]);
    }
    // Where everything coming in merges into one flow (a fork, or one-way streets joining), nobody
    // crosses anybody's path: the merge sorts itself out by zipping.
    this.crossing = Uint8Array.from({ length: nodes }, (_, n) =>
      this.degree[n] > 2 && into[n].some((l) => this.flow[l] !== this.flow[into[n][0]]) ? 1 : 0,
    );

    const materials = createMaterials();
    const geometry = (detail: 'mid' | 'low', style: BodyStyle | 'bus') =>
      style === 'bus' ? createTrafficBusGeometry(detail) : createTrafficCarGeometry(detail, style);
    this.mid = STYLES.map(({ style }) => new CarLayer(geometry('mid', style), materials, `traffic-near-${style}`, true));
    this.low = STYLES.map(({ style }) => new CarLayer(geometry('low', style), materials, `traffic-middle-${style}`, false));
    this.far = new CarLayer(createTrafficCarGeometry('far'), materials, 'traffic-far', false);
    this.farBus = new CarLayer(createTrafficBusGeometry('far'), materials, 'traffic-far-bus', false);
    this.openBus = new CarLayer(createTrafficBusGeometry('mid', true), materials, 'traffic-near-bus-open', true);
    this.group.add(...this.mid.map((l) => l.mesh), ...this.low.map((l) => l.mesh), this.far.mesh, this.farBus.mesh, this.openBus.mesh);
    this.group.name = 'traffic';
  }

  /**
   * Keeps the cars off every lane that runs through a closed spot (sampled every 2 m; `box` bounds
   * them all): nobody turns into one or starts on one.
   */
  close(closed: { box: { x0: number; z0: number; x1: number; z1: number }; inside(x: number, z: number): boolean }): void {
    const { box } = closed;
    const sample = { x: 0, z: 0, dx: 0, dz: 0 };
    const shut = this.lanes.map((l) => {
      // Every point of a lane lies within its length of its middle.
      if (l.mx + l.length < box.x0 || l.mx - l.length > box.x1 || l.mz + l.length < box.z0 || l.mz - l.length > box.z1) return false;
      for (let s = 0, seg = 0; s <= l.length; s += 2) {
        seg = sampleLane(l, s, 0, seg, sample);
        if (closed.inside(sample.x, sample.z)) return true;
      }
      return false;
    });
    this.lanes.forEach((l, i) => {
      l.next = l.next.filter((j) => !shut[j]);
      if (shut[i]) this.weights[i] = 0;
    });
  }

  /**
   * Traffic lights (crossroads.ts): per lane, the stop lines on it (meters along it) and whose
   * light each obeys; `state` holds every light's state (0 green, 1 amber, 2 red), kept current
   * by its owner.
   */
  setSignals(stopsOn: (lane: Lane) => SignalStop[], state: Uint8Array): void {
    this.signalStops = this.lanes.map(stopsOn);
    this.signalState = state;
  }

  /**
   * Puts the bus stops on the lanes: each on the bus road whose curb runs past it the same way,
   * where a bus pulling up with its front door at the stop's pole has its middle.
   */
  setStops(data: BusStopsData): void {
    const k = 1 / data.precision;
    const S = data.stops;
    for (let i = 0; i < S.length; i += 5) {
      const x = S[i] * k;
      const z = S[i + 1] * k;
      const h = (S[i + 2] * Math.PI) / 180;
      const dx = -Math.sin(h);
      const dz = -Math.cos(h);
      let best = -1;
      let bestD = 2.5;
      let bestS = 0;
      this.lanes.forEach((l, li) => {
        if (!this.busLane[li] || Math.hypot(l.mx - x, l.mz - z) > l.length + 10) return;
        const edge = l.oneway ? l.half + l.shift : l.half;
        for (let j = 0; j + 3 < l.pts.length; j += 2) {
          const ax = l.pts[j];
          const az = l.pts[j + 1];
          const len = l.cum[j / 2 + 1] - l.cum[j / 2] || 1;
          const ux = (l.pts[j + 2] - ax) / len;
          const uz = (l.pts[j + 3] - az) / len;
          if (ux * dx + uz * dz < 0.9) continue;
          const along = (x - ax) * ux + (z - az) * uz;
          if (along < -0.5 || along > len + 0.5) continue;
          const d = Math.abs((x - ax) * -uz + (z - az) * ux - edge);
          if (d < bestD) {
            bestD = d;
            best = li;
            bestS = l.cum[j / 2] + Math.min(Math.max(along, 0), len);
          }
        }
      });
      if (best < 0) continue;
      const lane = this.lanes[best];
      const halt = bestS - BUS_FRONT_DOOR;
      if (halt < 3 || bestS > lane.length - 2) continue;
      const edge = lane.oneway ? lane.half + lane.shift : lane.half;
      this.stopsOn[best].push({ s: halt, at: edge - BUS_WIDTH / 2 - CURB_GAP, id: i / 5 });
    }
    for (const list of this.stopsOn) list.sort((a, b) => a.s - b.s);
  }

  private refreshSpawnLanes(cx: number, cz: number, min: number, max: number): void {
    this.spawnLanes.length = 0;
    this.spawnCum.length = 0;
    let total = 0;
    this.lanes.forEach((lane, i) => {
      const d = Math.hypot(lane.mx - cx, lane.mz - cz);
      if (d < min || d > max || lane.length < 8 || !this.weights[i]) return;
      total += this.weights[i] * lane.length;
      this.spawnLanes.push(i);
      this.spawnCum.push(total);
    });
  }

  private randomLane(): number {
    const cum = this.spawnCum;
    if (!cum.length) return -1;
    const r = Math.random() * cum[cum.length - 1];
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cum[m] < r) lo = m + 1;
      else hi = m;
    }
    return this.spawnLanes[lo];
  }

  /** Puts a car on a random free spot of a spawnable lane. */
  private place(car: Car): boolean {
    for (let attempt = 0; attempt < 12; attempt++) {
      const lane = this.randomLane();
      if (lane < 0) return false;
      if (car.bus && !this.busLane[lane]) continue;
      const l = this.lanes[lane];
      const sub = Math.floor(Math.random() * this.offsets[lane].length);
      const s = Math.random() * l.length;
      if (this.cars.some((o) => o !== car && o.lane === lane && o.sub === sub && Math.abs(o.s - s) < (o.len + car.len) * 1.25)) continue;
      this.release(car);
      car.lane = lane;
      this.relink(car.id, lane);
      car.sub = sub;
      car.s = s;
      car.seg = 0;
      car.v = this.speeds[lane] * car.factor * 0.8;
      car.next = -1;
      car.wait = 0;
      car.stopLane = -1;
      car.served = -1;
      car.dwell = 0;
      car.pull = 0;
      car.lat = 0;
      car.fromSub = -1;
      car.prevLane = -1;
      car.seg = sampleLane(l, s, this.offsets[lane][sub], 0, this.sample);
      car.x = this.sample.x;
      car.z = this.sample.z;
      car.heading = Math.atan2(-this.sample.dx, -this.sample.dz);
      car.y = this.terrain.heightAt(car.x, car.z);
      car.pitch = 0;
      return true;
    }
    return false;
  }

  /** Moves car i to lane `to` in the per-lane chains, so the cars after it this frame see it there. */
  private relink(i: number, to: number): void {
    const from = this.chainLane[i];
    if (from === to) return;
    if (from >= 0) {
      const p = this.chainPrev[i];
      const n = this.chain[i];
      if (p >= 0) this.chain[p] = n;
      else this.head[from] = n;
      if (n >= 0) this.chainPrev[n] = p;
    }
    this.chainLane[i] = to;
    this.chainPrev[i] = -1;
    if (to < 0) return;
    const h = this.head[to];
    this.chain[i] = h;
    if (h >= 0) this.chainPrev[h] = i;
    this.head[to] = i;
  }

  /** The lane a car takes in lane `next` when it turns in: the closest one (a bus keeps to the curb). */
  private entrySub(car: Car, next: number): number {
    const offs = this.offsets[next];
    if (car.bus) return offs.length - 1;
    const from = this.offsets[car.lane][car.sub];
    let best = 0;
    for (let k = 1; k < offs.length; k++) if (Math.abs(offs[k] - from) < Math.abs(offs[best] - from)) best = k;
    return best;
  }

  /** Where a car near the end of its stretch is headed past the junction: its lane there and a point just in. */
  private predict(car: Car): void {
    car.nsub = car.next >= 0 ? this.entrySub(car, car.next) : -1;
    car.qx = NaN;
    if (car.nsub < 0 || this.lanes[car.lane].length - car.s >= MERGE_ZONE) return;
    const next = this.lanes[car.next];
    sampleLane(next, Math.min(3, next.length), this.offsets[car.next][car.nsub], 0, this.sample);
    car.qx = this.sample.x;
    car.qz = this.sample.z;
  }

  /**
   * The point on a car's path `s` meters along its lane (before the lane's start, back along the
   * one it came from; past its end, on along the next), `side` meters right of its lane there.
   */
  private pathPoint(car: Car, s: number, side: number): void {
    let lane = this.lanes[car.lane];
    let at = s;
    let offset = this.offsets[car.lane][car.sub];
    if (s > lane.length && car.next >= 0) {
      at = s - lane.length;
      offset = this.offsets[car.next][Math.max(car.nsub, 0)];
      lane = this.lanes[car.next];
    } else if (s < 0 && car.prevLane >= 0) {
      lane = this.lanes[car.prevLane];
      at = lane.length + s;
      offset = this.offsets[car.prevLane][car.prevSub];
    }
    const on = Math.min(Math.max(at, 0), lane.length);
    sampleLane(lane, on, offset + side, 0, this.sample);
    // Beyond either end: straight on.
    this.sample.x += this.sample.dx * (at - on);
    this.sample.z += this.sample.dz * (at - on);
  }

  /** Whether two cars near the end of their stretches are headed for the same spot past the junction. */
  private sameSpot(a: Car, b: Car): boolean {
    if (Number.isNaN(a.qx) || Number.isNaN(b.qx)) return false;
    const room = (a.bus ? BUS_WIDTH : 1.9) / 2 + (b.bus ? BUS_WIDTH : 1.9) / 2 + 0.5;
    return Math.hypot(a.qx - b.qx, a.qz - b.qz) < room;
  }

  /**
   * Whether the paths of sub-lane `sa` of lane `a` and sub-lane `sb` of lane `b` come within a car's
   * width of each other near the node they both end at (`atEnd`) or both start from: then cars on
   * them must take turns there. Mapped carriageways often overlap where they merge or part.
   */
  private touching(a: number, sa: number, b: number, sb: number, atEnd: boolean): boolean {
    const key = (((a * 8 + sa) * 1048576 + b) * 8 + sb) * 2 + (atEnd ? 1 : 0);
    let hit = this.touchCache.get(key);
    if (hit !== undefined) return hit;
    const path = (lane: number, sub: number): number[] => {
      const l = this.lanes[lane];
      const span = Math.min(MERGE_ZONE, l.length);
      const pts: number[] = [];
      for (let d = 0; d <= span; d += 1.5) {
        sampleLane(l, atEnd ? l.length - d : d, this.offsets[lane][sub], 0, this.sample);
        pts.push(this.sample.x, this.sample.z);
      }
      return pts;
    };
    const pa = path(a, sa);
    const pb = path(b, sb);
    hit = false;
    for (let i = 0; i < pa.length && !hit; i += 2) {
      for (let j = 0; j < pb.length; j += 2) {
        if (Math.hypot(pa[i] - pb[j], pa[i + 1] - pb[j + 1]) < 2.5) {
          hit = true;
          break;
        }
      }
    }
    this.touchCache.set(key, hit);
    return hit;
  }

  private release(car: Car): void {
    if (car.claimed >= 0 && this.hold[car.claimed] > 0) this.hold[car.claimed]--;
    car.claimed = -1;
  }

  /** Asks to cross the junction at the end of the car's lane. */
  private claim(car: Car, node: number): boolean {
    if (car.claimed === node) return true;
    const free = this.hold[node] === 0;
    const held = this.holdLane[node];
    const sameFlow = held >= 0 && this.flow[held] === this.flow[car.lane] && this.time - this.holdSince[node] < 6;
    if (!free && !sameFlow && car.wait < GIVE_UP) return false;
    this.release(car);
    if (free) {
      this.holdLane[node] = car.lane;
      this.holdSince[node] = this.time;
    }
    this.hold[node]++;
    car.claimed = node;
    car.claimLane = car.lane;
    return true;
  }

  /** Whether car `self` turning into lane `lane`, sub-lane `sub`, at s would have room there. */
  private roomAt(lane: number, sub: number, s: number, self: number): boolean {
    const len = this.cars[self].len;
    for (let j = this.head[lane]; j >= 0; j = this.chain[j]) {
      if (j === self) continue;
      const o = this.cars[j];
      if (o.lane === lane && (o.sub === sub || o.fromSub === sub) && Math.abs(o.s - s) < (o.len + len) / 2 + 1.4) return false;
    }
    return true;
  }

  /** A lane to turn into at the end of `lane`: mostly straight on, and onto bigger roads (a bus keeps to them). */
  private chooseNext(lane: number, bus = false): number {
    const l = this.lanes[lane];
    if (!l.next.length) return -1;
    if (l.next.length === 1) return l.next[0];
    const d = this.dirs;
    const busRoad = bus && l.next.some((j) => this.busLane[j]);
    let total = 0;
    const w = l.next.map((j) => {
      const straight = d[lane * 4 + 2] * d[j * 4] + d[lane * 4 + 3] * d[j * 4 + 1];
      const weight = busRoad && !this.busLane[j] ? 0 : this.weights[j] * (straight > 0.8 ? 3 : straight > -0.3 ? 1 : 0.15);
      total += weight;
      return weight;
    });
    let r = Math.random() * total;
    for (let k = 0; k < w.length; k++) if ((r -= w[k]) <= 0) return l.next[k];
    return l.next[l.next.length - 1];
  }

  /** The highest speed at which a car can still slow down for the turn at the end of its lane. */
  private turnLimit(car: Car, toEnd: number): number {
    if (car.next < 0) return Math.sqrt(2 * BRAKE * Math.max(toEnd - 2, 0));
    const d = this.dirs;
    const dot = d[car.lane * 4 + 2] * d[car.next * 4] + d[car.lane * 4 + 3] * d[car.next * 4 + 1];
    const angle = Math.acos(Math.min(Math.max(dot, -1), 1));
    const vTurn = Math.max(3.5, 9 / Math.max(angle, 0.01));
    return Math.sqrt(vTurn * vTurn + 2 * BRAKE * Math.max(toEnd - 3, 0));
  }

  /** The car ahead in the same lane, or just past the junction in the lane it is turning into: gap and speed. */
  private leader(i: number, car: Car): void {
    let gap = Infinity;
    let speed = 0;
    let lead = -1;
    const offs = this.offsets[car.lane];
    const width = offs.length > 1 ? Math.abs(offs[1] - offs[0]) : 3.3;
    const lane = this.lanes[car.lane];
    const toEnd = lane.length - car.s;
    for (let j = this.head[car.lane]; j >= 0; j = this.chain[j]) {
      if (j === i) continue;
      const o = this.cars[j];
      if (o.s < car.s || (o.s === car.s && j > i)) continue;
      let g = o.s - car.s - (o.len + car.len) / 2;
      if (o.sub !== car.sub && o.fromSub !== car.sub) {
        // A car still moving out of this lane is in the way; so is the one ahead in the lane this
        // car is moving out of, less and less as it gets across; and near the junction, so is one in
        // another lane headed for the same spot past it (the lanes narrow, or it forks there).
        if (car.fromSub >= 0 && o.sub === car.fromSub) g += 5 * (1 - Math.min(Math.abs(car.lat) / width, 1));
        else if (!this.sameSpot(car, o)) continue;
      }
      if (g < gap) {
        gap = g;
        speed = o.v;
        lead = j;
      }
    }
    if (gap === Infinity && car.next >= 0) {
      const next = this.lanes[car.next];
      const sub = car.nsub >= 0 ? car.nsub : Math.min(car.sub, this.offsets[car.next].length - 1);
      for (let j = this.head[car.next]; j >= 0; j = this.chain[j]) {
        const o = this.cars[j];
        if (o.sub !== sub && o.fromSub !== sub) continue;
        const g = toEnd + o.s - (o.len + car.len) / 2;
        if (g < gap) {
          gap = g;
          speed = o.v;
          lead = j;
        }
      }
      // Past a short stretch, the cars just beyond it (on whichever way they went on).
      if (gap === Infinity && next.length < 30) {
        for (const n2 of next.next) {
          for (let j = this.head[n2]; j >= 0; j = this.chain[j]) {
            const o = this.cars[j];
            if (o.s > 30) continue;
            const g = toEnd + next.length + o.s - (o.len + car.len) / 2;
            if (g < gap && this.inPath(car, o)) {
              gap = g;
              speed = o.v;
              lead = j;
            }
          }
        }
      }
    }
    // Where two lanes merge, whoever is nearer the junction goes first (a zip); where they fork, the
    // car further out on either branch is ahead, until the branches part.
    if (toEnd < MERGE_ZONE) {
      for (const m of this.merges[car.lane]) {
        const len = this.lanes[m].length;
        for (let j = this.head[m]; j >= 0; j = this.chain[j]) {
          const o = this.cars[j];
          const oEnd = len - o.s;
          if (oEnd > toEnd || (oEnd === toEnd && j > i) || !(this.inPath(car, o) || this.sameSpot(car, o) || this.touching(car.lane, car.sub, m, o.sub, true))) continue;
          const g = toEnd - oEnd - (o.len + car.len) / 2;
          if (g < gap) {
            gap = g;
            speed = o.v;
            lead = j;
          }
        }
      }
    }
    this.gap = gap;
    this.leadSpeed = speed;
    this.lead = lead;
    if (toEnd < MERGE_ZONE && car.next >= 0 && car.nsub >= 0) this.forkAhead(car.next, car.nsub, -toEnd, i, car);
    if (car.s < MERGE_ZONE) this.forkAhead(car.lane, car.sub, car.s, i, car);
  }

  /** Narrows the gap to a car ahead on the lanes forking off alongside `lane`, for a car `s` along it in sub-lane `sub`. */
  private forkAhead(lane: number, sub: number, s: number, i: number, car: Car): void {
    for (const f of this.forks[lane]) {
      for (let j = this.head[f]; j >= 0; j = this.chain[j]) {
        const o = this.cars[j];
        if (o.s < s || (o.s === s && j > i) || o.s > MERGE_ZONE || !(this.inPath(car, o) || this.touching(lane, sub, f, o.sub, false))) continue;
        const g = o.s - s - (o.len + car.len) / 2;
        if (g < this.gap) {
          this.gap = g;
          this.leadSpeed = o.v;
          this.lead = j;
        }
      }
    }
  }

  /**
   * A bus at its stops: finds the next one on its way, drifts over to the curb and pulls up there,
   * waits, then pulls back out. Returns the gap to where it halts (Infinity if it isn't stopping)
   * and caps its speed so it comes to rest right there.
   */
  private busStop(car: Car, toEnd: number, dt: number): number {
    if (car.dwell > 0) {
      car.dwell -= dt;
      car.v = 0;
      if (car.dwell > 0) {
        this.busCap = 0;
        return 0.1;
      }
      car.served = car.stopId;
      car.stopLane = -1;
      return Infinity;
    }
    if (car.stopLane < 0) {
      if (car.pull > 0) car.pull = Math.max(car.pull - (car.v * dt) / PULL_OUT, 0);
      this.findStop(car, toEnd);
      if (car.stopLane < 0) return Infinity;
    }
    let dist: number;
    if (car.stopLane === car.lane) {
      const offs = this.offsets[car.lane];
      dist = car.stopS - car.s;
      // Not in the curb lane (it had no room turning in), or past it: drive on.
      if (car.sub !== offs.length - 1 || dist < -1) {
        car.served = car.stopId;
        car.stopLane = -1;
        return Infinity;
      }
      car.curbShift = car.stopAt - offs[car.sub];
      const t = Math.min(Math.max((PULL_IN - dist) / (PULL_IN - 3), 0), 1);
      car.pull = Math.max(car.pull, t * t * (3 - 2 * t));
    } else if (car.stopLane === car.next) {
      dist = toEnd + car.stopS;
    } else {
      car.stopLane = -1;
      return Infinity;
    }
    if (dist <= 0.25 && car.v < 1.5) {
      car.dwell = car.dwellAll = DWELL[0] + Math.random() * (DWELL[1] - DWELL[0]);
      car.v = 0;
      car.pull = 1;
      this.busCap = 0;
      return 0.1;
    }
    // Brake gently to rest with the front door at the pole.
    this.busCap = Math.sqrt(2 * 1.4 * Math.max(dist - 0.2, 0)) + 0.15;
    return Math.max(dist, 0) + MIN_GAP;
  }

  /** The next stop ahead of a bus, on its lane or the one it turns into; passed by if it can't pull up in time. */
  private findStop(car: Car, toEnd: number): void {
    let lane = car.lane;
    let dist = Infinity;
    let stop: { s: number; at: number; id: number } | null = null;
    for (const st of this.stopsOn[lane]) {
      if (st.s > car.s && st.id !== car.served) {
        stop = st;
        dist = st.s - car.s;
        break;
      }
    }
    if (!stop && car.next >= 0) {
      for (const st of this.stopsOn[car.next]) {
        if (st.id !== car.served) {
          stop = st;
          lane = car.next;
          dist = toEnd + st.s;
          break;
        }
      }
    }
    if (!stop || dist > 120) return;
    if (dist < (car.v * car.v) / 3 + 2 || Math.random() < SKIP_STOP) {
      car.served = stop.id;
      return;
    }
    car.stopLane = lane;
    car.stopS = stop.s;
    car.stopAt = stop.at;
    car.stopId = stop.id;
  }

  /** Moves a car over one lane along its stretch (to the left if it can), if there is room there. */
  private moveOver(i: number, car: Car): void {
    const offs = this.offsets[car.lane];
    for (const to of [car.sub - 1, car.sub + 1]) {
      if (to < 0 || to >= offs.length) continue;
      let room = true;
      for (let j = this.head[car.lane]; j >= 0 && room; j = this.chain[j]) {
        if (j === i) continue;
        const o = this.cars[j];
        if (o.sub !== to && o.fromSub !== to) continue;
        const g = Math.abs(o.s - car.s) - (o.len + car.len) / 2;
        if (g < (o.s > car.s ? MIN_GAP + car.v * 0.6 : MIN_GAP + 1 + o.v * 1.1)) room = false;
      }
      if (!room) continue;
      car.lat += offs[car.sub] - offs[to];
      car.fromSub = car.sub;
      car.sub = to;
      return;
    }
  }

  /** Whether car `o` sits across the path straight ahead of `car` (or behind it). */
  private inPath(car: Car, o: Car): boolean {
    const fx = -Math.sin(car.heading);
    const fz = -Math.cos(car.heading);
    return Math.abs((o.x - car.x) * fz - (o.z - car.z) * fx) < 2.6;
  }

  update(dt: number, camera: Camera, obstacle: Vector3 | null): void {
    if (dt <= 0) return;
    this.time += dt;
    const cx = camera.position.x;
    const cz = camera.position.z;
    const altitude = camera.position.y - this.terrain.heightAt(cx, cz);

    if (!this.cars.length) {
      this.refreshSpawnLanes(cx, cz, 0, SPAWN_MAX);
      for (let i = 0; i < COUNT; i++) {
        const style = pickStyle(Math.random());
        const kind = STYLES[style].style;
        const bus = kind === 'bus';
        const color = bus ? BUS_COLORS[Math.random() < 0.7 ? 0 : 1] : kind === 'cab' ? CAB_COLOR : pickColor(Math.random());
        const car: Car = {
          lane: 0, sub: 0, s: 0, seg: 0, v: 0, factor: bus ? 0.75 + Math.random() * 0.1 : 0.85 + Math.random() * 0.25, next: -1, claimed: -1,
          claimLane: -1, wait: 0, style, bus, len: bus ? BUS_LENGTH : CAR_LENGTH, color, x: 0, z: 0, y: 0, heading: 0, pitch: 0,
          stopLane: -1, stopS: 0, stopAt: 0, stopId: -1, served: -1, dwell: 0, pull: 0, curbShift: 0, lat: 0, fromSub: -1,
          nsub: -1, qx: NaN, qz: NaN, id: i, prevLane: -1, prevSub: 0, dwellAll: 0,
        };
        this.cars.push(car);
        if (!this.place(car)) car.lane = -1;
      }
      this.spawnAge = 0;
    }
    if ((this.spawnAge += dt) > 1) {
      this.refreshSpawnLanes(cx, cz, SPAWN_MIN, SPAWN_MAX);
      this.spawnAge = 0;
    }

    // Who is on which lane.
    for (let i = 0; i < COUNT; i++) if (this.chainLane[i] >= 0) this.head[this.chainLane[i]] = -1;
    for (let i = 0; i < COUNT; i++) {
      const car = this.cars[i];
      const lane = car.lane;
      this.chainLane[i] = lane;
      if (lane < 0) continue;
      const h = this.head[lane];
      this.chain[i] = h;
      this.chainPrev[i] = -1;
      if (h >= 0) this.chainPrev[h] = i;
      this.head[lane] = i;
      this.predict(car);
    }

    const smooth = 1 - Math.exp(-5 * dt);
    const turn = 1 - Math.exp(-9 * dt);
    for (let i = 0; i < COUNT; i++) {
      const car = this.cars[i];
      if (car.lane < 0) {
        if (!this.place(car)) continue;
      }
      if (Math.hypot(car.x - cx, car.z - cz) > LIVE && !this.place(car)) continue;

      let lane = this.lanes[car.lane];
      if (car.next < 0) {
        car.next = this.chooseNext(car.lane, car.bus);
        this.predict(car);
      }
      const toEnd = lane.length - car.s;
      this.leader(i, car);
      let gap = this.gap;
      let leadSpeed = this.leadSpeed;

      // Wait at the stop line, clear of the junction box, until the junction ahead is clear (on a
      // short stretch between two junctions, no closer than halfway along it).
      // A bus pulling in at a stop on this stretch doesn't ask for the junction yet.
      this.busCap = Infinity;
      const atStop = car.bus && (car.dwell > 0 || car.stopLane === car.lane);
      // Traffic lights: stop at the line on red, and on amber unless too close to stop in time.
      // Held at a light, a car doesn't ask for the junction (it would block the traffic on green).
      let held = false;
      if (this.signalState) {
        for (const sig of this.signalStops[car.lane]) {
          const ahead = sig.at - car.s - car.len / 2;
          if (ahead < 0 || ahead > 90) continue;
          const state = this.signalState[sig.group];
          if (state === 0 || (state === 1 && ahead < (car.v * car.v) / 6)) continue;
          held = true;
          const g = Math.max(ahead - 1 + MIN_GAP, 0.1);
          if (g < gap) {
            gap = g;
            leadSpeed = 0;
          }
        }
      }
      if (held && car.claimed === lane.to && car.claimLane === car.lane) this.release(car);
      const stopBack = Math.min(Math.max(this.radius[lane.to] + 1, 2.5), lane.length * 0.5);
      if (!held && toEnd < JUNCTION_ZONE + stopBack && this.crossing[lane.to] && !atStop) {
        if (car.claimed >= 0 && car.claimed !== lane.to && car.lane !== car.claimLane) this.release(car);
        if (!this.claim(car, lane.to)) {
          car.wait += dt;
          const stop = toEnd - stopBack - (car.len - CAR_LENGTH) / 2;
          if (stop < gap) {
            gap = Math.max(stop, 0.1);
            leadSpeed = 0;
          }
        } else car.wait = 0;
      }

      if (car.bus) {
        const halt = this.busStop(car, toEnd, dt);
        if (halt < gap) {
          gap = halt;
          leadSpeed = 0;
        }
      } else if (car.fromSub < 0 && this.lead >= 0 && this.gap < PASS_BEHIND) {
        // Behind a bus at its stop: move over and pass it, if there is another lane with room.
        const o = this.cars[this.lead];
        if (o.bus && o.lane === car.lane && o.sub === car.sub && (o.dwell > 0 || o.stopLane === o.lane)) this.moveOver(i, car);
      }

      // Give way to the player when they're in the road ahead.
      if (obstacle) {
        const ox = obstacle.x - car.x;
        const oz = obstacle.z - car.z;
        const fx = -Math.sin(car.heading);
        const fz = -Math.cos(car.heading);
        const ahead = ox * fx + oz * fz;
        const side = Math.abs(ox * fz - oz * fx);
        const reach = car.len / 2 + CAR_LENGTH / 2;
        if (ahead > 0 && ahead < 40 && side < 1.8 && ahead - reach < gap) {
          gap = Math.max(ahead - reach, 0.1);
          leadSpeed = 0;
        }
      }

      const v0 = Math.max(Math.min(this.speeds[car.lane] * car.factor, this.turnLimit(car, toEnd)), 0.5);
      const v = car.v;
      const sStar = MIN_GAP + v * HEADWAY + (v * (v - leadSpeed)) / (2 * Math.sqrt(ACCEL * BRAKE));
      const free = 1 - (v / v0) ** 4;
      const interact = gap === Infinity ? 0 : (Math.max(sStar, 0) / Math.max(gap, 0.1)) ** 2;
      const acc = Math.min(Math.max(ACCEL * (free - interact), -9), ACCEL);
      car.v = Math.min(Math.max(v + acc * dt, 0), this.busCap);
      car.s += car.v * dt;
      // Moving over: steer across, faster when moving.
      if (car.lat !== 0) {
        const step = (0.7 + 0.25 * car.v) * dt;
        car.lat = Math.abs(car.lat) <= step ? 0 : car.lat - Math.sign(car.lat) * step;
        if (Math.abs(car.lat) < 1.2) car.fromSub = -1;
      }

      // On into the next lane.
      while (car.s > lane.length) {
        // A one-way street that just ends (mostly at the edge of the map): start over somewhere else.
        if (car.next < 0) {
          if (!this.place(car)) car.v = 0;
          lane = this.lanes[car.lane];
          break;
        }
        const prevOffset = this.offsets[car.lane][car.sub];
        const offs = this.offsets[car.next];
        const enter = car.s - lane.length;
        // Keep to the closest lane (buses to the curb lane, where their stops are), with the odd
        // lane change, but only into a lane with room.
        let best = this.entrySub(car, car.next);
        if (!car.bus && offs.length > 1 && Math.random() < 0.15) {
          const other = Math.min(Math.max(best + (Math.random() < 0.5 ? -1 : 1), 0), offs.length - 1);
          if (this.roomAt(car.next, other, enter, i)) best = other;
        }
        if (!this.roomAt(car.next, best, enter, i)) {
          let free = -1;
          for (let k = 0; k < offs.length; k++) if (this.roomAt(car.next, k, enter, i) && (free < 0 || Math.abs(offs[k] - prevOffset) < Math.abs(offs[free] - prevOffset))) free = k;
          if (free < 0) {
            // No room yet (another car just turned in): wait here.
            car.s = lane.length;
            car.v = 0;
            break;
          }
          best = free;
        }
        car.s = enter;
        car.prevLane = car.lane;
        car.prevSub = car.sub;
        car.lane = car.next;
        this.relink(i, car.lane);
        lane = this.lanes[car.lane];
        car.sub = best;
        car.fromSub = -1;
        car.seg = 0;
        car.next = this.chooseNext(car.lane, car.bus);
        this.predict(car);
      }
      // Let go of the junction once clear of its box.
      if (car.claimed >= 0 && car.lane !== car.claimLane && car.s > Math.max(6, this.radius[lane.from] + car.len)) this.release(car);

      const side = car.lat + car.pull * car.curbShift;
      if (car.bus) {
        // A bus steers by its axles: the front one follows the lane and the rear one trails along
        // the same path, so on a tight turn its tail cuts the corner instead of swinging out wide.
        this.pathPoint(car, car.s + BUS_AXLES[0], side);
        const fx = this.sample.x;
        const fz = this.sample.z;
        this.pathPoint(car, car.s - BUS_AXLES[1], side);
        const rx = this.sample.x;
        const rz = this.sample.z;
        const base = Math.hypot(fx - rx, fz - rz) || 1;
        car.x += (rx + ((fx - rx) / base) * BUS_AXLES[1] - car.x) * smooth;
        car.z += (rz + ((fz - rz) / base) * BUS_AXLES[1] - car.z) * smooth;
        let d = Math.atan2(rx - fx, rz - fz) - car.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        car.heading += d * turn;
        continue;
      }
      // Ease toward the lane so corners and lane changes are rounded off.
      car.seg = sampleLane(lane, car.s, this.offsets[car.lane][car.sub] + side, car.seg, this.sample);
      const px = car.x;
      const pz = car.z;
      car.x += (this.sample.x - car.x) * smooth;
      car.z += (this.sample.z - car.z) * smooth;
      const mx = car.x - px;
      const mz = car.z - pz;
      if (mx * mx + mz * mz > 1e-6) {
        let d = Math.atan2(-mx, -mz) - car.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        car.heading += d * turn;
      }
    }

    this.draw(camera, altitude);
  }

  private draw(camera: Camera, altitude: number): void {
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const cx = camera.position.x;
    const cz = camera.position.z;
    const near = NEAR + altitude * 0.5;
    const middle = MIDDLE + altitude * 0.5;
    for (const car of this.cars) {
      if (car.lane < 0) continue;
      const d = Math.hypot(car.x - cx, car.z - cz);
      const fx = -Math.sin(car.heading);
      const fz = -Math.cos(car.heading);
      if (d < near) {
        const reach = car.len * 0.3;
        const front = this.terrain.heightAt(car.x + fx * reach, car.z + fz * reach);
        const back = this.terrain.heightAt(car.x - fx * reach, car.z - fz * reach);
        car.y = (front + back) / 2;
        car.pitch = Math.atan2(front - back, reach * 2);
      } else {
        car.y = this.terrain.heightAt(car.x, car.z);
        car.pitch = 0;
      }
      this.sphere.center.set(car.x, car.y + 0.8, car.z);
      this.sphere.radius = car.len * 0.57;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      this.euler.set(car.pitch, car.heading, 0);
      this.quat.setFromEuler(this.euler);
      this.pos.set(car.x, car.y, car.z);
      this.matrix.compose(this.pos, this.quat, this.one);
      // A bus at a stop opens its doors a moment after pulling up, and closes them a moment before it leaves.
      const open = car.bus && car.dwell > 1.2 && car.dwellAll - car.dwell > 0.8;
      (d < near ? (open ? this.openBus : this.mid[car.style]) : d < middle ? this.low[car.style] : car.bus ? this.farBus : this.far).add(this.matrix, car.color);
    }
    for (const layer of this.mid) layer.finish();
    for (const layer of this.low) layer.finish();
    this.far.finish();
    this.farBus.finish();
    this.openBus.finish();
  }
}
