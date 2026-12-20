import { Group, Mesh, Vector3, type Camera } from 'three';
import type { Player } from '../../player/player';
import { cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { BoatTicket } from '../../ui/boatTicket';
import { SURFACE_Y } from '../surfaces';
import type { Terrain } from '../terrain';
import { createMirvariGeometry, halfBreadth, SHIP, shipLocal } from './mirvari';
import { BoatPeople } from './people';
import { createLanding, type Landing } from './pier';
import { BoatRide } from './ride';
import { BERTH, CYCLE, HOURS, loopPath, PIVOT, reversePath, Run } from './route';
import { createShipMaterial, shipUniforms } from './shipMaterial';
import { Wake } from './wake';

export type TourPhase = 'reverse' | 'pivot' | 'sail' | 'docked';

const NEAR = QUALITY.low ? 60 : 380; // m: closer than this the boat is drawn with its rails, seats and fittings
const STOWED = -1.32; // the gangway's angle when raised (radians; 0 is level, toward the boat)
const GANGWAY = 2.75; // its length as built (m)

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};
/** Angle b moved to within PI of a, so blends take the short way round. */
const near = (a: number, b: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a));

/**
 * The Mirvari's sightseeing trips from the pier in front of the Sea Terminal:
 * the boat, her landing, and the timetable that moves her. She departs every
 * CYCLE seconds of her own clock (which a waiting rider can fast-forward), from
 * 10:00 to 23:00 Baku time, and lies at the pier with her lights low outside
 * those hours.
 */
export class BoatTour {
  readonly group = new Group();
  /** The boat: placed every frame (heave, pitch and roll on top of her course). */
  readonly ship = new Group();
  private readonly near: Mesh;
  private readonly far: Mesh;
  readonly landing: Landing;
  readonly wake: Wake;
  readonly people: BoatPeople;
  /** The player's ticket and trip, and its prompt on screen (once connected to the player). */
  ride: BoatRide | null = null;
  private ticket: BoatTicket | null = null;
  private readonly terrain: Terrain;
  private readonly reverse = new Run(reversePath(), 2.3, 0.09, 0.12);
  private readonly loop: Run;
  /** When each part of the cycle starts, in seconds after departure. */
  readonly times: { pivot: number; sail: number; docked: number; disembark: number; board: number; gangwayUp: number; cycle: number };
  /** Seconds into the cycle (0 = departure). */
  clock: number;
  /** Trips she has set off on since the city opened (counts up as the clock wraps). */
  trips = 0;
  /** Fast-forward factor, while a rider waits for the boat. */
  speedup = 1;
  phase: TourPhase = 'docked';
  open = true;
  /** Her course: position, heading (yaw, 0 = north), speed through the water (m/s, negative astern). */
  x = BERTH.x;
  z = BERTH.z;
  yaw = BERTH.yaw;
  speed = 0;
  private hours = 13;
  private time = 0;
  private roll = 0;
  private lastYaw = BERTH.yaw;
  private lastS = 0;
  private gangwayAngle = STOWED;
  private readonly sample = { x: 0, z: 0, dx: 0, dz: 1 };
  private readonly gate = new Vector3();
  private readonly gateLocal = new Vector3(halfBreadth(SHIP.gate, 2.6) + 0.05, SHIP.main + 0.03, shipLocal.Z(SHIP.gate));

