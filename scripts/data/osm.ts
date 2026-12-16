/** Overpass `out geom` JSON and helpers to turn it into projected polygons. */
import { project } from '../../src/data/geo.ts';
import { joinWays, pointInRing, signedArea, type Pt } from './geometry.ts';

export type Tags = Record<string, string>;

interface LatLonPt {
  lat: number;
  lon: number;
}

export interface OsmWay {
  type: 'way';
  id: number;
  tags?: Tags;
  nodes?: number[];
  geometry?: LatLonPt[];
}

export interface OsmRelation {
  type: 'relation';
  id: number;
  tags?: Tags;
  members: { type: string; ref: number; role: string; geometry?: LatLonPt[] }[];
}

export type OsmElement = OsmWay | OsmRelation | { type: 'node'; id: number; tags?: Tags };

export interface OverpassResult {
  elements: OsmElement[];
}

/** Projects lat/lon to [x east, y north] meters. */
export function toPts(geometry: LatLonPt[]): Pt[] {
  return geometry.map((g) => {
    const { x, z } = project(g.lat, g.lon);
    return [x, -z];
  });
}

/** A polygon as [outer, ...holes] in [x east, y north] meters. */
export type PolyPts = Pt[][];

/** Polygons for a closed way or a multipolygon relation; empty if the geometry is broken. */
export function elementPolygons(el: OsmElement): PolyPts[] {
  if (el.type === 'way') {
    if (!el.geometry || el.geometry.length < 4) return [];
    const pts = toPts(el.geometry);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) return [];
    return [[pts.slice(0, -1)]];
  }
  if (el.type !== 'relation') return [];

  const ways = (role: string) =>
    el.members.filter((m) => m.type === 'way' && m.role === role && m.geometry).map((m) => toPts(m.geometry!));
  const outers = joinWays(ways('outer')).closed;
  const inners = joinWays(ways('inner')).closed;
  const polys: PolyPts[] = outers.map((o) => [o]);
  for (const inner of inners) {
    const owner = polys.find((p) => pointInRing(inner[0], p[0]));
    owner?.push(inner);
  }
  return polys;
}

/** Orients for storage: outer counterclockwise in x/north (positive area), holes clockwise. */
export function orient(poly: PolyPts): PolyPts {
  return poly.map((ring, i) => {
    const ccw = signedArea(ring) > 0;
    return (i === 0) === ccw ? ring : ring.slice().reverse();
  });
}

/** Parses a length tag like "25", "25 m", "25.5m" or "82'" into meters. */
export function parseLength(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const v = value.trim().replace(',', '.');
  const n = Number.parseFloat(v);
  if (!Number.isFinite(n)) return undefined;
  if (/(ft|')\s*$/.test(v)) return n * 0.3048;
  return n;
}
