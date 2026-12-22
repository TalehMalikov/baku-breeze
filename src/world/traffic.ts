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
import { trafficBlockers, type TrafficBlocker } from './trafficBlockers';
import { TrafficCrashes } from './trafficCrash';
import { createTrafficMaterial } from './trafficMaterial';
import { lanePoint, turnPoint, turnReach, type PathPoint } from './trafficPaths';
import { TrafficSpace } from './trafficSpace';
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
const PATIENCE = 4; // seconds a car waits at a junction before the others there let it go first
const CONFLICT = 2.25; // two cars crossing a junction whose paths' middles pass closer than this take turns
// A jam that never clears (cars waiting on one another round a block or a junction, or for room in
// a lane that never frees up): the car at its head, once it has stood this many seconds with no
// light, bus stop or player to wait for, starts over somewhere else if it is out of sight, or else
// goes without waiting its turn for a few seconds (never into another car), and the queue behind it
// moves up as usual.
const STUCK = 10;
const NOWHERE = 40; // seconds without getting NET meters further (however it shuffles about) after which one out of sight starts over
const NET = 6;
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
// No car moves into another, whatever lanes they are on: each looks along the very line it will drive
// (trafficPaths.ts) for anything standing in it (trafficSpace.ts) and brakes, and a move that would
// touch something isn't made.
const TOUCH = 0.07; // meters kept between two cars' sides at the very least
const SIDE = 0.18; // and looked for when looking ahead
const LOOK_MAX = 55; // meters a car looks ahead at most
const FAR_STEP = 320; // meters from the camera beyond which a car moves on every other frame
const LOOK_EVERY = 3; // frames between looks, unless something is near
// Something standing in the lane for good (a wreck, the player's parked car): cars stop this much
// further back from it, to have room to steer round, and once they've waited this long (seconds,
// by what it is) go round it in the next lane, or past it in the oncoming one when that's clear.
const STAND_BACK = 4.5;
const WAIT_WRECK = 0.6;
const WAIT_PLAYER = 2.5;
const WAIT_KNOCKED = 7;
// With no way round a wreck either (this many seconds without getting HEADWAY_MADE meters on), it
// creeps on and shoves the wreck aside, toward the nearer kerb, for so long before looking again.
const SHOVE_AFTER = 6;
const SHOVE_FOR = 12;
const HEADWAY_MADE = 6;
const SHOVE_SPEED = 0.9; // m/s
const FOLLOW = 14; // seconds after one has gone round it that the next follows without waiting
const PASS_SPEED = 4.5; // m/s while going round
const ROUND_LENGTHS = [9, 7, 5.5, 4];
const WEAVE_STEP = 2.5; // the grid a car threads its way between several wrecks on: meters along,
const WEAVE_SIDE = 0.4; // and across,
const WEAVE_ROWS = 25;
const WEAVE_COLS = 44;
const BACK_UP = 1.3; // m/s in reverse
const BLOCKERS = 64; // how many standing things are minded at most
/** The player's own car among the boxes in the carriageway. */
const PLAYER = COUNT + BLOCKERS;

