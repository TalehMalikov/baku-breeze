import { Frustum, Group, Matrix4, Quaternion, Sphere, Vector3, type Camera, type Object3D } from 'three';
import { QUALITY } from '../../render/quality';
import { farPersonGeometry, personGeometry, POSE, WEAR } from '../peopleBody';
import { activity, nightness, rng } from '../peoplePlaces';
import { peopleMaterial } from '../peopleShading';
import { Crowd, Looks } from '../pedestrians';
import { DRAPE_LIFT } from '../surfaces';
import type { Terrain } from '../terrain';
import { SHIP, shipLocal } from './mirvari';
import { PIER } from './route';

/*
 * The boat's passengers. Each trip's are worked out from the boat's clock alone
 * (so fast-forwarding or jumping the clock never leaves anyone stranded): the
 * next trip's passengers walk up to the kiosk and queue between the posts, file
 * down the pier, across the pontoon and up the gangway while she boards, and
 * take seats and places at the rails on the open decks; the trip's passengers
 * ride with her, and when she's back alongside they walk off and away along
 * the quay, east or west. Fewer late at night, fewer on phones.
 */

const MAX = QUALITY.low ? 14 : 34; // passengers on a busy trip
const NEAR = QUALITY.low ? 32 : 45; // closer than this, the full body
const FAR = 420; // farther than this nobody is drawn
const PACE = 1.25; // m/s on foot
const SLOT = 0.62; // m between people in the queue
const STRIDE = 1.45;

type P2 = [number, number];
/** The queue: from its head at the lane's end by the pier's root, back past the kiosk. */
const QUEUE: P2[] = [
  [1694.6, -747.8],
  [1690.4, -746.4],
  [1689.2, -747.6],
  [1686.5, -748.6],
  [1683.5, -749.6],
  [1680.5, -750.6],
  [1677.5, -751.6],
  [1674.5, -752.6],
];
/** Where those coming for the boat walk in from: along the quay from the west. */
const SPAWN: P2 = [1650, -733.5];
/** From the queue's head onto the pier and along it to the pontoon (the gangway is added live). */
const PIER_WALK: P2[] = [[1694.6, -747.8], [1697.2, -747.9], [PIER[1][0] - 0.3, PIER[1][1] + 0.5]];
/** Where the passengers come from and go: west along the quay, past the kiosk's seaward side, or east toward the Crescent. */
const WEST: P2[] = [[1697.2, -747.9], [1694.4, -744.6], [1688.3, -742.2], [1676, -739.2], [1650, -733.5]];
const EAST: P2[] = [[1697.2, -747.9], [1702.5, -750.4], [1716, -755], [1738, -762.5]];

/** A walk: a polyline sampled densely with heights, and its length; the last point can be moved live. */
class Walk {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly s: Float32Array;
  length = 0;
  constructor(points: [number, number, number][]) {
    const n = points.length;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.s = new Float32Array(n);
    points.forEach(([x, y, z], i) => this.set(i, x, y, z));
  }
  /** Moves point i (the gate rides on the swell) and keeps the lengths after it. */
  set(i: number, x: number, y: number, z: number): void {
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    for (let k = Math.max(i, 1); k < this.x.length; k++) this.s[k] = this.s[k - 1] + Math.hypot(this.x[k] - this.x[k - 1], this.z[k] - this.z[k - 1]);
    this.length = this.s[this.x.length - 1];
  }
  /** Position `s` meters along (clamped), heading of travel, and a sideways offset to the right. */
  at(s: number, side: number, out: { x: number; y: number; z: number; heading: number }): void {
    const S = this.s;
    const n = S.length;
    s = Math.min(Math.max(s, 0), this.length);
    let i = 1;
    while (i < n - 1 && S[i] < s) i++;
    const k = S[i] > S[i - 1] ? (s - S[i - 1]) / (S[i] - S[i - 1]) : 0;
    const dx = this.x[i] - this.x[i - 1];
    const dz = this.z[i] - this.z[i - 1];
    const l = Math.hypot(dx, dz) || 1;
    out.x = this.x[i - 1] + dx * k - (dz / l) * side;
    out.z = this.z[i - 1] + dz * k + (dx / l) * side;
    out.y = this.y[i - 1] + (this.y[i] - this.y[i - 1]) * k;
    out.heading = Math.atan2(-dx, -dz);
  }
}

