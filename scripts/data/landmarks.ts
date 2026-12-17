/**
 * Extracts what the hand-built landmarks need from the raw OSM downloads:
 * footprints for the Flame Towers, the Maiden Tower and the Palace of the
 * Shirvanshahs, and the Old City wall (its line, towers and the openings where
 * streets pass through it). Writes public/data/landmarks-a.json.
 */
import { project } from '../../src/data/geo.ts';
import type { LandmarkData, WallOpening, WallTower } from '../../src/data/landmarkData.ts';
import { simplifyLine, type Pt } from './geometry.ts';
import { elementPolygons, parseLength, type OsmElement, type OverpassResult } from './osm.ts';

/** The Old City (Icherisheher) outline, which runs along the walls and their towers. */
export const OLD_CITY_ID = 152190481;

/** OSM ids of the landmark features (stable; checked against the data on every run). */
const IDS = {
  flameTowers: [253081850, 253082095, 253081914],
  /** The terraced podium between the Flame Towers. */
  flamePodium: 687226634,
  governmentHouse: 152809510,
  marriott: 153128834,
  maidenTower: 299418016,
  maidenTowerBody: 418164347,
  oldCity: OLD_CITY_ID,
  doubleGates: 4827120023,
  palaceEnclosure: 299450006,
  palace: {
    palace: 1311487140,
    divankhana: 1311487144,
    arcade: 1311487151,
    shahMosque: 299450765,
    familyTomb: 299450764,
    seyidYahya: 1311487146,
    keygubad: 1311487147,
    bathhouse: 1311487141,
  } as Record<string, number>,
  /** The north wall is also mapped as two long thin buildings; the wall model replaces them. */
  wallBuildings: [1502989778, 1502989779],
  crescentHotel: 901738189,
  crescentCity: 1067699501,
  portBakuNorth: 997697649,
  portBakuSouth: 152193991,
  crystalHall: 249204041,
  /** State Flag Square's raised upper section, mapped as one big building. */
  flagPlatform: 152301644,
  /** The two stone blocks flanking the main stairs up to the square (one carries its name in big letters). */
  flagBlocks: [249237683, 249237684],
  flagpole: 2632141262,
  eternalFlame: 249230198,
  martyrsLane: 8708379,
};

/**
 * Heights from published figures where OSM's are missing or out of date:
 * Port Baku Towers 167 m (North) and 120 m (South), Wikipedia "Port Baku
 * Towers"; Crystal Hall 24 m in the middle, Wikipedia "Baku Crystal Hall";
 * the flagpole 195 m from its base, Wikipedia "State Flag Square (Baku)".
 */
const HEIGHTS = { portBakuNorth: 167, portBakuSouth: 120, crystalHall: 24, flagpole: 195, flamePodium: 10.5 };
const GRAVE_SPACING = 1.9; // meters between headstones along Martyrs' Lane
const GRAVE_OFFSET = 1.1; // meters from the path's edge
const FLAME_CLEARANCE = 28; // meters: the plaza around the Eternal Flame has no graves

const WALL_THICKNESS = 3.5; // meters (Baku Fortress Wall: "a width of 3.5 meters")
const DOUBLE_GATES_WIDTH = 16; // the recess between the two flanking towers
const ROAD_DEFAULT_WIDTH: Record<string, number> = {
  primary: 12, secondary: 10, tertiary: 8, residential: 6, living_street: 5, unclassified: 6,
  pedestrian: 5, service: 4, footway: 2.5, path: 2, steps: 3, cycleway: 2,
};

type XZ = [number, number];

const round = (v: number) => Math.round(v * 100) / 100;
const flat = (pts: XZ[]) => pts.flatMap(([x, z]) => [round(x), round(z)]);

function wayPoints(el: OsmElement | undefined): XZ[] {
  if (!el || el.type !== 'way' || !el.geometry) throw new Error(`Landmark way ${el?.id} missing from the raw data`);
  return el.geometry.map((g) => {
    const { x, z } = project(g.lat, g.lon);
    return [x, z];
  });
}

