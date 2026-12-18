/**
 * Deniz Mall on the Boulevard, written by scripts/data/denizMall.ts to
 * public/data/deniz-mall.json.
 *
 * Coordinates are world meters (X east, Z south, origin at the Maiden Tower).
 * The ring is flat [x0, z0, x1, z1, ...], open and counterclockwise in x/z.
 */
export interface DenizMallData {
  version: 1;
  /** OSM building ids drawn by the landmark instead of the generic building code. */
  replaces: number[];
  /** The mall's mapped outline: the eight-pointed star its roof petals draw from above. */
  ring: number[];
}

export async function loadDenizMallData(url: string): Promise<DenizMallData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as DenizMallData;
}
