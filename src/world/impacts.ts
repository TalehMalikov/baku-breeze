import { BufferGeometry, Color, Float32BufferAttribute, Frustum, Group, Matrix4, Points, PointsMaterial, type Camera, type Material, type MeshStandardMaterial, type Object3D, type Scene } from 'three';
import { ImpactSounds } from '../audio/impactSounds';
import { QUALITY } from '../render/quality';
import type { VehicleModel } from '../player/models/kit';
import type { Player } from '../player/player';
import type { Knock, Vehicle } from '../player/vehicle';
import type { PostProcessing } from '../render/post';
import type { CollisionWorld } from './collision';
import { DamageRow, kindOf, liveShadowPrimer, PLAYER_ROW, setDamageFrame, takeDamage } from './crash/damage';
import { Debris } from './crash/debris';
import { Marks } from './crash/marks';
import { PlayerCrash } from './crash/playerCrash';
import { Smoke } from './crash/smoke';
import { dentFrom, ENGINE, isThin, WRECK_ID, Wrecks, type CarShape } from './crash/wrecks';
import { Obstacles, type BodyOwner } from './obstacles';
import { posts } from './posts';
import { SCAN_STATS, scanSolids, SOLID_CELL, type SolidLayer } from './solidGrid';
import type { Terrain } from './terrain';
import type { Pedestrians } from './pedestrians';
import type { Traffic } from './traffic';
import { TrafficCrashes, type CrashCar } from './trafficCrash';
import { createTrafficMaterial } from './trafficMaterial';
import { forEachTrunk } from './trees';

/** Milliseconds per frame the background scan of solid things may take (more while driving before it's done, not on a phone). */
const SCAN_BUDGET = 3;
const SCAN_BUDGET_DRIVING = QUALITY.low ? 3 : 7;
/** The city's parts that hold nothing to bump into, or have their own collision (the buildings' walls). */
const NOT_SCANNED = new Set(['buildings', 'land', 'areas', 'roads', 'sea']);
/** Top-level groups whose meshes are scanned (the New Year's only while it's up). */
const SCANNED = ['street-furniture', 'crossroads', 'bus-stops', 'azadliq-masts', 'drive-at-baku'];
/** Traffic cars within this many meters of the player count as bodies to bump into. */
const BODY_RANGE = 30;

/**
 * Collisions and their consequences round the player: what a car or bike
 * can't pass through (obstacles.ts), filled in the background once the city
 * is built, and what the knocks leave behind: dented cars, wrecks that stay
 * (crash/wrecks.ts), marks and debris on the road, people killed, and the
 * player's own end and next car (crash/playerCrash.ts).
 */
export class Impacts implements BodyOwner {
  /** Everything a crash draws. */
  readonly group = new Group();
  readonly wrecks: Wrecks;
  readonly marks: Marks;
  readonly debris: Debris;
  readonly smoke = new Smoke();
  crash: PlayerCrash | null = null;
  private player: Player | null = null;
  private sounds: ImpactSounds | null = null;
  private readonly primer = liveShadowPrimer();
  private readonly damage = new DamageRow(PLAYER_ROW);
  private readonly frustum = new Frustum();
  private readonly view = new Matrix4();
  private readonly listener = { x: 0, z: 0 };
  readonly obstacles: Obstacles;
  private scanning: Promise<void> | null = null;
  private roots: { root: Object3D; layer: SolidLayer }[] = [];
  private skipped = new Set<Object3D>();
  /** Whether the player is on wheels (the scan hurries). */
  driving = false;
  /** Seconds the scan took, once done (for the record). */
  scanSeconds = -1;
  private traffic: Traffic | null = null;
  private people: Pedestrians | null = null;

  constructor(
    walls: CollisionWorld,
    private readonly terrain: Terrain,
  ) {
    this.obstacles = new Obstacles(walls);
    this.obstacles.owner = this;
    this.marks = new Marks(terrain);
    this.debris = new Debris(terrain);
    this.wrecks = new Wrecks({
      terrain,
      obstacles: this.obstacles,
      smoke: this.smoke,
      marks: this.marks,
      debris: this.debris,
      cars: () => this.traffic?.all ?? [],
      shoveCar: (id, dx, dz, jx, jz, px, pz) => this.shove(id, dx, dz, jx, jz, px, pz),
      shapeOf,
      onCrunch: (dv, x, z) => this.sounds?.crunch(dv, this.near(x, z)),
    });
    this.group.name = 'crashes';
    this.group.add(this.wrecks.group, this.marks.mesh, this.debris.mesh, this.smoke.mesh, this.primer);
  }

