import { BufferGeometry, Float32BufferAttribute, Points, PointsMaterial, type Object3D, type Scene } from 'three';
import { ImpactSounds } from '../audio/impactSounds';
import { QUALITY } from '../render/quality';
import type { Player } from '../player/player';
import type { CollisionWorld } from './collision';
import { Obstacles } from './obstacles';
import { posts } from './posts';
import { SCAN_STATS, scanSolids, SOLID_CELL, type SolidLayer } from './solidGrid';
import type { Terrain } from './terrain';
import type { Pedestrians } from './pedestrians';
import type { Traffic } from './traffic';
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
 * is built, and the knocks that follow.
 */
export class Impacts {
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
  }

  /** The traffic: its cars become bodies the player's car bumps and shoves, and they bump into solid things. */
  setTraffic(traffic: Traffic): void {
    this.traffic = traffic;
    this.obstacles.owner = traffic;
    traffic.crashes.setObstacles(this.obstacles);
  }

  /** The people on foot: the player's car or bike knocks them down, and they land on the ground and against walls. */
  setPeople(people: Pedestrians): void {
    this.people = people;
    people.knock.obstacles = this.obstacles;
  }

  /** The crash sounds (only while `allowed`, the sound button's choice): thumps for the player's knocks, a thud for a person, a hit car's horn. */
  setSounds(player: Player, allowed: () => boolean): void {
    const sounds = new ImpactSounds(allowed);
    const near = (x: number, z: number) => {
      const v = player.vehicle;
      return v ? Math.hypot(x - v.position.x, z - v.position.z) : Math.hypot(x - player.position.x, z - player.position.z);
    };
    player.car.onKnock = player.bike.onKnock = (k) => sounds.thump(k.dv, 3);
    if (this.traffic) this.traffic.crashes.onHorn = (x, z) => sounds.horn(near(x, z));
    if (this.people) this.people.knock.onHit = (v, x, z) => sounds.thump(v * 0.6, near(x, z), true);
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
    if (this.traffic && player.mode !== 'fly') this.traffic.fillBodies(this.obstacles, x, z, BODY_RANGE);
    this.people?.knock.setStriker(v);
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
