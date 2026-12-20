import { Group, type Camera } from 'three';
import type { CityData } from '../data/cityData';
import type { JunctionsData } from '../data/junctionsData';
import { QUALITY } from '../render/quality';
import type { DrapeBuilder } from './drape';
import { paintJunctions } from './junctionMarkings';
import { buildJunctions, nodeKey, type Crossing, type Excluded, type JunctionLayout } from './junctions';
import type { Lane } from './network';
import type { Terrain } from './terrain';
import { RoadSigns } from './roadSigns';
import { CYCLE, TrafficLights, vehicleState } from './trafficLights';
import type { SignalStop, Traffic } from './traffic';

/** Government House's square has its own road layout (another module's): its junctions are left alone. */
const GOVERNMENT_SQUARE = { x: 1335, z: -690, r: 250 };

function insideRing(x: number, z: number, ring: readonly number[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * The city's junctions: their layout (junctions.ts), painted onto the roads
 * (junctionMarkings.ts), their traffic lights (trafficLights.ts), which the
 * cars obey, and their signs and street name plates (roadSigns.ts). Phones get
 * none of it, so they are no heavier: the cars there go on taking turns at every
 * junction.
 */
export class Crossroads {
  readonly layout: JunctionLayout;
  readonly group = new Group();
  readonly lights: TrafficLights | null = null;
  readonly signs: RoadSigns | null = null;
  /** Triangles the paint added to the roads' mesh. */
  paintedTriangles = 0;
  /** The lights' clock, seconds. */
  private clock = 0;
  /** Each signalled cluster's two phases' state for the cars (0 green, 1 amber, 2 red), at 2 id + phase. */
  private readonly state: Uint8Array;

  constructor(
    data: CityData,
    info: JunctionsData | null,
    readonly terrain: Terrain,
    oldCity: readonly number[] | null,
    elsewhere: Excluded,
  ) {
    const excluded: Excluded = (x, z) =>
      Math.hypot(x - GOVERNMENT_SQUARE.x, z - GOVERNMENT_SQUARE.z) < GOVERNMENT_SQUARE.r || (oldCity !== null && insideRing(x, z, oldCity)) || elsewhere(x, z);
    // Phones: none of it (no heavier than before: the paint would add to the roads' triangles).
    this.layout = QUALITY.low ? { nodes: [], clusters: [], crossings: [], byKey: new Map(), precision: data.precision } : buildJunctions(data, info, excluded);
    this.group.name = 'crossroads';
    this.state = new Uint8Array(this.layout.clusters.length * 2);
    // A random moment in the cycle, so a fresh visit doesn't find every light just turned green.
    this.clock = Math.random() * CYCLE;
    if (!QUALITY.low) {
      this.lights = new TrafficLights(this.layout, terrain, this.group);
      this.signs = new RoadSigns(this.layout, info, terrain, excluded, this.group);
    }
  }

  /** The lights' clock, seconds (walkState() tells what the pedestrian heads show). */
  get time(): number {
    return this.clock;
  }

  /** Paints the junctions onto the roads, after the roads themselves. */
  paint(builder: DrapeBuilder): void {
    if (QUALITY.low) return;
    const before = builder.positions.length;
    paintJunctions(builder, this.layout);
    this.paintedTriangles = (builder.positions.length - before) / 9;
  }

  /** Makes the cars stop at the lights' stop lines on red. */
  connect(traffic: Traffic): void {
    if (!this.lights) return;
    const L = this.layout;
    const p = L.precision;
    // Crossings with lights of their own, by the key of their point on the road.
    const midBlock = new Map<number, Crossing>();
    for (const c of L.crossings) if (c.midBlock && c.cluster) midBlock.set(nodeKey(Math.round(c.x * p), Math.round(c.z * p)), c);
    traffic.setSignals((lane: Lane) => {
      const stops: SignalStop[] = [];
      const n = lane.pts.length / 2;
      // At a junction with lights: the stop line on the arm this lane comes in along.
      const node = L.byKey.get(nodeKey(Math.round(lane.pts[n * 2 - 2] * p), Math.round(lane.pts[n * 2 - 1] * p)));
      if (node && node.cluster.signalled && n >= 2) {
        const ox = lane.pts[n * 2 - 4] - lane.pts[n * 2 - 2];
        const oz = lane.pts[n * 2 - 3] - lane.pts[n * 2 - 1];
        const ol = Math.hypot(ox, oz) || 1;
        let best = null;
        let bestDot = 0.8;
        for (const arm of node.arms) {
          const dot = (arm.pts[2] - arm.pts[0]) * ox + (arm.pts[3] - arm.pts[1]) * oz;
          const d = dot / ol / (Math.hypot(arm.pts[2] - arm.pts[0], arm.pts[3] - arm.pts[1]) || 1);
          if (d > bestDot) {
            bestDot = d;
            best = arm;
          }
        }
        if (best && best.entry && best.stop >= 0 && best.phase >= 0) stops.push({ at: lane.length - best.stop, group: node.cluster.id * 2 + best.phase });
      }
      // Crossings with lights of their own along it: the stop line before each.
      if (midBlock.size) {
        for (let i = 1; i < n - 1; i++) {
          const c = midBlock.get(nodeKey(Math.round(lane.pts[i * 2] * p), Math.round(lane.pts[i * 2 + 1] * p)));
          if (c) stops.push({ at: lane.cum[i] - (c.width + 1.6), group: c.cluster!.id * 2 });
        }
      }
      return stops;
    }, this.state);
  }

  update(dt: number, camera: Camera): void {
    if (!this.lights) return;
    this.clock += dt;
    const clusters = this.layout.clusters;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      if (!c.signalled) continue;
      this.state[i * 2] = vehicleState(this.clock, c.offset, 0);
      this.state[i * 2 + 1] = vehicleState(this.clock, c.offset, 1);
    }
    this.lights.update(this.clock, camera);
    this.signs?.update(camera);
  }
}
