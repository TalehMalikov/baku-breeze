import { Frustum, Group, InstancedMesh, Matrix4, Quaternion, Sphere, Vector3, type BufferGeometry, type Camera, type MeshStandardMaterial } from 'three';
import type { CityData } from '../data/cityData';
import { InstanceRing } from '../render/instanceRing';
import { QUALITY } from '../render/quality';
import { landTest } from './landTest';
import { sampleLane, type Lane } from './network';
import { farPersonGeometry, peopleDepthMaterial, peopleMaterial, personGeometry, POSE, WEAR } from './peopleBody';
import { activity, buildPlaces, nightness, rng, type PeopleSources, type Seat, type Spot, type Walkways } from './peoplePlaces';
import type { Terrain } from './terrain';

/** People walking (in parties of one to three) and people staying put (on benches, at the balustrade, in groups). */
const WALKING = Math.round(QUALITY.people * 0.9);
const STAYING = Math.round(QUALITY.people * 0.3);
const PARTY = 3;
const SLOTS = Math.round(WALKING / 1.55); // parties average about 1.55 people
const MOVERS = SLOTS * PARTY;
const TOTAL = MOVERS + STAYING;

const LIVE = 290; // meters from the camera beyond which a party is moved somewhere closer
const SPAWN_MIN = 140;
const SPAWN_MAX = 260;
const STAY_RANGE = 230; // spots closer than this get their people
const HIDE_ABOVE = 260; // camera altitude above which nobody is drawn (they'd be specks)
const NEAR = QUALITY.low ? 32 : 45; // closer than this people get the detailed mesh
const JUMP = 150; // the camera moved this far in one frame (a link, a jump): start the crowd afresh around it
const STRIDE = 1.45; // meters per full walking cycle for an average person

/** Winter in Baku: mostly dark coats and down jackets, some camel, cream, burgundy and rust; jeans and dark trousers. */
const DARK_TOPS = [0x1b1c1f, 0x222429, 0x2b2e35, 0x383b42, 0x1d2738, 0x243149, 0x3a2e25, 0x4a3a2c, 0x2d3427, 0x4e4f52];
const WOMEN_TOPS = [0x9c7650, 0xc2b29a, 0xe1dbd0, 0x5c1d26, 0xa04a24, 0x9e2a2b, 0xb58a8a, 0x5a5a3c, 0x8b8d90, 0x6e4b3a, 0xd9d4ca];
const MEN_TOPS = [0x1a2233, 0x3d4230, 0x5e6166, 0x8a6e4f, 0x2a2a2a, 0x6b5442];
const KID_TOPS = [0xc23b3b, 0x2f6db5, 0xe0b23a, 0xd46a9c, 0x3a9a6a, 0x6b4fb0, 0x1f2a44, 0xe86a33];
const JEANS = [0x2a3a57, 0x3a4c6e, 0x1f2b40, 0x4b5f82, 0x283246];
const TROUSERS = [0x18191b, 0x222326, 0x2e2c29, 0x3a3833, 0x4a4a4d, 0x5d5446];
const SKIRTS = [0x1c1c20, 0x2a2430, 0x3b3530, 0x4a2d33, 0x2b3242];
const SHOES = [0x141414, 0x141414, 0x141414, 0x1c1a19, 0x3a2a1f, 0x3a2a1f, 0x5b4130, 0xdedad2, 0x6b6d70];
const HAIR = [0x0f0d0c, 0x0f0d0c, 0x1a1411, 0x231a14, 0x3a2a1e, 0x4e3626];
const DYED = [0x6b3424, 0x8a6a45, 0x5a2a20, 0x3a2a1e];
const GRAY = [0x8d8b88, 0xb8b5b0, 0xd0cec9, 0x6f6c68];
const ACCENTS = [0x1a1a1a, 0x5c1d26, 0x2f3a55, 0x8a8d90, 0xc9b79c, 0x7a2e2e, 0x384a3a, 0xd8d2c4, 0x6a5a7a];
const HEADSCARVES = [0x2b2b30, 0x4a3b4f, 0x6d5a4a, 0x2f3a55, 0xa89a88, 0x5c1d26, 0x7d6b5c, 0xc8bba6];
const BAGS = [0x1a1717, 0x1a1717, 0x4a3326, 0x7a5a3a, 0x2a2a2e, 0x5c1d26];
const SHOPPING = [0xe8e6e0, 0xb8282e, 0x2f5f9a, 0xd9cdb4];
const LEGWEAR = [0x141416, 0x2a2a2e, 0x3a2f2a];

