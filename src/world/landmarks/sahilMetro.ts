import { CanvasTexture, DoubleSide, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import type { Building, CityData } from '../../data/cityData';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { clearFurniture } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { clearTrees } from '../trees';
import { paneGlass, steelMaterial } from './highlandMaterials';
import { MeshBuilder, type V2, type V3 } from './meshBuilder';
import { rod } from './metroPyramid';
import { nearOnly } from './nearOnly';
import { stoneMaterial } from './stone';

/**
 * Sahil metro station and the building over it (photos: Commons "Sahil
 * bağından Üzeyir Hacıbəyov və Bülbül küçələrinin kəsişməsi", 2018, and the
 * Bülbül Avenue crowd photos of 2020). The station has no pavilion of its own:
 * its vestibule is in the ground floor of the beige stone block on the
 * south-west corner of Bülbül Avenue and Üzeyir Hacıbəyli Street, the "Sahil
 * İncisi" with the Sahil shopping centre (OSM relation 3793136). The way in is
 * on Bülbül Avenue (OSM node 11760387618), the way out on Üzeyir Hacıbəyli
 * Street (node 5158432039), each a granite portal with glass doors under a
 * canopy, the blue BAKI METROPOLİTENİ sign with the red M and a lit M blade
 * sign over the pavement.
 *
 * The block itself is drawn by the city's building code: DriveAtBaku's map
 * paves over its outline (it keeps only the two small buildings in the
 * courtyard), so the city draws OSM's outline in four parts of its own
 * heights: the twelve-storey corner pavilion, the wings along both streets,
 * and the lower old houses at the west end. The pavilion carries the arched
 * gable over its cut corner, two cupolas and the red script letters on its
 * roof ("Sahil" over Bülbül, "İncisi" over Üzeyir Hacıbəyli).
 */

/** OSM's outline of the block over the station (a multipolygon with a light well). */
export const SAHIL_BUILDING = 3793136;

/**
 * The block's parts in decimeters (OSM's points, cut at the corner pavilion's
 * ends and where the old houses begin), counterclockwise like OSM's ring. The
 * ids are made up, picked so the facade code gives the parts the right look:
 * beige stone, white-framed bay windows and belts every four storeys on the
 * new building; flat roofs; a limestone mansion front on the old houses.
 */
const PARTS: { id: number; height: number; style: number; rings: number[][] }[] = [
  // The corner pavilion: twelve storeys (as the photos count them) over the station.
  { id: 2000001769, height: 430, style: 4, rings: [[5844, -6529, 6123, -6651, 6178, -6632, 6315, -6314, 6179, -6255, 6089, -6464, 5914, -6386]] },
  // Its wing down Bülbül Avenue, a storey and a half lower.
  { id: 2000051732, height: 365, style: 4, rings: [[6315, -6314, 6405, -6107, 6268, -6048, 6179, -6255]] },
  // Its wing along Üzeyir Hacıbəyli Street.
  { id: 2000032878, height: 332, style: 4, rings: [[5283, -6279, 5844, -6529, 5914, -6386, 5791, -6334, 5828, -6250, 5382, -6055]] },
  // The old houses at the west end, round the light well.
  {
    id: 2000000406,
    height: 180,
    style: 1,
    rings: [
      [4895, -6107, 5283, -6279, 5382, -6055, 5502, -5747, 5017, -5559, 4873, -6065],
      [5140, -5898, 5100, -5882, 5119, -5837, 5106, -5832, 5125, -5785, 5334, -5871, 5265, -6038, 5209, -6015, 5223, -5980, 5123, -5939],
    ],
  },
];

/** Where the facade code puts a part's walls: its lowest ground, a little sunk (as buildings.ts does). */
const SINK = 0.1;

/** The corner pavilion's ring and its points that matter, world meters. */
const CORNER_W: V2 = [612.3, -665.1]; // the cut corner's west end, on Üzeyir Hacıbəyli
const CORNER_E: V2 = [617.8, -663.2]; // its east end, on Bülbül
const ENTRANCE: V2 = [631.5, -631.4]; // the way in (OSM node 11760387618), on the Bülbül front
const EXIT: V2 = [584.4, -652.9]; // the way out (OSM node 5158432039), on the Üzeyir Hacıbəyli front
const BULBUL_END: V2 = [640.5, -610.7]; // the Bülbül wing's south end

/**
 * The parts to draw instead of OSM's single outline, or none if the data has no
 * such building. Phones keep the plain outline (no more geometry there).
 */
export function sahilParts(data: CityData): Building[] {
  if (QUALITY.low) return [];
  const original = data.buildings.find((b) => b[0] === SAHIL_BUILDING);
  if (!original) return [];
  const k = data.precision / 10;
  return PARTS.map((p) => [p.id, Math.round(p.height * k), 0, original[3], p.rings.map((r) => r.map((v) => Math.round(v * k))), p.style] as Building);
}

/** The pavilion's ring in meters, for its height above the ground. */
const pavilionRing = (): number[] => PARTS[0].rings[0].map((v) => v / 10);

function unit(a: V2, b: V2): V2 {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/** A frame on a front: u along it from `o`, out of the wall (to its right, the street) by `out`. */
interface Front {
  o: V2;
  a: V2;
  n: V2;
}
const frontAt = (o: V2, a: V2): Front => ({ o, a, n: [a[1], -a[0]] });
const at = (f: Front, u: number, out: number): V2 => [f.o[0] + f.a[0] * u + f.n[0] * out, f.o[1] + f.a[1] * u + f.n[1] * out];
const angleOf = (f: Front) => Math.atan2(f.a[1], f.a[0]);

/**
 * A flat sign on a front, facing the street: u0..u1 along it, y0..y1 high,
 * `out` from the wall, showing the atlas rows v0..v1. Seen from the street, u
 * runs to the left, so the texture runs from u1 to u0.
 */
function signFace(mb: MeshBuilder, f: Front, u0: number, u1: number, y0: number, y1: number, out: number, v0: number, v1: number): void {
  const a = at(f, u0, out);
  const b = at(f, u1, out);
  mb.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [f.n[0], 0, f.n[1]], [[1, v0], [0, v0], [0, v1], [1, v1]]);
}

/**
 * The atlas for the metro's signs, four rows: the entrance's band (BAKI
 * METROPOLİTENİ, the M, SAHİL), the exit's (ÇIXIŞ, the M, SAHİL), and the
 * blade sign's M (both faces) in the last two rows' left half.
 */
function metroSignMaterial(): MeshStandardMaterial {
  const W = 1024;
  const R = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = R * 4;
  const g = canvas.getContext('2d')!;
  const disc = (x: number, y: number, r: number) => {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d42a2a';
    g.font = `bold ${Math.round(r * 1.45)}px Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('M', x, y + r * 0.06);
  };
  const band = (row: number, left: string, right: string) => {
    const y = row * R;
    g.fillStyle = '#163a6b';
    g.fillRect(0, y, W, R);
    g.fillStyle = '#e8edf3';
    g.fillRect(0, y + 4, W, 3);
    g.fillRect(0, y + R - 7, W, 3);
    disc(76, y + R / 2, 44);
    g.fillStyle = '#ffffff';
    g.font = 'bold 42px Arial, sans-serif';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(left, 140, y + R / 2 + 2, 560);
    g.textAlign = 'right';
    g.font = 'bold 62px Arial, sans-serif';
    g.fillText(right, W - 34, y + R / 2 + 3, 280);
  };
  // Canvas rows from the top; the texture's v runs from the bottom (flipY), so row 0 is v 0.75..1.
  band(0, 'BAKI METROPOLİTENİ', 'SAHİL');
  band(1, 'ÇIXIŞ  ·  EXIT', 'SAHİL');
  // The blade sign: a white square with the red M, in a dark frame.
  g.fillStyle = '#2b2f33';
  g.fillRect(0, R * 2, R * 2, R * 2);
  g.fillStyle = '#f4f4f2';
  g.fillRect(10, R * 2 + 10, R * 2 - 20, R * 2 - 20);
  g.fillStyle = '#d42a2a';
  g.font = 'bold 200px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('M', R, R * 3 + 12);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const material = new MeshStandardMaterial({ map, roughness: 0.45, metalness: 0 });
  patchMaterial(material, 'sahil-sign-night', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.9 * cityLights;');
  });
  return material;
}

/** Atlas rows (v from the bottom of the texture). */
const ROW = { entrance: [0.75, 1], exit: [0.5, 0.75] } as const;
const BLADE: [number, number, number, number] = [0, 0.25, 0, 0.5]; // u0, u1, v0, v1

/**
 * The red script letters on the pavilion's roof, "Sahil" over "İncisi" in two
 * rows of one texture, cut out of the canvas; they glow neon red after dark.
 */
function scriptMaterial(): MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const g = canvas.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  for (const [text, y] of [
    ['Sahil', 128],
    ['İncisi', 384],
  ] as [string, number][]) {
    // As large as fits the row (the fallback fonts differ in width).
    const font = (px: number) => `italic bold ${px}px "Brush Script MT", "Segoe Script", "Lucida Handwriting", cursive`;
    g.font = font(230);
    const px = Math.min(230, Math.floor((230 * 980) / Math.max(g.measureText(text).width, 1)));
    g.font = font(px);
    g.lineWidth = 14;
    g.strokeStyle = '#f3d9d9';
    g.strokeText(text, 512, y);
    g.fillStyle = '#c8243f';
    g.fillText(text, 512, y);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const material = new MeshStandardMaterial({ map, roughness: 0.4, metalness: 0.1, alphaTest: 0.5, side: DoubleSide });
  patchMaterial(material, 'sahil-script-night', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.6, 0.5, 0.6 ) * 1.4 * cityLights;');
  });
  return material;
}

/**
 * A portal on a front, centered at `o`: a frame of polished dark granite
 * standing a meter and a bit out of the wall (piers and a deep lintel), glass
 * doors set back in it, a thin steel canopy over the pavement on two ties,
 * the sign band across the lintel and a lit M blade sign off one pier.
 */
function portal(
  f: Front,
  width: number,
  g: number,
  row: readonly [number, number],
  parts: { granite: MeshBuilder; glass: MeshBuilder; steel: MeshBuilder; sign: MeshBuilder },
  blade: boolean,
): void {
  const { granite, glass, steel, sign } = parts;
  const ang = angleOf(f);
  const half = width / 2;
  const depth = 1.3; // how far the frame stands out of the wall
  const doorTop = g + 3.5;
  const lintelTop = g + 4.75;
  // Piers either side, and the lintel across (its underside shows).
  for (const s of [-1, 1]) {
    const c = at(f, s * (half + 0.4), depth / 2);
    granite.box(c[0], c[1], g - 0.3, lintelTop, 0.8, depth, ang);
  }
  const l = at(f, 0, depth / 2);
  granite.box(l[0], l[1], doorTop, lintelTop, width + 0.02, depth, ang, true);
  // A thin cap along the lintel's top edge.
  const cap = at(f, 0, depth / 2 + 0.05);
  granite.box(cap[0], cap[1], lintelTop, lintelTop + 0.12, width + 1.8, depth + 0.1, ang);
  // The step: a granite threshold across the doors and out onto the pavement.
  const t = at(f, 0, depth / 2 + 0.3);
  granite.box(t[0], t[1], g - 0.3, g + 0.08, width + 1.6, depth + 0.6, ang);
  // The doors: glass across the opening, set back in the frame.
  const inset = depth - 0.45;
  const a = at(f, -half, inset);
  const b = at(f, half, inset);
  glass.wall(a[0], a[1], b[0], b[1], g + 0.08, doorTop, g + 0.08, doorTop);
  // Door frames: a mullion every 1.8 m or so and a transom at 2.5 m.
  const n = Math.max(2, Math.round(width / 1.8));
  for (let i = 0; i <= n; i++) {
    const m = at(f, -half + (width * i) / n, inset + 0.05);
    steel.box(m[0], m[1], g + 0.08, doorTop, 0.09, 0.1, ang);
  }
  const tr = at(f, 0, inset + 0.05);
  steel.box(tr[0], tr[1], g + 2.45, g + 2.55, width, 0.1, ang);
  // The canopy: a thin steel plate reaching over the pavement from the lintel's foot, tied back above it.
  const reach = 1.9;
  const cp = at(f, 0, depth + reach / 2);
  steel.box(cp[0], cp[1], doorTop + 0.02, doorTop + 0.2, width + 1.6, reach, ang, true);
  for (const s of [-1, 1]) {
    const w0 = at(f, s * (half - 0.3), depth);
    const w1 = at(f, s * (half - 0.3), depth + reach - 0.12);
    rod(steel, [w0[0], lintelTop - 0.1, w0[1]], [w1[0], doorTop + 0.2, w1[1]], 0.03);
  }
  // The sign band on the lintel's face.
  signFace(sign, f, -half - 0.6, half + 0.6, doorTop + 0.28, lintelTop - 0.1, depth + 0.012, row[0], row[1]);
  if (!blade) return;
  // The blade sign: a lit box standing out from the pier's face over the pavement, the M on both faces.
  const bu = half + 0.4;
  const y0 = lintelTop + 0.45;
  const y1 = y0 + 1.25;
  const bc = at(f, bu, depth + 0.75);
  steel.box(bc[0], bc[1], y0 - 0.06, y1 + 0.06, 0.26, 1.37, ang);
  const arm = at(f, bu, depth / 2);
  steel.box(arm[0], arm[1], y0 + 0.5, y0 + 0.62, 0.12, depth + 0.1, ang);
  for (const side of [-1, 1]) {
    const p0 = at(f, bu + side * 0.135, depth + 0.12);
    const p1 = at(f, bu + side * 0.135, depth + 1.37);
    const nrm: V3 = [f.a[0] * side, 0, f.a[1] * side];
    // The texture's left edge on the viewer's left: by the wall seen from +a, out over the street from -a.
    const [q0, q1] = side > 0 ? [p0, p1] : [p1, p0];
    sign.face([[q0[0], y0, q0[1]], [q1[0], y0, q1[1]], [q1[0], y1, q1[1]], [q0[0], y1, q0[1]]], nrm, [[BLADE[0], BLADE[2]], [BLADE[1], BLADE[2]], [BLADE[1], BLADE[3]], [BLADE[0], BLADE[3]]]);
  }
}

export function createSahilMetro(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'sahil-metro';
  const footprints: Footprint[] = [];
  if (QUALITY.low) return { group, footprints };

  // Nothing of the city's (trees, lamps, benches) stands inside the block's walls.
  const rings = PARTS.map((p) => p.rings[0].map((v) => v / 10));
  const inBlock = (x: number, z: number) => rings.some((r) => insideFlat(x, z, r));
  clearTrees(inBlock);
  clearFurniture(inBlock);

  const granite = new MeshBuilder();
  granite.floodlit = false;
  const glass = new MeshBuilder();
  glass.floodlit = false;
  const steel = new MeshBuilder();
  steel.floodlit = false;
  const sign = new MeshBuilder();
  sign.floodlit = false;
  const parts = { granite, glass, steel, sign };

  // The way in on Bülbül Avenue and the way out on Üzeyir Hacıbəyli Street.
  const bulbul = frontAt(ENTRANCE, unit(CORNER_E, BULBUL_END));
  portal(bulbul, 7.2, terrain.heightAt(...at(bulbul, 0, 1.5)), ROW.entrance, parts, true);
  const hacibeyli = frontAt(EXIT, unit(EXIT, CORNER_W));
  portal(hacibeyli, 5.4, terrain.heightAt(...at(hacibeyli, 0, 1.5)), ROW.exit, parts, true);

  // The pavilion's crown: on its roof (as high as the facade code makes it).
  const pavilion = pavilionRing();
  const top = terrain.minHeightUnder(pavilion) - SINK + PARTS[0].height / 10;
  const crown = crownOf(top, bulbul, hacibeyli);

  const graniteMesh = new Mesh(granite.build(), new MeshStandardMaterial({ color: 0x3a3836, roughness: 0.28, metalness: 0.1 }));
  graniteMesh.name = 'sahil-metro-granite';
  graniteMesh.castShadow = graniteMesh.receiveShadow = true;
  const glassMesh = new Mesh(
    glass.build(),
    paneGlass({ tint: 0x3f4d52, pane: [1.8, 2.5], mullion: 0.02, frame: [0.55, 0.57, 0.58], night: 1.3, nightFade: 4, reflection: 0.8 }),
  );
  glassMesh.name = 'sahil-metro-doors';
  const steelMesh = new Mesh(steel.build(), steelMaterial(0xb9bec2));
  steelMesh.name = 'sahil-metro-steel';
  steelMesh.castShadow = steelMesh.receiveShadow = true;
  const signMesh = new Mesh(sign.build(), metroSignMaterial());
  signMesh.name = 'sahil-metro-signs';
  // The portals are small: drawn near the camera only.
  group.add(nearOnly(graniteMesh, 700, 250), nearOnly(glassMesh, 500, 200), nearOnly(steelMesh, 500, 200), nearOnly(signMesh, 700, 250));
  // The crown stands out over the roofs from afar; the letters fade into the haze sooner.
  group.add(...crown.map((m) => nearOnly(m, m.name === 'sahil-metro-letters' ? 1100 : 1700, 0)));
  return { group, footprints };
}

/**
 * The pavilion's crown over its cut corner: a cornice, the arched stone gable
 * with a round window, two cupolas at the pavilion's ends and the red script
 * letters on steel frames along both roof edges.
 */
function crownOf(top: number, bulbul: Front, hacibeyli: Front): Mesh[] {
  const stone = new MeshBuilder();
  stone.ground = top - PARTS[0].height / 10;
  const metal = new MeshBuilder();
  metal.floodlit = false;
  const script = new MeshBuilder();
  script.floodlit = false;

  // The gable over the cut corner, its face flush with the wall below.
  const cut = frontAt(CORNER_W, unit(CORNER_W, CORNER_E));
  const cutLen = Math.hypot(CORNER_E[0] - CORNER_W[0], CORNER_E[1] - CORNER_W[1]);
  const w = cutLen + 1.2;
  const springY = top + 1.0;
  const r = w / 2;
  const depth = 0.7;
  const arc: [number, number][] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = Math.PI - (i / steps) * Math.PI;
    arc.push([cutLen / 2 + Math.cos(t) * r, springY + Math.sin(t) * r * 0.7]);
  }
  const outline: [number, number][] = [[cutLen / 2 - r, top - 1.0], [cutLen / 2 + r, top - 1.0], ...arc.slice().reverse()];
  const P = (u: number, out: number, y: number): V3 => {
    const p = at(cut, u, out);
    return [p[0], y, p[1]];
  };
  const nF: V3 = [cut.n[0], 0, cut.n[1]];
  const nB: V3 = [-cut.n[0], 0, -cut.n[1]];
  // Front and back faces (convex: a fan from the first point works).
  stone.face(outline.map(([u, y]) => P(u, 0.1, y)), nF, outline.map(([u, y]) => [u, y] as V2));
  stone.face(outline.slice().reverse().map(([u, y]) => P(u, 0.1 - depth, y)), nB, outline.slice().reverse().map(([u, y]) => [u, y] as V2));
  // Its top along the arc, and the sides.
  for (let i = 0; i < arc.length - 1; i++) {
    const [u0, y0] = arc[i];
    const [u1, y1] = arc[i + 1];
    const tn = [-(y1 - y0), u1 - u0];
    const tl = Math.hypot(tn[0], tn[1]);
    const nrm: V3 = [cut.a[0] * (tn[0] / tl), tn[1] / tl, cut.a[1] * (tn[0] / tl)];
    stone.face([P(u0, 0.1, y0), P(u0, 0.1 - depth, y0), P(u1, 0.1 - depth, y1), P(u1, 0.1, y1)], nrm, [[u0, 0], [u0, depth], [u1, depth], [u1, 0]]);
  }
  for (const [u, s] of [[cutLen / 2 - r, -1], [cutLen / 2 + r, 1]] as [number, number][]) {
    stone.face([P(u, 0.1, top - 1.0), P(u, 0.1 - depth, top - 1.0), P(u, 0.1 - depth, springY), P(u, 0.1, springY)], [cut.a[0] * s, 0, cut.a[1] * s], [[0, top - 1.0], [depth, top - 1.0], [depth, springY], [0, springY]]);
  }
  // A cornice under it, round the cut corner and a little way along both fronts.
  const cornice = (f: Front, u0: number, u1: number) => {
    const c = at(f, (u0 + u1) / 2, 0.25);
    stone.box(c[0], c[1], top - 1.25, top - 0.95, u1 - u0, 0.7, angleOf(f));
  };
  cornice(cut, -0.6, cutLen + 0.6);
  cornice(bulbul, -34.6, 0.3);
  cornice(hacibeyli, -0.3, 30.3);
  // The round window in the gable, a dark disc in a stone ring.
  const oc = at(cut, cutLen / 2, 0.13);
  const ocY = springY + 0.55;
  const ring = 18;
  for (let i = 0; i < ring; i++) {
    const t0 = (i / ring) * Math.PI * 2;
    const t1 = ((i + 1) / ring) * Math.PI * 2;
    const q = (t: number, rr: number): V3 => [oc[0] + cut.a[0] * Math.cos(t) * rr, ocY + Math.sin(t) * rr, oc[1] + cut.a[1] * Math.cos(t) * rr];
    metal.face([[oc[0], ocY, oc[1]], q(t0, 0.75), q(t1, 0.75)], nF, [[0, 0], [1, 0], [1, 1]]);
    const o0 = q(t0, 0.75);
    const o1 = q(t1, 0.75);
    const p0 = q(t0, 1.0);
    const p1 = q(t1, 1.0);
    stone.face([[o0[0] + nF[0] * 0.06, o0[1], o0[2] + nF[2] * 0.06], [p0[0] + nF[0] * 0.06, p0[1], p0[2] + nF[2] * 0.06], [p1[0] + nF[0] * 0.06, p1[1], p1[2] + nF[2] * 0.06], [o1[0] + nF[0] * 0.06, o1[1], o1[2] + nF[2] * 0.06]], nF, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }

  // Cupolas at the pavilion's ends along both fronts, a little back from the parapet.
  for (const c of [at(bulbul, -29.6, -2.2), at(hacibeyli, 25.4, -2.2)]) {
    const y = top - 0.9;
    stone.lathe(c[0], c[1], [{ r: 1.55, y: y - 0.1 }, { r: 1.55, y: y + 0.5 }, { r: 1.35, y: y + 0.6 }, { r: 1.35, y: y + 2.4 }, { r: 1.6, y: y + 2.55 }, { r: 1.6, y: y + 2.75 }], 8, { faceted: true, phase: Math.PI / 8 });
    metal.lathe(c[0], c[1], [{ r: 1.5, y: y + 2.75 }, { r: 1.4, y: y + 3.3 }, { r: 1.05, y: y + 3.9 }, { r: 0.45, y: y + 4.3 }, { r: 0.12, y: y + 4.45 }, { r: 0.1, y: y + 5.0 }, { r: 0.18, y: y + 5.15 }, { r: 0.0, y: y + 5.5 }], 8, { faceted: true, phase: Math.PI / 8 });
  }

  // The letters: "Sahil" over Bülbül Avenue, "İncisi" over Üzeyir Hacıbəyli, each on a steel frame.
  const letters = (f: Front, u0: number, u1: number, v0: number, v1: number) => {
    const y0 = top + 0.3;
    const y1 = top + 4.5;
    signFace(script, f, u0, u1, y0, y1, -0.6, v0, v1);
    for (const u of [u0 + 0.6, (u0 + u1) / 2, u1 - 0.6]) {
      const p = at(f, u, -0.75);
      metal.box(p[0], p[1], top - 0.9, y0 + 1.2, 0.09, 0.09, angleOf(f));
    }
    const bar = at(f, (u0 + u1) / 2, -0.75);
    metal.box(bar[0], bar[1], y0 + 0.2, y0 + 0.28, u1 - u0 - 0.8, 0.07, angleOf(f));
  };
  letters(bulbul, -26.4, -15.4, 0.5, 1.0);
  letters(hacibeyli, 10.0, 22.2, 0, 0.5);

  const stoneMesh = new Mesh(stone.build(), stoneMaterial('limestone', { tint: 0xf3e6cf }));
  stoneMesh.name = 'sahil-metro-crown';
  stoneMesh.castShadow = stoneMesh.receiveShadow = true;
  const metalMesh = new Mesh(metal.build(), new MeshStandardMaterial({ color: 0x4f5458, roughness: 0.45, metalness: 0.6 }));
  metalMesh.name = 'sahil-metro-domes';
  metalMesh.castShadow = metalMesh.receiveShadow = true;
  const scriptMesh = new Mesh(script.build(), scriptMaterial());
  scriptMesh.name = 'sahil-metro-letters';
  return [stoneMesh, metalMesh, scriptMesh];
}

function insideFlat(x: number, z: number, r: number[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
  }
  return inside;
}
