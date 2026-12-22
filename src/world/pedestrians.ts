import { Frustum, Group, InstancedMesh, Matrix4, Quaternion, Sphere, Vector3, type BufferGeometry, type Camera, type MeshStandardMaterial } from 'three';
import type { CityData } from '../data/cityData';
import { InstanceRing } from '../render/instanceRing';
import { QUALITY } from '../render/quality';
import { landTest } from './landTest';
import { sampleLane, type Lane } from './network';
import { farPersonGeometry, packStyle, personGeometry, POSE, WEAR, type StyleField } from './peopleBody';
import { Bodies } from './crash/bodies';
import { Knockdowns } from './knockdowns';
import { planCrossings, SIGNAL, ZEBRA, type CrossingPlan, type LaneCrossing } from './peopleCrossings';
import { BODY_SLOTS, peopleDepthMaterial, peopleMaterial, RAG_SLOTS } from './peopleShading';
import { activity, buildPlaces, nightness, rng, type PeopleSources, type Seat, type Spot, type Walkways } from './peoplePlaces';
import type { Terrain } from './terrain';
import { walkState } from './trafficLights';
import { AT_GAP, AT_ZEBRA, AT_ZEBRA_BOLD, CROSSING, ZebraWalkers } from './zebraWalkers';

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
const NEAR = QUALITY.low ? 32 : 45; // closer than this people get the full body
const CLOSE = QUALITY.low ? 0 : 14; // and closer than this its finest version (not on phones)
const CLOSE_MAX = 64; // at most this many at the finest; the rest get the full body
const JUMP = 150; // the camera moved this far in one frame (a link, a jump): start the crowd afresh around it
const STRIDE = 1.45; // meters per full walking cycle for an average person
// Crossing the street (peopleCrossings.ts).
const LOOK_AHEAD = 6; // meters before the kerb where walkers start minding the crossing
const POST_AHEAD = 4; // and where the cars start minding them (zebraWalkers.ts)
const KERB_GAP = 0.45; // meters back from the kerb line where the first to wait stand
const QUEUE_STEP = 0.55; // and each who comes after them, a little further back
const STOP_DECEL = 1.6; // m/s²: how sharply a walker stops at the kerb
const BRISK = 1.12; // pace across the road
const HURRY = 1.5; // and once the walking figure flashes or the light turns red
const TAP_CHANCE = 0.3; // share of walkers passing a crossing walk of its own who take it
const BOLD_AFTER = 6; // seconds someone waits at a zebra before stepping out, so the cars brake harder for them

/**
 * Winter in Baku, after street photos: mostly black, charcoal, navy and dark
 * brown coats and down jackets, with camel, beige, grey and burgundy among
 * the women's; jeans in real denim blues and dark trousers; black shoes and
 * white-soled sneakers. Colors are sRGB.
 */
