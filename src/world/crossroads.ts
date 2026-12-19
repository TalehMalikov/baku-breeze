import { Group, type Camera } from 'three';
import type { CityData } from '../data/cityData';
import type { JunctionsData } from '../data/junctionsData';
import { QUALITY } from '../render/quality';
import type { DrapeBuilder } from './drape';
import { paintJunctions } from './junctionMarkings';
import { buildJunctions, type Excluded, type JunctionLayout } from './junctions';
import type { Terrain } from './terrain';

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
 * (junctionMarkings.ts), with their traffic lights and signs.
 */
export class Crossroads {
  readonly layout: JunctionLayout;
  readonly group = new Group();

  constructor(
    data: CityData,
    info: JunctionsData | null,
    readonly terrain: Terrain,
    oldCity: readonly number[] | null,
    elsewhere: Excluded,
  ) {
    const excluded: Excluded = (x, z) =>
      Math.hypot(x - GOVERNMENT_SQUARE.x, z - GOVERNMENT_SQUARE.z) < GOVERNMENT_SQUARE.r || (oldCity !== null && insideRing(x, z, oldCity)) || elsewhere(x, z);
    this.layout = buildJunctions(data, info, excluded);
    this.group.name = 'crossroads';
  }

  /** Paints the junctions onto the roads, after the roads themselves. */
  paint(builder: DrapeBuilder): void {
    paintJunctions(builder, this.layout, { light: QUALITY.low });
  }

  update(_dt: number, _camera: Camera): void {}
}
