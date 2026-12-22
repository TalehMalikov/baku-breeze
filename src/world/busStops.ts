import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Shape,
  Sphere,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Camera,
  type Material,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUS_STOP_KINDS, STOP_LAYOUT, type BusStopsData } from '../data/busStopsData';
import { addLampLight } from '../render/lampLight';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../render/patches';
import { carriageway } from './carriageway';
import { posts } from './posts';
import type { Terrain } from './terrain';

/**
 * BakuBus stops: the city's glass-and-steel shelters and the stop sign on its pole, after
 * Wikimedia Commons photos ("Баку, Проспект Алиева (Московский проспект). Остановка.JPG",
 * "Novruz - panoramio (3).jpg", "Bus stop at Samad Vurgun.jpg", "COVID-19 guideline in a Baku
 * bus stop 01.jpg"). A shelter has brushed steel posts with dark green caps, a curved roof of
 * smoked glass on green ribs, a glass back and side with a frosted band, a slatted steel bench,
 * a lit advertising box at the far end and a route board on the back wall. The pole is a
 * galvanized post carrying the blue-and-white BUS sign with its route grid over the yellow name
 * plate. Everything is built in code, the sign and posters painted on canvases.
 */

const DRAW = 520; // meters (plus half the camera's height) beyond which stops aren't drawn

// The shelter, in its own frame: x along the curb (the way the buses go), z back from the curb
// (from its front at 0), y up; centered along x.
const LEN = STOP_LAYOUT.shelterTo - STOP_LAYOUT.shelterFrom;
const DEPTH = STOP_LAYOUT.shelterDepth;
const HALF = LEN / 2;
const POST_X = [-HALF + 0.08, -HALF / 3, HALF / 3, HALF - 0.08];
const FRONT_Z = 0.22;
const BACK_Z = DEPTH - 0.12;
const EAVE = 2.36; // top of the posts
const POST_R = 0.045;

/** Material slots, in group order. */
const STEEL = 0, FRAME = 1, ROOF = 2, POSTER = 3, LIGHT = 4, WHITE = 5, GLASS = 6, GALV = 7, SIGN = 8;
const SLOTS = 9;

function merge(lists: BufferGeometry[][]): BufferGeometry {
  const merged = lists.map((list) => {
    const parts = list.map((g) => {
      const n = g.index ? g.toNonIndexed() : g;
      if (!n.getAttribute('uv')) n.setAttribute('uv', new Float32BufferAttribute(new Float32Array(n.getAttribute('position').count * 2), 2));
      for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') n.deleteAttribute(name);
      return n;
    });
    if (!parts.length) {
      const empty = new BufferGeometry();
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) empty.setAttribute(name, new Float32BufferAttribute(new Float32Array(3 * size), size));
      return empty;
    }
    return mergeGeometries(parts)!;
  });
  const geo = mergeVertices(mergeGeometries(merged, true)!);
  geo.computeBoundingSphere();
  return geo;
}

/** A plane facing +x (dir 1) or -x (dir -1), its UVs mapped to [u0, u1] x [v0, v1] of a canvas. */
function face(dir: 1 | -1, w: number, h: number, x: number, y: number, z: number, uv: [number, number, number, number]): BufferGeometry {
  const g = new PlaneGeometry(w, h).rotateY((dir * Math.PI) / 2).translate(x, y, z);
  const a = g.getAttribute('uv');
  for (let i = 0; i < a.count; i++) a.setXY(i, uv[0] + a.getX(i) * (uv[1] - uv[0]), uv[2] + a.getY(i) * (uv[3] - uv[2]));
  return g;
}

/** The roof's curve: height at z (from the front overhang to the back). */
const ROOF_Z0 = -0.28;
const ROOF_Z1 = DEPTH + 0.1;
const roofY = (z: number) => EAVE + 0.06 + 0.2 * Math.sin((Math.PI * (z - ROOF_Z0)) / (ROOF_Z1 - ROOF_Z0));

/** A strip along the roof's curve, `t` thick, pushed out along x from x0 to x1. */
function arch(t: number, x0: number, x1: number, lift = 0): BufferGeometry {
  const steps = 14;
  const top: Vector2[] = [];
  const bottom: Vector2[] = [];
  for (let k = 0; k <= steps; k++) {
    const z = ROOF_Z0 + ((ROOF_Z1 - ROOF_Z0) * k) / steps;
    top.push(new Vector2(z, roofY(z) + lift + t));
    bottom.push(new Vector2(z, roofY(z) + lift));
  }
  const shape = new Shape([...top, ...bottom.reverse()]);
  return new ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments: 1 })
    .rotateY(-Math.PI / 2)
    .translate(x1, 0, 0);
}