const DARK = [0x141416, 0x18191c, 0x1c1d20, 0x202125, 0x26282c, 0x2e3034, 0x383a3e, 0x1a2130, 0x1f2738, 0x263048, 0x2c251f, 0x342a22, 0x3e3128, 0x2f3229, 0x3b3d33];
const MEN_COLOR = [0x4b4d51, 0x5c5e62, 0x6e6f72, 0x7d6650, 0x8e7257, 0x46392c, 0x2f3b4c, 0x4a2228, 0x535845];
const WOMEN_COLOR = [0xa27b56, 0xb48c64, 0x8f6c4c, 0xc4b096, 0xd3c4ad, 0xdcd4c6, 0x7f7f82, 0x9a999b, 0x5a1f28, 0x6c2632, 0x2f3d35, 0x4a3226, 0xa58784, 0x6b5a4d, 0xe2ded6];
const DOWN_LIGHT = [0xb9b7b1, 0xb3ad9f, 0x8a8f96, 0x5d6a5a]; // the odd white, beige, grey or khaki down jacket
const LEATHER = [0x121213, 0x161517, 0x1b1a1a, 0x221d1a, 0x121213, 0x3a2a20, 0x4a3426];
const KIDS = [0x9e3036, 0xb8667f, 0x5b7fa6, 0xb08a33, 0x5a4a7a, 0x3b6a4e, 0x1f2a44, 0x8c8f94, 0xc46a3c, 0x2a2b30];
const JEANS = [0x2e3c57, 0x25304a, 0x3c4e6e, 0x51668a, 0x1e2534, 0x34415d, 0x28292e, 0x45474d];
const TROUSERS = [0x151619, 0x1c1d20, 0x232428, 0x2d2e32, 0x3c3d41, 0x4d4e52, 0x222839, 0x3a3029, 0x9a8a6c, 0xb3a385, 0x6e6450];
const LEGGINGS = [0x111113, 0x141416, 0x1c1b1e, 0x2a2426];
const SKIRTS = [0x18181b, 0x26262a, 0x3a2f28, 0x232a3a, 0x4a2229, 0x4d4a48];
const SHOES = [0x111111, 0x141312, 0x1a1715, 0x2c2019, 0x3e2b1f];
const SNEAKERS = [0xe4e2dd, 0xd8d6d0, 0x1a1a1b, 0x2a2b2e, 0x8c8d90, 0x3a4152, 0xe4e2dd];
const SUEDE = [0x8a6a4a, 0x6e5440, 0x4b3a2e, 0x2e2a28];
const HAIR = [0x0d0b0a, 0x110e0c, 0x16110e, 0x1d1612, 0x261c16, 0x32241b];
const DYED = [0x4e2e20, 0x5c3424, 0x5e2a20, 0x7a553a, 0x8e6a45, 0xa4845c, 0x3a2a22];
const GRAY = [0x5f5b57, 0x77736e, 0x8f8b85, 0xa9a59f, 0xc4c0ba];
const ACCENTS = [0x161618, 0x1f2023, 0x333438, 0x6a6b6e, 0x9a9a9c, 0x4e1f27, 0x6a2a2e, 0x9a7b58, 0xc8bba4, 0xdad3c6, 0x232c40, 0x2f3d33, 0x7a3e2a];
const HEADSCARVES = [0x2b2b30, 0x463a4c, 0x6d5a4a, 0x2f3a55, 0xa89a88, 0x5c1d26, 0x7d6b5c, 0xc8bba6, 0x1c1c1f];
const CAPS = [0x141416, 0x1f2738, 0xe2e0da, 0x8a8a8c, 0xb9a98a];
const BAGS = [0x121212, 0x161514, 0x1c1a19, 0x3d2a1e, 0x6a4a32, 0x8f6c4c, 0x4a1f26, 0x5a5a5e];
const SHOPPING = [0xe6e3dc, 0xcfc4ae, 0x1a1a1a, 0x8f2a30, 0x2f4f78];
const LEGWEAR = [0x121214, 0x1c1c1f, 0x2a2523];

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

/** Everyone's looks, kept per person and copied into whichever crowd draws them (also the boat tour's people). */
export class Looks {
  readonly colA: Float32Array; // top, bottom, hair, accent
  readonly colB: Float32Array; // shoes, skin, bag, legwear
  readonly body: Float32Array; // wear mask, style, girth, child
  readonly scale: Float32Array;

  constructor(size = TOTAL) {
    this.colA = new Float32Array(size * 4);
    this.colB = new Float32Array(size * 4);
    this.body = new Float32Array(size * 4);
    this.scale = new Float32Array(size);
  }

  /** Person s of this list gets the looks of person i of another. */
  copy(from: Looks, i: number, s: number): void {
    for (let c = 0; c < 4; c++) {
      this.colA[s * 4 + c] = from.colA[i * 4 + c];
      this.colB[s * 4 + c] = from.colB[i * 4 + c];
      this.body[s * 4 + c] = from.body[i * 4 + c];
    }
    this.scale[s] = from.scale[i];
  }