  /** The traffic: its cars become bodies the player's car bumps and shoves, and they bump into solid things. */
  setTraffic(traffic: Traffic): void {
    this.traffic = traffic;
    traffic.crashes.setObstacles(this.obstacles);
    traffic.crashes.hazards = this.wrecks.list;
    this.wrecks.setFleet(traffic.shapes, createTrafficMaterial());
    // A car knocked hard leaves the traffic and stays as a wreck.
    traffic.crashes.onWreck = (car, vx, vz, spin, k) => {
      const w = this.wrecks.add({ x: car.x, z: car.z, heading: car.heading, vx, vz, spin }, car.style, shapeOf(car), car.color);
      this.wrecks.knock(w, k.px, k.pz, k.nx, k.nz, k.dv);
      traffic.takeOut(car.id);
      this.turned.set(car.id, w.id);
      // A driver slumped on the wheel, now and then.
      this.sounds?.wrecked(w, k.dv);
      return true;
    };
  }

  /** The player: their car takes damage, and a hard enough crash ends the drive. */
  setPlayer(player: Player, post: PostProcessing): void {
    this.player = player;
    this.setCarModel(player.car.model);
    player.car.onModel.push((m) => this.setCarModel(m));
    player.car.onKnock = (k) => this.knocked(player.car, k);
    this.crash = new PlayerCrash(player, post, this.obstacles.walls, this.terrain, {
      leave: (v, fatal) => {
        const w = this.wrecks.add({ x: v.position.x, z: v.position.z, heading: v.heading, vx: v.vx, vz: v.vz, spin: v.spin - v.yawRate }, -1, this.playerShape(v), this.paint, this.damage);
        this.wrecks.struck(w, fatal ? Math.max(this.worst, 9) : 7);
        if (fatal) this.sounds?.wrecked(w, 99);
        return w;
      },
      road: (x, z) => this.roadNear(x, z),
      renew: () => {
        this.damage.reset();
        this.worst = 0;
      },
    });
  }

  /**
   * The player's car's model, now or whenever it's replaced: its `damageMeshes` show the dents, and its
   * wrecks are drawn after it. Returns the wrecks' meshes, to warm up when it comes after the city's warm-up.
   */
  setCarModel(model: VehicleModel): Group {
    if (this.carModel === model) return this.wreckGroup!;
    this.carModel = model;
    if (model.damageMeshes) takeDamage(model.damageMeshes);
    const paint = model.damageMeshes?.find((m) => kindOf(m, m.material as Material) === 'paint')?.material as MeshStandardMaterial | undefined;
    if (paint) this.paint.copy(paint.color);
    return (this.wreckGroup = this.wrecks.setPlayerModel(model));
  }

  private carModel: VehicleModel | null = null;
  private wreckGroup: Group | null = null;
  /** The car's color, for the bits that fly off it. */
  private readonly paint = new Color('#d9dadb');

  private playerShape(v: Vehicle): CarShape {
    const [half, r] = v.spec.capsule;
    return { halfLength: half + r, halfWidth: r, mass: v.spec.mass, bus: false };
  }

  /** The hardest knock the player's car has taken (m/s). */
  private worst = 0;

  /** A knock on the player's car: the dent, what flies off, the sound, and what it does to the driver. */
  private knocked(v: Vehicle, k: Knock): void {
    if (this.crash?.ending) return;
    this.sounds?.crunch(k.dv, 2);
    if (k.dv > 1) {
      const c = Math.cos(v.heading);
      const s = Math.sin(v.heading);
      const rx = k.x - v.position.x;
      const rz = k.z - v.position.z;
      const thin = k.body < 0 && isThin(this.obstacles, k.x, k.z, k.nx, k.nz);
      dentFrom(this.damage, this.playerShape(v), rx * c - rz * s, rx * s + rz * c, k.nx * c - k.nz * s, k.nx * s + k.nz * c, k.dv, thin);
      this.worst = Math.max(this.worst, k.dv);
      if (k.dv > 2.5) {
        this.debris.burst(k.x, v.position.y + 0.45, k.z, v.vx, v.vz, Math.min(Math.round(k.dv * 1.5), 20), this.paint);
        if (k.dv > 4) this.marks.add('glass', k.x + k.nx * 0.4, k.z + k.nz * 0.4, 0.6 + Math.min(k.dv * 0.07, 1), undefined, k.nx, k.nz);
      }
    }
    this.crash?.knocked(k);
  }