interface Who {
  female: boolean;
  child: boolean;
  elder: boolean;
}

function mixHex(a: number, b: number, t: number): number {
  let out = 0;
  for (const shift of [16, 8, 0]) out |= Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t) << shift;
  return out;
}

/** Everyone's looks, kept per person and copied into whichever crowd draws them. */
class Looks {
  readonly colA = new Float32Array(TOTAL * 4); // top, bottom, hair, accent
  readonly colB = new Float32Array(TOTAL * 4); // shoes, skin, bag, legwear
  readonly body = new Float32Array(TOTAL * 4); // wear mask, female, girth, child
  readonly scale = new Float32Array(TOTAL);

  /** Dresses person i for a December day in Baku and returns their wear mask. */
  dress(i: number, r: () => number, who: Who, extra = 0): number {
    const pick = (list: readonly number[]) => list[Math.floor(r() * list.length)];
    const { female, child, elder } = who;
    let wear = extra;
    const on = (bit: number) => (wear |= 1 << bit);
    // A down jacket, a long coat (or both: a long down coat), or a short jacket.
    const coat = r();
    if (child) {
      if (coat < 0.72) on(WEAR.puffer);
      else if (coat < 0.82) on(WEAR.coat);
    } else if (female) {
      if (coat < 0.4) {
        on(WEAR.puffer);
        if (r() < 0.45) on(WEAR.coat);
      } else if (coat < 0.77 || elder) on(WEAR.coat);
    } else if (coat < 0.45) on(WEAR.puffer);
    else if (coat < 0.67 || (elder && coat < 0.9)) on(WEAR.coat);
    // Hair, hats and headscarves.
    const headscarf = female && !child && r() < (elder ? 0.3 : 0.08);
    if (headscarf) on(WEAR.headscarf);
    else if (female) {
      const h = r();
      if (h < 0.5) on(WEAR.longHair);
      else {
        on(WEAR.shortHair);
        if (h < 0.66) on(WEAR.ponytail);
        else if (h < 0.8) on(WEAR.bun);
      }
    } else on(WEAR.shortHair);
    if (!headscarf) {
      if (!female && r() < (elder ? 0.45 : 0.05)) on(WEAR.flatCap);
      else if (r() < (child ? 0.45 : 0.15)) on(WEAR.beanie);
      if (r() < 0.3) on(WEAR.scarf);
    }
    const skirt = female && !child && r() < (headscarf ? 0.55 : elder ? 0.3 : 0.1);
    if (skirt) on(WEAR.skirt);
    if (female && !child && r() < (skirt ? 0.7 : 0.35)) on(WEAR.boots);
    if (!elder && r() < (child ? 0.3 : 0.13)) on(WEAR.backpack);
    if (female && !child && r() < 0.45) on(WEAR.handbag);
    if (!child && r() < 0.07 && !(wear & (1 << WEAR.phone))) on(WEAR.shoppingBag); // not in the hand that holds up a phone
    if (elder) on(WEAR.elder);

    const top = child ? (r() < 0.7 ? pick(KID_TOPS) : pick(DARK_TOPS)) : r() < (female ? 0.55 : 0.75) ? pick(DARK_TOPS) : pick(female ? WOMEN_TOPS : MEN_TOPS);
    const bottom = skirt ? pick(SKIRTS) : r() < (elder ? 0.15 : 0.45) ? pick(JEANS) : pick(TROUSERS);
    const hair = elder && r() < 0.7 ? pick(GRAY) : female && r() < 0.25 ? pick(DYED) : pick(HAIR);
    const skin = r() < 0.06 ? mixHex(0x9a6a4a, 0x6a4430, r()) : mixHex(0xd6a687, 0x9f6f50, r() ** 1.3);
    const accent = headscarf ? pick(HEADSCARVES) : pick(ACCENTS);
    const bag = wear & (1 << WEAR.shoppingBag) && !(wear & (1 << WEAR.handbag)) ? pick(SHOPPING) : pick(BAGS);
    this.colA.set([top, bottom, hair, accent], i * 4);
    this.colB.set([pick(SHOES), skin, bag, pick(LEGWEAR)], i * 4);
    const girth = child ? 1 : 0.95 + r() * 0.13 + (elder ? 0.04 : 0);
    this.body.set([wear, female ? 1 : 0, girth, child ? 0.6 + r() * 0.4 : 0], i * 4);
    this.scale[i] = child ? 0.58 + r() * 0.22 : (female ? 0.91 + r() * 0.07 : 0.97 + r() * 0.08) * (elder ? 0.97 : 1);
    return wear;
  }
}

