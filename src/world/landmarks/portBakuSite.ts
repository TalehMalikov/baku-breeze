import type { V2 } from './meshBuilder';
import { ringArea } from './meshBuilder';

/**
 * Port Baku (Neftçilər prospekti 151-153, by Pasha Construction, 2011-2014),
 * on the eastern seafront north of the Crescent Development. Outlines are
 * OpenStreetMap's, in world meters (X east, Z south).
 */

/** OSM buildings drawn by the Port Baku landmark instead of the generic building code. */
export const PORT_BAKU_REPLACED: readonly number[] = [
  286020273, // Port Baku Mall
  153131528, // Port Baku Residence (mapped as "Port Baku Towers", three blocks joined at the back)
  152991868, // the "Port Baku" shop gallery round the South Tower
  1073351954, // Port Baku Walk
  1334507587, // Port Baku Walk
];

/** Port Baku Mall: the rounded front on Neftçilər and the two wings between the Residence's blocks. */
export const MALL_RING: V2[] = [
  [1884.9, -1000.5], [1891.5, -992], [1901.6, -983.6], [1913.5, -975.4], [1925.2, -969.1], [1936.8, -965.3], [1946.7, -963.1],
  [1959.6, -961.6], [1971.6, -962.1], [1985, -963.2], [1999.5, -967.9], [2014.6, -976.2], [2024.2, -983], [2035, -992.6],
  [2029.5, -1012.7], [1996.2, -1004.2], [1963.8, -1128.7], [1941, -1122.8], [1970.3, -1010.3], [1939.6, -1002.3], [1910.4, -1115.6],
  [1884.2, -1108.9], [1910.4, -1007],
];
/** Points of {@link MALL_RING} along the rounded front, west to east. */
export const MALL_FRONT: V2[] = MALL_RING.slice(0, 14);

/**
 * The Residence (Broadway Malyan, 2013): three blocks running north from the
 * mall, their backs joined along Üzeyir Hacıbəyli. Each block, west to east, as
 * its south edge (at the mall) and the far end of its long sides.
 */
export const RESIDENCE_RING: V2[] = [
  [1848.3, -1142.5], [1884.9, -1000.5], [1910.4, -1007], [1884.2, -1108.9], [1910.4, -1115.6], [1939.6, -1002.3], [1970.3, -1010.3],
  [1941, -1122.8], [1963.8, -1128.7], [1996.2, -1004.2], [2029.5, -1012.7], [1987, -1177.9],
];

/** The "Port Baku" gallery of shops (three storeys) wrapped round the South Tower. */
export const GALLERY_RING: V2[] = [
  [2077.6, -989], [2185.6, -1061.6], [2185.1, -1063.7], [2180, -1084.3], [2165.8, -1142.6], [2038.2, -1111.1], [2063.3, -1001.1],
];

/** Port Baku Walk: two low blocks of restaurants along a pedestrian lane, north of Üzeyir Hacıbəyli. */
export const WALK_RINGS: V2[][] = [
  [
    [2165.4, -1331.1], [2148.7, -1365.1], [2125.2, -1392.2], [2107.7, -1414.1], [2103.5, -1423.8], [2090.1, -1426], [2087.9, -1430.7],
    [2107.4, -1438.9], [2115.2, -1416.6], [2159.2, -1376.1], [2180, -1334.6], [2167.9, -1332.3],
  ],
  [[2169.9, -1329.7], [2175.2, -1318.1], [2186.2, -1311.5], [2227, -1322.1], [2233.8, -1298.1], [2252.9, -1302.8], [2240, -1349.2]],
];

/** Port Baku Park (OSM's leisure=park), between the gallery and Victory Park. */
export const PARK_RING: V2[] = [
  [2103.8, -957.2], [2113.9, -960.6], [2122.8, -962.7], [2129.3, -966.7], [2133.1, -969.2], [2157.8, -985.2], [2215.8, -1021.2],
  [2238.4, -1035.4], [2259.3, -1048], [2278.7, -1059.4], [2282.5, -1063.2], [2282.9, -1072.8], [2286.6, -1075.7], [2293.5, -1079.3],
  [2301.9, -1084.1], [2311.7, -1086.3], [2325.6, -1086.7], [2341.2, -1083.6], [2348.9, -1080.5], [2361.3, -1072.7], [2366.4, -1067.7],
  [2375.2, -1053.6], [2385.4, -1032], [2392, -1009.7], [2396, -991.8], [2399.4, -971.3], [2398, -962.9], [2393.2, -954.2],
  [2383.2, -949.4], [2371.5, -945.8], [2355.2, -942], [2320.9, -933], [2311, -928.8], [2287.3, -916.6], [2233.1, -911.4],
  [2180.1, -906.4], [2137.4, -902.3], [2118.6, -894.2], [2110.7, -904.3], [2105, -912.3], [2101.2, -924.2], [2098.7, -940.4],
  [2098.9, -946.2],
];