  /** Traffic cars that became wrecks this frame (their number drives on elsewhere at once, but whatever still touches them means the wreck). */
  private readonly turned = new Map<number, number>();

  /** Pushed by the player's car: a wreck, or a traffic car. */
  shove(id: number, dx: number, dz: number, jx: number, jz: number, px: number, pz: number): void {
    id = this.turned.get(id) ?? id;
    if (id >= WRECK_ID) this.wrecks.shove(id, dx, dz, jx, jz, px, pz);
    else this.traffic?.shove(id, dx, dz, jx, jz, px, pz);
  }

  /** How fast the city's time runs (slow for a moment when a crash ends a drive). */
  get timeScale(): number {
    return this.crash?.timeScale ?? 1;
  }

  /** Meters from the player. */
  private near(x: number, z: number): number {
    return Math.hypot(x - this.listener.x, z - this.listener.z);
  }

  /**
   * A place for the player's next car: in a lane 25 to 120 m from a crash, best some 45 m back
   * and driving toward it, clear of everything fixed, the wrecks and the traffic.
   */
  private roadNear(x: number, z: number): { x: number; z: number; heading: number } | null {
    const found: { x: number; z: number; heading: number; cost: number }[] = [];
    const car = this.player!.car;
    const [half, r] = car.spec.capsule;
    for (const reach of [130, 320]) {
      this.traffic?.forEachLanePoint(x, z, reach, (px, pz, heading) => {
        const dx = x - px;
        const dz = z - pz;
        const d = Math.hypot(dx, dz);
        if (d < 25) return;
        const toward = (-Math.sin(heading) * dx - Math.cos(heading) * dz) / d;
        found.push({ x: px, z: pz, heading, cost: Math.abs(d - 45) + (1 - toward) * 22 });
      });
      found.sort((a, b) => a.cost - b.cost);
      for (const f of found) {
        const fx = -Math.sin(f.heading);
        const fz = -Math.cos(f.heading);
        // Room round it and ahead of it, and nobody coming up close behind.
        if (!this.obstacles.capsuleFree(f.x, f.z, f.heading, half, r + 0.35) || !this.obstacles.capsuleFree(f.x + fx * 6, f.z + fz * 6, f.heading, half, r)) continue;
        if (this.wrecks.near(f.x, f.z, 7)) continue;
        const busy = this.traffic!.all.some((c) => {
          const ox = c.x - f.x;
          const oz = c.z - f.z;
          const along = ox * fx + oz * fz;
          // (Nor crossing right by it.)
          if (ox * ox + oz * oz < (4 + c.len / 2) ** 2) return true;
          return Math.abs(ox * fz - oz * fx) < 2.6 && along < 9 + c.len / 2 && along > -10 - c.v * 1.6 - c.len / 2;
        });
        if (!busy) return f;
      }
      found.length = 0;
    }
    return null;
  }

  /** Every frame once the player has moved: the wrecks slide and burn, bits fly, and all of it is drawn. `dt`: the city's time. */
  draw(dt: number, camera: Camera): void {
    this.primer.visible = false;
    this.wrecks.update(dt);
    this.traffic?.separate();
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.smoke.begin(dt);
    const p = this.player;
    if (p) {
      const root = p.car.model.root;
      root.updateMatrixWorld();
      setDamageFrame(root.matrixWorld);
      // Its engine smokes once it's badly knocked about.
      const wear = this.crash?.wear ?? 0;
      if (p.mode === 'car' && root.visible && wear > 0.45) {
        const v = p.car;
        const at = ENGINE.player.z * -(v.spec.capsule[0] + v.spec.capsule[1]);
        this.smoke.add({ x: v.position.x + v.forwardX * at, y: v.position.y + ENGINE.player.y, z: v.position.z + v.forwardZ * at, smoke: Math.min((wear - 0.45) * 1.3, 0.8), fire: 0, black: Math.min((wear - 0.45) * 0.7, 0.5), vx: v.vx, vz: v.vz }, camera);
      }
    }
    this.wrecks.draw(camera, this.frustum);
    this.smoke.finish();
    this.marks.update(dt, this.frustum);
    this.debris.update(dt);
    this.sounds?.update(this.listener.x, this.listener.z);
  }