/** One level of detail: an instanced mesh plus the per-person data its shader reads. */
class Crowd {
  readonly mesh: InstancedMesh;
  private readonly matrices = new InstanceRing(TOTAL, 16);
  private readonly rings = {
    iColA: new InstanceRing(TOTAL, 4),
    iColB: new InstanceRing(TOTAL, 4),
    iAnim: new InstanceRing(TOTAL, 4),
    iBody: new InstanceRing(TOTAL, 4),
  };
  count = 0;

  constructor(geometry: BufferGeometry, material: MeshStandardMaterial, name: string, shadows: boolean) {
    for (const [key, ring] of Object.entries(this.rings)) geometry.setAttribute(key, ring.current);
    this.mesh = new InstancedMesh(geometry, material, TOTAL);
    this.mesh.instanceMatrix = this.matrices.current;
    this.mesh.frustumCulled = false; // people are culled one by one
    this.mesh.castShadow = shadows;
    if (shadows) this.mesh.customDepthMaterial = peopleDepthMaterial();
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.name = name;
  }

  add(matrix: ArrayLike<number>, at: number, looks: Looks, i: number, phase: number, pose: number, amp: number, clock: number): void {
    const k = this.count++;
    const m = this.matrices.array;
    for (let c = 0; c < 16; c++) m[k * 16 + c] = matrix[at + c];
    const r = this.rings;
    for (let c = 0; c < 4; c++) {
      r.iColA.array[k * 4 + c] = looks.colA[i * 4 + c];
      r.iColB.array[k * 4 + c] = looks.colB[i * 4 + c];
      r.iBody.array[k * 4 + c] = looks.body[i * 4 + c];
    }
    const a = r.iAnim.array;
    a[k * 4] = phase;
    a[k * 4 + 1] = pose;
    a[k * 4 + 2] = amp;
    a[k * 4 + 3] = clock;
  }

  finish(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix = this.matrices.advance(this.count);
    for (const [key, ring] of Object.entries(this.rings)) this.mesh.geometry.setAttribute(key, ring.advance(this.count));
    this.count = 0;
  }
}

/** A group walking together along the paths: one to three people side by side. */
interface Party {
  lane: number;
  s: number;
  seg: number;
  /** Meters right of the lane's line for the middle of the party. */
  across: number;
  speed: number;
  current: number;
  pause: number;
  size: number;
  /** How close side by side they walk: under 1 where the path is narrow. */
  squeeze: number;
}

/** Side-by-side places in a party of one, two or three, in meters from its middle. */
const ROWS = [[0], [-0.33, 0.33], [-0.62, 0, 0.62]];

/** Spot ids filed under 64 m cells. */
class SpotGrid {
  private readonly cells = new Map<number, number[]>();
  constructor(spots: readonly Spot[]) {
    spots.forEach((s, id) => {
      const k = this.key(Math.floor(s.x / 64), Math.floor(s.z / 64));
      const list = this.cells.get(k);
      if (list) list.push(id);
      else this.cells.set(k, [id]);
    });
  }
  private key(ix: number, iz: number): number {
    return (ix + 32768) * 65536 + (iz + 32768);
  }
  near(x: number, z: number, r: number, out: number[]): number[] {
    out.length = 0;
    for (let ix = Math.floor((x - r) / 64); ix <= Math.floor((x + r) / 64); ix++) {
      for (let iz = Math.floor((z - r) / 64); iz <= Math.floor((z + r) / 64); iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (list) for (const id of list) out.push(id);
      }
    }
    return out;
  }
}

