/**
 * Victory Park (Zəfər Parkı, 2024) east of Port Baku, written by
 * scripts/data/victoryPark.ts to public/data/victory-park.json.
 *
 * Coordinates are world meters (X east, Z south, origin at the Maiden Tower).
 * Rings are flat [x0, z0, x1, z1, ...], open and counterclockwise in x/z.
 */
export interface VictoryParkData {
  version: 1;
  /** OSM building ids drawn by the landmark instead of the generic building code. */
  replaces: number[];
  /** The park's axis, a unit vector in x/z from the arch toward the far (east) end. */
  axis: [number, number];
  /** The Victory Arch: the middle of its mapped footprint. */
  arch: [number, number];
  /** The Victory Museum under its round roof lawn: middle and the lawn's radius. */
  museum: { center: [number, number]; radius: number };
  /** The ornament paved into the roof lawn (a Karabakh carpet motif), and the monument's octagonal base. */
  ornament: number[];
  hub: number[];
  /** A round glass skylight in the lawn beside the museum. */
  skylight: { center: [number, number]; radius: number };
  /** The two triangular cascade pools between the museum and the fan of paths. */
  pools: number[][];
  /** The round plazas along the winding paths, each with a white sculpture. */
  plazas: { center: [number, number]; radius: number }[];
  /** The grass strips of the terraces east of the museum: white stone seats run along each. */
  terraces: number[][];
  /** The flagpole at the park's far end. */
  flag: [number, number];
  /** The empty lot east of the park (unmapped; a fenced building site), as a ring. */
  lot?: number[];
  /** The memorial garden's lawns either side of the flag (rows of stone blocks run north-south across them). */
  garden?: number[][];
}

export async function loadVictoryParkData(url: string): Promise<VictoryParkData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as VictoryParkData;
}