/** A place aboard (ship-local): position, facing, pose, seat height. */
interface Place {
  x: number;
  y: number;
  z: number;
  heading: number;
  pose: number;
  seat: number;
}

/** Seats on the open decks and places at their rails, in the order they fill. */
function placesAboard(): Place[] {
  const { Z, deck2Half, deck3Half } = shipLocal;
  const seats: Place[] = [];
  const rails: Place[] = [];
  // Deck 2 aft: rows of chairs either side of the aisle (as built in mirvari.ts), facing forward.
  for (let d = 2.0; d <= 12.6; d += 1.25) {
    const n = Math.floor((deck2Half(d) - 0.6 - 0.7) / 0.52);
    for (let i = 0; i < n; i++) for (const s of [1, -1]) seats.push({ x: s * (0.96 + i * 0.52), y: SHIP.deck2, z: Z(d) - 0.04, heading: 0, pose: POSE.sit, seat: 0.47 });
  }
  // The sun deck's rows.
  for (let d = 20.4; d <= 27.3; d += 1.15) {
    const n = Math.floor((deck3Half(d) - 0.55 - 0.7) / 0.52);
    for (let i = 0; i < n; i++) for (const s of [1, -1]) seats.push({ x: s * (0.96 + i * 0.52), y: SHIP.deck3, z: Z(d) - 0.04, heading: 0, pose: POSE.sit, seat: 0.47 });
  }
  // At the rails: along deck 2's sides and across its stern, and along the sun deck's sides, facing out.
  for (let d = 1.6; d <= 13; d += 1.6) for (const s of [1, -1]) rails.push({ x: s * (deck2Half(d) - 0.5), y: SHIP.deck2, z: Z(d), heading: s > 0 ? -Math.PI / 2 : Math.PI / 2, pose: POSE.rail, seat: 0 });
  for (const x of [-3.2, -1.9, -0.6, 0.7, 2.0, 3.3]) rails.push({ x, y: SHIP.deck2, z: Z(0.95), heading: Math.PI, pose: POSE.rail, seat: 0 });
  for (let d = 20.2; d <= 27.4; d += 1.8) for (const s of [1, -1]) rails.push({ x: s * (deck3Half(d) - 0.45), y: SHIP.deck3, z: Z(d), heading: s > 0 ? -Math.PI / 2 : Math.PI / 2, pose: POSE.rail, seat: 0 });
  // Fill seats and rails in an interleaved, well-spread order.
  const r = rng(90210);
  const shuffle = <T>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  shuffle(seats);
  shuffle(rails);
  const out: Place[] = [];
  while (seats.length || rails.length) {
    if (rails.length && (out.length % 3 === 1 || !seats.length)) out.push(rails.pop()!);
    else out.push(seats.pop()!);
  }
  return out;
}

export class BoatPeople {
  readonly group = new Group();
  private readonly near: Crowd;
  private readonly far: Crowd;
  private readonly looks = new Looks(MAX * 2);
  private readonly places = placesAboard();
  private readonly queue: Walk;
  private readonly board: Walk;
  private readonly west: Walk;
  private readonly east: Walk;
  /** Trips by number (the one that left last, the next): their size, and which half of the looks they wear. */
  private trip = -1;
  private readonly size = [0, 0];
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly projScreen = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly local = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly pos = new Vector3();
  private readonly scale = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly spot = { x: 0, y: 0, z: 0, heading: 0 };
  private hours = 13;
  private time = 0;
  private readonly terrain: Terrain;