/** A stable number in [0, 1) for an integer. */
function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Baku's people: walking the footways, squares, pedestrian streets and
 * sidewalks in winter coats, alone, in couples, with friends or children;
 * sitting on benches, leaning on the sea balustrade, waiting at bus stops,
 * talking on corners and taking pictures at the landmarks. Busier where the
 * city is busy, fewer late at night, with the Boulevard and the Old City
 * staying lively in the evening. They live around the camera: anyone left
 * far behind reappears ahead.
 */
export class Pedestrians {
  readonly group = new Group();
  private readonly ways: Walkways;
  private readonly lanes: Lane[];
  private readonly spots: Spot[];
  private readonly spotGrid: SpotGrid;
  private readonly near: Crowd;
  private readonly far: Crowd;
  private readonly looks = new Looks();
  // Walkers: parties of up to three, and each person in them.
  private readonly parties: Party[] = [];
  private readonly px = new Float32Array(MOVERS);
  private readonly pz = new Float32Array(MOVERS);
  private readonly heading = new Float32Array(MOVERS);
  private readonly phase = new Float32Array(MOVERS);
  private readonly row = new Float32Array(MOVERS);
  private readonly clock = new Float32Array(TOTAL);
  // People staying put: their matrices and poses, refreshed as the camera moves.
  private readonly stayMatrix = new Float32Array(STAYING * 16);
  private readonly stayPose = new Float32Array(STAYING * 2);
  private readonly stayPos = new Float32Array(STAYING * 3);
  private staying = 0;
  private stayAge = Infinity;
  // Where new walkers start: lanes and their running weights.
  private readonly spawnLanes: number[] = [];
  private readonly spawnCum: number[] = [];
  private spawnAge = Infinity;
  private spawnNear = false;
  private readonly passDay: Float32Array;
  private readonly passNight: Float32Array;

  private hours = 13;
  private active = 0;
  private night = 0;
  private time = 0;
  private fresh = true;
  private lastX = 0;
  private lastZ = 0;

  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly projScreen = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly pos = new Vector3();
  private readonly size = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly sample = { x: 0, z: 0, dx: 0, dz: 0 };
  private readonly ids: number[] = [];
  private readonly picked: number[] = [];
  private readonly random = Math.random;

  constructor(
    data: CityData,
    private readonly terrain: Terrain,
    sources: PeopleSources = {},
  ) {
    const onLand = landTest(data);
    const t0 = performance.now();
    const places = buildPlaces(data, terrain, (x, z) => terrain.heightAt(x, z) > 2 || onLand(x, z), sources);
    console.log('[people] build ms', Math.round(performance.now() - t0));
    this.ways = places.walkways;
    this.lanes = this.ways.lanes;
    this.spots = places.spots;
    this.spotGrid = new SpotGrid(this.spots);
    // How strongly walkers pick each lane at a junction: crossings count as the sidewalk they lead to.
    const { day, night } = this.ways;
    this.passDay = Float32Array.from(this.lanes, (l, i) => (day[i] > 0 ? day[i] : l.next.length ? day[l.next[0]] : 0) + 0.02);
    this.passNight = Float32Array.from(this.lanes, (l, i) => (night[i] > 0 ? night[i] : l.next.length ? night[l.next[0]] : 0) + 0.02);
    for (let j = 0; j < SLOTS; j++) this.parties.push({ lane: -1, s: 0, seg: 0, across: 0, speed: 1.3, current: 0, pause: 0, size: 1, squeeze: 1 });
    for (let i = 0; i < TOTAL; i++) this.clock[i] = Math.random() * 100;
    const m = peopleMaterial();
    this.near = new Crowd(personGeometry(), m, 'pedestrians-near', true);
    this.far = new Crowd(farPersonGeometry(), m, 'pedestrians-far', false);
    this.group.add(this.near.mesh, this.far.mesh);
    this.group.name = 'pedestrians';
  }

  /** The time of day (Baku local hours): fewer people late at night, and the evening's places busier. */
  setTime(hours: number): void {
    if (Math.abs(hours - this.hours) > 0.5) this.fresh = true;
    this.hours = hours;
  }

  /** Starts the crowd afresh around the camera on the next update. */
  respawn(): void {
    this.fresh = true;
  }