/** Closed way as an open ring, counterclockwise in x/z (positive shoelace area), like CityData. */
function ringOf(el: OsmElement | undefined): XZ[] {
  const pts = wayPoints(el);
  pts.pop();
  return area(pts) < 0 ? pts.reverse() : pts;
}

function area(r: XZ[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}

function inside(p: XZ, ring: XZ[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

function turnDegrees(p: XZ, c: XZ, n: XZ): number {
  let t = Math.atan2(n[1] - c[1], n[0] - c[0]) - Math.atan2(c[1] - p[1], c[0] - p[0]);
  while (t > Math.PI) t -= 2 * Math.PI;
  while (t < -Math.PI) t += 2 * Math.PI;
  return (t * 180) / Math.PI;
}

/**
 * Splits the Old City outline into the wall's base line and its towers. The
 * towers are drawn as small semicircles bulging out of the outline: a sharp
 * outward turn, two or more inward turns around the curve, and a sharp turn back.
 */
function wallFromOutline(outline: XZ[]): { line: XZ[]; towers: WallTower[] } {
  const n = outline.length;
  // For a ring counterclockwise in x/z the inside is on the left, so an outward bump turns right (negative).
  const orient = area(outline) > 0 ? 1 : -1;
  const turn = (i: number) =>
    -orient * turnDegrees(outline[(i - 1 + n) % n], outline[i], outline[(i + 1) % n]);
  const isEntry = (i: number) => turn(i) > 45;

  const towers: WallTower[] = [];
  const bumpVertex = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!isEntry(i)) continue;
    let k = i + 1;
    while (k - i < 12 && turn(k % n) < 0) k++;
    const inner = k - i - 1;
    if (inner < 2 || !isEntry(k % n)) continue;
    const a = outline[i];
    const b = outline[k % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1.5 || len > 14) continue;
    // Outward normal of the chord: (dz, -dx) for a ring counterclockwise in x/z.
    const nx = (orient * (b[1] - a[1])) / len;
    const nz = (orient * -(b[0] - a[0])) / len;
    let depth = 0;
    for (let m = i + 1; m < k; m++) {
      const p = outline[m % n];
      depth = Math.max(depth, (p[0] - a[0]) * nx + (p[1] - a[1]) * nz);
      bumpVertex[m % n] = 1;
    }
    if (depth < 0.8) continue;
    towers.push({ x: round((a[0] + b[0]) / 2), z: round((a[1] + b[1]) / 2), nx: round(nx), nz: round(nz), r: round(len / 2), depth: round(depth) });
    i = k - 1;
  }

  // The wall runs along the stretch of outline that has towers: from the first
  // tower to the last, the long way round (the seaward wall was demolished in the 1800s).
  const towerVertices: number[] = [];
  for (let i = 0; i < n; i++) if (bumpVertex[i]) towerVertices.push(i);
  // Find the largest gap between tower vertices around the ring; the wall is everything else.
  let gapStart = 0;
  let gapLen = -1;
  for (let t = 0; t < towerVertices.length; t++) {
    const a = towerVertices[t];
    const b = towerVertices[(t + 1) % towerVertices.length];
    const len = (b - a + n) % n;
    if (len > gapLen) {
      gapLen = len;
      gapStart = a;
    }
  }
  const first = (gapStart + gapLen) % n;
  const line: XZ[] = [];
  // Step back one vertex to the entry point of the first tower, and on to the exit of the last.
  for (let m = -1; m <= (gapStart - first + n) % n + 1; m++) {
    const i = (first + m + n) % n;
    if (!bumpVertex[i]) line.push(outline[i]);
  }
  // Drop small jogs (like the recess in front of the Double Gates).
  const simple = simplifyLine(line.map(([x, z]) => [x, z] as Pt), 0.9).map(([x, z]) => [x, z] as XZ);
  return { line: simple, towers };
}

/** Distance along a polyline to the projection of a point, and the distance off it. */
function project1(line: XZ[], p: XZ): { s: number; d: number } {
  let best = { s: 0, d: Infinity };
  let s0 = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i];
    const [bx, bz] = line[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / len2));
    const d = Math.hypot(ax + dx * t - p[0], az + dz * t - p[1]);
    if (d < best.d) best = { s: s0 + t * Math.sqrt(len2), d };
    s0 += Math.sqrt(len2);
  }
  return best;
}