  /** Dresses person i for a December day in Baku and returns their wear mask. */
  dress(i: number, r: () => number, who: Who, extra = 0): number {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)];
    const chance = (p: number) => r() < p;
    const { female, child, elder } = who;
    let wear = extra;
    const on = (bit: number) => (wear |= 1 << bit);
    const has = (bit: number) => (wear & (1 << bit)) !== 0;
    const style: Partial<Record<StyleField, number>> = { female: female ? 1 : 0 };

    // The coat: a down jacket (hip-length or a long down coat), a wool coat, a leather jacket or a fleece.
    let fabric: number;
    let hem: number;
    const k = r();
    if (child) {
      fabric = k < 0.75 ? 1 : k < 0.9 ? 3 : 0;
      hem = fabric === 1 && chance(0.2) ? 3 : 0;
    } else if (female) {
      if (k < 0.42) [fabric, hem] = [1, chance(0.6) ? pick([3, 4, 4, 5]) : pick([0, 1])];
      else if (k < 0.86 || elder) [fabric, hem] = [0, pick([2, 3, 3, 4, 4])];
      else if (k < 0.95) [fabric, hem] = [2, pick([0, 0, 1])];
      else [fabric, hem] = [3, 0];
    } else if (k < 0.44) [fabric, hem] = [1, chance(0.88) ? 0 : 2];
    else if (k < 0.66 || (elder && k < 0.92)) [fabric, hem] = [0, pick([1, 2, 2, 3])];
    else if (k < 0.9) [fabric, hem] = [2, 0];
    else [fabric, hem] = [3, 0];
    style.fabric = fabric;
    style.hem = hem;
    if (fabric === 1) {
      const hood = r();
      if (hood < 0.06) on(WEAR.hoodUp);
      else if (hood < (female ? 0.55 : 0.35)) on(WEAR.hoodDown);
      if ((has(WEAR.hoodUp) || has(WEAR.hoodDown)) && chance(female ? 0.6 : 0.25)) on(WEAR.fur);
    }

    // Hair, beards, hats and headscarves.
    const headscarf = female && !child && chance(elder ? 0.28 : 0.06);
    if (headscarf) on(WEAR.headscarf);
    if (!(elder && !female && chance(0.12))) on(WEAR.hair);
    if (female && !headscarf) {
      const h = r();
      if (h < 0.55) {
        on(WEAR.curtain);
        style.hairLength = child ? pick([0, 1]) : pick([0, 1, 1, 2, 2, 3]);
      } else if (h < 0.75) on(WEAR.ponytail);
      else if (h < 0.87) on(WEAR.bun);
      style.part = Math.floor(r() * 4);
    }
    if (!female && !child) style.beard = elder ? pick([0, 1, 3, 3, 2]) : pick([0, 0, 0, 1, 1, 1, 2, 3]);
    if (!headscarf && !has(WEAR.hoodUp)) {
      const hat = r();
      if (!female && elder && hat < 0.42) on(WEAR.flatCap);
      else if (hat < (child ? 0.45 : 0.12)) on(WEAR.beanie);
      else if (!female && !elder && !child && hat < 0.18) on(WEAR.cap);
    }
    if (!headscarf && chance(female ? 0.38 : 0.22)) {
      on(WEAR.scarf);
      if (chance(0.25)) style.tartan = 1;
    }

    // Below: jeans, trousers, leggings with boots, the odd long skirt; shoes.
    const skirt = female && !child && chance(headscarf ? 0.55 : elder ? 0.3 : 0.1);
    if (skirt) on(WEAR.skirt);
    const legs = child ? pick([1, 1, 3, 0]) : female ? pick([1, 2, 2, 3, 3, 0, 0]) : elder ? pick([0, 0, 0, 1]) : pick([0, 0, 1, 1, 1, 0]);
    style.legs = legs;
    let shoes: number;
    if (child) shoes = pick([1, 1, 1, 2]);
    else if (female) shoes = pick([2, 2, 2, 1, 1, 0, 3]);
    else shoes = elder ? pick([0, 0, 0, 2]) : pick([0, 0, 1, 1, 1, 2, 3]);
    style.shoes = shoes;
    if (female && !child && shoes === 2 && chance(skirt || legs >= 2 ? 0.75 : 0.35)) on(WEAR.boots);

    // Bags, gloves, hands in pockets.
    if (!elder && chance(child ? 0.3 : 0.11)) on(WEAR.backpack);
    if (female && !child && chance(0.5)) on(WEAR.handbag);
    else if (!female && !child && !has(WEAR.backpack) && chance(0.15)) on(WEAR.crossbody);
    if (!child && chance(0.07) && !has(WEAR.phone)) on(WEAR.shoppingBag); // not in the hand that holds up a phone
    if (chance(elder ? 0.25 : 0.1)) on(WEAR.gloves);
    if (!has(WEAR.phone) && !has(WEAR.shoppingBag) && !has(WEAR.handbag) && chance(child ? 0.1 : 0.32)) on(WEAR.pockets);
    if (elder) on(WEAR.elder);
    if (!female && !child && chance(elder ? 0.35 : 0.15)) style.belly = pick([1, 1, 2, 3]);

    // Colors.
    let top: number;
    if (child) top = chance(0.6) ? pick(KIDS) : pick(DARK);
    else if (fabric === 1 && chance(0.12)) top = pick(DOWN_LIGHT);
    else if (fabric === 2) top = pick(LEATHER);
    else top = chance(female ? 0.55 : 0.74) ? pick(DARK) : pick(female ? WOMEN_COLOR : MEN_COLOR);
    const bottom = skirt ? pick(SKIRTS) : legs === 1 || legs === 2 ? pick(JEANS) : legs === 3 ? pick(LEGGINGS) : pick(TROUSERS);
    const hair = elder && chance(0.75) ? pick(GRAY) : female && chance(0.32) ? pick(DYED) : pick(HAIR);
    // Skin: fair olive to medium, a few darker.
    const skin = chance(0.05) ? mixHex(0x8e6a54, 0x6a4c3c, r()) : mixHex(0xdbbba2, 0xa27e66, r() ** 1.25);
    const accent = headscarf ? pick(HEADSCARVES) : has(WEAR.cap) ? pick(CAPS) : pick(ACCENTS);
    const shoe = shoes === 1 ? pick(SNEAKERS) : shoes === 3 ? pick(SUEDE) : pick(SHOES);
    const bag = has(WEAR.shoppingBag) && !has(WEAR.handbag) ? pick(SHOPPING) : pick(BAGS);
    this.colA.set([top, bottom, hair, accent], i * 4);
    this.colB.set([shoe, skin, bag, pick(LEGWEAR)], i * 4);
    const girth = child ? 1.02 : (female ? 0.93 : 0.95) + r() * 0.12 + (elder ? 0.04 : 0);
    this.body.set([wear, packStyle(style), girth, child ? 0.6 + r() * 0.4 : 0], i * 4);
    this.scale[i] = child ? 0.56 + r() * 0.24 : (female ? 0.9 + r() * 0.08 : 0.96 + r() * 0.09) * (elder ? 0.97 : 1);
    return wear;
  }
}

