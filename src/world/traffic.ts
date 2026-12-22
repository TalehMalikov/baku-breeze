import {
  Euler,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Color,
  type Material,
} from 'three';
import { BUS_ROAD_CLASSES, type BusStopsData } from '../data/busStopsData';
import { laneCount, type CityData } from '../data/cityData';
import { BUS_AXLES, BUS_FRONT_DOOR, BUS_LENGTH, BUS_WIDTH, createTrafficBusGeometry } from '../player/models/bus';
import { createVehicleGeometry, FLEET, paintOf, type Detail } from '../player/models/fleet';
import { paintColor, VEHICLE_UNIT } from '../player/models/vehicleParts';
import { InstanceRing } from '../render/instanceRing';
import { QUALITY } from '../render/quality';
import { carLamps, carSnowColor } from './carLamps';
import { buildNetwork, laneDirection, sampleLane, type Lane } from './network';
import type { BodyOwner, Obstacles } from './obstacles';
import type { Terrain } from './terrain';
import { TrafficCrashes } from './trafficCrash';
import { createTrafficMaterial } from './trafficMaterial';
import type { ZebraWalkers } from './zebraWalkers';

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
// A jam that never clears (cars waiting on one another round a block or a junction, or for room in
// a lane that never frees up): the car at its head, once it has stood this many seconds with no
// light, bus stop or player to wait for, starts over somewhere else if it is out of sight, or else
// squeezes through for a few seconds, and the queue behind it moves up as usual.
const STUCK = 20;
const UNSTICK = 4;
const CALM_CHAIN = 80; // cars back from a red light (or a bus at its stop, or the player) still waiting for it
const UNSTICK_SEEN = 250; // meters from the camera within which it squeezes through rather than starting over
// Lanes across a junction where the road runs straight on (within 20 degrees) line up by position:
// a lane further across is steered over to, this many meters along per meter across.
const STRAIGHT_COS = Math.cos((20 * Math.PI) / 180);
const DRIFT = 10;
// Where the road narrows straight on, the lanes nearest its sides end before the junction, each
// one further out this much sooner (a long taper), and their cars move over to the lanes running on:
// within ZONE meters of their lane's end they look for a gap, and within ASK meters the cars in the
// lane they're moving into let them in, one by one (zipping); with no gap yet they wait at the end.
const END_GAP = 2;
const STAGGER = 45;
const ZONE = 60;
const ASK = 40;
// Changing lanes of its own accord (into a lane that moves better), no closer than this to the junction.
const CHANGE_END = 45;
const CHANGE_GAIN = 0.5; // m/s² the car must gain by it
const LAT_CREEP = 0.4; // m/s along the road a lane change makes headway at, however slow the car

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

/**
 * The traffic's vehicle types (see fleet.ts) and the BakuBus buses on the main roads, which make up
 * this share of it.
 */
const BUS_SHARE = 0.03;
const BUS = FLEET.length; // the buses' style index, after the cars'
/** BakuBus crimson, and the green of the newer electric buses. */
const BUS_COLORS = [paintColor('#7d0f22', false), paintColor('#2a8441', false)];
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
  style: number; // index into FLEET, or BUS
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
  // Moving over to the next lane along a stretch (or across a junction to a lane that lies further
  // across): the sideways offset still to make up (meters, right of the new lane), the lane being
  // left (-1 once clear of it), and the move as an S-curve along the road: the offset it started
  // from, meters driven since and meters it takes.
  lat: number;
  fromSub: number;
  latFrom: number;
  latGo: number;
  latLen: number;
  // The lane it asks the cars to let it into because its own ends just ahead (-1 none), and
  // seconds until it next weighs a lane change.
  ask: number;
  think: number;
  // The car it is following (-1 none), whether it is waiting for a reason (a red light, its bus stop,
  // the player, or a car ahead doing so) and how many cars back from that reason it is, seconds it
  // has stood still without one, and seconds left squeezing through a jam that wouldn't clear.
  lead: number;
  calm: boolean;
  calmN: number;
  stuck: number;
  unstick: number;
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

/**
 * How the lanes of a stretch run on into those of the next where the road goes straight on: lined
 * up by position across, so a road that widens, narrows or shifts sideways keeps its cars in order.
 */
interface StraightMap {
  /** Per lane: the one it runs on into (the nearest, for a lane that ends). */
  to: Int8Array;
  /** Per lane: 0 if it runs on; else the way its cars move over before it ends (+1 right, -1 left)... */
  dir: Int8Array;
  /** ...and how many lanes that is. */
  rank: Int8Array;
  /** Whether the next stretch has more lanes. */
  widens: boolean;
}