/** Where streets and paths cross a line (a wall), with their widths, merged when close. */
function crossings(line: XZ[], elements: OsmElement[], closed: boolean): { s: number; width: number; cls: string }[] {
  const pts = closed ? [...line, line[0]] : line;
  const found: { s: number; width: number; cls: string }[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !el.tags?.highway || !el.geometry) continue;
    const t = el.tags;
    const cls = t.highway;
    if (!(cls in ROAD_DEFAULT_WIDTH) || t.area === 'yes' || t.tunnel === 'yes' || t.bridge === 'yes') continue;
    const width = parseLength(t.width) ?? ROAD_DEFAULT_WIDTH[cls];
    const road = wayPoints(el);
    let s0 = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const segLen = Math.hypot(bx - ax, bz - az);
      for (let j = 0; j + 1 < road.length; j++) {
        const [cx, cz] = road[j];
        const [dx, dz] = road[j + 1];
        const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
        if (Math.abs(den) < 1e-9) continue;
        const u = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
        const v = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1) found.push({ s: s0 + u * segLen, width, cls });
      }
      s0 += segLen;
    }
  }
  found.sort((a, b) => a.s - b.s);
  const merged: typeof found = [];
  for (const c of found) {
    const last = merged[merged.length - 1];
    if (last && c.s - last.s < 6) {
      if (c.width > last.width) Object.assign(last, { width: c.width, cls: c.cls });
      last.s = (last.s + c.s) / 2;
    } else merged.push({ ...c });
  }
  return merged;
}

function openingFor(c: { s: number; width: number; cls: string }): WallOpening {
  // Narrow streets pass under an arch; wide modern roads go through a breach.
  if (c.width > 7.5) return { s: round(c.s), width: round(c.width + 2), kind: 'gap' };
  return { s: round(c.s), width: round(Math.min(Math.max(c.width + 1, 3), 6)), kind: 'arch' };
}