function shelterGeometry(): { solid: BufferGeometry; glass: BufferGeometry } {
  const lists: BufferGeometry[][] = Array.from({ length: SLOTS }, () => []);
  const box = (slot: number, w: number, h: number, d: number, x: number, y: number, z: number) => lists[slot].push(new BoxGeometry(w, h, d).translate(x, y, z));
  const post = (x: number, z: number) => {
    lists[STEEL].push(new CylinderGeometry(POST_R, POST_R, EAVE + 0.3, 10).translate(x, (EAVE - 0.3) / 2, z));
    // The dark green knuckle the roof's rib sits on.
    lists[FRAME].push(new CylinderGeometry(0.075, POST_R, 0.18, 10).translate(x, EAVE - 0.05, z));
  };
  for (const x of POST_X) post(x, BACK_Z);
  post(POST_X[0], FRONT_Z);
  post(POST_X[3], FRONT_Z);

  // Roof: smoked glass on four green ribs, with green edge beams front and back.
  lists[ROOF].push(arch(0.018, -HALF - 0.12, HALF + 0.12, 0.05));
  for (const x of POST_X) lists[FRAME].push(arch(0.07, x - 0.03, x + 0.03));
  for (const z of [ROOF_Z0 + 0.04, ROOF_Z1 - 0.04]) box(FRAME, LEN + 0.24, 0.09, 0.08, 0, roofY(z) + 0.03, z);
  // Rails from the posts up to the ribs.
  for (const x of POST_X) box(FRAME, 0.05, 0.05, BACK_Z - FRONT_Z, x, EAVE + 0.02, (FRONT_Z + BACK_Z) / 2);
  // A strip light under the front beam.
  box(LIGHT, LEN - 0.4, 0.025, 0.06, 0, roofY(ROOF_Z0 + 0.04) - 0.025, ROOF_Z0 + 0.06);

  // Back wall: three glass panes between the posts, with steel rails and a frosted band.
  const glassH: [number, number] = [0.14, 2.18];
  for (let k = 0; k < 3; k++) {
    const x0 = POST_X[k] + 0.06;
    const x1 = POST_X[k + 1] - 0.06;
    lists[GLASS].push(new BoxGeometry(x1 - x0, glassH[1] - glassH[0], 0.012).translate((x0 + x1) / 2, (glassH[0] + glassH[1]) / 2, BACK_Z));
    box(WHITE, x1 - x0, 0.07, 0.016, (x0 + x1) / 2, 1.42, BACK_Z);
  }
  for (const y of [glassH[0] - 0.02, glassH[1] + 0.02]) box(STEEL, LEN - 0.12, 0.035, 0.035, 0, y, BACK_Z);
  // The upstream end: a glass side panel, leaving the front open to step in.
  const sz0 = FRONT_Z + 0.38;
  lists[GLASS].push(new BoxGeometry(0.012, glassH[1] - glassH[0], BACK_Z - sz0 - 0.05).translate(POST_X[0], (glassH[0] + glassH[1]) / 2, (sz0 + BACK_Z - 0.05) / 2));
  box(WHITE, 0.016, 0.07, BACK_Z - sz0 - 0.05, POST_X[0], 1.42, (sz0 + BACK_Z - 0.05) / 2);
  for (const y of [glassH[0] - 0.02, glassH[1] + 0.02]) box(STEEL, 0.035, 0.035, BACK_Z - sz0, POST_X[0], y, (sz0 + BACK_Z) / 2);
  lists[STEEL].push(new CylinderGeometry(0.03, 0.03, glassH[1] - glassH[0] + 0.1, 8).translate(POST_X[0], (glassH[0] + glassH[1]) / 2, sz0));

  // The far end: the lit advertising box, a poster on each face, in a dark green frame.
  const adX = POST_X[3];
  const adZ0 = FRONT_Z + 0.12;
  const adZ1 = BACK_Z - 0.08;
  const adY0 = 0.1;
  const adY1 = 2.2;
  const adW = adZ1 - adZ0;
  box(FRAME, 0.15, adY1 - adY0, adW, adX, (adY0 + adY1) / 2, (adZ0 + adZ1) / 2);
  const posterW = adW - 0.14;
  const posterH = posterW / 0.6;
  const posterY = adY1 - 0.08 - posterH / 2;
  for (const dir of [1, -1] as const) {
    lists[POSTER].push(face(dir, posterW, posterH, adX + dir * 0.077, posterY, (adZ0 + adZ1) / 2, [0, 0.6, 0, 1]));
  }
  // The route board on the back wall, in the middle bay, facing in.
  const boardW = 0.42;
  const boardH = boardW / 0.4;
  box(FRAME, boardW + 0.06, boardH + 0.06, 0.04, 0, 1.05 + boardH / 2, BACK_Z - 0.03);
  const board = new PlaneGeometry(boardW, boardH).rotateY(Math.PI).translate(0, 1.05 + boardH / 2, BACK_Z - 0.052);
  const buv = board.getAttribute('uv');
  for (let i = 0; i < buv.count; i++) buv.setXY(i, 0.6 + buv.getX(i) * 0.4, buv.getY(i));
  lists[POSTER].push(board);

  // The bench: steel slats on two legs, against the back wall in the first two bays.
  const bx0 = POST_X[0] + 0.25;
  const bx1 = POST_X[2] - 0.1;
  for (let k = 0; k < 4; k++) box(STEEL, bx1 - bx0, 0.022, 0.075, (bx0 + bx1) / 2, 0.45, BACK_Z - 0.12 - k * 0.095);
  for (const x of [bx0 + 0.2, bx1 - 0.2]) {
    box(FRAME, 0.05, 0.44, 0.05, x, 0.22, BACK_Z - 0.26);
    box(FRAME, 0.05, 0.04, 0.4, x, 0.42, BACK_Z - 0.26);
  }

  const glass = lists[GLASS];
  lists[GLASS] = [];
  const solid = merge(lists);
  const glassLists: BufferGeometry[][] = Array.from({ length: SLOTS }, () => []);
  glassLists[GLASS] = glass;
  return { solid, glass: merge(glassLists) };
}