/** The ring of six curved pools in the park (OSM's water outlines), round a lawn island. */
export const PARK_POOLS: V2[][] = [
  [[2318.7, -964.1], [2322.7, -969.5], [2323.9, -972.6], [2324.6, -979.3], [2324.1, -982.6], [2328, -983.6], [2328.5, -980.9], [2328.4, -975.5], [2326.1, -967.7], [2323.2, -963.2], [2319.3, -959.4]],
  [[2313.6, -959.6], [2313.4, -954.9], [2308.4, -953], [2300.5, -952.3], [2295.2, -953.1], [2292.1, -954.5], [2294.1, -957.7], [2298.5, -956.5], [2303, -956.2], [2309.6, -957.6]],
  [[2313.6, -1002.8], [2319.2, -999.4], [2322.9, -995.6], [2325.5, -991.4], [2327.4, -985.6], [2323.8, -984.9], [2322.6, -988.6], [2319.4, -993.8], [2314.6, -997.8], [2311.8, -999.2]],
  [[2284.6, -998.8], [2285, -994.2], [2281.8, -989.4], [2279.9, -984], [2279.4, -978.3], [2279.7, -975.3], [2276.2, -975], [2276, -981.5], [2277.4, -987.9], [2280.3, -993.8]],
  [[2276.7, -972.8], [2280.1, -973.7], [2281.7, -968.8], [2284.2, -964.6], [2287.7, -961.1], [2292, -958.4], [2290.3, -955.3], [2285.5, -958.4], [2281.4, -962.5], [2278.5, -967.4]],
  [[2311.3, -1003.5], [2310.1, -1000.2], [2305.6, -1001.5], [2301, -1001.8], [2296.5, -1001.2], [2291.4, -999.2], [2290.7, -1002.8], [2295.7, -1004.5], [2300.9, -1005.3], [2306.2, -1004.9]],
];
/** The middle of the pools' ring. */
export const POOL_CENTER: V2 = [2302.2, -978.8];

/** The park's paved square west of the pools (OSM's place=square / pedestrian area). */
export const PARK_PLAZA: V2[] = [[2285.4, -958.1], [2292.8, -953.7], [2298.9, -952.1], [2299.3, -946.3], [2296.3, -945.9], [2295, -946], [2293.7, -947.5], [2292.5, -947], [2292.2, -946.2], [2293, -944.1], [2294.3, -944.3], [2294.5, -943.7], [2294.3, -939.6], [2292.5, -936], [2290.8, -934], [2287.3, -931.5], [2285.6, -930.9], [2286, -931.9], [2282.6, -935.5], [2280.3, -934.9], [2279, -935.4], [2278.3, -936.4], [2278.3, -938], [2273.3, -938.6], [2273.5, -937], [2272.7, -936.8], [2272.3, -943.5], [2272.5, -945.9], [2273.8, -948.6], [2277.5, -952.5], [2278, -952.8], [2279.2, -951.3], [2280.3, -951.2], [2281.2, -952.2], [2281.4, -953.2], [2280.3, -954.5], [2278.7, -954.8], [2276.2, -957.2], [2268.5, -959.6], [2267.2, -959.5], [2263.4, -976.6], [2260.1, -987.5], [2256, -995.7], [2253.3, -998], [2252.5, -1001.9], [2250.8, -1005.5], [2248.2, -1008.5], [2245.1, -1010.9], [2241.4, -1012.5], [2237.5, -1013.1], [2233.5, -1012.8], [2229.7, -1011.5], [2226.3, -1009.4], [2219.5, -1014.9], [2215.8, -1021.2], [2238.4, -1035.4], [2242.4, -1029.7], [2247.2, -1027.3], [2260.2, -1018.2], [2261.8, -1009.8], [2270.4, -991], [2276.1, -985], [2275.6, -978.2], [2275.9, -974.9], [2278.2, -967.2], [2281.2, -962.3]];

/** Fashion Avenue: the paved walk down the gallery's west side and along its shop fronts facing the park. */
export const FASHION_AVENUE: V2[] = [[2017, -1135.9], [2043.2, -1034], [2050.8, -1031.1], [2063, -993.7], [2077, -986.3], [2185.4, -1057.7], [2192.8, -1059]];

/** Counterclockwise in x/z (positive ring area), as the builders expect. */
export function ccw(ring: V2[]): V2[] {
  return ringArea(ring) < 0 ? ring.slice().reverse() : ring;
}

export function insideRing(x: number, z: number, ring: readonly V2[]): boolean {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/** Distance from a point to a segment. */
export function segDist(x: number, z: number, a: V2, b: V2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

/** Distance from a point to an open polyline. */
export function lineDist(x: number, z: number, line: readonly V2[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, segDist(x, z, line[i], line[i + 1]));
  return d;
}

/** Small deterministic hash in [0, 1). */
export function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