  /** The people on foot: the player's car or bike knocks them down, and they land on the ground and against walls. */
  setPeople(people: Pedestrians): void {
    this.people = people;
    people.knock.obstacles = this.obstacles;
    // Killed: blood on the car and thrown along the road, more where they land and slide, and a pool where they lie.
    people.knock.onKill = (x, z, speed, dx, dz) => {
      this.marks.add('spatter', x + dx * (1.6 + speed * 0.06), z + dz * (1.6 + speed * 0.06), 0.75 + speed * 0.035, 1.5 + speed * 0.1, dx, dz);
      const v = this.player?.vehicle;
      if (!v || v !== this.player?.car) return;
      const c = Math.cos(v.heading);
      const s = Math.sin(v.heading);
      const { halfLength: L, halfWidth: W } = this.playerShape(v);
      const lx = Math.min(Math.max((x - v.position.x) * c - (z - v.position.z) * s, -W * 0.85), W * 0.85);
      const lz = Math.min(Math.max((x - v.position.x) * s + (z - v.position.z) * c, -L), L);
      this.damage.blood(lx, 0.62, lz, 0.36 + speed * 0.012);
      if (speed > 8) this.damage.blood(lx * 0.8, 0.98, lz * 0.55, 0.3 + speed * 0.011);
      // They dent the bonnet too.
      if (speed > 7) this.damage.dent(lx, 0.82, lz * 0.86, 0.5, 0, -1, 0, Math.min(speed * 0.006, 0.12));
    };
    people.knock.onLand = (x, z, speed, dx, dz) => this.marks.add('spatter', x + dx * 0.9, z + dz * 0.9, 0.6 + speed * 0.02, 1.2 + speed * 0.05, dx, dz);
    people.knock.onRest = (x, z, fromX, fromZ) => {
      // The last stretch they slid.
      const slid = Math.hypot(x - fromX, z - fromZ);
      const l = Math.min(slid, 2.6) / 2;
      if (slid > 0.8) this.marks.add('smear', x - ((x - fromX) / slid) * l, z - ((z - fromZ) / slid) * l, 0.3, l + 0.2, x - fromX, z - fromZ);
      this.marks.add('pool', x, z, 0.78 + Math.random() * 0.32, undefined, Math.random() - 0.5, Math.random() - 0.5, 9);
    };
  }

  /** The crash sounds (only while `allowed`, the sound button's choice): thumps for the player's knocks, a thud for a person, a hit car's horn. */
  setSounds(player: Player, allowed: () => boolean): void {
    const sounds = new ImpactSounds(allowed);
    this.sounds = sounds;
    player.bike.onKnock = (k) => sounds.thump(k.dv, 3);
    if (this.traffic) this.traffic.crashes.onHorn = (x, z) => sounds.horn(this.near(x, z));
    if (this.people) this.people.knock.onHit = (v, x, z) => sounds.thump(v * 0.6, this.near(x, z), true);
  }

  /** Something to scan for solid things (layer 'season': only while the New Year decorations are up). */
  addRoot(root: Object3D, layer: SolidLayer = 'base'): void {
    this.roots.push({ root, layer });
  }

  /** Leaves this object (and all under it) out of the scan. */
  skip(o: Object3D | null | undefined): void {
    if (o) this.skipped.add(o);
  }

  /** The New Year decorations are up (or down). */
  setSeason(on: boolean): void {
    this.obstacles.grid.seasonOn = on;
  }

  /**
   * Once the city is complete (the district, which arrives in the background, laid on the terrain),
   * finds its solid things: on a computer right away, on a phone the first time the player gets on wheels.
   */
  start(scene: Scene, district: Promise<unknown> | null): void {
    // The trees' trunks are solid at once, like the street furniture (not those up on a terrace or a roof).
    forEachTrunk((x, z, r, above) => {
      if (r > 0 && above < 1) posts.post(x, z, r);
    });
    const ready = () => {
      if (this.ready) return;
      this.ready = true;
      for (const o of scene.getObjectByName('city')?.children ?? []) if (!NOT_SCANNED.has(o.name)) this.addRoot(o);
      for (const name of SCANNED) {
        const o = scene.getObjectByName(name);
        if (o) this.addRoot(o);
      }
      const ny = scene.getObjectByName('new-year');
      if (ny) this.addRoot(ny, 'season');
      // The district's own trees and Government House are shown only on request.
      this.skip(scene.getObjectByName('drive-at-baku-tree'));
      this.skip(scene.getObjectByName('drive-at-baku-gh'));
      this.skip(scene.getObjectByName('drive-at-baku-decal'));
    };
    // The district arriving after the scan started (a slow machine, past the 30 s wait): scanned on its own then.
    const arrived = () => {
      if (!this.ready) return ready();
      const dab = scene.getObjectByName('drive-at-baku');
      if (dab && this.scanning) this.late.push({ root: dab, layer: 'base' });
    };
    if (district) {
      void district.then(arrived, arrived);
      window.setTimeout(ready, 30000);
    } else ready();
  }