/** IDM acceleration at speed v (desired v0) behind a car `gap` meters ahead going vl. */
function idm(v: number, v0: number, gap: number, vl: number): number {
  const sStar = MIN_GAP + v * HEADWAY + (v * (v - vl)) / (2 * Math.sqrt(ACCEL * BRAKE));
  const interact = gap === Infinity ? 0 : (Math.max(sStar, 0) / Math.max(gap, 0.1)) ** 2;
  return ACCEL * (1 - (v / v0) ** 4 - interact);
}

/** Meters along per meter across a lane change takes at speed v: about 3.5 s at speed, tighter when crawling. */
function changePerMeter(v: number): number {
  return Math.min(Math.max(0.9 * v + 2, 3.5), 14);
}

/** Where the lanes run, meters right of the lane's line: as many as the markings show. */
function laneOffsets(lane: Lane): number[] {
  const h = lane.half;
  const n = laneCount(h, lane.oneway);
  if (lane.oneway) return Array.from({ length: n }, (_, k) => -h + ((k + 0.5) * 2 * h) / n + lane.shift);
  return Array.from({ length: n }, (_, k) => Math.max(((k + 0.5) * h) / n, 0.95));
}

/** Each car's type: the fleet's shares, then the buses, spread at random. */
function assignStyles(count: number): number[] {
  const shares = [...FLEET.map((t) => t.share), BUS_SHARE];
  const total = shares.reduce((a, b) => a + b, 0);
  const exact = shares.map((s) => (s / total) * count);
  const n = exact.map(Math.floor);
  // The largest remainders get the cars left over.
  const order = exact.map((e, i) => [e - n[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = count - n.reduce((a, b) => a + b, 0); k < left; k++) n[order[k][1]]++;
  const styles = n.flatMap((c, i) => Array<number>(c).fill(i));
  for (let i = styles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [styles[i], styles[j]] = [styles[j], styles[i]];
  }
  return styles;
}

/** Per type, its paints as instance colors (shared by the cars wearing them). */
const PAINTS = FLEET.map((t) => t.palette.map(([name, weight]) => ({ color: paintOf(name), weight })));

/** A paint for a car of type `style`, from its palette. */
function pickColor(style: number): Color {
  if (style === BUS) return BUS_COLORS[Math.random() < 0.7 ? 0 : 1];
  const palette = PAINTS[style];
  let r = Math.random() * palette.reduce((t, p) => t + p.weight, 0);
  for (const p of palette) if ((r -= p.weight) <= 0) return p.color;
  return palette[0].color;
}

/** One level of detail: an instanced mesh whose matrices and colors are rewritten every frame. */
class CarLayer {
  readonly mesh: InstancedMesh;
  private readonly matrices: InstanceRing;
  private readonly colors: InstanceRing;
  count = 0;

  /** `capacity`: how many cars it can draw at once (every car of its type). */
  constructor(geometry: BufferGeometry, material: Material, name: string, shadows: boolean, capacity: number) {
    this.matrices = new InstanceRing(capacity, 16);
    this.colors = new InstanceRing(capacity, 3);
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix = this.matrices.current;
    this.mesh.instanceColor = this.colors.current;
    this.mesh.frustumCulled = false; // cars are culled one by one
    this.mesh.castShadow = shadows;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.name = name;
    this.mesh.userData.unit = VEHICLE_UNIT;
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
    // Most layers are empty most of the time (a type nobody sees at that distance): skip them altogether.
    this.mesh.visible = this.count > 0;
    this.count = 0;
  }
}

/**
 * City traffic: cars that follow the road network, keep to the right in
 * marked lanes, respect one-way streets, keep their distance, slow for turns
 * and take turns crossing junctions. They live around the camera; cars that
 * fall too far behind reappear on roads ahead.
 */
export class Traffic implements BodyOwner {
  readonly group = new Group();
  /** Cars the player knocked loose (trafficCrash.ts). */
  readonly crashes = new TrafficCrashes();
  private readonly lanes: Lane[];
  private readonly offsets: number[][];
  private readonly speeds: Float32Array;
  private readonly weights: Float32Array;
  private readonly degree: Int32Array;
  /** Per lane: start direction x, z, end direction x, z. */
  private readonly dirs: Float32Array;
  private readonly cars: Car[] = [];
  // Per vehicle type: near (detailed, casting shadows), middle and far.
  private readonly near: CarLayer[];
  private readonly middle: CarLayer[];
  private readonly far: CarLayer[];
  private readonly openBus: CarLayer; // near, waiting at a stop with its doors open
  private readonly styles = assignStyles(COUNT);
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
  /** How one lane's sub-lanes run on into the next's straight on (see `straightMap`), worked out once per pair. */
  private readonly straightCache = new Map<number, StraightMap | null>();
  private signalStops: SignalStop[][] = [];
  private signalState: Uint8Array | null = null;
  private walkers: ZebraWalkers | null = null;

  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly projScreen = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly pos = new Vector3();
  private readonly unit = new Vector3(VEHICLE_UNIT, VEHICLE_UNIT, VEHICLE_UNIT); // vehicle geometry is stored in these units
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

    // One material for every vehicle: each type at each distance is one draw call.
    const material = createTrafficMaterial();
    const counts = Array.from({ length: BUS + 1 }, (_, i) => this.styles.filter((s) => s === i).length);
    const nearDetail: Detail = QUALITY.low ? 'lite' : 'near';
    const geometry = (detail: Detail, style: number) => (style === BUS ? createTrafficBusGeometry(detail) : createVehicleGeometry(FLEET[style], detail));
    const name = (style: number) => (style === BUS ? 'bus' : FLEET[style].name);
    const layers = (detail: Detail, label: string, shadows: boolean) =>
      counts.map((n, style) => new CarLayer(geometry(detail, style), material, `traffic-${label}-${name(style)}`, shadows, Math.max(n, 1)));
    this.near = layers(nearDetail, 'near', true);
    this.middle = layers('middle', 'middle', false);
    this.far = layers('far', 'far', false);
    this.openBus = new CarLayer(createTrafficBusGeometry(nearDetail, true), material, 'traffic-near-bus-open', true, Math.max(counts[BUS], 1));
    this.group.add(...this.near.map((l) => l.mesh), ...this.middle.map((l) => l.mesh), ...this.far.map((l) => l.mesh), this.openBus.mesh, this.crashes.mesh);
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

  /** People at and on the crossings (pedestrians.ts): the cars give way to them (zebraWalkers.ts). */
  yieldTo(walkers: ZebraWalkers): void {
    this.walkers = walkers;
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
      car.ask = -1;
      car.prevLane = -1;
      car.seg = sampleLane(l, s, this.offsets[lane][sub], 0, this.sample);
      car.x = this.sample.x;
      car.z = this.sample.z;
      car.heading = Math.atan2(-this.sample.dx, -this.sample.dz);
      car.y = this.terrain.heightAt(car.x, car.z);
      car.pitch = 0;
      this.crashes.clear(car.id);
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

  /**
   * How sub-lanes of lane `a` run on into those of lane `b` if b carries straight on from it: lined
   * up so they lie as close across as can be; where b has fewer, those left over at the sides end
   * (the curb side's first, if it could be either). Null where b turns off.
   */
  private straightMap(a: number, b: number): StraightMap | null {
    const key = a * this.lanes.length + b;
    const hit = this.straightCache.get(key);
    if (hit !== undefined) return hit;
    let map: StraightMap | null = null;
    const d = this.dirs;
    if (d[a * 4 + 2] * d[b * 4] + d[a * 4 + 3] * d[b * 4 + 1] > STRAIGHT_COS) {
      const p = this.offsets[a];
      const q = this.offsets[b];
      const n = p.length;
      const m = q.length;
      const both = Math.min(n, m);
      let best = 0;
      let bestCost = Infinity;
      for (let k = 0; k <= Math.abs(n - m); k++) {
        let cost = 0;
        for (let j = 0; j < both; j++) cost += Math.abs(n <= m ? p[j] - q[j + k] : p[j + k] - q[j]);
        if (cost < bestCost - 1e-3) {
          bestCost = cost;
          best = k;
        }
      }
      // Lanes that don't line up at all (a mapping quirk): leave them to the turn rules.
      if (bestCost / both < 12) {
        const to = new Int8Array(n);
        const dir = new Int8Array(n);
        const rank = new Int8Array(n);
        for (let j = 0; j < n; j++) {
          if (n <= m) {
            to[j] = j + best;
            continue;
          }
          const t = j - best;
          to[j] = Math.min(Math.max(t, 0), m - 1);
          if (t < 0) {
            dir[j] = 1;
            rank[j] = -t;
          } else if (t > m - 1) {
            dir[j] = -1;
            rank[j] = t - m + 1;
          }
        }
        map = { to, dir, rank, widens: m > n };
      }
    }
    this.straightCache.set(key, map);
    return map;
  }

  /** Where a sub-lane `rank` lanes from those running on ends, meters along `lane` (the outer ones first). */
  private laneEnd(lane: Lane, rank: number): number {
    return lane.length - END_GAP - (rank - 1) * Math.min(STAGGER, lane.length * 0.25);
  }

  /** Starts moving `total` meters across (right of its lane, to be made up) along `perMeter` meters per meter. */
  private steer(car: Car, total: number, perMeter: number): void {
    car.lat = car.latFrom = total;
    car.latGo = 0;
    car.latLen = Math.max(Math.abs(total) * perMeter, 6);
  }

  /**
   * Moves the car over to sub-lane `to` of its stretch if the gaps there are big enough: `urgency`
   * from 1 (just started looking) to 0 (its lane ends here) for a car that must, 2 for one that
   * merely would like to, -1 for one squeezing through a stuck jam (only not into another car).
   */
  private moveTo(i: number, car: Car, to: number, urgency: number): boolean {
    const offs = this.offsets[car.lane];
    if (to < 0 || to >= offs.length || to === car.sub) return false;
    const u = urgency;
    for (let j = this.head[car.lane]; j >= 0; j = this.chain[j]) {
      if (j === i) continue;
      const o = this.cars[j];
      if (o.sub !== to && o.fromSub !== to) continue;
      const g = Math.abs(o.s - car.s) - (o.len + car.len) / 2;
      const ahead = o.s > car.s;
      let need: number;
      if (u < 0) need = ahead ? 0.3 : 0.2;
      else if (u > 1) need = ahead ? MIN_GAP + car.v * 0.6 + Math.max(car.v - o.v, 0) : MIN_GAP + 1 + o.v * 1.1 + Math.max(o.v - car.v, 0);
      else if (ahead) need = 0.8 + car.v * (0.3 + 0.4 * u) + Math.max(car.v - o.v, 0) * 0.5;
      else need = 0.6 + o.v * (0.3 + 0.7 * u) + Math.max(o.v - car.v, 0) * 0.6;
      if (g < need) return false;
    }
    this.steer(car, car.lat + offs[car.sub] - offs[to], changePerMeter(car.v));
    car.fromSub = car.sub;
    car.sub = to;
    return true;
  }

  /**
   * Weighs moving over to a lane either side that moves better (MOBIL, briefly): it does if it
   * could speed up there by CHANGE_GAIN, with room ahead and behind, and the lane doesn't end soon.
   */
  private considerChange(i: number, car: Car, gap: number, leadSpeed: number, map: StraightMap | null): void {
    const offs = this.offsets[car.lane];
    const lane = this.lanes[car.lane];
    const v0 = Math.max(this.speeds[car.lane] * car.factor, 0.5);
    const now = idm(car.v, v0, gap, leadSpeed);
    let best = -1;
    let bestGain = CHANGE_GAIN;
    for (const to of [car.sub - 1, car.sub + 1]) {
      if (to < 0 || to >= offs.length) continue;
      if (map && map.dir[to] !== 0 && car.s > this.laneEnd(lane, map.rank[to]) - ZONE - 30) continue;
      let ahead = Infinity;
      let speed = 0;
      for (let j = this.head[car.lane]; j >= 0; j = this.chain[j]) {
        if (j === i) continue;
        const o = this.cars[j];
        if ((o.sub !== to && o.fromSub !== to) || o.s < car.s) continue;
        const g = o.s - car.s - (o.len + car.len) / 2;
        if (g < ahead) {
          ahead = g;
          speed = o.v;
        }
      }
      const gain = idm(car.v, v0, ahead, speed) - now;
      if (gain > bestGain) {
        bestGain = gain;
        best = to;
      }
    }
    if (best >= 0) this.moveTo(i, car, best, 2);
  }

  /** The lane a car takes in lane `next` when it turns in: the closest one (a bus keeps to the curb); straight on, the one its own runs on into. */
  private entrySub(car: Car, next: number): number {
    const offs = this.offsets[next];
    const map = this.straightMap(car.lane, next);
    if (map) {
      // A bus takes the curb lane where one is added beside its own.
      if (car.bus && map.widens && Math.abs(offs[offs.length - 1] - this.offsets[car.lane][car.sub] - car.lat) < 5) return offs.length - 1;
      return map.to[car.sub];
    }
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
    // Straight on, the lanes' lines run on into each other and a lane further across is steered
    // over to (`lat`), so the path keeps this lane's offset beyond either end.
    if (s > lane.length && car.next >= 0) {
      at = s - lane.length;
      if (!this.straightMap(car.lane, car.next)) offset = this.offsets[car.next][Math.max(car.nsub, 0)];
      lane = this.lanes[car.next];
    } else if (s < 0 && car.prevLane >= 0) {
      if (!this.straightMap(car.prevLane, car.lane)) offset = this.offsets[car.prevLane][car.prevSub];
      lane = this.lanes[car.prevLane];
      at = lane.length + s;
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

  /** Whether the stretch past the junction ahead has room for the car at its start in some lane. */
  private exitFree(car: Car): boolean {
    const next = car.next;
    if (next < 0) return true;
    const subs = this.offsets[next].length;
    const need = car.len + MIN_GAP + 1.5;
    let blocked = 0;
    for (let j = this.head[next]; j >= 0; j = this.chain[j]) {
      const o = this.cars[j];
      if (o.lane !== next || o.v > 2 || o.s - o.len / 2 > need) continue;
      blocked |= 1 << Math.min(o.sub, 30);
      if (o.fromSub >= 0) blocked |= 1 << Math.min(o.fromSub, 30);
    }
    for (let k = 0; k < subs; k++) if (!(blocked & (1 << Math.min(k, 30)))) return true;
    return false;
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
        // car is moving out of, less and less as it gets across; one whose own lane ends just
        // ahead and asks to be let into this one, if it's clear ahead (zipping); and near the
        // junction, one in another lane headed for the same spot past it (the lanes narrow, or it forks there).
        // A car whose lane ends slots in behind the one ahead in the lane it asks into, so the
        // two lanes zip together at the same speed instead of waiting for a gap.
        if (car.fromSub >= 0 && o.sub === car.fromSub) g += 5 * (1 - Math.min(Math.abs(car.lat) / width, 1));
        else if (o.ask === car.sub && o.fromSub < 0) {
          if (g < 0.3 || g > ASK) continue;
        } else if (car.ask >= 0 && (o.sub === car.ask || o.fromSub === car.ask)) {
          if (g < 0 || g > ASK) continue;
        } else if (!this.sameSpot(car, o)) continue;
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
      // Past it, or not in the curb lane (or still moving over to it) in time to pull in: drive on.
      const curb = car.sub === offs.length - 1 && car.fromSub < 0 && Math.abs(car.lat) < 0.5;
      if (dist < -1 || (!curb && dist < PULL_IN)) {
        car.served = car.stopId;
        car.stopLane = -1;
        return Infinity;
      }
      // Further back, still moving over to the curb lane.
      if (!curb) return Infinity;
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
  private moveOver(i: number, car: Car, map: StraightMap | null): void {
    const lane = this.lanes[car.lane];
    for (const to of [car.sub - 1, car.sub + 1]) {
      // Not into a lane about to end.
      if (map && to >= 0 && to < map.dir.length && map.dir[to] !== 0 && car.s > this.laneEnd(lane, map.rank[to]) - ZONE) continue;
      if (this.moveTo(i, car, to, 2)) return;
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
    this.walkers?.begin();
    const cx = camera.position.x;
    const cz = camera.position.z;
    const altitude = camera.position.y - this.terrain.heightAt(cx, cz);

    if (!this.cars.length) {
      this.refreshSpawnLanes(cx, cz, 0, SPAWN_MAX);
      for (let i = 0; i < COUNT; i++) {
        const style = this.styles[i];
        const bus = style === BUS;
        const color = pickColor(style);
        const car: Car = {
          lane: 0, sub: 0, s: 0, seg: 0, v: 0, factor: bus ? 0.75 + Math.random() * 0.1 : 0.85 + Math.random() * 0.25, next: -1, claimed: -1,
          claimLane: -1, wait: 0, style, bus, len: bus ? BUS_LENGTH : FLEET[style].length, color, x: 0, z: 0, y: 0, heading: 0, pitch: 0,
          stopLane: -1, stopS: 0, stopAt: 0, stopId: -1, served: -1, dwell: 0, pull: 0, curbShift: 0, lat: 0, fromSub: -1,
          nsub: -1, qx: NaN, qz: NaN, id: i, prevLane: -1, prevSub: 0, dwellAll: 0, lead: -1, calm: false, calmN: 0, stuck: 0, unstick: 0,
          latFrom: 0, latGo: 0, latLen: 1, ask: -1, think: Math.random(),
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
      // The head of a jam that won't clear (the car ahead, if any, has stood there no longer and isn't
      // already squeezing through) gets going again.
      if (car.unstick <= 0 && car.stuck > STUCK) {
        const seen = Math.hypot(car.x - cx, car.z - cz) < UNSTICK_SEEN;
        const o = car.lead >= 0 ? this.cars[car.lead] : null;
        if (!seen) {
          // Out of sight, any car stuck that long starts over elsewhere, draining the jam.
          car.stuck = 0;
          car.lead = -1;
          if (!this.place(car)) car.unstick = UNSTICK;
        } else if (!o || (o.unstick <= 0 && o.v < 0.5 && o.stuck <= car.stuck)) {
          car.stuck = 0;
          car.lead = -1;
          car.unstick = UNSTICK;
        }
      }

      let lane = this.lanes[car.lane];
      // Knocked loose by the player: sliding, standing with its hazards on, or steering back to where its lane has it.
      if (this.crashes.active(car.id)) {
        if (car.claimed >= 0) this.release(car);
        // How far along its lane it has got (it slid on while knocked loose): it steers back to beside it, not back there.
        const off = this.offsets[car.lane][car.sub];
        for (let k = 0; k < 2; k++) {
          sampleLane(lane, car.s, off, 0, this.sample);
          car.s = Math.min(Math.max(car.s + (car.x - this.sample.x) * this.sample.dx + (car.z - this.sample.z) * this.sample.dz, 0), lane.length);
        }
        sampleLane(lane, car.s, off, 0, this.sample);
        if (this.crashes.step(car, dt, this.sample.x, this.sample.z, Math.atan2(-this.sample.dx, -this.sample.dz), this.cars)) {
          car.v = 0;
          car.lat = 0;
          car.calm = true;
          car.calmN = 0;
          car.stuck = 0;
          car.lead = -1;
          continue;
        }
      }
      if (car.next < 0) {
        car.next = this.chooseNext(car.lane, car.bus);
        this.predict(car);
      }
      const toEnd = lane.length - car.s;
      this.leader(i, car);
      car.lead = this.lead;
      const leadGap = this.gap;
      // Squeezing through a stuck jam: past the cars in the way.
      let gap = car.unstick > 0 ? Infinity : this.gap;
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
      if (!held && car.unstick <= 0 && toEnd < JUNCTION_ZONE + stopBack && this.crossing[lane.to] && !atStop) {
        if (car.claimed >= 0 && car.claimed !== lane.to && car.lane !== car.claimLane) this.release(car);
        // Don't block the box: still short of the line, wait there until the road past the junction
        // has room for it (otherwise it stops in the junction and holds up the cross traffic: gridlock).
        const line = toEnd - stopBack - (car.len - CAR_LENGTH) / 2;
        const exitOk = line < 0.5 || this.exitFree(car);
        if (!exitOk && car.claimed === lane.to) this.release(car);
        if (!exitOk || !this.claim(car, lane.to)) {
          if (exitOk) car.wait += dt;
          const stop = line;
          if (stop < gap) {
            gap = Math.max(stop, 0.1);
            leadSpeed = 0;
          }
        } else car.wait = 0;
      }

      const map = car.next >= 0 ? this.straightMap(car.lane, car.next) : null;
      const curb = this.offsets[car.lane].length - 1;
      car.ask = -1;
      if (car.bus) {
        const halt = this.busStop(car, toEnd, dt);
        if (halt < gap) {
          gap = halt;
          leadSpeed = 0;
        }
        // Pulling in at a stop on this stretch from another lane: move over to the curb lane first.
        if (car.stopLane === car.lane && car.dwell <= 0 && car.sub < curb) {
          const room = car.stopS - car.s - PULL_IN;
          if (car.fromSub < 0 && Math.abs(car.lat) < 1.5) this.moveTo(i, car, car.sub + 1, Math.min(Math.max(room / 60, 0), 1));
        }
      } else if (car.fromSub < 0 && this.lead >= 0 && this.gap < PASS_BEHIND) {
        // Behind a bus at its stop: move over and pass it, if there is another lane with room.
        const o = this.cars[this.lead];
        if (o.bus && o.lane === car.lane && o.sub === car.sub && (o.dwell > 0 || o.stopLane === o.lane)) this.moveOver(i, car, map);
      }

      // The road narrows straight on and this lane ends before the junction: move over in time, or
      // wait at its end for a gap (the cars in the lane it moves into let it in, near the end).
      if (map && map.dir[car.sub] !== 0 && !(car.bus && (car.stopLane === car.lane || car.pull > 0.05))) {
        const left = this.laneEnd(lane, map.rank[car.sub]) - car.s - car.len / 2;
        if (left < ZONE) {
          const to = car.sub + map.dir[car.sub];
          if (left < ASK || car.v < 2) car.ask = to;
          if (car.fromSub < 0 && Math.abs(car.lat) < 1.5 && this.moveTo(i, car, to, car.unstick > 0 ? -1 : Math.min(Math.max(left / ZONE, 0), 1))) {
            // Squeezing in ends the squeeze: from here it follows the lane it joined.
            car.unstick = 0;
            gap = Math.min(this.gap, gap);
          }
        }
        // Still in the lane that ends (or moving on into another that does): stop at its end.
        if (map.dir[car.sub] !== 0) {
          const end = this.laneEnd(lane, map.rank[car.sub]) - car.s - car.len / 2;
          if (end > -1) {
            const g = Math.max(end - 0.5 + MIN_GAP, 0.1);
            if (g < gap) {
              gap = g;
              leadSpeed = 0;
            }
          }
        }
      } else if (!car.bus && car.fromSub < 0 && car.lat === 0 && car.unstick <= 0 && (car.think -= dt) <= 0) {
        // Now and then: a lane that moves better?
        car.think = 0.7 + Math.random() * 0.8;
        if (curb > 0 && toEnd > CHANGE_END && car.s > 10 && car.v > 1 && leadGap < 80) this.considerChange(i, car, leadGap, this.leadSpeed, map);
      }

      // Give way to the player when they're in the road ahead.
      let blocked = false;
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
          blocked = true;
        }
      }
      // And to cars knocked loose in its way.
      if (this.crashes.count) {
        const g = this.crashes.gapFor(car.id, car.x, car.z, car.heading, car.len);
        if (g < gap) {
          gap = Math.max(g, 0.1);
          leadSpeed = 0;
          blocked = true;
        }
      }
      // And to people on a crossing, or at a zebra's kerb about to cross.
      if (this.walkers?.count) {
        const g = this.walkers.gapFor(car.x, car.z, car.heading, car.v, car.len);
        if (g < gap) {
          gap = Math.max(g, 0.1);
          leadSpeed = 0;
          blocked = true;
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
      const front = car.lead >= 0 ? this.cars[car.lead] : null;
      // (A bus waits for its stop once pulling up at it. Counting the cars back from the reason, a
      // ring of cars each waiting on the one ahead, with no reason at its head, isn't calm for long.)
      const halted = car.bus && (car.dwell > 0 || (car.stopLane === car.lane && car.pull > 0.05));
      car.calmN = held || halted || blocked ? 0 : front !== null && front.calm && leadGap < 12 ? front.calmN + 1 : CALM_CHAIN + 1;
      car.calm = car.calmN <= CALM_CHAIN;
      if (car.calm || car.v > 1.5 || car.unstick > 0) car.stuck = 0;
      else if (car.v < 0.5) car.stuck += dt;
      if (car.unstick > 0) car.unstick -= dt;
      // Moving over: steer across along an S-curve, as far along the road as it takes.
      if (car.lat !== 0) {
        // (Creeping across at a crawl too, so a car can't be caught astride two lanes for good.)
        car.latGo += Math.max(car.v, LAT_CREEP) * dt;
        const u = car.latGo / car.latLen;
        car.lat = u >= 1 ? 0 : car.latFrom * (1 - u * u * (3 - 2 * u));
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
        // Where it is across (meters right of the lane's line), lane change and all.
        const prevOffset = this.offsets[car.lane][car.sub] + car.lat;
        const offs = this.offsets[car.next];
        const enter = car.s - lane.length;
        const straight = this.straightMap(car.lane, car.next) !== null;
        // Keep to the closest lane (buses to the curb lane, where their stops are; straight on,
        // the lane its own runs on into), with the odd lane change at a turn, but only into a lane with room.
        let best = this.entrySub(car, car.next);
        if (!straight && !car.bus && offs.length > 1 && Math.random() < 0.15) {
          const other = Math.min(Math.max(best + (Math.random() < 0.5 ? -1 : 1), 0), offs.length - 1);
          if (this.roomAt(car.next, other, enter, i)) best = other;
        }
        if (!this.roomAt(car.next, best, enter, i)) {
          let free = -1;
          for (let k = 0; k < offs.length; k++) if (this.roomAt(car.next, k, enter, i) && (free < 0 || Math.abs(offs[k] - prevOffset) < Math.abs(offs[free] - prevOffset))) free = k;
          if (free < 0 && car.unstick <= 0) {
            // No room yet (another car just turned in): wait here.
            car.s = lane.length;
            car.v = 0;
            break;
          }
          if (free >= 0) best = free;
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
        // Straight on, a lane that lies further across (the road widens, narrows or shifts) is
        // steered over to rather than jumped to; round a turn the corner is rounded off anyway.
        const jump = straight ? prevOffset - offs[best] : 0;
        if (Math.abs(jump) > 0.05 && Math.abs(jump) < 16) this.steer(car, jump, Math.abs(jump) > 2 ? DRIFT : changePerMeter(car.v));
        else car.lat = 0;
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
      // (Not turned by creeping across at a standstill.)
      if (mx * mx + mz * mz > 1e-6 && car.v > 0.3) {
        let d = Math.atan2(-mx, -mz) - car.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        car.heading += d * turn;
      }
    }

    this.draw(camera, altitude);
    this.crashes.draw(camera, this.frustum, dt);
  }

  /** The cars within `r` of (x, z), as bodies for the player's collisions. */
  fillBodies(o: Obstacles, x: number, z: number, r: number): void {
    for (const car of this.cars) {
      if (car.lane < 0) continue;
      const dx = car.x - x;
      const dz = car.z - z;
      if (dx * dx + dz * dz > r * r) continue;
      this.crashes.fillBody(car, o.nextBody());
    }
  }

  /** Car `id` was pushed out of the player's way and given an impulse: it's knocked loose. */
  shove(id: number, dx: number, dz: number, jx: number, jz: number, px: number, pz: number): void {
    const car = this.cars[id];
    if (car && car.lane >= 0) this.crashes.shove(car, dx, dz, jx, jz, px, pz);
  }

  /** Every car, for wrecks sliding into them (those not on a lane right now stand nowhere). */
  get all(): readonly Car[] {
    return this.cars;
  }

  /** Takes a car that has been wrecked out of the traffic: another drives on somewhere else in its place. */
  takeOut(id: number): void {
    const car = this.cars[id];
    if (this.place(car)) return;
    this.release(car);
    this.relink(id, -1);
    car.lane = -1;
    car.x = car.z = 1e6;
  }

  /** The vehicle types' detailed geometries, by style (the buses last), for drawing their wrecks. */
  get shapes(): BufferGeometry[] {
    return this.near.map((l) => l.mesh.geometry);
  }

  /** Calls `fn` with points every few meters along every driving lane within `r` of (x, z), and the way it runs. */
  forEachLanePoint(x: number, z: number, r: number, fn: (x: number, z: number, heading: number) => void): void {
    const at = this.sample;
    this.lanes.forEach((lane, i) => {
      if (!this.weights[i] || lane.length < 12 || Math.hypot(lane.mx - x, lane.mz - z) > r + lane.length / 2) return;
      for (const off of this.offsets[i]) {
        let seg = 0;
        for (let s = 6; s < lane.length - 5; s += 5) {
          seg = sampleLane(lane, s, off, seg, at);
          if (Math.hypot(at.x - x, at.z - z) < r) fn(at.x, at.z, Math.atan2(-at.dx, -at.dz));
        }
      }
    });
  }

  private draw(camera: Camera, altitude: number): void {
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const cx = camera.position.x;
    const cz = camera.position.z;
    const near = NEAR + altitude * 0.5;
    const middle = MIDDLE + altitude * 0.5;
    carLamps.begin();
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
      // Winter's falling snow glows in the nearest cars' lamps, seen or not, and settles on a car
      // standing a long while (carLamps.ts).
      carLamps.offer(d, car.x, car.y, car.z, fx, fz, car.len);
      const color = carSnowColor(car.color, car.id, car.v > 0.5, this.time);
      this.sphere.center.set(car.x, car.y + 1, car.z);
      this.sphere.radius = car.len * 0.6;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      this.euler.set(car.pitch, car.heading, 0);
      this.quat.setFromEuler(this.euler);
      this.pos.set(car.x, car.y, car.z);
      this.matrix.compose(this.pos, this.quat, this.unit);
      // A bus at a stop opens its doors a moment after pulling up, and closes them a moment before it leaves.
      const open = car.bus && car.dwell > 1.2 && car.dwellAll - car.dwell > 0.8;
      (d < near ? (open ? this.openBus : this.near[car.style]) : d < middle ? this.middle[car.style] : this.far[car.style]).add(this.matrix, color);
    }
    carLamps.end();
    for (const layer of this.near) layer.finish();
    for (const layer of this.middle) layer.finish();
    for (const layer of this.far) layer.finish();
    this.openBus.finish();
  }
}