/** The stop's pole, from its foot on the sidewalk: the sign hangs on the side away from the road, facing along it. */
function poleGeometry(): BufferGeometry {
  const lists: BufferGeometry[][] = Array.from({ length: SLOTS }, () => []);
  const box = (slot: number, w: number, h: number, d: number, x: number, y: number, z: number) => lists[slot].push(new BoxGeometry(w, h, d).translate(x, y, z));
  lists[GALV].push(new CylinderGeometry(0.04, 0.04, 3.6, 10).translate(0, 1.5, 0));
  lists[GALV].push(new CylinderGeometry(0.042, 0.042, 0.01, 10).translate(0, 3.3, 0));
  const z0 = 0.08;
  const z1 = 0.7;
  const w = z1 - z0;
  const signH = w * 1.5;
  const signY = 3.2 - signH / 2;
  const plateH = w * 0.32;
  const plateY = signY - signH / 2 - 0.12 - plateH / 2;
  // Arms from the post: over and under the sign, and under the plate.
  for (const y of [signY + signH / 2 + 0.025, signY - signH / 2 - 0.04, plateY - plateH / 2 - 0.025]) box(GALV, 0.03, 0.03, z1 - z0 + 0.1, 0, y, (z0 + z1) / 2 + 0.03);
  box(GALV, 0.018, signH + 0.01, w + 0.01, 0, signY, (z0 + z1) / 2);
  box(GALV, 0.018, plateH + 0.01, w + 0.01, 0, plateY, (z0 + z1) / 2);
  // The canvas: the BUS sign over the top three quarters, the name plate below.
  for (const dir of [1, -1] as const) {
    lists[SIGN].push(face(dir, w, signH, dir * 0.0101, signY, (z0 + z1) / 2, [0, 1, 0.25, 1]));
    lists[SIGN].push(face(dir, w, plateH, dir * 0.0101, plateY, (z0 + z1) / 2, [0, 1, 0.02, 0.195]));
  }
  return merge(lists);
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/** The BUS sign (top three quarters) and the yellow name plate (bottom), 256 x 512. */
function signTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d9dcdf';
  g.fillRect(0, 0, 256, 512);
  // Sign: white rim, blue field, white panel with the pictogram, the route grid.
  roundRect(g, 2, 2, 252, 380, 14);
  g.fillStyle = '#f4f6f7';
  g.fill();
  roundRect(g, 8, 8, 240, 368, 10);
  g.fillStyle = '#1f4fa3';
  g.fill();
  roundRect(g, 24, 22, 208, 196, 14);
  g.fillStyle = '#f4f6f7';
  g.fill();
  g.fillStyle = '#1c1d20';
  g.font = 'bold 50px Arial, Helvetica, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('BUS', 128, 62);
  // The bus pictogram: body, windows, wheels.
  roundRect(g, 46, 104, 164, 74, 12);
  g.fill();
  g.fillStyle = '#f4f6f7';
  for (let k = 0; k < 4; k++) g.fillRect(58 + k * 37, 114, 30, 24);
  for (const x of [82, 178]) {
    g.beginPath();
    g.arc(x, 184, 17, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1c1d20';
    g.beginPath();
    g.arc(x, 184, 11, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f4f6f7';
  }
  // Route grid, five by three, with a few numbers.
  roundRect(g, 24, 236, 208, 122, 6);
  g.fillStyle = '#f4f6f7';
  g.fill();
  g.strokeStyle = '#1f4fa3';
  g.lineWidth = 2;
  for (let k = 1; k < 5; k++) {
    g.beginPath();
    g.moveTo(24 + (k * 208) / 5, 236);
    g.lineTo(24 + (k * 208) / 5, 358);
    g.stroke();
  }
  for (let k = 1; k < 3; k++) {
    g.beginPath();
    g.moveTo(24, 236 + (k * 122) / 3);
    g.lineTo(232, 236 + (k * 122) / 3);
    g.stroke();
  }
  g.fillStyle = '#1c1d20';
  g.font = 'bold 22px Arial, Helvetica, sans-serif';
  ['5', '18', '88A', '125'].forEach((t, k) => g.fillText(t, 24 + ((k + 0.5) * 208) / 5, 236 + 122 / 6 + 1));
  // Name plate: yellow with a blue rim and lettering.
  roundRect(g, 2, 412, 252, 90, 12);
  g.fillStyle = '#2350a6';
  g.fill();
  roundRect(g, 6, 416, 244, 82, 9);
  g.fillStyle = '#f6b81c';
  g.fill();
  g.fillStyle = '#2350a6';
  g.font = 'bold 30px Arial, Helvetica, sans-serif';
  g.fillText('Dayanacaq', 128, 458);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** The advertising poster (left 60%) and the route board (right 40%), 512 x 512. */
function posterTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  const W = 307;
  // Poster: the bay at dusk with the Flame Towers, and a slogan under it.
  const sky = g.createLinearGradient(0, 0, 0, 330);
  sky.addColorStop(0, '#1b3a78');
  sky.addColorStop(0.55, '#6b6fb0');
  sky.addColorStop(1, '#f3a66a');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, 330);
  g.fillStyle = '#20345a';
  g.fillRect(0, 300, W, 40);
  g.fillStyle = '#2c4f7c';
  for (let k = 0; k < 7; k++) g.fillRect(0, 304 + k * 5, W, 1.5);
  const flame = (cx: number, base: number, h: number, w: number, tint: string) => {
    g.beginPath();
    g.moveTo(cx - w / 2, base);
    g.bezierCurveTo(cx - w / 2, base - h * 0.55, cx - w * 0.2, base - h * 0.85, cx + w * 0.1, base - h);
    g.bezierCurveTo(cx + w * 0.25, base - h * 0.7, cx + w / 2, base - h * 0.45, cx + w / 2, base);
    g.closePath();
    const grad = g.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
    grad.addColorStop(0, tint);
    grad.addColorStop(1, '#ffb15c');
    g.fillStyle = grad;
    g.fill();
  };
  flame(112, 300, 210, 62, '#e0502a');
  flame(186, 300, 170, 58, '#ef6a2c');
  flame(152, 300, 250, 66, '#d63d22');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 330, W, 182);
  g.fillStyle = '#c8102e';
  g.fillRect(22, 352, 120, 10);
  g.fillStyle = '#18202e';
  g.font = 'bold 40px Arial, Helvetica, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('Bakı', 22, 410);
  g.font = 'bold 26px Arial, Helvetica, sans-serif';
  g.fillText('küləklər şəhəri', 22, 446);
  g.fillStyle = '#7a8291';
  for (let k = 0; k < 3; k++) g.fillRect(22, 466 + k * 12, 200 - k * 40, 5);
  // Route board: a blue header, the route list and a strip map.
  const x0 = 307;
  g.fillStyle = '#f4f5f2';
  g.fillRect(x0, 0, 512 - x0, 512);
  g.fillStyle = '#1f4fa3';
  g.fillRect(x0, 0, 512 - x0, 52);
  g.fillStyle = '#ffffff';
  g.font = 'bold 24px Arial, Helvetica, sans-serif';
  g.textAlign = 'center';
  g.fillText('BakuBus', x0 + (512 - x0) / 2, 35);
  const routes: [string, string][] = [['5', '#c8102e'], ['18', '#23853a'], ['88A', '#c8102e'], ['125', '#1f4fa3']];
  routes.forEach(([n, col], k) => {
    const y = 76 + k * 50;
    g.fillStyle = col;
    g.fillRect(x0 + 14, y, 54, 34);
    g.fillStyle = '#ffffff';
    g.font = 'bold 20px Arial, Helvetica, sans-serif';
    g.fillText(n, x0 + 41, y + 24);
    g.fillStyle = '#9097a3';
    for (let j = 0; j < 2; j++) g.fillRect(x0 + 78, y + 6 + j * 14, 100 - j * 30, 5);
  });
  g.strokeStyle = '#c8102e';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(x0 + 40, 300);
  g.lineTo(x0 + 40, 490);
  g.stroke();
  for (let k = 0; k < 7; k++) {
    const y = 305 + k * 30;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(x0 + 40, y, 7, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#c8102e';
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = '#5d6470';
    g.fillRect(x0 + 58, y - 3, 90 + ((k * 37) % 40), 6);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Brightens a lit material after dark: emissive scaled from `day` to `night`. */
function litAtNight(material: Material, day: number, night: number): void {
  patchMaterial(material, `stop-glow-${day}-${night}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix( ${day.toFixed(2)}, ${night.toFixed(2)}, clamp( cityLights / 0.7, 0.0, 1.0 ) );`,
      );
  });
}

function materials(): Material[] {
  const steel = new MeshStandardMaterial({ color: '#c3c7cb', metalness: 1, roughness: 0.32 });
  addSkyReflection(steel, 0.7);
  const frame = new MeshStandardMaterial({ color: '#1e3a2f', metalness: 0.35, roughness: 0.45 });
  const roof = new MeshStandardMaterial({ color: '#53665f', metalness: 0.1, roughness: 0.12, transparent: true, opacity: 0.62, depthWrite: false });
  addSkyReflection(roof, 0.8);
  const posterMap = posterTexture();
  const poster = new MeshStandardMaterial({ map: posterMap, roughness: 0.25, emissive: '#ffffff', emissiveMap: posterMap, emissiveIntensity: 1 });
  litAtNight(poster, 0.08, 0.55);
  const light = new MeshStandardMaterial({ color: '#f2f4f6', emissive: '#e6eeff', emissiveIntensity: 1, roughness: 0.3 });
  litAtNight(light, 0, 2.2);
  const white = new MeshStandardMaterial({ color: '#e9ecea', roughness: 0.55 });
  const glass = new MeshStandardMaterial({ color: '#c9d8d6', metalness: 0, roughness: 0.04, transparent: true, opacity: 0.2, depthWrite: false });
  addSkyReflection(glass, 0.9);
  const galv = new MeshStandardMaterial({ color: '#a2a8ad', metalness: 0.85, roughness: 0.48 });
  const signMap = signTexture();
  const sign = new MeshStandardMaterial({ map: signMap, roughness: 0.4 });
  for (const m of [steel, frame, white, galv, sign]) addLampLight(m, { perVertex: true, strength: 0.8 });
  return [steel, frame, roof, poster, light, white, glass, galv, sign];
}

/** What of a shelter at (x, z) blocks the way: its posts, the glass back and side, the advertising box and the bench. */
function shelterPosts(x: number, z: number, angle: number): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const bar = (x0: number, z0: number, x1: number, z1: number, r: number) =>
    posts.bar(x + x0 * c + z0 * s, z - x0 * s + z0 * c, x + x1 * c + z1 * s, z - x1 * s + z1 * c, r);
  const [x0, , x2, x3] = POST_X;
  bar(x0, BACK_Z, x3, BACK_Z, POST_R);
  bar(x0, FRONT_Z + 0.38, x0, BACK_Z, 0.03);
  bar(x0, FRONT_Z, x0, FRONT_Z, POST_R);
  bar(x3, FRONT_Z, x3, BACK_Z, 0.075);
  bar(x0 + 0.35, BACK_Z - 0.26, x2 - 0.2, BACK_Z - 0.26, 0.16);
}