  private refreshSpawnLanes(cx: number, cz: number, min: number, max: number): void {
    this.spawnLanes.length = 0;
    this.spawnCum.length = 0;
    const { day, night } = this.ways;
    const n = this.night;
    let total = 0;
    for (let i = 0; i < this.lanes.length; i++) {
      const w = day[i] + (night[i] - day[i]) * n;
      if (w <= 0) continue;
      const lane = this.lanes[i];
      const d = Math.hypot(lane.mx - cx, lane.mz - cz);
      if (d < min || d > max) continue;
      total += w * lane.length;
      this.spawnLanes.push(i);
      this.spawnCum.push(total);
    }
  }

  private randomLane(): number {
    const cum = this.spawnCum;
    if (!cum.length) return -1;
    const r = this.random() * cum[cum.length - 1];
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cum[m] < r) lo = m + 1;
      else hi = m;
    }
    return this.spawnLanes[lo];
  }

  /** A new party on a random path: who they are, what they wear, how fast they go. */
  private place(j: number): boolean {
    const lane = this.randomLane();
    if (lane < 0) return false;
    const p = this.parties[j];
    const l = this.lanes[lane];
    const r = this.random;
    p.lane = lane;
    p.s = r() * l.length;
    p.seg = 0;
    p.pause = 0;
    // Alone, a couple, friends, a parent with children, an older couple.
    const roll = r();
    const kind = roll < 0.5 ? 'one' : roll < 0.7 ? 'couple' : roll < 0.82 ? 'two' : roll < 0.92 ? 'family' : roll < 0.98 ? 'three' : 'elders';
    p.size = kind === 'one' ? 1 : kind === 'three' || (kind === 'family' && r() < 0.4) ? 3 : 2;
    const elder = kind === 'elders' || (kind === 'one' && r() < 0.12);
    p.speed = elder ? 0.85 + r() * 0.25 : kind === 'one' ? 1.15 + r() * 0.35 : kind === 'family' ? 0.95 + r() * 0.25 : 1.0 + r() * 0.35;
    p.current = p.speed;
    const firstFemale = r() < 0.5;
    const row = ROWS[p.size - 1];
    this.fitParty(p, lane, -1);
    sampleLane(l, p.s, 0, 0, this.sample);
    const { x, z, dx, dz } = this.sample;
    const heading = Math.atan2(-dx, -dz);
    const kidAt = kind === 'family' ? (p.size === 3 && r() < 0.5 ? 1 : p.size - 1) : -1;
    for (let k = 0; k < PARTY; k++) {
      const i = j * PARTY + k;
      if (k >= p.size) continue;
      const female = kind === 'couple' || kind === 'elders' ? (k === 0) === firstFemale : kind === 'two' ? firstFemale : r() < 0.5;
      const child = k === kidAt || (kind === 'family' && p.size === 3 && k === 2 && r() < 0.5);
      const extra = kind === 'one' && !elder && r() < 0.1 ? 1 << WEAR.phone : 0;
      this.looks.dress(i, r, { female, child, elder: elder && !child }, extra);
      // Children walk between or beside their parents.
      this.row[i] = row[k] * (child ? 0.85 : 1);
      const o = p.across + this.row[i] * p.squeeze;
      this.px[i] = x - dz * o;
      this.pz[i] = z + dx * o;
      this.heading[i] = heading;
      this.phase[i] = r() * Math.PI * 2;
    }
    return true;
  }

  /**
   * Keeps a party inside the walkable width of a lane it has just started on
   * (`from` is the lane it came from, -1 when new): anywhere across it at first,
   * then where they were as near as the lane allows; on living streets, along
   * the right-hand edge.
   */
  private fitParty(p: Party, lane: number, from: number): void {
    const row = ROWS[p.size - 1];
    const width = (row[row.length - 1] - row[0]) / 2;
    const spread = this.ways.spread[lane];
    p.squeeze = width > 0 ? Math.min(Math.max((spread + 0.4) / width, 0.7), 1) : 1;
    const room = Math.max(spread - width * p.squeeze, 0);
    if (this.ways.keepRight[lane]) {
      if (from < 0 || !this.ways.keepRight[from]) p.across = this.lanes[lane].half * (0.55 + this.random() * 0.3);
      p.across = Math.min(p.across, room);
    } else if (from < 0) p.across = (this.random() * 2 - 1) * room;
    else p.across = Math.min(Math.max(p.across, -room), room);
  }

  /** At the end of a lane: on to one of the next, the busier ones more often. */
  private nextLane(lane: Lane): number {
    const next = lane.next;
    if (!next.length) return lane.reverse;
    if (next.length === 1) return next[0];
    const n = this.night;
    let total = 0;
    for (const j of next) total += this.passDay[j] + (this.passNight[j] - this.passDay[j]) * n;
    let r = this.random() * total;
    for (const j of next) {
      r -= this.passDay[j] + (this.passNight[j] - this.passDay[j]) * n;
      if (r <= 0) return j;
    }
    return next[next.length - 1];
  }

  /** Fills the spots near the camera that are taken at this hour, nearest first. */
  private refreshStaying(cx: number, cz: number): void {
    const a = activity(this.hours);
    const n = this.night;
    const picked = this.picked;
    picked.length = 0;
    for (const id of this.spotGrid.near(cx, cz, STAY_RANGE, this.ids)) {
      const s = this.spots[id];
      const d = Math.hypot(s.x - cx, s.z - cz);
      if (d > STAY_RANGE) continue;
      if (hash01(id) >= a * (s.day + (s.night - s.day) * n)) continue;
      picked.push(id);
    }
    picked.sort((p, q) => Math.hypot(this.spots[p].x - cx, this.spots[p].z - cz) - Math.hypot(this.spots[q].x - cx, this.spots[q].z - cz));
    let k = 0;
    for (const id of picked) {
      const seats = this.spots[id].seats;
      if (k + seats.length > STAYING) break;
      seats.forEach((seat, j) => this.seat(k++, seat, id * 8 + j));
    }
    this.staying = k;
  }

  /** Puts staying person k on a seat, always dressed the same for the same seat. */
  private seat(k: number, seat: Seat, key: number): void {
    const r = rng(key * 2654435761 + 12345);
    const i = MOVERS + k;
    let pose = seat.pose;
    let extra = 0;
    if (seat.phone || pose === POSE.photo || pose === POSE.phone) extra |= 1 << WEAR.phone;
    if (seat.phone && pose !== POSE.sit) pose = POSE.phone;
    const female = r() < 0.5;
    this.looks.dress(i, r, { female, child: !!seat.child, elder: !seat.child && r() < 0.12 }, extra);
    const scale = this.looks.scale[i];
    this.quat.setFromAxisAngle(this.up, seat.heading);
    this.pos.set(seat.x, seat.y, seat.z);
    this.size.setScalar(scale);
    this.matrix.compose(this.pos, this.quat, this.size);
    this.matrix.toArray(this.stayMatrix, k * 16);
    this.stayPose[k * 2] = pose;
    this.stayPose[k * 2 + 1] = pose === POSE.sit ? seat.seat / scale : 0;
    this.stayPos.set([seat.x, seat.y, seat.z], k * 3);
  }

  update(dt: number, camera: Camera): void {
    const cx = camera.position.x;
    const cz = camera.position.z;
    const altitude = camera.position.y - this.terrain.heightAt(cx, cz);
    this.group.visible = altitude < HIDE_ABOVE;
    if (!this.group.visible) return;
    this.time += dt;
    this.night = nightness(this.hours);
    if (Math.hypot(cx - this.lastX, cz - this.lastZ) > JUMP) this.fresh = true;
    this.lastX = cx;
    this.lastZ = cz;

    // How many parties are out at this hour; anyone newly out starts anywhere near the camera.
    const active = Math.round(SLOTS * activity(this.hours));
    if (this.fresh) {
      for (const p of this.parties) p.lane = -1;
      this.stayAge = Infinity;
      this.spawnNear = true;
      this.fresh = false;
    }
    for (let j = active; j < this.active; j++) this.parties[j].lane = -1;
    if (active > this.active) this.spawnNear = true;
    this.active = active;
    if (this.spawnNear) {
      this.refreshSpawnLanes(cx, cz, 0, SPAWN_MAX);
      for (let j = 0; j < active; j++) if (this.parties[j].lane < 0) this.place(j);
      this.spawnNear = false;
      this.spawnAge = Infinity;
    }
    if ((this.spawnAge += dt) > 1) {
      this.refreshSpawnLanes(cx, cz, SPAWN_MIN, SPAWN_MAX);
      this.spawnAge = 0;
    }
    if ((this.stayAge += dt) > 0.75) {
      this.refreshStaying(cx, cz);
      this.stayAge = 0;
    }

    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const smooth = 1 - Math.exp(-4 * dt);
    const turn = 1 - Math.exp(-8 * dt);
    const ease = 1 - Math.exp(-2.5 * dt);
    const looks = this.looks;
    for (let j = 0; j < active; j++) {
      const p = this.parties[j];
      const lead = j * PARTY;
      if ((p.lane < 0 || Math.hypot(this.px[lead] - cx, this.pz[lead] - cz) > LIVE) && !this.place(j)) continue;
      // Now and then a party stops for a few seconds (a shop window, a word), then walks on.
      if (p.pause > 0) p.pause -= dt;
      p.current += ((p.pause > 0 ? 0 : p.speed) - p.current) * ease;
      let lane = this.lanes[p.lane];
      p.s += p.current * dt;
      while (p.s > lane.length) {
        p.s -= lane.length;
        const was = p.lane;
        p.lane = this.nextLane(lane);
        if (p.lane < 0) p.lane = was;
        lane = this.lanes[p.lane];
        this.fitParty(p, p.lane, was);
        p.seg = 0;
        if (this.random() < 0.05) p.pause = 2 + this.random() * 5;
      }
      p.seg = sampleLane(lane, p.s, 0, p.seg, this.sample);
      const { x, z, dx, dz } = this.sample;
      for (let k = 0; k < p.size; k++) {
        const i = lead + k;
        const o = p.across + this.row[i] * p.squeeze;
        const ox = this.px[i];
        const oz = this.pz[i];
        this.px[i] += (x - dz * o - ox) * smooth;
        this.pz[i] += (z + dx * o - oz) * smooth;
        const mx = this.px[i] - ox;
        const mz = this.pz[i] - oz;
        const moved = Math.hypot(mx, mz);
        if (moved > 1e-4) {
          let d = Math.atan2(-mx, -mz) - this.heading[i];
          d = Math.atan2(Math.sin(d), Math.cos(d));
          this.heading[i] += d * turn;
        }
        const scale = looks.scale[i];
        // Slower walkers take shorter steps; children take more of them.
        const stride = STRIDE * scale * (0.75 + 0.25 * Math.min(p.current / 1.3, 1.3));
        this.phase[i] = (this.phase[i] + (moved / stride) * Math.PI * 2) % (Math.PI * 2);
        this.clock[i] += dt;

        const y = this.terrain.heightAt(this.px[i], this.pz[i]);
        this.sphere.center.set(this.px[i], y + 0.9, this.pz[i]);
        this.sphere.radius = 1.1;
        if (!this.frustum.intersectsSphere(this.sphere)) continue;
        const crowd = Math.hypot(this.px[i] - cx, this.pz[i] - cz) < NEAR ? this.near : this.far;
        this.quat.setFromAxisAngle(this.up, this.heading[i]);
        this.pos.set(this.px[i], y, this.pz[i]);
        this.size.setScalar(scale);
        this.matrix.compose(this.pos, this.quat, this.size);
        const amp = Math.min((0.32 * p.current) / Math.sqrt(scale), 0.52);
        crowd.add(this.matrix.elements, 0, looks, i, this.phase[i], POSE.walk, amp, this.clock[i]);
      }
    }

    for (let k = 0; k < this.staying; k++) {
      const i = MOVERS + k;
      this.clock[i] += dt;
      const x = this.stayPos[k * 3];
      const y = this.stayPos[k * 3 + 1];
      const z = this.stayPos[k * 3 + 2];
      this.sphere.center.set(x, y + 0.6, z);
      this.sphere.radius = 1.1;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      const crowd = Math.hypot(x - cx, z - cz) < NEAR ? this.near : this.far;
      crowd.add(this.stayMatrix, k * 16, looks, i, 0, this.stayPose[k * 2], this.stayPose[k * 2 + 1], this.clock[i]);
    }
    this.near.finish();
    this.far.finish();
  }
}