/** The car or bike the player drives (vehicle.ts): where it is and how big (half its straight part, and its radius). */
interface PlayerVehicle {
  readonly position: { x: number; z: number };
  readonly heading: number;
  readonly spec: { readonly capsule: readonly [number, number] };
}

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
  /** The lane after the next, and its lane there. */
  next2: number;
  nsub2: number;
  /** Which way it strays from the nearest lane at its next turn (-1, 0, 1). */
  stray: number;
  /** The curves between its lanes: from the one it came from, into the next, and on into the one after: how far either side of their junctions they reach, and whether the road runs straight on. */
  r0: number;
  r1: number;
  r2: number;
  st0: boolean;
  st1: boolean;
  st2: boolean;
  /** The route the curves were worked out for. */
  routed: number;
  /** Meters driven in all. */
  odo: number;
  wait: number;
  owed: number; // seconds since it last moved on
  hl: number; // half its length and width
  hw: number;
  axle: number; // meters from its middle to its axles (the front's, and the rear's)
  axleR: number;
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
  stuckAt: number; // meters driven when it last got going so
  netAt: number; // meters driven when it last got anywhere, and seconds since
  netFor: number;
  unstick: number;
  // Near the end of its stretch: the lane it will take in the next one, and the point just past
  // the junction it is headed for (NaN when not near the end).
  nsub: number;
  qx: number;
  qz: number;
  // The lane it came from, and how far right of its line it left it (its tail is still on it for a while).
  prevLane: number;
  prevOff: number;
  // Looking ahead: what stands in its way (-1 nothing), how far off, how fast that goes its way and
  // frames until it looks again.
  seen: number;
  seenGap: number;
  seenSpeed: number;
  seenIn: number;
  // What it would have run into this frame (-1 nothing), and seconds it has stood in something's way with it in its own.
  touch: number;
  jam: number;
  // Seconds left shoving a wreck aside, and which way (1: to its right); since when, and from how far driven, wrecks have held it up (-1: they don't).
  shove: number;
  shoveTo: number;
  foiled: number;
  foiledAt: number;
  // The car it squeezes past, and for how long (seconds).
  past: number;
  pastFor: number;
  // Backing up: meters left, and seconds it waits after.
  back: number;
  backFor: number; // seconds spent at it
  pause: number;
  // Going round something: how far right it swings (meters), meters since it set off, meters it takes
  // to swing out (and back) and meters it stays out. And seconds it has waited behind it.
  round: number;
  roundGo: number;
  roundLen: number;
  roundHold: number;
  // Threading its way between several wrecks: how far right of its lane it is every WEAVE_STEP meters (null: the one swing above), and when it last looked for one.
  weave: Float32Array | null;
  weaveAt: number;
  behind: number;
  /** The lane beside it that it would go round in, if they let it in (-1 none). */
  want: number;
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
  // (On a narrow street a little to the right of its half's middle, so two cars can pass.)
  return Array.from({ length: n }, (_, k) => Math.max(((k + 0.5) * h) / n, 1.22));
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
/** How far right of its lane a car threading its way is, `g` meters into it: smoothly through the grid's points. */
function weaveAt(line: Float32Array, g: number): number {
  const t = g / WEAVE_STEP;
  if (t <= 0) return line[0];
  if (t >= WEAVE_ROWS - 1) return 0;
  const k = Math.floor(t);
  const u = t - k;
  const a = line[Math.max(k - 1, 0)];
  const b = line[k];
  const c = line[k + 1];
  const d = k + 2 < WEAVE_ROWS ? line[k + 2] : 0;
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
}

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

  // Junction crossing: the cars that hold each node, as a chain of claims (two per car: the junction
  // ahead and, over a short stretch, the one after), each with the way it crosses and where it lets go.
  private readonly holders: Int32Array;
  private readonly claimNode = new Int32Array(COUNT * 2).fill(-1);
  private readonly claimWay = new Int32Array(COUNT * 2);
  private readonly claimUntil = new Float64Array(COUNT * 2);
  private readonly claimExit = new Int32Array(COUNT * 2).fill(-1);
  private readonly claimNext = new Int32Array(COUNT * 2).fill(-1);
  /** Per node: who has waited longest to cross, how (its way) and when it last asked. */
  private readonly waiter: Int32Array;
  private readonly waiterWay: Int32Array;
  private readonly waiterAt: Float32Array;
  /** The ways across junctions (from a lane and sub-lane into another), numbered as they come up, with points along each. */
  private readonly ways = new Map<number, number>();
  private readonly wayPoints: Float32Array[] = [];
  private readonly wayFrom: number[] = [];
  private readonly crossings = new Map<number, boolean>();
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
  /** Every car's box, the wrecks' and the player's car's. */
  private readonly space = new TrafficSpace(COUNT + BLOCKERS + 1);
  private blockerCount = 0;
  private readonly blocker: TrafficBlocker[] = [];
  /** The car last taken out as a wreck. */
  private taken = -1;
  /** When a car last went round each standing item. */
  private readonly roundAt = new Float64Array(PLAYER + 1).fill(-1e9);
  /** The player's car, and seconds it has stood still. */
  private playerCar: PlayerVehicle | null = null;
  private playerStill = 0;
  private frame = 0;
  private readonly seenNow = new Int32Array(COUNT + BLOCKERS + 1);
  private readonly turnCache = new Map<number, number>();
  /** Development: moves not made because they would have touched something while still doing over 2 m/s. */
  hardStops = 0;
  // Where a car would be a little further on (pose()).
  private px = 0;
  private pz = 0;
  private ph = 0;
  private readonly front: PathPoint = { x: 0, z: 0, dx: 0, dz: 0 };
  private readonly rear: PathPoint = { x: 0, z: 0, dx: 0, dz: 0 };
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
    this.holders = new Int32Array(nodes).fill(-1);
    this.waiter = new Int32Array(nodes).fill(-1);
    this.waiterWay = new Int32Array(nodes);
    this.waiterAt = new Float32Array(nodes);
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
      // Not in a junction.
      const clear = Math.min(12, l.length * 0.3);
      const s = clear + Math.random() * (l.length - 2 * clear);
      if (this.cars.some((o) => o !== car && o.lane === lane && o.sub === sub && Math.abs(o.s - s) < (o.len + car.len) * 1.25)) continue;
      lanePoint(l, s, this.offsets[lane][sub], 0, this.front);
      if (!this.space.free(car.id, this.front.x, this.front.z, Math.atan2(-this.front.dx, -this.front.dz), car.hl + 1.5, car.hw + 0.3)) continue;
      this.releaseAll(car);
      car.lane = lane;
      this.relink(car.id, lane);
      car.sub = sub;
      car.s = s;
      car.seg = 0;
      car.v = this.speeds[lane] * car.factor * 0.8;
      car.next = car.next2 = -1;
      car.wait = 0;
      car.stopLane = -1;
      car.round = 0;
      car.behind = 0;
      car.want = -1;
      car.back = car.pause = 0;
      car.past = car.touch = car.seen = -1;
      car.jam = 0;
      car.shove = 0;
      car.foiled = -1;
      car.seenIn = 0;
      car.seenGap = Infinity;
      car.stuck = 0;
      car.netAt = car.odo;
      car.netFor = 0;
      car.unstick = 0;
      car.served = -1;
      car.dwell = 0;
      car.pull = 0;
      car.lat = 0;
      car.fromSub = -1;
      car.ask = -1;
      car.prevLane = -1;
      car.routed = -1;
      car.seg = 0;
      this.route(car);
      this.pose(car, 0);
      car.x = this.px;
      car.z = this.pz;
      car.heading = this.ph;
      this.space.set(car.id, car.x, car.z, car.heading, car.hl, car.hw);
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
    car.latGo = -car.axle; // its front wheels lead off from here
    car.latLen = Math.max(Math.abs(total) * perMeter, 6);
  }

  /**
   * Moves the car over to sub-lane `to` of its stretch if the gaps there are big enough: `urgency`
   * from 1 (just started looking) to 0 (its lane ends here) for a car that must, 2 for one that
   * merely would like to, -1 for one squeezing through a stuck jam (only not into another car).
   */
  private moveTo(i: number, car: Car, to: number, urgency: number): boolean {
    const offs = this.offsets[car.lane];
    // (Not while still well across from the last move.)
    if (to < 0 || to >= offs.length || to === car.sub || Math.abs(car.lat) > 0.4 || car.round !== 0) return false;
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

  /**
   * The lane taken in lane `next` from sub-lane `sub` of lane `from`: the closest one (a bus keeps to
   * the curb), now and then the one beside it; straight on, the one its own runs on into.
   */
  private entrySub(from: number, sub: number, next: number, car: Car | null): number {
    const offs = this.offsets[next];
    const map = this.straightMap(from, next);
    const bus = car !== null && car.bus;
    if (map) {
      // A bus takes the curb lane where one is added beside its own.
      if (bus && map.widens && Math.abs(offs[offs.length - 1] - this.offsets[from][sub]) < 5) return offs.length - 1;
      return map.to[sub];
    }
    if (bus) return offs.length - 1;
    const at = this.offsets[from][sub];
    let best = 0;
    for (let k = 1; k < offs.length; k++) if (Math.abs(offs[k] - at) < Math.abs(offs[best] - at)) best = k;
    return car ? Math.min(Math.max(best + car.stray, 0), offs.length - 1) : best;
  }

  /** Fills in a car's way ahead (the next two lanes) and the curves between its lanes, when it has changed. */
  private route(car: Car): void {
    if (car.next < 0) {
      car.next = this.chooseNext(car.lane, car.bus);
      car.next2 = -1;
      car.stray = !car.bus && Math.random() < 0.15 ? (Math.random() < 0.5 ? -1 : 1) : 0;
    }
    if (car.next >= 0 && car.next2 < 0) car.next2 = this.chooseNext(car.next, car.bus);
    const key = ((car.next * 8 + car.sub) * 131072 + car.lane) * 4 + (car.next2 >= 0 ? 1 : 0);
    if (key === car.routed) return;
    car.routed = key;
    car.nsub = car.next >= 0 ? this.entrySub(car.lane, car.sub, car.next, car) : -1;
    car.nsub2 = car.next2 >= 0 ? this.entrySub(car.next, car.nsub, car.next2, car.bus ? car : null) : -1;
    car.st0 = car.prevLane >= 0 && this.straightMap(car.prevLane, car.lane) !== null;
    car.st1 = car.next >= 0 && this.straightMap(car.lane, car.next) !== null;
    car.st2 = car.next2 >= 0 && this.straightMap(car.next, car.next2) !== null;
    car.r0 = car.prevLane >= 0 ? this.reach(car.prevLane, car.lane) : 0;
    car.r1 = car.next >= 0 ? this.reach(car.lane, car.next) : 0;
    car.r2 = car.next2 >= 0 ? this.reach(car.next, car.next2) : 0;
  }

  /** How far either side of their junction the curve from lane a into lane b reaches. */
  private reach(a: number, b: number): number {
    const key = a * this.lanes.length + b;
    let r = this.turnCache.get(key);
    if (r === undefined) {
      const d = this.dirs;
      let side = 0;
      for (const o of this.offsets[a]) side = Math.max(side, Math.abs(o));
      for (const o of this.offsets[b]) side = Math.max(side, Math.abs(o));
      r = turnReach(this.lanes[a], this.lanes[b], d[a * 4 + 2] * d[b * 4] + d[a * 4 + 3] * d[b * 4 + 1], side);
      this.turnCache.set(key, r);
    }
    return r;
  }

  /** Where a car near the end of its stretch is headed past the junction: a point just in on its lane there. */
  private predict(car: Car): void {
    this.route(car);
    car.qx = NaN;
    if (car.nsub < 0 || this.lanes[car.lane].length - car.s >= MERGE_ZONE) return;
    const next = this.lanes[car.next];
    sampleLane(next, Math.min(3, next.length), this.offsets[car.next][car.nsub], 0, this.sample);
    car.qx = this.sample.x;
    car.qz = this.sample.z;
  }

  /** How far right of its lane a car is `ds` meters on: moving over from another lane, going round something, pulled in at a stop. */
  private swing(car: Car, ds: number): number {
    let side = car.pull * car.curbShift;
    if (car.lat !== 0) {
      const u = Math.max((car.latGo + ds) / car.latLen, 0);
      if (u < 1) side += car.latFrom * (1 - u * u * (3 - 2 * u));
    }
    if (car.round !== 0) {
      const g = car.roundGo + ds;
      if (car.weave) return side + weaveAt(car.weave, g);
      const back = g - car.roundLen - car.roundHold;
      const u = Math.min(Math.max(back > 0 ? 1 - back / car.roundLen : g / car.roundLen, 0), 1);
      side += car.round * u * u * (3 - 2 * u);
    }
    return side;
  }

  /** The point `ds` meters on along the line a car's axles follow (behind it if negative). */
  private pathPoint(car: Car, ds: number, out: PathPoint): void {
    const lane = this.lanes[car.lane];
    const s = car.s + ds;
    const swing = this.swing(car, ds);
    const side = this.offsets[car.lane][car.sub] + swing;
    const L = lane.length;
    if (car.next >= 0 && s > L - car.r1) {
      const next = this.lanes[car.next];
      const nside = car.st1 ? side : this.offsets[car.next][car.nsub] + (car.round !== 0 ? swing : 0);
      if (s < L + car.r1) {
        turnPoint(lane, next, car.r1, side, nside, (s - L + car.r1) / (2 * car.r1), out);
        return;
      }
      const s1 = s - L;
      const L1 = next.length;
      if (car.next2 < 0 || s1 <= L1 - car.r2) {
        lanePoint(next, s1, nside, 0, out);
        return;
      }
      const after = this.lanes[car.next2];
      const aside = car.st2 ? nside : this.offsets[car.next2][car.nsub2] + (car.round !== 0 ? swing : 0);
      if (s1 < L1 + car.r2) turnPoint(next, after, car.r2, nside, aside, (s1 - L1 + car.r2) / (2 * car.r2), out);
      else lanePoint(after, s1 - L1, aside, 0, out);
    } else if (car.prevLane >= 0 && s < car.r0) {
      const prev = this.lanes[car.prevLane];
      const pside = car.st0 ? side : car.prevOff;
      if (s > -car.r0) turnPoint(prev, lane, car.r0, pside, side, (s + car.r0) / (2 * car.r0), out);
      else lanePoint(prev, prev.length + s, pside, prev.cum.length, out);
    } else car.seg = lanePoint(lane, s, side, car.seg, out);
  }

  /** Where a car's middle would be `ds` meters on, and its heading (into px, pz, ph): its axles both on its line. */
  private pose(car: Car, ds: number): void {
    const f = this.front;
    const r = this.rear;
    this.pathPoint(car, ds + car.axle, f);
    this.pathPoint(car, ds - car.axleR, r);
    const dx = f.x - r.x;
    const dz = f.z - r.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.3) {
      // Doubling back on itself (a tight U-turn): hold the heading.
      this.px = (f.x + r.x) / 2;
      this.pz = (f.z + r.z) / 2;
      this.ph = car.heading;
      return;
    }
    this.px = r.x + (dx / l) * car.axleR;
    this.pz = r.z + (dz / l) * car.axleR;
    this.ph = Math.atan2(-dx, -dz);
  }

  /**
   * Looks along the line the car will drive, `reach` meters, for anything standing in it, whatever
   * its lane: what it is (`seen`, -1 nothing), the gap to it and how fast it goes the same way.
   */
  private look(i: number, car: Car, reach: number): void {
    const S = this.space;
    car.seen = -1;
    car.seenGap = Infinity;
    const fx = S.fx[i];
    const fz = S.fz[i];
    const total = S.gather(i, car.x + fx * reach * 0.5, car.z + fz * reach * 0.5, reach * 0.5 + 5);
    const near = this.seenNow;
    let n = 0;
    const settled = car.lat === 0 && car.round === 0 && car.pull === 0 && car.unstick <= 0;
    const L = this.lanes[car.lane].length;
    const reverse = this.lanes[car.lane].reverse;
    for (let k = 0; k < total; k++) {
      const o = S.near[k];
      if (o === car.past) continue;
      const dx = S.x[o] - car.x;
      const dz = S.z[o] - car.z;
      const ahead = dx * fx + dz * fz;
      if (ahead < -S.hl[o] - 2) continue;
      // Keeping to a lane of the same stretch: beside this car's line, or in it and already followed (leader()).
      if (settled && o < COUNT) {
        const c = this.cars[o];
        if ((c.lane === car.lane || c.lane === reverse) && c.lat === 0 && c.round === 0 && c.pull === 0 && c.s > c.r0 + c.hl && c.s < L - c.r1 - c.hl && !this.crashes.active(o)) continue;
      }
      // Crossing fast some way ahead: gone by the time this car is there.
      if (o < COUNT && ahead > 12 && this.cars[o].v > 2.5 && Math.abs(fx * S.fx[o] + fz * S.fz[o]) < 0.7) continue;
      near[n++] = o;
    }
    if (!n) return;
    const hl = car.hl;
    const hw = car.hw + (car.round !== 0 ? SIDE * 0.6 : SIDE); // (going round something it has been found to fit)
    let free = 0;
    for (let ds = 0.5; ds <= reach; ds += ds < 8 ? 0.75 : 1.8) {
      this.pose(car, ds);
      const hx = -Math.sin(this.ph);
      const hz = -Math.cos(this.ph);
      for (let k = 0; k < n; k++) {
        const o = near[k];
        const d = S.depth(o, this.px, this.pz, hx, hz, hl, hw);
        if (d <= 0 || d <= S.depth(o, car.x, car.z, fx, fz, hl, hw) + 0.01) continue;
        car.seen = o;
        car.seenGap = free;
        car.seenSpeed = o < COUNT ? Math.max(this.cars[o].v * (hx * S.fx[o] + hz * S.fz[o]), 0) : 0;
        return;
      }
      free = ds;
    }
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

  /** Gives up claim slot k. */
  private release(k: number): void {
    const node = this.claimNode[k];
    if (node < 0) return;
    let p = this.holders[node];
    if (p === k) this.holders[node] = this.claimNext[k];
    else {
      while (this.claimNext[p] !== k) p = this.claimNext[p];
      this.claimNext[p] = this.claimNext[k];
    }
    this.claimNode[k] = -1;
    this.claimExit[k] = -1;
  }

  private releaseAll(car: Car): void {
    this.release(car.id * 2);
    this.release(car.id * 2 + 1);
  }

  /** Whether a car holds a junction. */
  private holds(id: number, node: number): boolean {
    return this.claimNode[id * 2] === node || this.claimNode[id * 2 + 1] === node;
  }

  /** The number of the way from sub-lane `sa` of lane a into sub-lane `sb` of lane b, its points worked out the first time. */
  private way(a: number, sa: number, b: number, sb: number): number {
    const key = (a * 8 + sa) * (this.lanes.length * 8 + 8) + b * 8 + sb;
    let w = this.ways.get(key);
    if (w !== undefined) return w;
    w = this.wayPoints.length;
    this.ways.set(key, w);
    const A = this.lanes[a];
    const B = this.lanes[b];
    const r = this.reach(a, b);
    const span = this.radius[A.to] + 2;
    const oa = this.offsets[a][sa];
    const ob = this.straightMap(a, b) ? oa : this.offsets[b][sb];
    const pts: number[] = [];
    const p = this.front;
    for (let d = Math.min(span, A.length); d > r; d -= 1.2) {
      lanePoint(A, A.length - d, oa, A.cum.length, p);
      pts.push(p.x, p.z);
    }
    const n = Math.max(Math.ceil((2 * r) / 1.2), 2);
    for (let k = 0; k <= n; k++) {
      turnPoint(A, B, r, oa, ob, k / n, p);
      pts.push(p.x, p.z);
    }
    for (let d = r + 1.2; d <= Math.min(span, B.length); d += 1.2) {
      lanePoint(B, d, ob, 0, p);
      pts.push(p.x, p.z);
    }
    this.wayPoints.push(Float32Array.from(pts));
    this.wayFrom.push(a * 8 + sa);
    return w;
  }

  /** Whether cars on two ways across a junction would meet (from the same lane they just follow each other). */
  private meet(a: number, b: number): boolean {
    if (a === b || this.wayFrom[a] === this.wayFrom[b]) return false;
    const key = a < b ? a * 2097152 + b : b * 2097152 + a;
    let hit = this.crossings.get(key);
    if (hit !== undefined) return hit;
    hit = false;
    const p = this.wayPoints[a];
    const q = this.wayPoints[b];
    for (let i = 0; i < p.length && !hit; i += 2) {
      for (let j = 0; j < q.length; j += 2) {
        const dx = p[i] - q[j];
        const dz = p[i + 1] - q[j + 1];
        if (dx * dx + dz * dz < CONFLICT * CONFLICT) {
          hit = true;
          break;
        }
      }
    }
    this.crossings.set(key, hit);
    return hit;
  }

  /** Whether the junction `node` is clear for a car to cross along `way`: nobody holding it is in the way, nor has anyone who'd be in its way waited long. */
  private clearToCross(car: Car, node: number, way: number): boolean {
    for (let k = this.holders[node]; k >= 0; k = this.claimNext[k]) if (k >> 1 !== car.id && this.meet(way, this.claimWay[k])) return false;
    const w = this.waiter[node];
    if (w >= 0 && w !== car.id && this.time - this.waiterAt[node] < 0.2) {
      const o = this.cars[w];
      if (o.wait > PATIENCE && o.wait > car.wait && this.meet(way, this.waiterWay[node])) return false;
    }
    return true;
  }

  private hold(car: Car, slot: number, node: number, way: number, until: number, exit: number): void {
    const k = car.id * 2 + slot;
    this.release(k);
    this.claimNode[k] = node;
    this.claimWay[k] = way;
    this.claimUntil[k] = until;
    this.claimExit[k] = exit;
    this.claimNext[k] = this.holders[node];
    this.holders[node] = k;
  }

  /**
   * Asks to cross the junction at the end of the car's lane (and the one after too, where the
   * stretch between is too short to wait on). `force`: it goes without waiting its turn.
   */
  private claim(car: Car, force: boolean): boolean {
    const lane = this.lanes[car.lane];
    const node = lane.to;
    if (this.holds(car.id, node)) return true;
    if (car.next < 0) return true;
    const next = this.lanes[car.next];
    const way = this.way(car.lane, car.sub, car.next, car.nsub);
    const box = this.radius[node] + 0.5;
    const both = car.next2 >= 0 && this.crossing[next.to] === 1 && next.length - box - this.radius[next.to] - 1 < car.len;
    const way2 = both ? this.way(car.next, car.nsub, car.next2, car.nsub2) : -1;
    if (!force) {
      const last = both ? car.next2 : car.next;
      const sub = both ? car.nsub2 : car.nsub;
      // Don't block the box: wait until the road past the junction has room for it (otherwise it
      // stops in the junction and holds up the cross traffic: gridlock).
      if (!this.exitFree(car, last, sub)) return false;
      const ok = this.clearToCross(car, node, way) && (!both || this.clearToCross(car, next.to, way2));
      if (!ok) {
        // The one who has waited longest goes first.
        const w = this.waiter[node];
        if (w < 0 || w === car.id || this.time - this.waiterAt[node] > 0.2 || this.cars[w].wait < car.wait) {
          this.waiter[node] = car.id;
          this.waiterWay[node] = way;
          this.waiterAt[node] = this.time;
        }
        return false;
      }
    }
    const end = car.odo + lane.length - car.s;
    // (A claim still held for the junction just crossed keeps its slot if it can.)
    const slot = this.claimNode[car.id * 2] >= 0 && !both ? 1 : 0;
    this.hold(car, slot, node, way, end + Math.min(box, next.length) + car.hl, both ? -1 : car.next * 8 + car.nsub);
    if (both) this.hold(car, 1, next.to, way2, end + next.length + Math.min(this.radius[next.to] + 0.5, this.lanes[car.next2].length) + car.hl, car.next2 * 8 + car.nsub2);
    return true;
  }

  /** Whether sub-lane `sub` of lane `to`, past the junction ahead, has room at its start for the car, and those already on their way there. */
  private exitFree(car: Car, to: number, sub: number): boolean {
    const node = this.lanes[to].from;
    let need = Math.min(this.radius[node], 6) + car.len + 1;
    const exit = to * 8 + sub;
    for (let k = this.holders[node]; k >= 0; k = this.claimNext[k]) {
      if (this.claimExit[k] !== exit || k >> 1 === car.id) continue;
      const o = this.cars[k >> 1];
      if (o.lane !== to) need += o.len + MIN_GAP;
    }
    for (let j = this.head[to]; j >= 0; j = this.chain[j]) {
      const o = this.cars[j];
      if (o === car || (o.sub !== sub && o.fromSub !== sub) || o.v > 2) continue;
      if (o.s - o.hl < need) return false;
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

  /** Whether car o waits its turn at a junction that `car` already holds. */
  private yieldsTo(o: Car, car: Car, node: number): boolean {
    return this.crossing[node] === 1 && this.holds(car.id, node) && !this.holds(o.id, node);
  }

  /** The highest speed at which a car can still slow down for the turn at the end of its lane. */
  private turnLimit(car: Car, toEnd: number): number {
    if (car.next < 0) return Math.sqrt(2 * BRAKE * Math.max(toEnd - 2, 0));
    const d = this.dirs;
    const dot = d[car.lane * 4 + 2] * d[car.next * 4] + d[car.lane * 4 + 3] * d[car.next * 4 + 1];
    const angle = Math.acos(Math.min(Math.max(dot, -1), 1));
    const vTurn = Math.max(3.5, 9 / Math.max(angle, 0.01));
    return Math.sqrt(vTurn * vTurn + 2 * BRAKE * Math.max(toEnd - Math.max(car.r1, 3), 0));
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
        } else if (!this.sameSpot(car, o) || this.yieldsTo(o, car, lane.to)) continue;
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
    // (At a junction where cars take turns, the turns settle it.)
    if (toEnd < MERGE_ZONE && !this.crossing[lane.to]) {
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

  /** The player's car (null while on foot or in the air): the traffic never drives into it. */
  setPlayerCar(car: PlayerVehicle | null): void {
    this.playerCar = car;
  }

  /** Puts the wrecks (and whoever lies in the road) among the boxes, where they are now. */
  private blockers(): void {
    const S = this.space;
    let n = 0;
    if (trafficBlockers.size) {
      for (const b of trafficBlockers.all()) {
        if (n >= BLOCKERS) break;
        this.blocker[n] = b;
        S.set(COUNT + n++, b.x, b.z, b.heading, b.halfLength, b.halfWidth);
      }
    }
    for (let k = n; k < this.blockerCount; k++) S.remove(COUNT + k);
    this.blockerCount = n;
  }

  /**
   * Eases apart the cars knocked loose and the wrecks that reach into another car (they slide as
   * capsules, so their corners can): every frame, once they have moved. Those driving stay where they are.
   */
  separate(): void {
    if (!trafficBlockers.size && !this.crashes.count) return;
    this.blockers();
    for (const id of this.crashes.ids()) {
      const car = this.cars[id];
      this.space.set(id, car.x, car.z, car.heading, car.hl, car.hw);
    }
    for (const id of this.crashes.ids()) this.pushOut(id);
    for (let k = 0; k < this.blockerCount; k++) if (this.blocker[k].push) this.pushOut(COUNT + k);
  }

  /** Whether item o can be pushed aside: a wreck, or a car knocked loose. */
  private pushable(o: number): boolean {
    return o < COUNT ? this.crashes.active(o) : o < PLAYER && this.blocker[o - COUNT].push !== undefined;
  }

  /** Whether item o is a wreck (what else stands there for good, someone lying in the road, isn't shoved). */
  private isWreck(o: number): boolean {
    return o >= COUNT && o < PLAYER && this.blocker[o - COUNT]?.push !== undefined;
  }

  /** A car leans on wreck o: it scrapes slowly aside, and a little on ahead (not into anyone driving). */
  private shoveAside(car: Car, o: number, dt: number): void {
    const S = this.space;
    const fx = -Math.sin(car.heading);
    const fz = -Math.cos(car.heading);
    if (car.shoveTo === 0) {
      // To the nearer kerb on a one-way road, else to the right, off the oncoming lanes.
      const lane = this.lanes[car.lane];
      const across = this.offsets[car.lane][car.sub] + (S.x[o] - car.x) * -fz + (S.z[o] - car.z) * fx;
      car.shoveTo = lane.oneway && across < lane.shift ? -1 : 1;
    }
    const by = SHOVE_SPEED * dt;
    const b = this.blocker[o - COUNT];
    const x = b.x;
    const z = b.z;
    const dx = (-fz * car.shoveTo * 0.85 + fx * 0.5) * by;
    const dz = (fx * car.shoveTo * 0.85 + fz * 0.5) * by;
    const into = S.blocks(o, x + dx, z + dz, b.heading, 0);
    if (into < 0 || into >= COUNT) this.nudge(o, dx, dz);
    // Up against something there: the other way (now and then, so it doesn't dither).
    if (Math.hypot(b.x - x, b.z - z) < by * 0.3 && Math.random() < dt * 0.7) car.shoveTo = -car.shoveTo;
  }

  private pushOut(i: number): void {
    const S = this.space;
    const n = S.gather(i, S.x[i], S.z[i], S.hl[i] + S.hw[i]);
    // (Pushing moves items between the hash's cells, not in this list.)
    for (let k = 0; k < n; k++) {
      const o = S.near[k];
      if (o === PLAYER || (o >= COUNT && !this.pushable(o))) continue;
      const d = S.apart(i, o);
      if (d <= 0.004) continue;
      const by = Math.min(d + 0.01, 0.15);
      const share = this.pushable(o) ? 0.5 : 1;
      const { outX, outZ } = S;
      this.nudge(i, outX * by * share, outZ * by * share);
      if (share < 1) this.nudge(o, -outX * by * share, -outZ * by * share);
    }
  }

  private nudge(i: number, dx: number, dz: number): void {
    if (i < COUNT) {
      const car = this.cars[i];
      this.crashes.nudge(car, dx, dz);
      this.space.set(i, car.x, car.z, car.heading, car.hl, car.hw);
    } else {
      const b = this.blocker[i - COUNT];
      b.push!(dx, dz);
      this.space.set(i, b.x, b.z, b.heading, b.halfLength, b.halfWidth);
    }
  }

  /** Puts what stands in the carriageway for good (wrecks), and the player's car, among the boxes. */
  private standing(dt: number): void {
    const S = this.space;
    this.blockers();
    const p = this.playerCar;
    if (p) {
      const { x, z } = p.position;
      const [half, r] = p.spec.capsule;
      const moved = Math.hypot(x - S.x[PLAYER], z - S.z[PLAYER]);
      this.playerStill = moved < 0.3 * dt ? this.playerStill + dt : 0;
      S.set(PLAYER, x, z, p.heading, half + r, r);
    } else if (S.hl[PLAYER] > 0) {
      S.remove(PLAYER);
      this.playerStill = 0;
    }
  }

  /** Seconds a car waits behind item o before going round it: Infinity for one that will drive on by itself. */
  private patienceFor(o: number): number {
    if (o < 0) return Infinity;
    if (o === PLAYER) return this.playerStill > 1 ? WAIT_PLAYER : Infinity;
    if (o >= COUNT) return WAIT_WRECK;
    return this.crashes.active(o) ? WAIT_KNOCKED : Infinity;
  }

  /** Meters on along the car's line (as it would be driven now) that it first and last touches anything standing, within `reach`: into passFrom, passTo. False if it doesn't. */
  private standingAhead(car: Car, reach: number, room: number): boolean {
    const S = this.space;
    this.passFrom = Infinity;
    this.passTo = -Infinity;
    const n = S.gather(car.id, car.x + S.fx[car.id] * reach * 0.5, car.z + S.fz[car.id] * reach * 0.5, reach * 0.5 + 4);
    let m = 0;
    for (let k = 0; k < n; k++) if (this.patienceFor(S.near[k]) < Infinity) this.seenNow[m++] = S.near[k];
    if (!m) return false;
    for (let ds = 0.25; ds <= reach; ds += 0.5) {
      this.pose(car, ds);
      const hx = -Math.sin(this.ph);
      const hz = -Math.cos(this.ph);
      for (let k = 0; k < m; k++) {
        const o = this.seenNow[k];
        const d = S.depth(o, this.px, this.pz, hx, hz, car.hl, car.hw + room);
        if (d <= 0 || d <= S.depth(o, car.x, car.z, S.fx[car.id], S.fz[car.id], car.hl, car.hw + room) + 0.005) continue;
        if (ds < this.passFrom) this.passFrom = ds;
        this.passTo = ds;
      }
    }
    return this.passTo > 0;
  }
  private passFrom = 0;
  private passTo = 0;

  /**
   * Whether nothing comes the other way while the car would be out in the oncoming lane for
   * `length` meters (`bold`: enough that they'd have time to stop).
   */
  private oncomingClear(car: Car, length: number, bold: boolean): boolean {
    const S = this.space;
    const i = car.id;
    const fx = S.fx[i];
    const fz = S.fz[i];
    const seconds = (length / (PASS_SPEED * 0.75)) * (bold ? 0.35 : 1);
    const n = S.gather(i, car.x + fx * 40, car.z + fz * 40, 75);
    for (let k = 0; k < n; k++) {
      const o = S.near[k];
      if (o >= COUNT) continue;
      if (fx * S.fx[o] + fz * S.fz[o] > -0.5) continue;
      const dx = S.x[o] - car.x;
      const dz = S.z[o] - car.z;
      const ahead = dx * fx + dz * fz;
      if (Math.abs(dx * fz - dz * fx) > 6.5 || ahead < -car.hl - S.hl[o]) continue;
      if (ahead - S.hl[o] < length + car.hl + 1.5 + this.cars[o].v * seconds) return false;
    }
    return true;
  }

  /**
   * Goes round something standing in the lane: into a lane beside it if there is one with room, or
   * else swinging out just far enough, into the oncoming lane too when nobody comes, or over the
   * kerb a little; with too little room to steer out it backs up first. False if it can't yet.
   */
  private goRound(i: number, car: Car, map: StraightMap | null): boolean {
    if (car.round !== 0 || car.back > 0 || car.dwell > 0) return false;
    if (!this.standingAhead(car, 34, SIDE)) return false;
    const from = this.passFrom;
    const to = this.passTo;
    const lane = this.lanes[car.lane];
    const offs = this.offsets[car.lane];
    // Another lane.
    if (car.fromSub < 0 && car.lat === 0 && lane.length - car.s > car.r1 + from) {
      for (let step = -1; step <= 1; step += 2) {
        const sub = car.sub + step;
        if (sub < 0 || sub >= offs.length || (map && map.dir[sub] !== 0)) continue;
        const was = car.sub;
        // (Asking to be let in, if nobody leaves room.)
        if (!this.moveTo(i, car, sub, car.behind > 3 ? 0 : 0.5)) {
          car.want = sub;
          continue;
        }
        car.latLen = Math.min(car.latLen, Math.max(from + car.hl * 0.6, 5));
        this.route(car);
        if (!this.standingAhead(car, Math.min(from + 14, 34), SIDE)) return true;
        // No way through there: as it was.
        car.sub = was;
        car.fromSub = -1;
        car.lat = 0;
        car.want = -1;
        this.route(car);
      }
    }
    // Swinging out: as little as will do, to the left first. As far as the road goes, and the kerb a little.
    const base = offs[car.sub];
    const right = lane.half + (lane.oneway ? lane.shift : 0) + 0.9 - car.hw;
    const left = (lane.oneway ? -lane.half + lane.shift : -lane.half) - 0.6 + car.hw;
    for (let k = 1; k <= 16; k++) {
      const out = Math.ceil(k / 2) * 0.55 * (k & 1 ? -1 : 1);
      if (base + out < left || base + out > right) continue;
      for (const len of ROUND_LENGTHS) {
        if (len < Math.abs(out) * 1.3) continue;
        car.weave = null;
        car.round = out;
        car.roundGo = -car.axle;
        car.roundLen = len;
        car.roundHold = Math.max(to + 1 + car.axleR - len, 0);
        const total = 2 * len + car.roundHold + car.axle;
        const blocked = this.standingAhead(car, Math.min(total + 2, 45), SIDE * 1.3);
        const oncoming = !lane.oneway && base + out - car.hw < 0.15;
        if (!blocked && (!oncoming || (this.roomBeyond(i, car, total) && this.oncomingClear(car, total, car.behind > 7 || this.following(car))))) return true;
        car.round = 0;
        if (!blocked) return false; // room enough, but someone is coming: wait
      }
    }
    // Several of them, no one swing clears: a way between them.
    if (this.time - car.weaveAt > 1) {
      car.weaveAt = this.time;
      // (From where it is across the road, a lane change it was caught in the middle of and all.)
      const { lat, fromSub } = car;
      if (this.thread(car, to, left - base, right - base)) {
        const total = 2 * car.roundLen;
        const oncoming = !lane.oneway && base + car.round - car.hw < 0.15;
        if (!this.standingAhead(car, total, SIDE) && (!oncoming || (this.roomBeyond(i, car, total) && this.oncomingClear(car, total, car.behind > 7 || this.following(car))))) return true;
        car.round = 0;
        car.lat = lat;
        car.fromSub = fromSub;
      }
    }
    // Too close to steer out: back up, if there's room.
    if (from < 7 && car.behind > 1 && car.back <= 0) {
      car.back = Math.min(7.5 - from, 5);
      car.pause = 0;
    }
    return false;
  }

  /**
   * Finds a way between the things standing ahead, back into the lane past the last of them (`to` meters
   * on): the cheapest of the lines through a grid of WEAVE_STEP by WEAVE_SIDE meters, from `left` to
   * `right` of its lane, that no car's steering is too slow for. Sets the car's round and weave.
   */
  private thread(car: Car, to: number, left: number, right: number): boolean {
    const S = this.space;
    const lane = this.lanes[car.lane];
    const s0 = car.s + car.axle;
    const rows = Math.min(Math.ceil((to + car.axle + car.hl + 7) / WEAVE_STEP), WEAVE_ROWS - 1, Math.floor((lane.length - car.r1 - s0) / WEAVE_STEP));
    const mid = Math.ceil(-left / WEAVE_SIDE);
    const cols = Math.min(mid + Math.floor(right / WEAVE_SIDE) + 1, WEAVE_COLS);
    if (rows < 4 || mid < 0 || mid >= cols) return false;
    lanePoint(lane, s0 + (rows * WEAVE_STEP) / 2, this.offsets[car.lane][car.sub], 0, this.front);
    const count = S.gather(car.id, this.front.x, this.front.z, (rows * WEAVE_STEP) / 2 + 8);
    let m = 0;
    for (let k = 0; k < count; k++) if (this.patienceFor(S.near[k]) < Infinity) this.seenNow[m++] = S.near[k];
    const { weaveCost: cost, weaveFrom: from } = this;
    cost.fill(Infinity, 0, (rows + 1) * WEAVE_COLS * 7);
    const at = (row: number, col: number, turn: number) => (row * WEAVE_COLS + col) * 7 + turn;
    const start = Math.min(Math.max(mid + Math.round(car.lat / WEAVE_SIDE), 0), cols - 1);
    for (let turn = 2; turn <= 4; turn++) cost[at(0, start, turn)] = turn === 3 ? 0 : 0.2;
    for (let row = 1; row <= rows; row++) {
      lanePoint(lane, s0 + row * WEAVE_STEP, this.offsets[car.lane][car.sub], 0, this.front);
      const { x, z, dx, dz } = this.front;
      for (let col = 0; col < cols; col++) {
        const y = (col - mid) * WEAVE_SIDE;
        for (let turn = 0; turn < 7; turn++) {
          const was = col - (turn - 3);
          if (was < 0 || was >= cols) continue;
          let best = Infinity;
          let by = -1;
          for (let t = Math.max(turn - 1, 0); t <= Math.min(turn + 1, 6); t++) {
            const c = cost[at(row - 1, was, t)] + (t !== turn ? 0.4 : 0);
            if (c < best) {
              best = c;
              by = t;
            }
          }
          if (best === Infinity) continue;
          // The car there, heading along the line.
          const k = ((turn - 3) * WEAVE_SIDE) / WEAVE_STEP;
          const l = Math.hypot(1, k);
          const hx = (dx - dz * k) / l;
          const hz = (dz + dx * k) / l;
          let hit = false;
          for (let q = 0; q < m && !hit; q++) hit = S.depth(this.seenNow[q], x - dz * y, z + dx * y, hx, hz, car.hl + 0.15, car.hw + 0.24) > 0;
          if (hit) continue;
          const id = at(row, col, turn);
          cost[id] = best + Math.abs(y) * 0.06 + Math.abs(turn - 3) * 0.1;
          from[id] = by;
        }
      }
    }
    if (cost[at(rows, mid, 3)] === Infinity) return false;
    const line = (car.weave ??= new Float32Array(WEAVE_ROWS));
    line.fill(0);
    let col = mid;
    let turn = 3;
    car.round = 0;
    for (let row = rows; row > 0; row--) {
      line[row] = (col - mid) * WEAVE_SIDE;
      if (Math.abs(line[row]) > Math.abs(car.round) || (line[row] < 0 && car.round > 0)) car.round = line[row];
      const t = from[at(row, col, turn)];
      col -= turn - 3;
      turn = t;
    }
    if (car.round === 0) car.round = 0.01; // (straight on, once back in its lane)
    line[0] = car.lat;
    car.lat = 0;
    car.fromSub = -1;
    car.roundGo = -car.axle;
    car.roundLen = ((rows + 1) * WEAVE_STEP) / 2;
    car.roundHold = 0;
    return true;
  }
  private readonly weaveCost = new Float32Array(WEAVE_ROWS * WEAVE_COLS * 7);
  private readonly weaveFrom = new Int8Array(WEAVE_ROWS * WEAVE_COLS * 7);

  /** Whether the lane has room to come back into, `total` meters on (not left standing beside the wreck, out in the oncoming lane, by a queue past it). */
  private roomBeyond(i: number, car: Car, total: number): boolean {
    // (Counting everyone ahead as if they had to stop in a queue at the end of the stretch.)
    let room = this.lanes[car.lane].length - (car.s + total);
    let some = false;
    for (let o = this.head[car.lane]; o >= 0; o = this.chain[o]) {
      const c = this.cars[o];
      if (o === i || c.sub !== car.sub || c.s <= car.s) continue;
      some = true;
      room -= c.len + MIN_GAP;
    }
    return !some || room > car.hl;
  }

  /** Meters car o, out in the oncoming lane round something and facing `car`, has to go before it is back in its own (0: it isn't). */
  private stillOut(o: number, car: Car): number {
    if (o >= COUNT) return 0;
    const c = this.cars[o];
    const S = this.space;
    if (c.round >= 0 || S.fx[o] * S.fx[car.id] + S.fz[o] * S.fz[car.id] > -0.5) return 0;
    return Math.max(2 * c.roundLen + c.roundHold - c.roundGo + 1, 0);
  }

  /** Whether another has just gone round what this car stands behind: it goes after it, as a queue does. */
  private following(car: Car): boolean {
    return car.seen >= 0 && this.time - this.roundAt[car.seen] < FOLLOW;
  }

  /** How far right of its lane a car moving over still is. */
  private lateral(car: Car): number {
    const u = Math.max(car.latGo / car.latLen, 0);
    return u >= 1 ? 0 : car.latFrom * (1 - u * u * (3 - 2 * u));
  }

  /**
   * Keeps the move to (px, pz, ph) within what a car can do in `ds` meters: where a line doubles back
   * on itself (a far lane into a stretch of a few meters) the car cuts the corner instead.
   */
  private ease(car: Car, ds: number): void {
    const dx = this.px - car.x;
    const dz = this.pz - car.z;
    const d = Math.hypot(dx, dz);
    const most = ds * 1.4 + 0.02;
    if (d > most) {
      this.px = car.x + (dx / d) * most;
      this.pz = car.z + (dz / d) * most;
    }
    let turn = this.ph - car.heading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const sharp = ds * 0.45 + 0.004;
    if (turn > sharp) this.ph = car.heading + sharp;
    else if (turn < -sharp) this.ph = car.heading - sharp;
  }

  /** Puts a car where its line has it now (unless that would touch something: then it stays where it is). */
  private put(car: Car): void {
    this.pose(car, 0);
    if (this.space.blocks(car.id, this.px, this.pz, this.ph, 0) >= 0) return;
    car.x = this.px;
    car.z = this.pz;
    car.heading = this.ph;
    this.space.set(car.id, car.x, car.z, car.heading, car.hl, car.hw);
  }

  /**
   * Two cars standing in each other's way: one of them (the one that holds the junction, or else the
   * first) squeezes past as close as it takes; if that won't do, the other backs up a little.
   */
  private sortOut(i: number, car: Car, dt: number): void {
    const o = car.touch >= 0 ? car.touch : car.seen;
    if (car.v > 0.3 || o < 0 || o >= COUNT || (car.touch < 0 && car.seenGap > 4)) {
      car.jam = Math.max(car.jam - dt, 0);
      return;
    }
    const other = this.cars[o];
    const mutual = other.seen === i || other.touch === i;
    if (!mutual || other.v > 0.3 || this.crashes.active(o)) {
      car.jam = 0;
      return;
    }
    car.jam += dt;
    const node = this.lanes[car.lane].to;
    const mine = this.holds(i, node) || car.s < 12;
    const theirs = this.holds(o, this.lanes[other.lane].to) || other.s < 12;
    // (One out round something goes before whoever it meets there.)
    const out = this.stillOut(i, other) > 0;
    const first = out !== this.stillOut(o, car) > 0 ? out : mine !== theirs ? mine : i < o;
    if (first) {
      if (car.jam > 1 && car.past !== o) {
        car.past = o;
        car.pastFor = 5;
        car.seenIn = 0;
      }
    }
    if (car.jam > (first ? (out ? 25 : 9) : 4)) {
      car.jam = 0;
      car.back = 5;
      car.pause = first ? 1 : 4;
    }
  }

  /** Whether a car can start over elsewhere without being seen to. */
  private hidden(car: Car, away: number): boolean {
    return away > UNSTICK_SEEN || (away > 45 && !this.inView(car));
  }

  /** Whether a car was in the camera's view in the last frame drawn. */
  private inView(car: Car): boolean {
    this.sphere.center.set(car.x, car.y + 1, car.z);
    this.sphere.radius = car.len;
    return this.frustum.intersectsSphere(this.sphere);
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

    this.standing(dt);
    this.frame++;
    if (!this.cars.length) {
      this.refreshSpawnLanes(cx, cz, 0, SPAWN_MAX);
      for (let i = 0; i < COUNT; i++) {
        const style = this.styles[i];
        const bus = style === BUS;
        const color = pickColor(style);
        const car: Car = {
          lane: 0, sub: 0, s: 0, seg: 0, v: 0, factor: bus ? 0.75 + Math.random() * 0.1 : 0.85 + Math.random() * 0.25, next: -1,
          next2: -1, nsub2: -1, stray: 0, r0: 0, r1: 0, r2: 0, st0: false, st1: false, st2: false, routed: -1, odo: 0, wait: 0, owed: 0, style, bus, len: bus ? BUS_LENGTH : FLEET[style].length, color, x: 0, z: 0, y: 0, heading: 0, pitch: 0,
          stopLane: -1, stopS: 0, stopAt: 0, stopId: -1, served: -1, dwell: 0, pull: 0, curbShift: 0, lat: 0, fromSub: -1,
          nsub: -1, qx: NaN, qz: NaN, id: i, prevLane: -1, prevOff: 0, dwellAll: 0,
          hl: (bus ? BUS_LENGTH : FLEET[style].length) / 2, hw: 1, axle: bus ? BUS_AXLES[0] : FLEET[style].length * 0.3, axleR: bus ? BUS_AXLES[1] : FLEET[style].length * 0.3,
          seen: -1, seenGap: Infinity, seenSpeed: 0, seenIn: i % LOOK_EVERY, touch: -1, jam: 0, shove: 0, shoveTo: 0, foiled: -1, foiledAt: 0, past: -1, pastFor: 0, back: 0, backFor: 0, pause: 0,
          round: 0, roundGo: 0, roundLen: 1, roundHold: 0, weave: null, weaveAt: -9, behind: 0, want: -1, lead: -1, calm: false, calmN: 0, stuck: 0, stuckAt: 0, netAt: 0, netFor: 0, unstick: 0,
          latFrom: 0, latGo: 0, latLen: 1, ask: -1, think: Math.random(),
        };
        car.hw = TrafficCrashes.halfWidth(car);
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

    for (let i = 0; i < COUNT; i++) {
      const car = this.cars[i];
      if (car.lane < 0) {
        if (!this.place(car)) continue;
      }
      const away = Math.hypot(car.x - cx, car.z - cz);
      // Far off, every other frame.
      car.owed += dt;
      if (away > FAR_STEP && (this.frame + i) & 1 && car.owed < 0.06) continue;
      const step = car.owed;
      car.owed = 0;
      if (away > LIVE && !this.place(car)) continue;
      // The head of a jam that won't clear (the car ahead, if any, has stood there no longer and isn't
      // already going) gets going again.
      if (car.odo > car.netAt + NET) {
        car.netAt = car.odo;
        car.netFor = 0;
      } else car.netFor += step;
      if (car.netFor > NOWHERE && this.hidden(car, away) && !this.crashes.active(i)) {
        // (Shuffling back and forth in a jam counts too.)
        car.netFor = NOWHERE - 5;
        this.place(car);
      }
      if (car.unstick <= 0 && car.stuck > STUCK) {
        const o = car.lead >= 0 && car.lead < COUNT ? this.cars[car.lead] : null;
        if (this.hidden(car, away)) {
          // Out of sight, any car stuck that long starts over elsewhere, draining the jam.
          car.stuck = 0;
          car.lead = -1;
          if (!this.place(car)) car.unstick = UNSTICK;
        } else if (!o || (o.unstick <= 0 && o.v < 0.5 && o.stuck <= car.stuck)) {
          car.stuck = 0;
          car.lead = -1;
          car.unstick = UNSTICK;
          car.stuckAt = car.odo;
        }
      }

      let lane = this.lanes[car.lane];
      // Knocked loose by the player: sliding, standing with its hazards on, or steering back to where its lane has it.
      if (this.crashes.active(car.id)) {
        this.releaseAll(car);
        // How far along its lane it has got (it slid on while knocked loose): it steers back to beside it, not back there.
        const off = this.offsets[car.lane][car.sub];
        for (let k = 0; k < 2; k++) {
          sampleLane(lane, car.s, off, 0, this.sample);
          car.s = Math.min(Math.max(car.s + (car.x - this.sample.x) * this.sample.dx + (car.z - this.sample.z) * this.sample.dz, 0), lane.length);
        }
        car.lat = 0;
        car.fromSub = -1;
        car.round = 0;
        car.back = 0;
        car.seenIn = 0;
        this.pose(car, 0);
        const ox = car.x;
        const oz = car.z;
        const oh = car.heading;
        this.taken = -1;
        const loose = this.crashes.step(car, step, this.px, this.pz, this.ph, this.cars);
        // (It hit something hard enough to be a wreck: this is another car now, elsewhere.)
        if (this.taken === i) continue;
        // Steering back it waits for whoever is in the way (sliding, it knocks them loose instead).
        const slow = Math.hypot(car.x - ox, car.z - oz) < 3 * step || Math.hypot(car.x - ox, car.z - oz) > 40 * step;
        if (slow && this.space.blocks(i, car.x, car.z, car.heading, TOUCH) >= 0) {
          car.x = ox;
          car.z = oz;
          car.heading = oh;
        }
        this.space.set(i, car.x, car.z, car.heading, car.hl, car.hw);
        if (loose) {
          car.v = 0;
          car.calm = true;
          car.calmN = 0;
          car.stuck = 0;
          car.lead = -1;
          continue;
        }
      }
      if (car.next < 0 || car.next2 < 0) this.predict(car);
      // Backing up a little, to have room to steer out (or to let someone by), then waiting a moment.
      if (car.back > 0) {
        const ds = -Math.min(BACK_UP * step, car.back);
        car.back += ds;
        this.pose(car, ds);
        const o = this.space.blocks(i, this.px, this.pz, this.ph, TOUCH + 0.3);
        car.backFor += step;
        if (car.s + ds < 0.05 || o >= COUNT || car.backFor > 9) car.back = 0;
        else if (o >= 0) {
          // The one behind has to back up first.
          const b = this.cars[o];
          car.back -= ds;
          if (b.v < 0.1 && b.back <= 0 && b.pause <= 0 && b.dwell <= 0 && !this.crashes.active(o) && car.backFor > 0.5) {
            b.back = Math.min(car.back + 0.5, 5);
            b.pause = 2;
          }
        } else {
          car.s += ds;
          car.odo += ds;
          if (car.lat !== 0) car.latGo += ds;
          if (car.round !== 0) car.roundGo += ds;
          this.put(car);
        }
        car.v = 0;
        car.seenIn = 0;
        continue;
      }
      car.backFor = 0;
      if (car.pause > 0) {
        car.pause -= step;
        car.v = 0;
        continue;
      }
      const toEnd = lane.length - car.s;
      this.leader(i, car);
      car.lead = this.lead;
      // Going without waiting its turn: past the ones it would let go first (whatever is in its way still stops it).
      let gap = car.unstick > 0 ? Infinity : this.gap;
      let leadSpeed = this.leadSpeed;
      if (car.unstick > 0) car.lead = -1;

      // What stands in the way it will drive, whatever its lane: looked for every few frames, and every frame close to.
      if (car.pastFor > 0 && (car.pastFor -= step) <= 0) car.past = -1;
      if (--car.seenIn <= 0 || car.touch >= 0) {
        // (No further than the car it follows.)
        this.look(i, car, Math.min((car.v * car.v) / (2 * BRAKE) + car.v * HEADWAY + 5, gap + 3, LOOK_MAX));
        car.seenIn = car.seenGap < 5 || car.round !== 0 ? 1 : away < 200 || car.seen >= 0 ? LOOK_EVERY : LOOK_EVERY * 2;
      }
      let behind = false;
      if (car.shove > 0) car.shove -= step;
      if (car.foiled >= 0 && Math.abs(car.odo - car.foiledAt) > HEADWAY_MADE) car.foiled = -1;
      if (car.foiled < 0 && this.isWreck(car.seen) && car.v < 1.5) {
        car.foiled = this.time;
        car.foiledAt = car.odo;
      }
      const shoving = car.shove > 0 && this.isWreck(car.seen);
      // (Going without waiting its turn it creeps on until it would touch.)
      if (car.seen >= 0 && car.unstick <= 0 && !shoving) {
        const patience = this.patienceFor(car.seen);
        behind = patience < Infinity;
        let g = Math.max(behind && car.round === 0 ? car.seenGap - STAND_BACK : car.seenGap, 0.1);
        // One coming the other way out in this lane, round something: leave it the room it needs to get back in.
        const back = car.round === 0 ? this.stillOut(car.seen, car) : 0;
        if (back > 0) {
          g = car.seenGap - back;
          if (g < -0.6 && car.v < 0.3 && car.back <= 0 && car.pause <= 0) {
            car.back = Math.min(-g, 5);
            car.pause = 0.5;
          }
          g = Math.max(g, 0.1);
        }
        if (g < gap) {
          gap = g;
          leadSpeed = car.seenSpeed;
          car.lead = car.seen;
        }
        car.behind = behind && car.v < 1.5 ? car.behind + step : behind ? car.behind : 0;
      } else car.behind = 0;
      if (!behind && car.round === 0) car.want = -1;
      car.seenGap -= car.v * step;
      const leadGap = gap;
      const leadV = leadSpeed;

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
      if (this.crossing[lane.to]) {
        if (held && this.holds(i, lane.to)) this.releaseAll(car);
        const stopBack = Math.min(Math.max(this.radius[lane.to] + 1, 2.5), lane.length * 0.5);
        const line = toEnd - stopBack - (car.len - CAR_LENGTH) / 2;
        if (!held && line < Math.max(JUNCTION_ZONE, (car.v * car.v) / (2 * BRAKE) + 4) && !atStop && !this.holds(i, lane.to)) {
          if (!this.claim(car, car.unstick > 0)) {
            car.wait += step;
            if (line < gap) {
              gap = Math.max(line, 0.1);
              leadSpeed = 0;
            }
          } else car.wait = 0;
        }
      } else car.wait = 0;

      const map = car.next >= 0 ? this.straightMap(car.lane, car.next) : null;
      const curb = this.offsets[car.lane].length - 1;
      car.ask = -1;
      if (car.bus) {
        const halt = this.busStop(car, toEnd, step);
        if (halt < gap) {
          gap = halt;
          leadSpeed = 0;
        }
        // Pulling in at a stop on this stretch from another lane: move over to the curb lane first.
        if (car.stopLane === car.lane && car.dwell <= 0 && car.sub < curb) {
          const room = car.stopS - car.s - PULL_IN;
          if (car.fromSub < 0 && Math.abs(car.lat) < 0.4) this.moveTo(i, car, car.sub + 1, Math.min(Math.max(room / 60, 0), 1));
        }
      } else if (car.fromSub < 0 && car.round === 0 && this.lead >= 0 && this.gap < PASS_BEHIND) {
        // Behind a bus at its stop: move over and pass it, if there is another lane with room.
        const o = this.cars[this.lead];
        if (o.bus && o.lane === car.lane && o.sub === car.sub && (o.dwell > 0 || o.stopLane === o.lane)) this.moveOver(i, car, map);
      }
      // Behind something that won't move: round it.
      const past = car.seen;
      if (behind && (car.behind > this.patienceFor(past) || this.following(car)) && (this.frame + i) % 12 === 0 && this.goRound(i, car, map)) {
        this.roundAt[past] = this.time;
        car.seenIn = 0;
        car.behind = 0;
      }
      // No way round (it has tried, backed up and tried again): shove it aside.
      if (behind && !held && car.shove <= 0 && car.foiled >= 0 && this.time - car.foiled > SHOVE_AFTER && this.isWreck(past)) {
        car.shove = SHOVE_FOR;
        car.shoveTo = 0;
        car.back = car.pause = 0;
        car.seenIn = 0;
      }

      // The road narrows straight on and this lane ends before the junction: move over in time, or
      // wait at its end for a gap (the cars in the lane it moves into let it in, near the end).
      if (map && map.dir[car.sub] !== 0 && !(car.bus && (car.stopLane === car.lane || car.pull > 0.05))) {
        const left = this.laneEnd(lane, map.rank[car.sub]) - car.s - car.len / 2;
        if (left < ZONE) {
          const to = car.sub + map.dir[car.sub];
          if (left < ASK || car.v < 2) car.ask = to;
          if (car.fromSub < 0 && Math.abs(car.lat) < 0.4 && this.moveTo(i, car, to, car.unstick > 0 ? -1 : Math.min(Math.max(left / ZONE, 0), 1))) {
            // Moving in ends its going first: from here it follows the lane it joined.
            car.unstick = 0;
            gap = Math.min(this.gap, gap);
          }
        }
        // Still in the lane that ends (or moving on into another that does): stop at its end.
        if (map.dir[car.sub] !== 0) {
          const end = this.laneEnd(lane, map.rank[car.sub]) - car.s - car.len / 2;
          if (end > -1) {
            // (Halfway over already: on slowly until it is across, not caught astride two lanes.)
            const g = Math.max(end - 0.5 + MIN_GAP, car.lat !== 0 ? 3.2 : 0.1);
            if (g < gap) {
              gap = g;
              leadSpeed = 0;
            }
          }
        }
      } else if (!car.bus && car.fromSub < 0 && car.lat === 0 && car.round === 0 && car.unstick <= 0 && (car.think -= step) <= 0) {
        // Now and then: a lane that moves better?
        car.think = 0.7 + Math.random() * 0.8;
        if (curb > 0 && toEnd > CHANGE_END && car.s > 10 && car.v > 1 && leadGap < 80) this.considerChange(i, car, leadGap, leadV, map);
      }

      if (car.ask < 0 && car.want >= 0 && car.want < this.offsets[car.lane].length && car.want !== car.sub && car.v < 3) car.ask = car.want;

      // Give way to the player when they're in the road ahead.
      let blocked = false;
      if (obstacle && !this.playerCar) {
        const ox = obstacle.x - car.x;
        const oz = obstacle.z - car.z;
        const fx = -Math.sin(car.heading);
        const fz = -Math.cos(car.heading);
        const ahead = ox * fx + oz * fz;
        const side = Math.abs(ox * fz - oz * fx);
        const reach = car.len / 2 + 0.6;
        if (ahead > 0 && ahead < 40 && side < 1.8 && ahead - reach < gap) {
          gap = Math.max(ahead - reach, 0.1);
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

      let v0 = Math.max(Math.min(this.speeds[car.lane] * car.factor, this.turnLimit(car, toEnd)), 0.5);
      if (car.round !== 0) v0 = Math.min(v0, PASS_SPEED);
      if (car.unstick > 0) v0 = Math.min(v0, car.seen >= 0 && car.seenGap < 6 ? 1.2 : PASS_SPEED);
      if (shoving) v0 = Math.min(v0, car.seenGap < 2 ? SHOVE_SPEED : 2);
      const v = car.v;
      const sStar = MIN_GAP + v * HEADWAY + (v * (v - leadSpeed)) / (2 * Math.sqrt(ACCEL * BRAKE));
      const free = 1 - (v / v0) ** 4;
      const interact = gap === Infinity ? 0 : (Math.max(sStar, 0) / Math.max(gap, 0.1)) ** 2;
      const acc = Math.min(Math.max(ACCEL * (free - interact), -9), ACCEL);
      car.v = Math.min(Math.max(v + acc * step, 0), this.busCap);
      // The move itself: only if it touches nothing.
      car.touch = -1;
      if (car.v > 0) {
        let ds = car.v * step;
        this.pose(car, ds);
        // Where the line cuts across wide of the lane's own (a tight turn from a far lane), no faster over the ground.
        const over = Math.hypot(this.px - car.x, this.pz - car.z);
        if (over > ds * 1.3 + 0.01) {
          ds *= Math.max(ds / over, 0.3);
          this.pose(car, ds);
        }
        this.ease(car, ds);
        let o = this.space.blocks(i, this.px, this.pz, this.ph, TOUCH);
        const pushing = (car.shove > 0 || car.unstick > 0) && this.isWreck(o);
        if (pushing) {
          this.shoveAside(car, o, step);
          o = this.space.blocks(i, this.px, this.pz, this.ph, TOUCH);
        }
        if (o >= 0) {
          if (car.v > 2) this.hardStops++;
          car.touch = o;
          // (Still leaning on a wreck.)
          car.v = pushing ? Math.min(car.v, SHOVE_SPEED) : 0;
        } else {
          car.s += ds;
          car.odo += ds;
          car.x = this.px;
          car.z = this.pz;
          car.heading = this.ph;
          this.space.set(i, car.x, car.z, car.heading, car.hl, car.hw);
          if (car.lat !== 0) {
            car.latGo += ds;
            car.lat = this.lateral(car);
            if (Math.abs(car.lat) < 1.2) car.fromSub = -1;
          }
          if (car.round !== 0) {
            car.roundGo += ds;
            if (car.roundGo > 2 * car.roundLen + car.roundHold) car.round = 0;
          }
        }
      }
      this.sortOut(i, car, step);
      const front = car.lead >= 0 && car.lead < COUNT ? this.cars[car.lead] : null;
      // (A bus waits for its stop once pulling up at it. Counting the cars back from the reason, a
      // ring of cars each waiting on the one ahead, with no reason at its head, isn't calm for long.)
      const halted = car.bus && (car.dwell > 0 || (car.stopLane === car.lane && car.pull > 0.05));
      car.calmN = held || halted || blocked || (behind && car.round === 0 && car.behind < 15) ? 0 : front !== null && front.calm && leadGap < 12 ? front.calmN + 1 : CALM_CHAIN + 1;
      car.calm = car.calmN <= CALM_CHAIN;
      if (car.calm || car.v > 1.5 || car.unstick > 0) car.stuck = 0;
      else if (car.v < 0.5) car.stuck += step;
      if (car.unstick > 0 && (car.unstick -= step) <= 0 && car.odo < car.stuckAt + 1 && car.round === 0) {
        // It got nowhere: back a little instead, for the others to move.
        car.back = 4;
        car.pause = 2 + Math.random() * 3;
      }

      // On into the next lane.
      while (car.s > lane.length) {
        // A one-way street that just ends (mostly at the edge of the map): start over somewhere else.
        if (car.next < 0) {
          if (!this.place(car)) {
            car.s = lane.length;
            car.v = 0;
          }
          lane = this.lanes[car.lane];
          break;
        }
        // Where it is across (meters right of the lane's line), lane change and all.
        const across = this.offsets[car.lane][car.sub] + car.lat;
        const straight = car.st1;
        car.s -= lane.length;
        car.prevLane = car.lane;
        car.prevOff = across + (car.round !== 0 ? 0 : car.pull * car.curbShift);
        car.lane = car.next;
        this.relink(i, car.lane);
        lane = this.lanes[car.lane];
        car.sub = car.nsub;
        car.fromSub = -1;
        car.seg = 0;
        // Straight on, a lane that lies further across (the road widens, narrows or shifts) is
        // steered over to; round a turn the curve leads into it.
        const jump = straight ? across - this.offsets[car.lane][car.sub] : 0;
        if (Math.abs(jump) > 0.05) this.steer(car, jump, Math.abs(jump) > 2 ? DRIFT : changePerMeter(car.v));
        else car.lat = 0;
        car.next = car.next2;
        car.next2 = -1;
        car.stray = !car.bus && Math.random() < 0.15 ? (Math.random() < 0.5 ? -1 : 1) : 0;
        this.predict(car);
        car.seenIn = 0;
      }
      // Let go of the junctions it is clear of.
      for (let k = i * 2; k < i * 2 + 2; k++) if (this.claimNode[k] >= 0 && car.odo > this.claimUntil[k]) this.release(k);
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
    this.taken = id;
    // (Its wreck stands there from now on, for whoever still moves this frame.)
    this.blockers();
    if (this.place(car)) return;
    this.crashes.clear(id);
    this.releaseAll(car);
    this.relink(id, -1);
    this.space.remove(id);
    car.lane = -1;
    car.v = 0;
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
