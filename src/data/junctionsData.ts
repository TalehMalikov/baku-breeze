/**
 * What OpenStreetMap says about the junctions, for public/data/junctions.json
 * (written by `npm run data:process`, see scripts/data/junctions.ts). World x/z
 * in 1/precision meters, like the city data.
 */
export interface JunctionsData {
  version: 1;
  precision: number;
  /**
   * Crossings on carriageways, 4 numbers each: x, z, kind (0 unmarked, 1 a zebra, 2 a zebra at
   * traffic lights) and flags (1: tactile paving at its ends). Where the
   * crossing's node survives in the road's line (it usually does: the footpath shares it),
   * x, z is exactly that point.
   */
  crossings: number[];
  /** Traffic signals (highway=traffic_signals nodes), 2 numbers each: x, z. */
  signals: number[];
  /**
   * Street name plates on the buildings at junction corners, 4 numbers each: x, z on the wall's
   * face, the heading the plate faces (degrees, 0 = +Z) and the index of its name.
   */
  plates: number[];
  names: string[];
}

export async function loadJunctionsData(url: string): Promise<JunctionsData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as JunctionsData;
}