/** One level of detail: an instanced mesh plus the per-person data its shader reads. */
export class Crowd {
  readonly mesh: InstancedMesh;
  private readonly matrices: InstanceRing;
  private readonly rings: Record<'iColA' | 'iColB' | 'iAnim' | 'iBody', InstanceRing>;
  count = 0;

  constructor(geometry: BufferGeometry, material: MeshStandardMaterial, name: string, shadows: boolean, readonly capacity = TOTAL) {
    this.matrices = new InstanceRing(capacity, 16);
    this.rings = {
      iColA: new InstanceRing(capacity, 4),
      iColB: new InstanceRing(capacity, 4),
      iAnim: new InstanceRing(capacity, 4),
      iBody: new InstanceRing(capacity, 4),
    };
    for (const [key, ring] of Object.entries(this.rings)) geometry.setAttribute(key, ring.current);
    this.mesh = new InstancedMesh(geometry, material, capacity);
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
    this.mesh.visible = this.count > 0; // an empty crowd costs no draw calls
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
  /** The lane crossing (its id) they've set off across, or -1. */
  cross: number;
  /** Waiting at a kerb: their place in the queue there (-1 when not waiting), seconds left before they react to being let go (-1 until they stand). */
  rank: number;
  react: number;
  /** Seconds they've stood waiting there, and meters along their lane where they stop. */
  waited: number;
  hold: number;
  /** Their slot among the walkers the cars mind (zebraWalkers.ts), posted last frame, or -1. */
  slot: number;
  /** The last knock-down they saw (knockdowns.ts alarmId). */
  noticed: number;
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
  private readonly close: Crowd | null;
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
  private readonly stayKey = new Int32Array(STAYING);
  private staying = 0;
  private stayAge = Infinity;
  // Where new walkers start: lanes and their running weights.
  private readonly spawnLanes: number[] = [];
  private readonly spawnCum: number[] = [];
  private spawnAge = Infinity;
  private spawnNear = false;
  private readonly passDay: Float32Array;
  private readonly passNight: Float32Array;
  // Crossing the streets: where (null on phones, which lay out no crossings), the lights' clock,
  // who waits at each kerb (last frame and this one), and the cars' answers to last frame's walkers.
  private readonly plan: CrossingPlan | null;
  private readonly signals: { readonly time: number } | null;
  private queue: Uint8Array;
  private queueNext: Uint8Array;
  private readonly answer = new Uint8Array(64);
  /** People at and on the crossings, for the cars to give way to (traffic.ts). */
  readonly walkers = new ZebraWalkers();
  /** People the player's car or bike knocks down (knockdowns.ts). */
  readonly knock: Knockdowns;
  private readonly hitPos = { x: 0, z: 0 };
  /** Set by crossing() for the party being moved: the farthest it may get along its lane, and its pace. */
  private limit = Infinity;
  private pace = 1;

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
    const places = buildPlaces(data, terrain, (x, z) => terrain.heightAt(x, z) > 2 || onLand(x, z), sources);
    this.ways = places.walkways;
    // Crossings laid onto the stripes, and walks of their own across those no path reaches (adds lanes).
    const junctions = sources.crossroads;
    this.plan = junctions ? planCrossings(this.ways, junctions.layout, (x, z) => sources.collision?.buildingAt(x, z) ?? false) : null;
    this.signals = junctions ?? null;
    this.queue = new Uint8Array(this.plan?.count ?? 0);
    this.queueNext = new Uint8Array(this.plan?.count ?? 0);
    this.lanes = this.ways.lanes;
    this.spots = places.spots;
    this.spotGrid = new SpotGrid(this.spots);
    // How strongly walkers pick each lane at a junction: crossings count as the sidewalk they lead to.
    const { day, night } = this.ways;
    this.passDay = Float32Array.from(this.lanes, (l, i) => (day[i] > 0 ? day[i] : l.next.length ? day[l.next[0]] : 0) + 0.02);
    this.passNight = Float32Array.from(this.lanes, (l, i) => (night[i] > 0 ? night[i] : l.next.length ? night[l.next[0]] : 0) + 0.02);
    for (let j = 0; j < SLOTS; j++) this.parties.push({ lane: -1, s: 0, seg: 0, across: 0, speed: 1.3, current: 0, pause: 0, size: 1, squeeze: 1, cross: -1, rank: -1, react: -1, waited: 0, hold: 0, slot: -1, noticed: 0 });
    for (let i = 0; i < TOTAL; i++) this.clock[i] = Math.random() * 100;
    this.knock = new Knockdowns(new Looks(RAG_SLOTS), new Bodies(new Looks(BODY_SLOTS)), MOVERS, (x, z) => terrain.heightAt(x, z));
    const m = peopleMaterial();
    this.close = CLOSE > 0 ? new Crowd(personGeometry('close'), m, 'pedestrians-close', true, CLOSE_MAX) : null;
    this.near = new Crowd(personGeometry('mid'), m, 'pedestrians-near', true);
    this.far = new Crowd(farPersonGeometry(), m, 'pedestrians-far', false);
    this.group.add(this.near.mesh, this.far.mesh);
    if (this.close) this.group.add(this.close.mesh);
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
    // Anyone of theirs still down is let go (far out of sight by now).
    for (let k = 0; k < PARTY; k++) {
      if (this.knock.mover[j * PARTY + k] >= 0) this.knock.release(this.knock.mover[j * PARTY + k]);
      this.knock.dead[j * PARTY + k] = 0;
    }
    p.lane = lane;
    p.s = r() * l.length;
    p.seg = 0;
    p.pause = 0;
    p.cross = p.rank = p.slot = p.react = -1;
    p.waited = 0;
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
    // Furniture down the middle (Tarqovu's benches and lamps): walk either side of it.
    const clear = this.ways.median[lane] + width * p.squeeze;
    if (clear > 0 && room > clear && Math.abs(p.across) < clear) {
      const side = p.across === 0 ? (this.random() < 0.5 ? -1 : 1) : Math.sign(p.across);
      p.across = side * (clear + this.random() * (room - clear));
    }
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
    this.stayKey[k] = key;
  }