interface Placed {
  x: number;
  y: number;
  z: number;
  angle: number; // about +Y: turns the model's +x along the curb the buses travel
}

/** One instanced mesh of stop parts, with the ones near the camera and in view written each frame. */
class StopLayer {
  readonly mesh: InstancedMesh;
  constructor(
    geometry: BufferGeometry,
    mats: Material[],
    private readonly items: Placed[],
    name: string,
    shadows: boolean,
  ) {
    this.mesh = new InstancedMesh(geometry, mats, Math.max(items.length, 1));
    this.mesh.name = name;
    this.mesh.castShadow = shadows;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  update(cx: number, cz: number, reach: number, frustum: Frustum, sphere: Sphere, m: Matrix4, q: Quaternion, p: Vector3, one: Vector3, up: Vector3): void {
    let n = 0;
    for (const it of this.items) {
      if (Math.hypot(it.x - cx, it.z - cz) > reach) continue;
      sphere.center.set(it.x, it.y + 1.4, it.z);
      if (!frustum.intersectsSphere(sphere)) continue;
      q.setFromAxisAngle(up, it.angle);
      m.compose(p.set(it.x, it.y, it.z), q, one);
      this.mesh.setMatrixAt(n++, m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** The bus stops: shelters and poles, drawn near the camera. */
export class BusStops {
  readonly group = new Group();
  private readonly layers: StopLayer[];
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere(new Vector3(), 3.4);
  private readonly projScreen = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly pos = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);

  constructor(data: BusStopsData, private readonly terrain: Terrain) {
    const shelters: Placed[] = [];
    const poles: Placed[] = [];
    const s = 1 / data.precision;
    const S = data.stops;
    const L = STOP_LAYOUT;
    for (let i = 0; i < S.length; i += 5) {
      const [x, z, heading, kind, setback] = [S[i] * s, S[i + 1] * s, (S[i + 2] * Math.PI) / 180, S[i + 3], S[i + 4] * s];
      const dx = -Math.sin(heading);
      const dz = -Math.cos(heading);
      const nx = -dz; // back from the curb
      const nz = dx;
      const angle = Math.atan2(-dz, dx);
      const [px, pz] = carriageway.clear(x + nx * L.poleSetback, z + nz * L.poleSetback) ?? [x + nx * L.poleSetback, z + nz * L.poleSetback];
      poles.push({ x: px, y: this.terrain.heightAt(px, pz), z: pz, angle });
      posts.post(px, pz, 0.05);
      if (BUS_STOP_KINDS[kind] !== 'shelter') continue;
      const along = (L.shelterFrom + L.shelterTo) / 2;
      const sx = x + dx * along + nx * setback;
      const sz = z + dz * along + nz * setback;
      // On a slope, stand on the higher end: the posts reach down into the pavement.
      const y = Math.max(this.terrain.heightAt(sx, sz), this.terrain.heightAt(sx + dx * HALF, sz + dz * HALF), this.terrain.heightAt(sx - dx * HALF, sz - dz * HALF)) - 0.02;
      shelters.push({ x: sx, y, z: sz, angle });
      shelterPosts(sx, sz, angle);
    }
    const mats = materials();
    const { solid, glass } = shelterGeometry();
    this.layers = [
      new StopLayer(solid, mats, shelters, 'bus-shelters', true),
      new StopLayer(glass, mats, shelters, 'bus-shelter-glass', false),
      new StopLayer(poleGeometry(), mats, poles, 'bus-stop-poles', true),
    ];
    this.group.add(...this.layers.map((l) => l.mesh));
    this.group.name = 'bus-stops';
  }

  update(camera: Camera, altitude: number): void {
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const reach = DRAW + altitude * 0.5;
    for (const layer of this.layers) {
      layer.update(camera.position.x, camera.position.z, reach, this.frustum, this.sphere, this.matrix, this.quat, this.pos, this.one, this.up);
    }
  }
}