  constructor(terrain: Terrain) {
    this.terrain = terrain;
    this.group.name = 'boat-tour';
    this.ship.name = 'mirvari';
    const material = createShipMaterial('mirvari');
    this.near = new Mesh(createMirvariGeometry(true), material);
    this.far = new Mesh(createMirvariGeometry(false), material);
    for (const m of [this.near, this.far]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    // Phones: the detailed boat casts no shadow of its own (the plain one still does, from afar).
    if (QUALITY.low) this.near.castShadow = false;
    this.near.name = 'mirvari-near';
    this.far.name = 'mirvari-far';
    this.ship.add(this.near, this.far);
    this.far.visible = false;
    // The landing's lights stay on whatever the boat does.
    this.landing = createLanding(terrain, createShipMaterial('mirvari', { value: 1 }));
    this.group.add(this.ship, this.landing.group);
    this.wake = new Wake(QUALITY.low);
    this.group.add(this.wake.mesh);
    if (this.wake.glow) this.group.add(this.wake.glow);
    this.people = new BoatPeople(terrain, this.landing.hinge, this.landing.deckY);
    this.group.add(this.people.group);

    const loop = loopPath();
    // In the basin she creeps; the last 170 m.
    this.loop = new Run(loop, 7.5, 0.12, 0.11, { from: loop.length - 170, speed: 1.6 });
    const pivot = this.reverse.duration;
    const sail = pivot + PIVOT;
    const docked = sail + this.loop.duration;
    const cycle = Math.max(CYCLE, Math.ceil(docked + 85));
    this.times = { pivot, sail, docked, disembark: docked + 6, board: docked + 40, gangwayUp: cycle - 7, cycle };
    if (import.meta.env.DEV) console.info(`Mirvari: ${Math.round(loop.length)} m trip, docks ${Math.round(docked)} s after departure, every ${cycle} s`);
    // Open the city with her alongside and boarding, a minute or so before she sails.
    this.clock = this.times.board + 62;
    this.place(0);
  }

  /** Baku local hours: she runs from 10:00 to 23:00. */
  setTime(hours: number): void {
    this.hours = hours;
    this.people.setTime(hours);
  }

  /** Lets the player buy a ticket at the kiosk and ride (B, or the button on screen). */
  connect(player: Player): void {
    this.ride = new BoatRide(this, player, this.terrain);
    this.ticket = new BoatTicket(this, this.ride);
  }

  /** Seconds (of her clock) until she's back alongside. */
  get untilDocked(): number {
    return Math.max(this.times.docked - this.clock, 0);
  }

  /** Seconds until she next sails. */
  get untilDeparture(): number {
    return this.times.cycle - this.clock;
  }

  /** Seconds until boarding starts for the next trip (0 while boarding). */
  get untilBoarding(): number {
    if (this.clock < this.times.board) return this.times.board - this.clock;
    if (this.clock < this.times.gangwayUp) return 0;
    return this.times.cycle - this.clock + this.times.board;
  }

  /** True while passengers can walk aboard. */
  get boarding(): boolean {
    return this.open && this.clock >= this.times.board && this.clock < this.times.gangwayUp;
  }

  /** True while passengers walk off. */
  get disembarking(): boolean {
    return this.clock >= this.times.disembark && this.clock < this.times.board;
  }

  update(dt: number, camera: Camera): void {
    this.time += dt;
    this.open = this.hours >= HOURS.open && this.hours < HOURS.close;
    // Out of hours she finishes her trip and then stays alongside, gangway up.
    if (this.open || this.clock < this.times.docked) {
      this.clock += dt * this.speedup;
      if (this.clock >= this.times.cycle) {
        this.clock -= this.times.cycle;
        this.trips++;
      }
    }
    shipUniforms.shipLit.value = this.open || this.clock < this.times.docked ? 1 : 0.3;
    this.place(dt);

    const d = camera.position.distanceTo(this.ship.position);
    this.near.visible = d < NEAR;
    this.far.visible = !this.near.visible;

    // The gangway: down onto her gate while she's alongside, raised before she leaves.
    const down = this.phase === 'docked' && this.open && this.clock > this.times.docked + 2 && this.clock < this.times.gangwayUp;
    let target = STOWED;
    const gangway = this.landing.gangway;
    this.ship.updateMatrixWorld();
    this.gate.copy(this.gateLocal).applyMatrix4(this.ship.matrixWorld);
    if (down) {
      const h = this.landing.hinge;
      const gx = this.gate.x - h[0];
      const gz = this.gate.z - h[2];
      const flat = Math.hypot(gx, gz);
      target = -Math.atan2(this.gate.y - h[1], flat);
      // Its lip rests just inside the gate's sill.
      gangway.rotation.y = Math.atan2(gz, -gx);
      gangway.scale.x = (Math.hypot(flat, this.gate.y - h[1]) + 0.12) / GANGWAY;
    }
    const step = 0.9 * dt * Math.max(this.speedup, 1);
    this.gangwayAngle += Math.max(-step, Math.min(step, target - this.gangwayAngle));
    gangway.rotation.z = this.gangwayAngle;

    // The price board and the kiosk's sign light up after dark.
    const night = Math.min(cityLightUniforms.cityLights.value / 0.7, 1);
    this.landing.signs.emissiveIntensity = night * 0.9;

    this.wake.update(dt, this.x, this.z, this.yaw, this.speed, night * shipUniforms.shipLit.value, camera.position.x, camera.position.z);
    this.people.update(dt, camera, this.ship, this.gate, this.clock, this.trips, this.times, this.open);
    this.ride?.update();
    this.ticket?.update(dt, camera.position);
  }

  /** Puts the boat where the timetable says, riding the swell. */
  private place(dt: number): void {
    const t = this.clock;
    const T = this.times;
    const p = this.sample;
    let x: number;
    let z: number;
    let yaw: number;
    let s = 0;
    if (t < T.pivot) {
      this.phase = 'reverse';
      s = this.reverse.at(t);
      this.reverse.path.sample(s, p);
      x = p.x;
      z = p.z;
      // Stern first: she faces against her way.
      yaw = near(BERTH.yaw, Math.atan2(p.dx, p.dz));
      yaw = BERTH.yaw + (yaw - BERTH.yaw) * smooth(0, 14, s);
      this.speed = -this.stepSpeed(s, dt, 'reverse');
    } else if (t < T.sail) {
      this.phase = 'pivot';
      this.reverse.path.sample(this.reverse.path.length, p);
      const y0 = near(BERTH.yaw, Math.atan2(p.dx, p.dz));
      const ex = p.x;
      const ez = p.z;
      this.loop.path.sample(0, p);
      const y1 = near(y0, Math.atan2(-p.dx, -p.dz));
      const k = smooth(0, 1, (t - T.pivot) / PIVOT);
      yaw = y0 + (y1 - y0) * k;
      // A little drift as she swings, carried on into the trip.
      x = ex + p.dx * 0.6 * k * k;
      z = ez + p.dz * 0.6 * k * k;
      this.speed = 0.3 * k;
      this.lastS = 0;
    } else if (t < T.docked) {
      this.phase = 'sail';
      s = this.loop.at(t - T.sail) + 0.6;
      this.loop.path.sample(Math.min(s, this.loop.path.length), p);
      x = p.x;
      z = p.z;
      yaw = near(this.yaw, Math.atan2(-p.dx, -p.dz));
      // Squared up to the pontoon over the last meters.
      const L = this.loop.path.length;
      yaw = yaw + (near(yaw, BERTH.yaw) - yaw) * smooth(L - 25, L, s);
      this.speed = this.stepSpeed(s, dt, 'sail');
    } else {
      this.phase = 'docked';
      x = BERTH.x;
      z = BERTH.z;
      yaw = BERTH.yaw;
      this.speed = 0;
      this.lastS = 0;
    }
    // Heel a little outward in turns at speed, smoothed.
    const turnRate = dt > 0 ? Math.atan2(Math.sin(yaw - this.lastYaw), Math.cos(yaw - this.lastYaw)) / dt : 0;
    this.lastYaw = yaw;
    const heel = Math.max(-0.035, Math.min(0.035, turnRate * Math.abs(this.speed) * 0.05));
    this.roll += (heel - this.roll) * (1 - Math.exp(-1.5 * dt));
    // The swell: slow heave, pitch and roll, gentler alongside.
    const w = this.time;
    const amp = this.phase === 'docked' ? 0.5 : 1;
    const heave = (0.05 * Math.sin(w * 0.83) + 0.03 * Math.sin(w * 1.31 + 1.7)) * amp;
    const pitch = (0.0045 * Math.sin(w * 0.67 + 0.4) + 0.002 * Math.sin(w * 1.13)) * amp + Math.min(Math.max(this.speed, 0), 8) * 0.0007;
    const roll = (0.008 * Math.sin(w * 0.52 + 2.1) + 0.003 * Math.sin(w * 1.07)) * amp + this.roll;
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.ship.position.set(x, SURFACE_Y + heave, z);
    this.ship.rotation.set(-pitch, yaw, roll, 'YXZ');
  }

  /** Speed from the distance moved along the current run since the last frame. */
  private stepSpeed(s: number, dt: number, _run: string): number {
    const v = dt > 0 ? Math.abs(s - this.lastS) / dt / Math.max(this.speedup, 1) : 0;
    this.lastS = s;
    return Math.min(v, 12);
  }
}