  private ready = false;
  private readonly late: { root: Object3D; layer: SolidLayer }[] = [];

  /** Every frame, before the player moves. */
  update(player: Player): void {
    const v = player.vehicle;
    this.driving = v !== null;
    const x = v ? v.position.x : player.position.x;
    const z = v ? v.position.z : player.position.z;
    if (this.ready && !this.scanning && (!QUALITY.low || this.driving)) void this.scan({ x, z });
    if (this.late.length && this.scanSeconds > 0) {
      const roots = this.late.splice(0);
      const skipped = this.skipped;
      void scanSolids(this.obstacles.grid, roots, this.terrain, (o) => skipped.has(o), { x, z }, () => (this.driving ? SCAN_BUDGET_DRIVING : SCAN_BUDGET));
    }
    // The traffic's cars round the player, where they are this frame (not while flying).
    this.obstacles.count = 0;
    this.turned.clear();
    this.listener.x = x;
    this.listener.z = z;
    if (this.traffic && player.mode !== 'fly') {
      this.traffic.fillBodies(this.obstacles, x, z, BODY_RANGE);
      this.wrecks.fillBodies(this.obstacles, x, z, BODY_RANGE);
    }
    this.people?.knock.setStriker(this.crash?.ending ? null : v);
  }

  /** Whether the scan has started. */
  get scanStarted(): boolean {
    return this.scanning !== null;
  }

  /**
   * Starts finding the solid things in the background (nearest to `near` first): the static
   * meshes, a few milliseconds a frame.
   */
  scan(near: { x: number; z: number }): Promise<void> {
    if (this.scanning) return this.scanning;
    const grid = this.obstacles.grid;
    const t0 = performance.now();
    const skipped = this.skipped;
    this.scanning = scanSolids(grid, this.roots, this.terrain, (o) => skipped.has(o), near, () => (this.driving ? SCAN_BUDGET_DRIVING : SCAN_BUDGET)).then(() => {
      this.scanSeconds = (performance.now() - t0) / 1000;
    });
    return this.scanning;
  }

  /** Development: the meshes that took longest to scan, and the total, ms. */
  get scanStats(): string {
    const total = SCAN_STATS.reduce((t, [, ms]) => t + ms, 0);
    const by = new Map<string, number>();
    for (const [n, ms] of SCAN_STATS) by.set(n, (by.get(n) ?? 0) + ms);
    return `total ${Math.round(total)} ms over ${SCAN_STATS.length} meshes; ` + [...by].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([n, ms]) => `${n} ${Math.round(ms)}`).join(', ');
  }

  /** Development: trunks within r of (x, z), as [x, z, radius]. */
  trunksNear(x: number, z: number, r: number): number[][] {
    const out: number[][] = [];
    forEachTrunk((tx, tz, tr, above) => {
      if (tr > 0 && above < 1 && Math.hypot(tx - x, tz - z) < r) out.push([tx, tz, tr]);
    });
    return out;
  }

  /** Development: the solid cells within `radius` of (x, z), as red dots a meter over the ground. */
  debugCells(x: number, z: number, radius: number): Object3D {
    const pts: number[] = [];
    this.obstacles.grid.forEach(x - radius, z - radius, x + radius, z + radius, (cx, cz) => {
      pts.push(cx, this.terrain.heightAt(cx, cz) + 1, cz);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pts, 3));
    const p = new Points(g, new PointsMaterial({ color: 0xff2020, size: SOLID_CELL * 0.8 }));
    p.frustumCulled = false;
    p.name = 'debug-solid-cells';
    return p;
  }
}

/** A traffic car's size and weight. */
function shapeOf(car: CrashCar): CarShape {
  return { halfLength: car.len / 2, halfWidth: TrafficCrashes.halfWidth(car), mass: TrafficCrashes.mass(car), bus: car.bus };
}