  update(dt: number, camera: Camera): void {
    const cx = camera.position.x;
    const cz = camera.position.z;
    const altitude = camera.position.y - this.terrain.heightAt(cx, cz);
    this.group.visible = altitude < HIDE_ABOVE;
    // The cars' answers to last frame's walkers at the crossings, before this frame's are posted.
    const walkers = this.walkers;
    this.answer.set(walkers.clear.subarray(0, walkers.count));
    walkers.count = 0;
    if (!this.group.visible) return;
    const knock = this.knock;
    knock.begin(dt);
    if (this.plan) {
      [this.queue, this.queueNext] = [this.queueNext, this.queue];
      this.queueNext.fill(0);
    }
    this.time += dt;
    this.night = nightness(this.hours);
    if (Math.hypot(cx - this.lastX, cz - this.lastZ) > JUMP) this.fresh = true;
    this.lastX = cx;
    this.lastZ = cz;

    // How many parties are out at this hour; anyone newly out starts anywhere near the camera.
    const active = Math.round(SLOTS * activity(this.hours));
    if (this.fresh) {
      knock.releaseAll();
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
      // Someone killed walks no more (whoever was with them goes on alone; with nobody left, another party takes their place elsewhere).
      if (knock.deaths && p.lane >= 0 && this.allDead(lead, p.size)) p.lane = -1;
      if ((p.lane < 0 || Math.hypot(this.px[lead] - cx, this.pz[lead] - cz) > LIVE) && !this.place(j)) continue;
      // Now and then a party stops for a few seconds (a shop window, a word), then walks on.
      if (p.pause > 0) p.pause -= dt;
      // One of them knocked down: the others wait. Someone knocked down nearby: they stop and look.
      const alarmed = knock.alarmAge < knock.alarmFor && Math.hypot(this.px[lead] - knock.alarmX, this.pz[lead] - knock.alarmZ) < knock.alarmReach;
      if (knock.active && (knock.mover[lead] >= 0 || knock.mover[lead + 1] >= 0 || knock.mover[lead + 2] >= 0)) p.pause = Math.max(p.pause, 0.4);
      else if (alarmed && p.noticed !== knock.alarmId) p.pause = Math.max(p.pause, knock.alarmFor * (0.5 + this.random() * 0.5));
      if (alarmed) p.noticed = knock.alarmId;
      // At a crossing: wait at the kerb, or cross (a little quicker).
      this.limit = Infinity;
      this.pace = 1;
      if (this.plan) {
        const list = this.plan.on[p.lane];
        if (list) this.crossing(p, list, dt);
        else p.slot = p.rank = -1;
      }
      p.current += ((p.pause > 0 ? 0 : p.speed * this.pace) - p.current) * ease;
      // Coming to a stop at the kerb: slowing down smoothly to stand just behind it.
      if (this.limit < Infinity) p.current = Math.min(p.current, Math.sqrt(2 * STOP_DECEL * Math.max(this.limit - p.s, 0)));
      let lane = this.lanes[p.lane];
      const from = p.s;
      p.s = Math.min(p.s + p.current * dt, this.limit);
      // Some passing a crossing that has a walk of its own turn onto it.
      const taps = this.plan?.taps[p.lane];
      if (taps) {
        for (const t of taps) {
          if (t.s <= from || t.s > p.s) continue;
          if (this.random() < TAP_CHANCE) {
            const was = p.lane;
            p.s -= t.s;
            p.lane = t.lane;
            lane = this.lanes[p.lane];
            this.fitParty(p, p.lane, was);
            p.seg = 0;
            p.cross = p.rank = p.react = -1;
            p.waited = 0;
        p.waited = 0;
          }
          break;
        }
      }
      while (p.s > lane.length) {
        p.s -= lane.length;
        const was = p.lane;
        // A crossing walk of its own leads on along the pavement it reaches, either way.
        const exits = this.plan?.exits[was];
        if (exits) {
          const e = exits[Math.floor(this.random() * exits.length)];
          p.lane = e.lane;
          p.s += e.s;
        } else p.lane = this.nextLane(lane);
        if (p.lane < 0) p.lane = was;
        lane = this.lanes[p.lane];
        this.fitParty(p, p.lane, was);
        p.seg = 0;
        p.cross = p.rank = p.react = -1;
        p.waited = 0;
        if (this.random() < 0.05 && !this.plan?.on[p.lane]) p.pause = 2 + this.random() * 5;
      }
      p.seg = sampleLane(lane, p.s, 0, p.seg, this.sample);
      const { x, z, dx, dz } = this.sample;
      for (let k = 0; k < p.size; k++) {
        const i = lead + k;
        const o = p.across + this.row[i] * p.squeeze;
        if (knock.dead[i]) {
          this.px[i] = x - dz * o;
          this.pz[i] = z + dx * o;
          continue;
        }
        // Knocked down: drawn by the knock-downs until they've walked back to their place here.
        const down = knock.mover[i];
        if (down >= 0) {
          if (!knock.back(down)) {
            knock.follow(down, x - dz * o, z + dx * o);
            continue;
          }
          const was = knock.spot(down);
          this.px[i] = was.x;
          this.pz[i] = was.z;
          this.heading[i] = was.heading;
          knock.release(down);
        }
        const ox = this.px[i];
        const oz = this.pz[i];
        this.hitPos.x = x - dz * o;
        this.hitPos.z = z + dx * o;
        // Round anyone lying in the way.
        if (knock.bodies.count) knock.bodies.avoid(this.hitPos);
        this.px[i] += (this.hitPos.x - ox) * smooth;
        this.pz[i] += (this.hitPos.z - oz) * smooth;
        const mx = this.px[i] - ox;
        const mz = this.pz[i] - oz;
        const moved = Math.hypot(mx, mz);
        if (moved > 1e-4) {
          let d = Math.atan2(-mx, -mz) - this.heading[i];
          d = Math.atan2(Math.sin(d), Math.cos(d));
          this.heading[i] += d * turn;
        }
        // Stopped to look at someone knocked down.
        if (alarmed && p.current < 0.4) {
          let d = Math.atan2(-(knock.alarmX - this.px[i]), -(knock.alarmZ - this.pz[i])) - this.heading[i];
          d = Math.atan2(Math.sin(d), Math.cos(d));
          this.heading[i] += d * turn * 0.6;
        }
        const scale = looks.scale[i];
        // Slower walkers take shorter steps; children take more of them.
        const stride = STRIDE * scale * (0.75 + 0.25 * Math.min(p.current / 1.3, 1.3));
        this.phase[i] = (this.phase[i] + (moved / stride) * Math.PI * 2) % (Math.PI * 2);
        this.clock[i] += dt;

        const y = this.terrain.heightAt(this.px[i], this.pz[i]);
        // In the way of the player's car or bike: moved aside, or knocked down.
        if (knock.near(this.px[i], this.pz[i])) {
          this.hitPos.x = this.px[i];
          this.hitPos.z = this.pz[i];
          const hit = knock.test(0, i, looks, i, this.hitPos, this.heading[i], y);
          if (hit === 2) continue;
          if (hit === 1) {
            this.px[i] = this.hitPos.x;
            this.pz[i] = this.hitPos.z;
          }
        }
        this.sphere.center.set(this.px[i], y + 0.9, this.pz[i]);
        this.sphere.radius = 1.1;
        if (!this.frustum.intersectsSphere(this.sphere)) continue;
        const crowd = this.crowdAt(Math.hypot(this.px[i] - cx, this.pz[i] - cz));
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
      if (knock.deaths && knock.deadSeats.has(this.stayKey[k])) continue;
      // Knocked down from where they stood, until they're back; or knocked down now.
      if (knock.active) {
        const down = knock.stayer(this.stayKey[k]);
        if (down >= 0) {
          knock.follow(down, x, z);
          if (!knock.back(down)) continue;
          knock.release(down);
        }
      }
      if (this.stayPose[k * 2] !== POSE.sit && knock.near(x, z)) {
        this.hitPos.x = x;
        this.hitPos.z = z;
        const m = this.stayMatrix;
        if (knock.test(1, this.stayKey[k], looks, i, this.hitPos, Math.atan2(m[k * 16 + 8], m[k * 16 + 10]), y, false) === 2) continue;
      }
      this.sphere.center.set(x, y + 0.6, z);
      this.sphere.radius = 1.1;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      const crowd = this.crowdAt(Math.hypot(x - cx, z - cz));
      crowd.add(this.stayMatrix, k * 16, looks, i, 0, this.stayPose[k * 2], this.stayPose[k * 2 + 1], this.clock[i]);
    }
    knock.draw(this.crowdOf, this.frustum, this.sphere, cx, cz);
    knock.bodies.draw(this.crowdOf, this.frustum, this.sphere, cx, cz);
    this.close?.finish();
    this.near.finish();
    this.far.finish();
  }

  private allDead(lead: number, size: number): boolean {
    for (let k = 0; k < size; k++) if (!this.knock.dead[lead + k]) return false;
    return true;
  }

  private readonly crowdOf = (d: number) => this.crowdAt(d);

  /**
   * A party nearing a crossing on its lane: at the lights, it waits at the kerb while the
   * standing figure shows and crosses on the walking one; at a zebra it waits until no car
   * that won't stop is coming (the cars give way to anyone about to step out if they can
   * stop in time); at an unmarked crossing it waits for a gap. Several waiting gather at the
   * kerb. Out on the road it crosses briskly, and hurries if the lights change.
   * Sets `limit` (where it must stop) and `pace`.
   */
  private crossing(p: Party, list: readonly LaneCrossing[], dt: number): void {
    const plan = this.plan!;
    const slot = p.slot;
    p.slot = -1;
    for (const e of list) {
      if (e.end <= p.s) continue;
      const x = plan.xings[e.xing];
      const light = x.kind === SIGNAL ? walkState(this.signals!.time, x.offset, x.phase) : 0;
      if (p.cross === e.id) {
        this.pace = light ? HURRY : BRISK;
        // On the road (or stepping onto it): the cars give way.
        if (p.s > e.at - 1) {
          const t = p.s - e.at;
          p.slot = this.walkers.post(e.kx + e.ux * t, e.kz + e.uz * t, e.ux, e.uz, CROSSING, x.back);
        }
        return;
      }
      const dist = e.at - p.s;
      if (dist > LOOK_AHEAD) return;
      let go: boolean;
      if (x.kind === SIGNAL) go = light === 0;
      else {
        go = slot >= 0 && this.answer[slot] === 1;
        const mode = x.kind !== ZEBRA ? AT_GAP : p.waited > BOLD_AFTER ? AT_ZEBRA_BOLD : AT_ZEBRA;
        if (dist < POST_AHEAD) p.slot = this.walkers.post(e.kx, e.kz, e.ux, e.uz, mode, x.back);
      }
      // Those who stood waiting set off a moment after one another.
      if (go && p.react > 0) {
        p.react -= dt;
        go = false;
      }
      if (go) {
        if (dist < 0.8) {
          p.cross = e.id;
          p.rank = p.react = -1;
          p.waited = 0;
        }
        return;
      }
      if (p.rank < 0) {
        // Behind those already waiting there, if there's room to stop. Too close for that, at the kerb
        // itself; too close even for that (or the walking figure only just started flashing), on across.
        const need = (p.current * p.current) / (2 * STOP_DECEL);
        const room = e.at - KERB_GAP - p.s - need;
        if (p.s + need > e.at - 0.1 || (room < 0 && light === 1)) {
          p.cross = e.id;
          return;
        }
        p.rank = room > 0 ? Math.min(this.queue[e.id], Math.floor(room / QUEUE_STEP)) : 0;
        p.hold = Math.max(e.at - KERB_GAP - p.rank * QUEUE_STEP, p.s + need);
      }
      // Once standing, each takes their own moment to react when let go.
      if (p.current < 0.25) {
        if (p.react < 0) p.react = 0.25 + this.random() * 1.3;
        p.waited += dt;
      }
      this.queueNext[e.id] = Math.min(this.queueNext[e.id] + 1, 255);
      this.limit = Math.max(p.hold, p.s);
      return;
    }
  }

  /** The level of detail for someone this far from the camera. */
  private crowdAt(d: number): Crowd {
    return d < CLOSE && this.close && this.close.count < CLOSE_MAX ? this.close : d < NEAR ? this.near : this.far;
  }
}