  constructor(terrain: Terrain, hinge: [number, number, number], pontoonY: number) {
    this.terrain = terrain;
    const ground = (pts: P2[], lift: number): [number, number, number][] => pts.map(([x, z]) => [x, terrain.heightAt(x, z) + lift, z]);
    // Densify so heights follow the ground.
    const dense = (pts: P2[]): P2[] => {
      const out: P2[] = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1];
        const [bx, bz] = pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3));
        for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
      }
      return out;
    };
    this.queue = new Walk(ground(dense(QUEUE), 0));
    const pier = ground(dense(PIER_WALK), DRAPE_LIFT);
    // Off the pier onto the pontoon, to the gangway's foot, and up it to the gate (moved live).
    const [hx, hy, hz] = hinge;
    pier.push([hx + 1.6, pontoonY, hz], [hx, pontoonY, hz], [hx - 2.4, hy + 0.6, hz]);
    this.board = new Walk(pier);
    this.west = new Walk(ground(dense(WEST), 0));
    this.east = new Walk(ground(dense(EAST), 0));

    const m = peopleMaterial();
    this.near = new Crowd(personGeometry('mid'), m, 'boat-people-near', !QUALITY.low, MAX * 2);
    this.far = new Crowd(farPersonGeometry(), m, 'boat-people-far', false, MAX * 2);
    this.group.add(this.near.mesh, this.far.mesh);
    this.group.name = 'boat-people';
  }

  setTime(hours: number): void {
    this.hours = hours;
  }

  /** How many take a trip at this hour. */
  private tripSize(trip: number): number {
    const r = rng(trip * 7919 + 17);
    const busy = activity(this.hours) * (1 - 0.35 * nightness(this.hours));
    return Math.max(2, Math.round(MAX * busy * (0.75 + 0.25 * r())));
  }

  /** Dresses trip `trip` into its half of the looks. */
  private dressTrip(trip: number): void {
    const half = trip & 1;
    const n = (this.size[half] = this.tripSize(trip));
    const r = rng(trip * 104729 + 3);
    for (let k = 0; k < n; k++) {
      const child = r() < 0.12;
      const female = r() < 0.52;
      const phone = r() < 0.3;
      this.looks.dress(half * MAX + k, r, { female, child, elder: !child && r() < 0.1 }, phone ? 1 << WEAR.phone : 0);
    }
  }

  /**
   * Draws everyone for the boat's clock `t` (seconds since she last sailed) and
   * cycle number `cycle`, with the boat at `ship` and its timetable.
   */
  update(
    dt: number,
    camera: Camera,
    ship: Object3D,
    gate: Vector3,
    t: number,
    cycle: number,
    times: { docked: number; disembark: number; board: number; gangwayUp: number; cycle: number },
    open: boolean,
  ): void {
    this.time += dt;
    const cam = camera.position;
    this.group.visible = open && cam.distanceTo(ship.position) < FAR + 60;
    if (!this.group.visible) {
      this.near.finish();
      this.far.finish();
      return;
    }
    // The trip that left last is number `cycle`; the next is cycle + 1. Dress them when they change.
    if (cycle !== this.trip) {
      if (this.trip >= 0 && cycle === this.trip + 1) this.dressTrip(cycle + 1);
      else {
        this.dressTrip(cycle);
        this.dressTrip(cycle + 1);
      }
      this.trip = cycle;
    }
    this.board.set(this.board.x.length - 1, gate.x, gate.y, gate.z);
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    ship.updateMatrixWorld();

    const last = cycle & 1;
    const next = (cycle + 1) & 1;
    const nLast = this.size[last];
    const nNext = this.size[next];
    const walkOn = this.board.length / PACE;
    // Boarding: one every `gap` seconds, the last at the gate a little before the gangway goes up.
    const gap = Math.max(1.2, (times.gangwayUp - times.board - walkOn - 6) / Math.max(nNext, 1));
    const offGap = Math.max(0.8, (times.board - times.disembark - 2) / Math.max(nLast, 1));

    // The last trip's passengers: aboard, then off and away.
    for (let k = 0; k < nLast; k++) {
      const i = last * MAX + k;
      const off = times.disembark + k * offGap;
      if (t < off) this.aboard(i, k, ship, cam);
      else {
        const s = (t - off) * PACE;
        const away = k & 1 ? this.west : this.east;
        if (s < this.board.length) this.walking(i, this.board, this.board.length - s, -0.45, true, s, cam);
        else if (s < this.board.length + away.length) this.walking(i, away, s - this.board.length, 0.3, false, s, cam);
      }
    }
    // The next trip's: walk up, queue, file aboard.
    const queueOpens = times.docked - 230;
    for (let k = 0; k < nNext; k++) {
      const i = next * MAX + k;
      const start = times.board + k * gap;
      if (t >= start) {
        const s = (t - start) * PACE;
        if (s < this.board.length) this.walking(i, this.board, s, 0.0, false, s, cam);
        else this.aboard(i, k, ship, cam);
        continue;
      }
      // Arrived at the queue (spread out before boarding), having walked in from east or west.
      const arrive = queueOpens + (start - 30 - queueOpens) * ((k + 0.5) / nNext);
      const slotAt = (time: number) => Math.min((k - Math.min(Math.max((time - times.board) / gap, 0), k)) * SLOT, this.queue.length);
      if (t >= arrive) {
        // Waiting, facing the head of the queue; shuffling up as those ahead go aboard.
        const q = slotAt(t);
        const moving = t > times.board;
        const phone = (this.looks.body[i * 4] & (1 << WEAR.phone)) !== 0;
        this.walking(i, this.queue, q, 0, true, q, cam, moving ? POSE.walk : phone ? POSE.phone : POSE.stand, moving ? 0.18 : 0);
        continue;
      }
      // On the way in: along the quay from the west to the queue's tail.
      this.queue.at(slotAt(arrive), 0, this.spot);
      const tx = this.spot.x;
      const tz = this.spot.z;
      const sx = SPAWN[0] + ((k * 37) % 5) - 2;
      const sz = SPAWN[1] + ((k * 13) % 3) - 1;
      const len = Math.hypot(tx - sx, tz - sz);
      const s = len - (arrive - t) * PACE;
      if (s > 0) {
        const f = s / len;
        const x = sx + (tx - sx) * f;
        const z = sz + (tz - sz) * f;
        this.place(i, x, this.terrain.heightAt(x, z), z, Math.atan2(sx - tx, sz - tz));
        this.drawWalker(i, s, cam);
      }
    }
    this.near.finish();
    this.far.finish();
  }

  /** Person i at their place aboard (k-th of their trip). */
  private aboard(i: number, k: number, ship: Object3D, cam: Vector3): void {
    const p = this.places[k % this.places.length];
    const scale = this.looks.scale[i];
    this.quat.setFromAxisAngle(this.up, p.heading);
    this.pos.set(p.x, p.y + p.seat, p.z);
    this.scale.setScalar(scale);
    this.local.compose(this.pos, this.quat, this.scale);
    this.matrix.multiplyMatrices(ship.matrixWorld, this.local);
    // Those with a phone out take pictures from the rail.
    const pose = p.pose === POSE.rail && (this.looks.body[i * 4] & (1 << WEAR.phone)) !== 0 ? POSE.photo : p.pose;
    this.draw(i, pose, p.pose === POSE.sit ? p.seat / scale : 0, 0, cam);
  }

  /** Person i on a walk, `s` meters along it (backwards if `reverse`), `side` meters to the right. */
  private walking(i: number, walk: Walk, s: number, side: number, reverse: boolean, travelled: number, cam: Vector3, pose: number = POSE.walk, amp = 0.4): void {
    const p = this.spot;
    walk.at(s, side, p);
    this.place(i, p.x, p.y, p.z, reverse ? p.heading + Math.PI : p.heading);
    if (pose === POSE.walk) this.drawWalker(i, travelled, cam, amp);
    else this.draw(i, pose, 0, 0, cam);
  }

  /** Sets the matrix for person i standing at (x, y, z) facing `heading`. */
  private place(i: number, x: number, y: number, z: number, heading: number): void {
    this.quat.setFromAxisAngle(this.up, heading);
    this.pos.set(x, y, z);
    this.scale.setScalar(this.looks.scale[i]);
    this.matrix.compose(this.pos, this.quat, this.scale);
  }

  /** Draws person i walking, `travelled` meters into their walk. */
  private drawWalker(i: number, travelled: number, cam: Vector3, amp = 0.4): void {
    const scale = this.looks.scale[i];
    const phase = ((travelled / (STRIDE * scale)) * Math.PI * 2) % (Math.PI * 2);
    this.draw(i, POSE.walk, Math.min(amp / Math.sqrt(scale), 0.52), phase, cam);
  }

  private draw(i: number, pose: number, amp: number, phase: number, cam: Vector3): void {
    const e = this.matrix.elements;
    this.sphere.center.set(e[12], e[13] + 0.9, e[14]);
    this.sphere.radius = 1.1;
    if (!this.frustum.intersectsSphere(this.sphere)) return;
    const d = Math.hypot(e[12] - cam.x, e[13] - cam.y, e[14] - cam.z);
    if (d > FAR) return;
    (d < NEAR ? this.near : this.far).add(e, 0, this.looks, i, phase, pose, amp, this.time + i * 3.7);
  }
}