export function processLandmarks(main: OverpassResult, extra: OverpassResult): LandmarkData {
  const byId = new Map<number, OsmElement>();
  for (const el of [...main.elements, ...extra.elements]) byId.set(el.id, el);
  const get = (id: number) => byId.get(id);

  // Flame Towers: footprints and heights from OSM.
  const flameTowers = IDS.flameTowers.map((id) => {
    const el = get(id);
    const height = parseLength(el?.tags?.height);
    if (!height) throw new Error(`Flame Tower ${id} has no height`);
    return { id, name: el?.tags?.name ?? '', height, ring: flat(ringOf(el)) };
  });

  // Maiden Tower: the round body (a building:part with height) and the full outline with its buttress.
  const body = ringOf(get(IDS.maidenTowerBody));
  const cx = body.reduce((s, p) => s + p[0], 0) / body.length;
  const cz = body.reduce((s, p) => s + p[1], 0) / body.length;
  const radius = body.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cz), 0) / body.length;
  const outline = ringOf(get(IDS.maidenTower));
  // The buttress end is the pair of outline points farthest from the center.
  const far = outline
    .map((p) => ({ p, d: Math.hypot(p[0] - cx, p[1] - cz) }))
    .sort((a, b) => b.d - a.d)
    .slice(0, 2)
    .map((e) => e.p);
  const end: XZ = [(far[0][0] + far[1][0]) / 2, (far[0][1] + far[1][1]) / 2];
  const maidenTower = {
    center: [round(cx), round(cz)] as [number, number],
    radius: round(radius),
    height: parseLength(get(IDS.maidenTowerBody)?.tags?.height) ?? 29.5,
    buttressEnd: [round(end[0]), round(end[1])] as [number, number],
    buttressEndWidth: round(Math.hypot(far[0][0] - far[1][0], far[0][1] - far[1][1])),
    outline: flat(outline),
  };

  // Old City wall.
  const oldCity = ringOf(get(IDS.oldCity));
  const { line, towers } = wallFromOutline(oldCity);
  const gateNode = get(IDS.doubleGates) as { lat?: number; lon?: number } | undefined;
  const openings: WallOpening[] = [];
  let gateS = -Infinity;
  if (gateNode?.lat !== undefined && gateNode.lon !== undefined) {
    const { x, z } = project(gateNode.lat, gateNode.lon);
    const { s, d } = project1(line, [x, z]);
    if (d < 8) {
      gateS = s;
      openings.push({ s: round(s), width: DOUBLE_GATES_WIDTH, kind: 'double', name: 'Double Gates (Qoşa Qala Qapısı)' });
    }
  }
  for (const c of crossings(line, main.elements, false)) {
    if (Math.abs(c.s - gateS) < DOUBLE_GATES_WIDTH / 2 + 3) continue;
    openings.push(openingFor(c));
  }
  openings.sort((a, b) => a.s - b.s);
  // Keep towers that sit on the built stretch of wall.
  const wallTowers = towers.filter((t) => project1(line, [t.x, t.z]).d < 3);

  // Palace of the Shirvanshahs.
  const enclosure = ringOf(get(IDS.palaceEnclosure));
  const palaceBuildings = Object.entries(IDS.palace).map(([role, id]) => ({ id, role, ring: flat(ringOf(get(id))) }));
  const enclosureOpenings = crossings(enclosure, main.elements, true).map((c) => ({
    s: round(c.s),
    width: round(Math.min(Math.max(c.width + 0.5, 2.5), 4)),
    kind: 'arch' as const,
  }));

  // Buildings the landmarks draw instead, plus any building:part inside them
  // (an outline with parts is drawn by its parts, like the Maiden Tower's body).
  const replaced = [IDS.maidenTower, ...IDS.flameTowers, ...IDS.wallBuildings, ...Object.values(IDS.palace)];
  const replacedRings = replaced.flatMap((id) => {
    const el = get(id);
    return el?.type === 'way' && el.geometry && el.tags?.building ? [ringOf(el)] : [];
  });
  const parts = main.elements.filter((el) => {
    if (el.type !== 'way' || !el.tags?.['building:part'] || !el.geometry) return false;
    const r = ringOf(el);
    const c: XZ = [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    return replacedRings.some((ring) => inside(c, ring));
  });

  // The skyline towers east of the center, each with its own shape.
  const heightOf = (id: number, fallback?: number) => {
    const h = fallback ?? parseLength(get(id)?.tags?.height);
    if (!h) throw new Error(`Landmark ${id} has no height`);
    return h;
  };
  const sculpted = [
    { id: IDS.crescentCity, kind: 'crescent-city' as const, height: heightOf(IDS.crescentCity) },
    { id: IDS.portBakuNorth, kind: 'port-baku-north' as const, height: HEIGHTS.portBakuNorth },
    { id: IDS.portBakuSouth, kind: 'port-baku-south' as const, height: HEIGHTS.portBakuSouth },
  ].map((t) => ({ ...t, name: get(t.id)?.tags?.name ?? '', ring: flat(ringOf(get(t.id))) }));
  const crescentHotel = { ring: flat(ringOf(get(IDS.crescentHotel))), height: heightOf(IDS.crescentHotel) };
  const crystalHall = { ring: flat(ringOf(get(IDS.crystalHall))), height: HEIGHTS.crystalHall };
  const flamePodium = { ring: flat(ringOf(get(IDS.flamePodium))), height: HEIGHTS.flamePodium };
  const governmentHouse = { ring: flat(ringOf(get(IDS.governmentHouse))) };
  const marriott = { ring: flat(ringOf(get(IDS.marriott))), height: heightOf(IDS.marriott) };

  // State Flag Square: the flagpole and the raised platform around it.
  const pole = get(IDS.flagpole) as { lat?: number; lon?: number } | undefined;
  if (pole?.lat === undefined || pole.lon === undefined) throw new Error('The State Flag Square flagpole is missing from the raw data');
  const polePos = project(pole.lat, pole.lon);
  const flagSquare = {
    pole: [round(polePos.x), round(polePos.z)] as [number, number],
    poleHeight: HEIGHTS.flagpole,
    platform: flat(simplifyLine(ringOf(get(IDS.flagPlatform)), 0.4)),
    blocks: IDS.flagBlocks.map((id) => flat(ringOf(get(id)))),
  };

  // Highland Park: the Eternal Flame memorial and the graves along Martyrs' Lane.
  const flame = ringOf(get(IDS.eternalFlame));
  const flameCenter: XZ = [flame.reduce((a, p) => a + p[0], 0) / flame.length, flame.reduce((a, p) => a + p[1], 0) / flame.length];
  const lane = get(IDS.martyrsLane);
  const laneRings: XZ[][] = lane ? elementPolygons(lane).map((poly) => poly[0].map(([x, n]) => [x, -n] as XZ)) : [];
  const graves: number[] = [];
  const placed: XZ[] = [];
  for (const el of main.elements) {
    const cls = el.tags?.highway;
    if (el.type !== 'way' || !el.geometry || !cls || !['footway', 'pedestrian', 'path'].includes(cls)) continue;
    const pts = wayPoints(el);
    const inLane = pts.filter((p) => laneRings.some((r) => inside(p, r))).length;
    if (inLane < pts.length * 0.8) continue;
    const half = (parseLength(el.tags?.width) ?? ROAD_DEFAULT_WIDTH[cls] ?? 2.5) / 2;
    let carry = GRAVE_SPACING / 2;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const ux = (b[0] - a[0]) / len;
      const uz = (b[1] - a[1]) / len;
      let d = carry;
      for (; d < len; d += GRAVE_SPACING) {
        for (const side of [1, -1]) {
          const off = half + GRAVE_OFFSET;
          const g: XZ = [a[0] + ux * d - uz * off * side, a[1] + uz * d + ux * off * side];
          if (!laneRings.some((r) => inside(g, r))) continue;
          if (Math.hypot(g[0] - flameCenter[0], g[1] - flameCenter[1]) < FLAME_CLEARANCE) continue;
          if (placed.some((q) => Math.hypot(q[0] - g[0], q[1] - g[1]) < GRAVE_SPACING * 0.8)) continue;
          // Headstones face the path: heading turns local +Z toward it.
          const heading = Math.round((Math.atan2(uz * side, -ux * side) * 180) / Math.PI);
          graves.push(round(g[0]), round(g[1]), heading);
          placed.push(g);
        }
      }
      carry = d - len;
    }
  }

  return {
    version: 1,
    replaces: [...replaced, ...parts.map((el) => el.id), IDS.crescentHotel, ...sculpted.map((t) => t.id), IDS.crystalHall, IDS.flagPlatform, ...IDS.flagBlocks, IDS.eternalFlame, IDS.flamePodium, IDS.governmentHouse, IDS.marriott],
    flameTowers,
    flamePodium,
    governmentHouse,
    marriott,
    maidenTower,
    oldCity: flat(simplifyLine(oldCity, 0.5)),
    oldCityWall: { thickness: WALL_THICKNESS, line: flat(line), towers: wallTowers, openings },
    palace: { enclosure: flat(enclosure), enclosureOpenings, buildings: palaceBuildings },
    sculpted,
    crescentHotel,
    crystalHall,
    flagSquare,
    eternalFlame: { center: [round(flameCenter[0]), round(flameCenter[1])] as [number, number], ring: flat(flame) },
    martyrsGraves: graves,
  };
}
