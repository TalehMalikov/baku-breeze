/**
 * Building footprints and heights.
 *
 * Height order: `height`, then `building:levels`, then an estimate. For generic
 * buildings without either tag, the estimate is the median level count of
 * tagged buildings nearby, which keeps the Old City low and the modern blocks
 * tall. Other types fall back to a typical level count for their kind.
 */
import { centroid, pointInRing } from './geometry.ts';
import { elementPolygons, orient, parseLength, type OsmElement, type PolyPts } from './osm.ts';

export const LEVEL_HEIGHT = 3.3; // meters per storey

/** Typical storeys by building type, used when nothing better is known. */
const TYPE_LEVELS: Record<string, number> = {
  house: 2, detached: 2, semidetached_house: 2, terrace: 2, bungalow: 1,
  garage: 1, garages: 1, shed: 1, hut: 1, kiosk: 1, carport: 1, service: 1, toilets: 1,
  transformer_tower: 2, roof: 1,
  apartments: 6, hotel: 8, hospital: 5, university: 4, school: 3, college: 4,
  train_station: 2, mosque: 3, church: 3, cathedral: 4,
};

/** Types whose height is better guessed from the neighborhood than from the type. */
const GENERIC = new Set(['yes', 'residential', 'commercial', 'retail', 'office', 'public', 'civic', 'government', 'historic']);

const NEIGHBOR_RADIUS = 150; // meters
const MIN_NEIGHBORS = 3;
const DEFAULT_LEVELS = 4;

export interface BuildingOut {
  id: number;
  kind: string;
  height: number;
  minHeight: number;
  poly: PolyPts;
  estimated: boolean;
  tags: Record<string, string>;
}

interface Candidate {
  id: number;
  kind: string;
  isPart: boolean;
  tags: Record<string, string>;
  poly: PolyPts;
  center: [number, number];
  height?: number;
  levels?: number;
}

function knownHeight(tags: Record<string, string>): { height?: number; levels?: number } {
  const levels = parseLength(tags['building:levels']);
  const roofLevels = parseLength(tags['roof:levels']) ?? 0;
  let height = parseLength(tags.height);
  const lv = levels !== undefined && levels >= 0 && levels < 200 ? levels : undefined;
  // Some heights are clearly not the building's total height (e.g. "2" for a two-storey office).
  if (height !== undefined && (height < 2 || height > 400 || (lv && height < lv * 2))) height = undefined;
  return { height, levels: lv !== undefined ? lv + roofLevels * 0.5 : undefined };
}

export function processBuildings(elements: OsmElement[]): { buildings: BuildingOut[]; stats: Record<string, number> } {
  const candidates: Candidate[] = [];
  for (const el of elements) {
    const tags = el.tags;
    if (!tags || el.type === 'node') continue;
    const isPart = !!tags['building:part'] && !tags.building;
    const kind = isPart ? tags['building:part'] : tags.building;
    if (!kind || kind === 'no' || kind === 'construction' || kind === 'demolished') continue;
    for (const poly of elementPolygons(el)) {
      candidates.push({ id: el.id, kind, isPart, tags, poly, center: centroid(poly[0]), ...knownHeight(tags) });
    }
  }

  // Simple 3D Buildings: an outline that contains parts is drawn by its parts instead.
  const parts = candidates.filter((c) => c.isPart);
  const hasParts = (c: Candidate) => !c.isPart && parts.some((p) => pointInRing(p.center, c.poly[0]));

  // Grid of tagged level counts for the neighborhood estimate.
  const cell = NEIGHBOR_RADIUS;
  const grid = new Map<string, { center: [number, number]; levels: number }[]>();
  for (const c of candidates) {
    const levels = c.levels ?? (c.height !== undefined ? c.height / LEVEL_HEIGHT : undefined);
    if (levels === undefined || c.isPart) continue;
    const key = `${Math.floor(c.center[0] / cell)},${Math.floor(c.center[1] / cell)}`;
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push({ center: c.center, levels });
  }
  const neighborLevels = (p: [number, number]): number | undefined => {
    const gx = Math.floor(p[0] / cell);
    const gy = Math.floor(p[1] / cell);
    const found: number[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const n of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (Math.hypot(n.center[0] - p[0], n.center[1] - p[1]) <= NEIGHBOR_RADIUS) found.push(n.levels);
        }
      }
    }
    if (found.length < MIN_NEIGHBORS) return undefined;
    found.sort((a, b) => a - b);
    return found[Math.floor(found.length / 2)];
  };

  const stats = { height: 0, levels: 0, neighbors: 0, type: 0, hiddenOutlines: 0 };
  const buildings: BuildingOut[] = [];
  for (const c of candidates) {
    if (hasParts(c)) {
      stats.hiddenOutlines++;
      continue;
    }
    let height: number;
    let estimated = false;
    if (c.height !== undefined) {
      height = c.height;
      stats.height++;
    } else if (c.levels !== undefined) {
      height = Math.max(c.levels, 1) * LEVEL_HEIGHT;
      stats.levels++;
    } else {
      estimated = true;
      const fromNeighbors = GENERIC.has(c.kind) ? neighborLevels(c.center) : undefined;
      if (fromNeighbors !== undefined) stats.neighbors++;
      else stats.type++;
      const levels = fromNeighbors !== undefined ? Math.min(Math.max(Math.round(fromNeighbors), 1), 12) : (TYPE_LEVELS[c.kind] ?? DEFAULT_LEVELS);
      height = levels * LEVEL_HEIGHT;
    }

    let minHeight = parseLength(c.tags.min_height) ?? (parseLength(c.tags['building:min_level']) ?? 0) * LEVEL_HEIGHT;
    // A building=roof is a canopy on posts: draw just the top slab.
    if (c.kind === 'roof' && !c.tags.min_height) minHeight = Math.max(height - 1, 0);
    if (minHeight >= height) minHeight = 0;

    buildings.push({ id: c.id, kind: c.kind, height, minHeight, poly: orient(c.poly), estimated, tags: c.tags });
  }
  return { buildings, stats };
}
