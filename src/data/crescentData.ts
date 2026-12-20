/**
 * The rest of the Crescent Development around the Crescent Hotel, written by
 * scripts/data/crescent.ts to public/data/crescent.json.
 *
 * Coordinates are world meters (X east, Z south, origin at the Maiden Tower).
 * Rings are flat [x0, z0, x1, z1, ...], open and counterclockwise in x/z.
 */
export interface CrescentData {
  version: 1;
  /** OSM building ids drawn here instead of by the generic building code. */
  replaces: number[];
  /** The Crescent Mall: a long block on the plaza's north side. */
  mall: { ring: number[]; height: number };
  /** The City Tower, rising from the mall's west end. */
  cityTower: { ring: number[]; height: number };
  /** The hotel's drive, on a bridge up to its podium: an open polyline from the street to the podium. */
  bridge: { line: number[]; width: number };
  /** The fountain pool in the plaza. */
  pool: number[];
  /**
   * The two zigzag paths either side of the plaza's cycleway (flat polylines, west to east,
   * the mall's side first): the beds between them are planted, the paths and cycleway paved.
   */
  bedEdges: number[][];
  /** The two-way cycleway across the plaza (an open polyline, west to east, then south under the bridge). */
  cycleway?: number[];
}

export async function loadCrescentData(url: string): Promise<CrescentData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as CrescentData;
}
