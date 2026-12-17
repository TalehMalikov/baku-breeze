/**
 * BakuBus stops written by `npm run data:process` to public/data/busStops.json.
 * Coordinates are integers in 1/precision meters in world space (X east, Z south).
 */

/** Road classes the buses drive on. */
export const BUS_ROAD_CLASSES: readonly string[] = [
  'trunk', 'primary', 'secondary', 'tertiary', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
];

/** What stands at a stop: just the sign on its pole, or a shelter as well. */
export const BUS_STOP_KINDS = ['pole', 'shelter'] as const;

/**
 * Where things stand at a stop, in meters: along the curb from the pole (negative is back
 * toward the oncoming buses) and back from the curb. The shelter stands just behind the pole
 * (its front `setback` meters from the curb); a stopping bus pulls up with its front door at
 * the pole.
 */
export const STOP_LAYOUT = {
  shelterFrom: -6.4,
  shelterTo: -1.4,
  shelterDepth: 1.6,
  poleSetback: 0.5,
} as const;

export interface BusStopsData {
  version: 1;
  precision: number;
  /**
   * Flat [x, z, heading, kind, setback, ...]. (x, z) is the point on the curb at the stop's pole,
   * heading the direction the buses travel there (degrees about +Y, 0 toward -Z like the cars'
   * headings, so the travel direction is (-sin, -cos)), kind indexes BUS_STOP_KINDS, and setback
   * is how far back from the curb the shelter's front stands, in 1/precision meters.
   */
  stops: number[];
}

export async function loadBusStopsData(url: string): Promise<BusStopsData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as BusStopsData;
}
