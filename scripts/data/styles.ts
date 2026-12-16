/**
 * Picks a facade style for every building. OSM rarely says what a building in
 * Baku looks like (almost none have a material or colour tag), so the style
 * comes from where the building stands and how tall it is:
 *
 * - inside the Old City walls: the Old City's low limestone houses (taller ones
 *   are 19th-century limestone blocks);
 * - glass when OSM says so, and for most towers;
 * - in the historic center north and east of the Old City, low and mid-rise
 *   buildings are the limestone blocks of the oil boom and the Stalin era;
 * - farther out, a mix of Soviet panel blocks and limestone;
 * - mid-rise towers are modern stone-clad, glass or Soviet, by type and place.
 *
 * Choices that the rules leave open are made with a hash of the OSM id, so they
 * are stable from run to run.
 */
import { FACADE_STYLES, type FacadeStyle } from '../../src/data/cityData.ts';
import type { BuildingOut } from './buildings.ts';
import { centroid, pointInRing, type Pt } from './geometry.ts';

/** The historic center (Fountain Square, Nizami Street, the oil-boom blocks), in [x east, y north] meters. */
export const CORE: Pt = [100, 560];
export const CORE_RADIUS = 1000;

const COMMERCIAL = new Set(['hotel', 'office', 'commercial', 'retail', 'government']);

function random(id: number, salt: number): number {
  let h = Math.imul(id ^ (id >>> 15), 0x2c1b3c6d) ^ salt;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function styleFor(b: BuildingOut, oldCity: Pt[] | null): FacadeStyle {
  const c = centroid(b.poly[0]);
  const r = random(b.id, 7);
  const h = b.height;
  const material = b.tags['building:material'] ?? b.tags['facade:material'];
  if (oldCity && pointInRing(c, oldCity)) return h > 15 ? 'classic' : 'oldcity';
  if (material === 'glass') return 'glass';
  if (material === 'brick' || material === 'stone' || b.kind === 'mosque' || b.kind === 'church') return 'classic';
  if (h >= 70) return r < 0.65 ? 'glass' : 'modern';
  const core = Math.hypot(c[0] - CORE[0], c[1] - CORE[1]) < CORE_RADIUS;
  if (h >= 30) {
    if (COMMERCIAL.has(b.kind)) return r < 0.5 ? 'glass' : 'modern';
    if (core) return r < 0.6 ? 'modern' : r < 0.85 ? 'classic' : 'glass';
    return r < 0.55 ? 'soviet' : r < 0.9 ? 'modern' : 'glass';
  }
  if (core) return r < 0.88 ? 'classic' : r < 0.95 ? 'soviet' : 'modern';
  return r < 0.55 ? 'soviet' : r < 0.9 ? 'classic' : 'modern';
}

/** Style index (into FACADE_STYLES) for each building, plus a count per style. */
export function classifyBuildings(buildings: BuildingOut[], oldCity: Pt[] | null): { styles: number[]; counts: Record<string, number> } {
  const counts: Record<string, number> = Object.fromEntries(FACADE_STYLES.map((s) => [s, 0]));
  const styles = buildings.map((b) => {
    const style = styleFor(b, oldCity);
    counts[style]++;
    return FACADE_STYLES.indexOf(style);
  });
  return { styles, counts };
}
