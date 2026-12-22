import type { CityData } from '../data/cityData';
import { CARRIAGEWAYS } from './junctions';

/**
 * Where the roads are, for whoever stands something solid beside one: a post is
 * placed off its own road's kerb, but another road may run just there (a slip
 * road, the other half of an avenue, a side street at a sharp corner), and it
 * would stand in the lane. `clear` finds the nearest spot off every road.
 */
const CELL = 16;
/** Meters from a road's edge within which a post still counts as standing on it. */
const MARGIN = 0.3;
const STEP = 0.25;
const TURNS = 24;

const key = (ix: number, iz: number) => (ix + 4096) * 8192 + iz + 4096;

class Carriageway {
  /** Road pieces by cell, five numbers each: ax, az, bx, bz, half the width. */
  private readonly cells = new Map<number, number[]>();

  build(data: Pick<CityData, 'roads' | 'roadClasses' | 'precision'>): void {
    this.cells.clear();
    const s = 1 / data.precision;
    for (const [cls, width, line, , shiftDm] of data.roads) {
      const name = data.roadClasses[cls];
      if (!CARRIAGEWAYS.has(name) && name !== 'service') continue;
      const half = (width * s) / 2;
      const shift = (shiftDm ?? 0) * s;
      for (let i = 0; i + 3 < line.length; i += 2) {
        const dx = (line[i + 2] - line[i]) * s;
        const dz = (line[i + 3] - line[i + 1]) * s;
        const len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        // (Half a dual carriageway is drawn to the right of its line.)
        const ox = (-dz / len) * shift;
        const oz = (dx / len) * shift;
        this.add(line[i] * s + ox, line[i + 1] * s + oz, line[i + 2] * s + ox, line[i + 3] * s + oz, half);
      }
    }
  }

  private add(ax: number, az: number, bx: number, bz: number, half: number): void {
    const r = half + MARGIN;
    for (let ix = Math.floor((Math.min(ax, bx) - r) / CELL); ix <= Math.floor((Math.max(ax, bx) + r) / CELL); ix++) {
      for (let iz = Math.floor((Math.min(az, bz) - r) / CELL); iz <= Math.floor((Math.max(az, bz) + r) / CELL); iz++) {
        const k = key(ix, iz);
        const list = this.cells.get(k);
        if (list) list.push(ax, az, bx, bz, half);
        else this.cells.set(k, [ax, az, bx, bz, half]);
      }
    }
  }

  /** Whether (x, z) is on a road, or within `margin` meters (MARGIN at most) of one. */
  on(x: number, z: number, margin = MARGIN): boolean {
    const c = this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!c) return false;
    for (let i = 0; i < c.length; i += 5) {
      const dx = c[i + 2] - c[i];
      const dz = c[i + 3] - c[i + 1];
      const t = Math.min(Math.max(((x - c[i]) * dx + (z - c[i + 1]) * dz) / (dx * dx + dz * dz), 0), 1);
      if (Math.hypot(c[i] + dx * t - x, c[i + 1] + dz * t - z) < c[i + 4] + margin) return true;
    }
    return false;
  }

  /** (x, z) if it is off the roads, else the nearest spot that is, up to `reach` meters away; null if there's none. */
  clear(x: number, z: number, reach = 4): [number, number] | null {
    if (!this.on(x, z, 0.05)) return [x, z];
    for (let r = STEP; r <= reach; r += STEP) {
      for (let k = 0; k < TURNS; k++) {
        const a = (k / TURNS) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        if (!this.on(px, pz)) return [px, pz];
      }
    }
    return null;
  }
}

/** The city's: built from its roads before anything is stood beside them. */
export const carriageway = new Carriageway();
