import { loadCrescentData, type CrescentData } from './crescentData';
import { loadDenizMallData, type DenizMallData } from './denizMallData';
import { loadVictoryParkData, type VictoryParkData } from './victoryParkData';

/**
 * Footprints and measurements for the hand-built landmarks, written by
 * `npm run data:process` to public/data/landmarks-a.json.
 *
 * Coordinates are world meters (X east, Z south, origin at the Maiden Tower).
 * Rings are flat [x0, z0, x1, z1, ...], open (last point != first) and
 * counterclockwise in x/z (positive shoelace area), like CityData.
 */

/** A semicircular tower on the Old City wall. */
export interface WallTower {
  /** Middle of the tower's base on the wall's outer face. */
  x: number;
  z: number;
  /** Outward direction (away from the Old City). */
  nx: number;
  nz: number;
  /** Half the width where it meets the wall. */
  r: number;
  /** How far it stands out from the wall face. */
  depth: number;
}

/** A passage through a wall, at distance `s` along its line. */
export interface WallOpening {
  s: number;
  width: number;
  /** A pointed arch, the twin arches of the Double Gates, or a breach for a wide road. */
  kind: 'arch' | 'double' | 'gap';
  name?: string;
}

export interface LandmarkData {
  version: 1;
  /** OSM building ids drawn by a landmark instead of the generic building code. */
  replaces: number[];
  flameTowers: { id: number; name: string; height: number; ring: number[] }[];
  /** The terraced podium between the Flame Towers, which wraps around their feet. */
  flamePodium: { ring: number[]; height: number };
  /** Government House (Hokumet Evi): a U-shaped block opening toward Azadliq Square. */
  governmentHouse: { ring: number[] };
  /** The JW Marriott Absheron: a glass slab between two rounded wings. */
  marriott: { ring: number[]; height: number };
  maidenTower: {
    center: [number, number];
    radius: number;
    height: number;
    /** Middle of the buttress's flat end, and the end's width. */
    buttressEnd: [number, number];
    buttressEndWidth: number;
    /** Footprint including the buttress, for collision. */
    outline: number[];
  };
  /** The Old City (Icherisheher) outline, a closed ring. */
  oldCity: number[];
  oldCityWall: {
    thickness: number;
    /** The outer face of the wall, as an open polyline. */
    line: number[];
    towers: WallTower[];
    openings: WallOpening[];
  };
  palace: {
    /** The compound wall around the palace, a closed ring. */
    enclosure: number[];
    enclosureOpenings: WallOpening[];
    buildings: { id: number; role: string; ring: number[] }[];
  };
  /** Skyline towers east of the center, each drawn with its own profile. */
  sculpted: { id: number; name: string; kind: SculptedKind; height: number; ring: number[] }[];
  /** The Crescent Hotel's footprint (the arch's long side runs along it). */
  crescentHotel: { ring: number[]; height: number };
  /** The rest of the Crescent Development (crescent.json, loaded alongside; absent if missing). */
  crescent?: CrescentData;
  /** Deniz Mall on the Boulevard (deniz-mall.json, loaded alongside; absent if missing). */
  denizMall?: DenizMallData;
  /** Victory Park (victory-park.json, loaded alongside; absent if missing). */
  victoryPark?: VictoryParkData;
  crystalHall: { ring: number[]; height: number };
  flagSquare: {
    pole: [number, number];
    /** Meters from the pole's base. */
    poleHeight: number;
    /** The raised upper section of the square. */
    platform: number[];
    /** Footprints of the two stone blocks flanking the main stairs (flat x, z). */
    blocks?: number[][];
  };
  eternalFlame: { center: [number, number]; ring: number[] };
  /** Headstones along Martyrs' Lane: flat [x, z, heading in degrees], heading turns +Z toward the path. */
  martyrsGraves: number[];
}

export type SculptedKind = 'crescent-city' | 'port-baku-north' | 'port-baku-south';

export async function loadLandmarkData(url: string): Promise<LandmarkData> {
  // The Crescent Development's extra data sits next to this file; the landmarks work without it.
  const crescent = loadCrescentData(url.replace(/[^/]*$/, 'crescent.json')).catch(() => undefined);
  const denizMall = loadDenizMallData(url.replace(/[^/]*$/, 'deniz-mall.json')).catch(() => undefined);
  const victoryPark = loadVictoryParkData(url.replace(/[^/]*$/, 'victory-park.json')).catch(() => undefined);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  const data = (await res.json()) as LandmarkData;
  data.crescent = await crescent;
  if (data.crescent) data.replaces.push(...data.crescent.replaces);
  data.denizMall = await denizMall;
  if (data.denizMall) data.replaces.push(...data.denizMall.replaces);
  data.victoryPark = await victoryPark;
  if (data.victoryPark) data.replaces.push(...data.victoryPark.replaces);
  return data;
}
