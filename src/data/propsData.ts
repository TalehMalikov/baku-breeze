/**
 * Trees and street furniture written by `npm run data:process` to
 * public/data/props-a.json. Coordinates are integers in 1/precision meters in
 * world space (X east, Z south).
 */
export const TREE_SPECIES = ['broadleaf', 'pine', 'cypress', 'olive'] as const;
export type TreeSpecies = (typeof TREE_SPECIES)[number];

export interface PropsData {
  version: 1;
  precision: number;
  /** Flat [x, z, speciesIndex, scalePercent, ...]. */
  trees: number[];
  /**
   * Flat [x, z, type (0 classic lantern, 1 modern pole), heading, ...]. Headings are degrees
   * about +Y that turn a model's +Z toward the road it lights.
   */
  lamps: number[];
  /** Flat [x, z, heading, ...]; the heading turns the bench's front (+Z) toward its path. */
  benches: number[];
  /** Each fountain is [x, z] (a point) or a closed ring [x0, z0, x1, z1, ...]. */
  fountains: number[][];
}

export async function loadPropsData(url: string): Promise<PropsData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as PropsData;
}
