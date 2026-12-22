import { withShamilProps } from './shamilProps.ts';

/**
 * Trees and street furniture written by `npm run data:process` to
 * public/data/props-a.json. Coordinates are integers in 1/precision meters in
 * world space (X east, Z south).
 */
/**
 * Baku's city trees: 'broadleaf' is the plane tree (chinar) of the old streets and parks;
 * 'mulberry' stands for the round, dense mulberries and elms; 'acacia' for the airy,
 * umbrella-crowned silk trees and black locusts; 'pine' is the Eldar pine; 'palm' the
 * Boulevard's fan palms; 'shrub' the oleander and boxwood bushes. New species go at the
 * end, so stored indices keep their meaning.
 */
export const TREE_SPECIES = ['broadleaf', 'pine', 'cypress', 'olive', 'mulberry', 'acacia', 'palm', 'shrub'] as const;
export type TreeSpecies = (typeof TREE_SPECIES)[number];

/**
 * Each species' crown radius and overall height in meters at scale 1. The placement script
 * sizes trees to the room they have with these, and the tree models are built to them.
 */
export const TREE_SIZE: Record<TreeSpecies, { radius: number; height: number }> = {
  broadleaf: { radius: 4.6, height: 14 },
  pine: { radius: 3.2, height: 12 },
  cypress: { radius: 1.15, height: 11 },
  olive: { radius: 2.2, height: 5 },
  mulberry: { radius: 3.3, height: 8 },
  acacia: { radius: 3.8, height: 8.5 },
  palm: { radius: 2.8, height: 8.5 },
  shrub: { radius: 0.9, height: 1.6 },
};

/**
 * What a tree stands in: open ground (a lawn or a park), a square pit in the sidewalk
 * with a cast-iron grate, a square pit of bare soil inside a stone curb, or a round
 * raised stone planter (pedestrian streets and squares).
 */
export const TREE_BEDS = ['ground', 'grate', 'pit', 'planter'] as const;
export type TreeBed = (typeof TREE_BEDS)[number];

export interface PropsData {
  version: 1;
  precision: number;
  /** Flat [x, z, speciesIndex, scalePercent, ...]. */
  trees: number[];
  /**
   * One base-36 digit per tree: its index in TREE_BEDS times 9, plus the bed's turn about +Y
   * in 10 degree steps (0-8; a square bed repeats every 90), lining it up with the street.
   * Absent: every tree on open ground.
   */
  treeBeds?: string;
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
  // Trees the map doesn't have: Sheikh Shamil Street's and the Academy's gardens.
  return withShamilProps((await res.json()) as PropsData);
}
