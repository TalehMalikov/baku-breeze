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
import { laneCount, type CityData } from '../data/cityData';
import { BUS_LENGTH, createTrafficBusGeometry } from '../player/models/bus';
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
const BUS_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);

interface Car {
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
  /** Per lane: whether a bus may drive it (a main road). */
  private readonly busLane: Uint8Array;

  // Per-lane chains of the cars on it, rebuilt every frame.
  private readonly head: Int32Array;
  private readonly chain = new Int32Array(COUNT);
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
    this.group.add(...this.mid.map((l) => l.mesh), ...this.low.map((l) => l.mesh), this.far.mesh, this.farBus.mesh);
    this.group.name = 'traffic';
  }

  private refreshSpawnLanes(cx: number, cz: number, min: number, max: number): void {
    this.spawnLanes.length = 0;
    this.spawnCum.length = 0;
    let total = 0;
    this.lanes.forEach((lane, i) => {
      const d = Math.hypot(lane.mx - cx, lane.mz - cz);
      if (d < min || d > max || lane.length < 8) return;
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
      car.sub = sub;
      car.s = s;
      car.seg = 0;
      car.v = this.speeds[lane] * car.factor * 0.8;
      car.next = -1;
      car.wait = 0;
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
      if (o.lane === lane && o.sub === sub && Math.abs(o.s - s) < (o.len + len) / 2 + 1.4) return false;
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
    for (let j = this.head[car.lane]; j >= 0; j = this.chain[j]) {
      if (j === i) continue;
      const o = this.cars[j];
      if (o.sub !== car.sub || o.s <= car.s) continue;
      const g = o.s - car.s - (o.len + car.len) / 2;
      if (g < gap) {
        gap = g;
        speed = o.v;
      }
    }
    if (gap === Infinity && car.next >= 0) {
      const toEnd = this.lanes[car.lane].length - car.s;
      const sub = Math.min(car.sub, this.offsets[car.next].length - 1);
      for (let j = this.head[car.next]; j >= 0; j = this.chain[j]) {
        const o = this.cars[j];
        if (o.sub !== sub) continue;
        const g = toEnd + o.s - (o.len + car.len) / 2;
        if (g < gap) {
          gap = g;
          speed = o.v;
        }
      }
    }
    // Where two lanes merge, whoever is nearer the junction goes first (a zip); where they fork, the
    // car further out on either branch is ahead, until the branches part.
    const lane = this.lanes[car.lane];
    const toEnd = lane.length - car.s;
    if (toEnd < MERGE_ZONE) {
      for (const m of this.merges[car.lane]) {
        const len = this.lanes[m].length;
        for (let j = this.head[m]; j >= 0; j = this.chain[j]) {
          const o = this.cars[j];
          const oEnd = len - o.s;
          if (oEnd > toEnd || (oEnd === toEnd && j > i) || !this.inPath(car, o)) continue;
          const g = toEnd - oEnd - (o.len + car.len) / 2;
          if (g < gap) {
            gap = g;
            speed = o.v;
          }
        }
      }
    }
    this.gap = gap;
    this.leadSpeed = speed;
    if (toEnd < MERGE_ZONE && car.next >= 0) this.forkAhead(car.next, -toEnd, i, car);
    if (car.s < MERGE_ZONE) this.forkAhead(car.lane, car.s, i, car);
  }

  /** Narrows the gap to a car ahead on the lanes forking off alongside `lane`, for a car `s` along it. */
  private forkAhead(lane: number, s: number, i: number, car: Car): void {
    for (const f of this.forks[lane]) {
      for (let j = this.head[f]; j >= 0; j = this.chain[j]) {
        const o = this.cars[j];
        if (o.s < s || (o.s === s && j > i) || o.s > MERGE_ZONE || !this.inPath(car, o)) continue;
        const g = o.s - s - (o.len + car.len) / 2;
        if (g < this.gap) {
          this.gap = g;
          this.leadSpeed = o.v;
        }
      }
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
      const lane = this.cars[i].lane;
      this.chainLane[i] = lane;
      if (lane < 0) continue;
      this.chain[i] = this.head[lane];
      this.head[lane] = i;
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
      if (car.next < 0) car.next = this.chooseNext(car.lane, car.bus);
      const toEnd = lane.length - car.s;
      this.leader(i, car);
      let gap = this.gap;
      let leadSpeed = this.leadSpeed;

      // Wait at the stop line, clear of the junction box, until the junction ahead is clear (on a
      // short stretch between two junctions, no closer than halfway along it).
      const stopBack = Math.min(Math.max(this.radius[lane.to] + 1, 2.5), lane.length * 0.5);
      if (toEnd < JUNCTION_ZONE + stopBack && this.crossing[lane.to]) {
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
      car.v = Math.max(v + acc * dt, 0);
      car.s += car.v * dt;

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
        // Keep to the closest lane, with the odd lane change, but only into a lane with room.
        let best = 0;
        for (let k = 1; k < offs.length; k++) if (Math.abs(offs[k] - prevOffset) < Math.abs(offs[best] - prevOffset)) best = k;
        if (offs.length > 1 && Math.random() < 0.15) {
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
        car.lane = car.next;
        lane = this.lanes[car.lane];
        car.sub = best;
        car.seg = 0;
        car.next = this.chooseNext(car.lane, car.bus);
      }
      // Let go of the junction once clear of its box.
      if (car.claimed >= 0 && car.lane !== car.claimLane && car.s > Math.max(6, this.radius[lane.from] + car.len)) this.release(car);

      // Ease toward the lane so corners and lane changes are rounded off.
      car.seg = sampleLane(lane, car.s, this.offsets[car.lane][car.sub], car.seg, this.sample);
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
      (d < near ? this.mid[car.style] : d < middle ? this.low[car.style] : car.bus ? this.farBus : this.far).add(this.matrix, car.color);
    }
    for (const layer of this.mid) layer.finish();
    for (const layer of this.low) layer.finish();
    this.far.finish();
    this.farBus.finish();
  }
}
