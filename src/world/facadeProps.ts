import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Camera,
} from 'three';
import type { FacadeStyle } from '../data/cityData';
import { addLampLight } from '../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../render/patches';

/**
 * The clutter Baku hangs on its facades, near the camera only: air-conditioner
 * boxes under and beside the windows and on the glazed-in loggias, satellite
 * dishes, shop signs in the shopfronts' arches and over their windows (lit after
 * dark), fabric awnings, and the concrete canopies over the Soviet blocks'
 * entrances. Each kind is one instanced mesh per 250 m tile, shown within a
 * short range of the camera. Phones skip it all.
 */

const TILE = 250; // meters: the buildings' tiles
const RANGE = 160; // meters from the camera to a tile's edge (signs and boxes are a few pixels beyond)

/** Kinds, in the order of the shapes. */
const KIND = { box: 0, dish: 1, awning: 2 } as const;

// Atlas layout (fractions of a 1024 x 512 canvas): the air conditioner's front, the awning's
// stripes, and two columns of shop names, light letters on the left and dark on the right.
const ATLAS_W = 1024;
const ATLAS_H = 512;
const AC_RECT = [0, 0, 256 / ATLAS_W, 176 / ATLAS_H];
const STRIPES_RECT = [272 / ATLAS_W, 0, 128 / ATLAS_W, 128 / ATLAS_H];
const TEXT_Y = 192; // shop names in 256 x 64 cells, four to a row
const TEXT_W = 256;
const TEXT_H = 64;
const NAMES = ['APTEK', 'MARKET', 'KAFE', 'ÇAY EVİ', 'GEYİM', 'AYAQQABI', 'ZƏRGƏR', 'OPTİKA', 'ÇÖRƏK', 'MOBİL'];
const NONE = [-1, -1, 0, 0]; // faces without a picture

const AC_COLORS = ['#ecebe6', '#e6e4dc', '#dedacd', '#d3d3cf', '#efefea', '#e2e1dd'].map((c) => new Color(c));
const DISH_COLORS = ['#dedcd6', '#d2d1cc', '#a3a5a5', '#e8e6df'].map((c) => new Color(c));
/** Sign colors, with whether their letters are dark. */
const SIGNS: [Color, boolean][] = (
  [
    ['#a8222b', false],
    ['#1f4d8a', false],
    ['#1d6644', false],
    ['#141517', false],
    ['#eeede7', true],
    ['#e3b026', true],
    ['#6a1f2d', false],
    ['#0e7586', false],
    ['#d9661f', false],
    ['#383c42', false],
    ['#141517', false],
    ['#eeede7', true],
  ] as const
).map(([c, dark]) => [new Color(c), dark]);
const AWNINGS = ['#3c5640', '#6b2430', '#1f2a3a', '#2a2a2a', '#c5b088', '#86291f', '#3c5640', '#2a2a2a'].map((c) => new Color(c));
const CANOPY = new Color('#cfcbc0');

function rng(seed: number): () => number {
  let s = (Math.imul(seed, 2654435761) >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Draws the atlas: the air conditioner's grille, awning stripes, and the shop names. */
function atlas(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const c = canvas.getContext('2d')!;
  c.clearRect(0, 0, ATLAS_W, ATLAS_H);
  // Canvas y runs down; the texture's v runs up (flipY), so draw each picture where its rect's
  // v range lands: v = 1 - y / H.
  const yOf = (v: number, h: number) => ATLAS_H - v * ATLAS_H - h;
  // The air conditioner's outdoor unit: a round fan grille on the left, a louvred panel on the right.
  {
    const w = 256;
    const h = 176;
    const y0 = yOf(AC_RECT[1], h);
    c.fillStyle = 'rgba(40,42,44,0.12)';
    c.fillRect(0, y0, w, h);
    c.clearRect(4, y0 + 4, w - 8, h - 8);
    const cx = 92;
    const cy = y0 + h / 2;
    c.fillStyle = 'rgba(52,54,57,1)';
    c.beginPath();
    c.arc(cx, cy, 66, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(150,152,154,1)';
    c.lineWidth = 3;
    for (let r = 14; r <= 64; r += 10) {
      c.beginPath();
      c.arc(cx, cy, r, 0, Math.PI * 2);
      c.stroke();
    }
    for (let a = 0; a < 4; a++) {
      c.beginPath();
      c.moveTo(cx + Math.cos((a * Math.PI) / 4) * 66, cy + Math.sin((a * Math.PI) / 4) * 66);
      c.lineTo(cx - Math.cos((a * Math.PI) / 4) * 66, cy - Math.sin((a * Math.PI) / 4) * 66);
      c.stroke();
    }
    c.fillStyle = 'rgba(90,92,95,0.55)';
    for (let k = 0; k < 9; k++) c.fillRect(176, y0 + 26 + k * 14, 60, 5);
  }
  // Awning stripes: wide white stripes on the cloth's color.
  {
    const h = 128;
    const y0 = yOf(STRIPES_RECT[1], h);
    const x0 = STRIPES_RECT[0] * ATLAS_W;
    c.fillStyle = 'rgba(238,234,222,0.92)';
    for (let k = 0; k < 4; k++) c.fillRect(x0 + k * 32, y0, 16, h);
  }
  // Shop names: light letters, then the same names in dark letters, centered in their cells.
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `bold ${Math.round(TEXT_H * 0.56)}px Arial, sans-serif`;
  for (let k = 0; k < NAMES.length * 2; k++) {
    const [u, v] = textRect(k % NAMES.length, k >= NAMES.length);
    const y = yOf(v, TEXT_H) + TEXT_H / 2 + 2;
    c.fillStyle = k >= NAMES.length ? 'rgba(28,28,30,1)' : 'rgba(250,248,240,1)';
    c.fillText(NAMES[k % NAMES.length], u * ATLAS_W + TEXT_W / 2, y, TEXT_W - 28);
  }
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** Text rect for a shop name (k) in light or dark letters. */
function textRect(k: number, dark: boolean): number[] {
  const cell = (k % NAMES.length) + (dark ? NAMES.length : 0);
  return [((cell % 4) * TEXT_W) / ATLAS_W, (TEXT_Y + Math.floor(cell / 4) * TEXT_H) / ATLAS_H, TEXT_W / ATLAS_W, TEXT_H / ATLAS_H];
}

/**
 * Unit shapes in their own frame: x along the wall (to the right seen from the
 * street), y up from 0, z out of the wall from 0. Faces with a picture carry
 * uv in 0..1 (mapped onto the instance's atlas rect); the rest carry -1.
 */
function shapes(): BufferGeometry[] {
  const build = (quads: { p: number[][]; n: number[]; uv?: boolean }[]) => {
    const pos: number[] = [];
    const nrm: number[] = [];
    const uv: number[] = [];
    for (const q of quads) {
      const corners = [0, 1, 2, 0, 2, 3];
      const uvs = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      for (const k of corners) {
        pos.push(...q.p[k]);
        nrm.push(...q.n);
        uv.push(...(q.uv ? uvs[k] : [-1, -1]));
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    return g;
  };
  // A box from (-0.5, 0, 0) to (0.5, 1, 1), open at the back; the picture on the front.
  const box = build([
    { p: [[-0.5, 0, 1], [0.5, 0, 1], [0.5, 1, 1], [-0.5, 1, 1]], n: [0, 0, 1], uv: true },
    { p: [[-0.5, 1, 1], [0.5, 1, 1], [0.5, 1, 0], [-0.5, 1, 0]], n: [0, 1, 0] },
    { p: [[-0.5, 0, 0], [0.5, 0, 0], [0.5, 0, 1], [-0.5, 0, 1]], n: [0, -1, 0] },
    { p: [[-0.5, 0, 0], [-0.5, 0, 1], [-0.5, 1, 1], [-0.5, 1, 0]], n: [-1, 0, 0] },
    { p: [[0.5, 0, 1], [0.5, 0, 0], [0.5, 1, 0], [0.5, 1, 1]], n: [1, 0, 0] },
  ]);
  // A satellite dish on a short arm: an octagonal shallow cone facing out and up, about 1 across.
  const dishQuads: { p: number[][]; n: number[] }[] = [];
  const tilt = 0.6; // radians up from straight out
  const ax = [0, Math.sin(tilt), Math.cos(tilt)]; // the dish's axis
  const e1 = [1, 0, 0];
  const e2 = [0, Math.cos(tilt), -Math.sin(tilt)];
  const center = [0, 0.55, 0.42];
  const rim = (a: number, r: number, depth: number) => [0, 1, 2].map((i) => center[i] + (Math.cos(a) * e1[i] + Math.sin(a) * e2[i]) * r + ax[i] * depth);
  for (let k = 0; k < 8; k++) {
    const a0 = (k / 8) * Math.PI * 2;
    const a1 = ((k + 1) / 8) * Math.PI * 2;
    // Concave face (toward the sky) and the back, as fans of triangles (quads with a repeated corner).
    dishQuads.push({ p: [rim(a0, 0.5, 0.12), rim(a1, 0.5, 0.12), center, center], n: ax });
    dishQuads.push({ p: [rim(a1, 0.5, 0.12), rim(a0, 0.5, 0.12), center.map((v, i) => v - ax[i] * 0.02), center.map((v, i) => v - ax[i] * 0.02)], n: ax.map((v) => -v) });
  }
  // The arm from the wall.
  dishQuads.push({ p: [[-0.03, 0.55, 0.42], [0.03, 0.55, 0.42], [0.03, 0.5, 0], [-0.03, 0.5, 0]], n: [0, 1, 0] });
  const dish = build(dishQuads);
  // An awning: cloth sloping from the wall (y = 1) down and out to its valance (z = 1), with closed sides.
  const awning = build([
    { p: [[-0.5, 0.25, 1], [0.5, 0.25, 1], [0.5, 1, 0], [-0.5, 1, 0]], n: [0, 0.8, 0.6], uv: true },
    { p: [[-0.5, 0.05, 1], [0.5, 0.05, 1], [0.5, 0.25, 1], [-0.5, 0.25, 1]], n: [0, 0, 1], uv: true },
    { p: [[-0.5, 1, 0], [-0.5, 0.25, 0], [-0.5, 0.05, 1], [-0.5, 0.25, 1]], n: [-1, 0, 0] },
    { p: [[0.5, 0.25, 0], [0.5, 1, 0], [0.5, 0.25, 1], [0.5, 0.05, 1]], n: [1, 0, 0] },
    // The underside, seen from the pavement.
    { p: [[-0.5, 0.25, 1], [-0.5, 1, 0], [0.5, 1, 0], [0.5, 0.25, 1]], n: [0, -0.8, -0.6] },
  ]);
  return [box, dish, awning];
}

interface Item {
  kind: number;
  m: Matrix4;
  color: Color;
  rect: number[];
  glow: number;
  lift: number;
}

/** One wall bay's frame: a point on the wall, the direction along it (u grows to the left seen from outside), and the ground. */
export interface BayFrame {
  /** World position of the bay's center at the wall face, at ground level. */
  x: number;
  z: number;
  ground: number;
  /** Unit vector along the edge, from its start (a) toward its end (b). */
  ux: number;
  uz: number;
  /** Scale of the tile across (meters per tile meter) and up for the upper storeys and the ground floor. */
  sx: number;
  ky: number;
  kg: number;
}

const pos = new Vector3();
const quat = new Quaternion();
const scl = new Vector3();
const yAxis = new Vector3(0, 1, 0);

export class FacadeProps {
  private readonly tiles = new Map<string, Item[]>();
  /** Height above the ground up to which the current bay's wall is hidden by a neighbour. */
  private clear = -Infinity;

  constructor(readonly enabled: boolean) {}

  /**
   * Places one item: a unit shape scaled to (w, h, d), its center bottom at x (tile meters
   * from the bay's center, to the right seen from outside), y meters above the ground and
   * `out` meters in front of the wall, turned `yaw` more about the vertical.
   */
  private put(key: string, f: BayFrame, kind: number, x: number, y: number, out: number, w: number, h: number, d: number, color: Color, rect: number[], glow = 0, yaw = 0): void {
    if (y < this.clear + 0.3) return; // inside the building next door
    // Seen from outside the bay's right is -u; out of the wall is (uz, -ux).
    const nx = f.uz;
    const nz = -f.ux;
    const px = f.x - f.ux * x + nx * out;
    const pz = f.z - f.uz * x + nz * out;
    quat.setFromAxisAngle(yAxis, Math.atan2(f.uz, -f.ux) + yaw);
    const m = new Matrix4().compose(pos.set(px, f.ground + y, pz), quat, scl.set(w, h, d));
    let list = this.tiles.get(key);
    if (!list) this.tiles.set(key, (list = []));
    list.push({ kind, m, color, rect, glow, lift: y });
  }

  /**
   * The clutter on one bay of a wall: `floors` upper storeys over a ground floor,
   * `upper(fl)` saying what the facade paints on each storey (0 a window, 1 a
   * balcony or loggia, 2 an open balcony, -1 a blank wall) and `ground` which
   * ground-floor tile (0 a shopfront, 1 a door).
   */
  bay(key: string, style: FacadeStyle, f: BayFrame, layout: readonly number[], floors: number, upper: (fl: number) => number, ground: number, seed: number, clear = -Infinity): void {
    if (!this.enabled || style === 'glass') return;
    this.clear = clear;
    const random = rng(Math.round(seed * 1e6) + 17);
    const [g, storey] = layout;
    const ac = (fl: number, sill: number, half: number, chance: number, under = 0.62) => {
      if (random() >= chance) return;
      const base = g + fl * storey;
      const color = AC_COLORS[Math.floor(random() * AC_COLORS.length)];
      const s = 0.85 + random() * 0.3;
      const side = random() < 0.5 ? -1 : 1;
      if (random() < under) {
        // Under the window, toward one side.
        this.put(key, f, KIND.box, side * (0.22 + random() * 0.18) * f.sx, base + sill * f.ky - 0.72 * s, 0.02, 0.8 * s, 0.55 * s, 0.28 * s, color, AC_RECT);
      } else {
        // On the pier beside it.
        this.put(key, f, KIND.box, side * (half + 0.48) * f.sx, base + (sill + 0.3) * f.ky, 0.02, 0.76 * s, 0.52 * s, 0.27 * s, color, AC_RECT);
      }
    };
    const dish = (fl: number, y: number, out: number, chance: number) => {
      if (random() >= chance) return;
      const s = 0.55 + random() * 0.3;
      const x = (random() - 0.5) * 1.6 * f.sx;
      this.put(key, f, KIND.dish, x, g + fl * storey + y * f.ky, out, s, s, s, DISH_COLORS[Math.floor(random() * DISH_COLORS.length)], NONE, 0, (random() - 0.5) * 0.9);
    };
    const sign = (x: number, y: number, w: number, h: number, out: number, chance: number) => {
      if (random() >= chance) return false;
      const [color, dark] = SIGNS[Math.floor(random() * SIGNS.length)];
      const name = Math.floor(random() * NAMES.length);
      this.put(key, f, KIND.box, x, y, out, w, h, 0.1, color, textRect(name, dark), random() < 0.85 ? 1 : 0);
      return true;
    };
    const awning = (y: number, w: number, drop: number, depth: number) => {
      const color = AWNINGS[Math.floor(random() * AWNINGS.length)];
      this.put(key, f, KIND.awning, 0, y - drop, 0, w, drop, depth, color, random() < 0.35 ? STRIPES_RECT : NONE);
    };

    if (style === 'classic') {
      if (ground === 0) {
        // The arched shopfront: a sign across the arch at its spring line, or an awning over it.
        const r = random();
        if (r < 0.66) sign(0, 2.5 * f.kg, 2.05 * f.sx, 0.48 * f.kg, 0.02, 1);
        else if (r < 0.86) awning(3.7 * f.kg, 2.5 * f.sx, 1.0, 1.0);
      } else if (ground === 2) {
        // The rectangular shopfront: a long sign over the opening, or an awning.
        const r = random();
        if (r < 0.72) sign(0, 3.42 * f.kg, 2.6 * f.sx, 0.6 * f.kg, 0.02, 1);
        else if (r < 0.92) awning(3.38 * f.kg, 2.7 * f.sx, 0.9, 1.1);
      }
      for (let fl = 0; fl < floors; fl++) {
        if (upper(fl) !== 0) continue;
        ac(fl, 0.95, 0.84, fl === 0 ? 0.42 : 0.36);
        dish(fl, 1.0, 0.05, 0.02);
      }
    } else if (style === 'soviet') {
      if (ground === 0) sign(0, 2.68 * f.kg, (3.2 - 0.5) * f.sx * 0.94, 0.5 * f.kg, 0.02, 0.85);
      else if (ground === 1) {
        // The entrance's concrete canopy.
        this.put(key, f, KIND.box, 0, 2.55 * f.kg, 0, 2.1 * f.sx, 0.13, 1.1, CANOPY, NONE);
      }
      for (let fl = 0; fl < floors; fl++) {
        const kind = upper(fl);
        if (kind === 0) {
          ac(fl, 0.85, 0.75, 0.42);
          dish(fl, 1.1, 0.05, 0.05);
        } else if (kind === 1) {
          // On the glazed-in loggia's front, under the glass.
          if (random() < 0.3) {
            const s = 0.85 + random() * 0.25;
            this.put(key, f, KIND.box, (random() - 0.5) * 1.4 * f.sx, g + fl * storey + 0.22 * f.ky, 0.86, 0.8 * s, 0.55 * s, 0.28 * s, AC_COLORS[Math.floor(random() * AC_COLORS.length)], AC_RECT);
          }
          dish(fl, 1.2, 0.9, 0.05);
        } else if (kind === 2) {
          // Standing on the open balcony's slab behind the railing.
          if (random() < 0.22) this.put(key, f, KIND.box, (random() - 0.5) * 1.2 * f.sx, g + fl * storey + 0.19 * f.ky, 0.3, 0.8, 0.55, 0.28, AC_COLORS[Math.floor(random() * AC_COLORS.length)], AC_RECT);
        }
      }
    } else if (style === 'modern') {
      // The podium's shops: a sign on the dark fascia over most shopfronts.
      if (ground === 0) sign(0, 3.66 * f.kg, 2.3 * f.sx, 0.58 * f.kg, 0.02, 0.75);
      for (let fl = 0; fl < floors; fl++) {
        const kind = upper(fl);
        // Nearly every new-build flat has its air conditioner: under or beside a window, or on
        // the front of its glazed balcony (1) or bay window (3) under the glass.
        if (kind === 0) ac(fl, 0.85, 0.75, 0.3, 0.55);
        else if ((kind === 1 || kind === 3) && random() < 0.22) {
          const s = 0.85 + random() * 0.25;
          const color = AC_COLORS[Math.floor(random() * AC_COLORS.length)];
          this.put(key, f, KIND.box, (random() - 0.5) * 1.5 * f.sx, g + fl * storey + 0.18 * f.ky, kind === 1 ? 0.92 : 0.72, 0.8 * s, 0.55 * s, 0.28 * s, color, AC_RECT);
        }
      }
    } else if (style === 'oldcity') {
      if (ground === 1) sign(0, 2.47 * f.kg, 1.3 * f.sx, 0.3 * f.kg, 0.02, 0.35);
      for (let fl = 0; fl < floors; fl++) if (upper(fl) === 0) ac(fl, 1.0, 0.62, 0.14);
    }
  }

  /** Builds the instanced meshes, one per kind per tile. */
  build(): Group {
    const group = new Group();
    group.name = 'facade-props';
    if (!this.enabled || !this.tiles.size) return group;
    const geos = shapes();
    const material = createPropsMaterial();
    for (const [key, items] of this.tiles) {
      const [gx, gz] = key.split(',').map(Number);
      const meshes: InstancedMesh[] = [];
      geos.forEach((geo, kind) => {
        const list = items.filter((it) => it.kind === kind);
        if (!list.length) return;
        const mesh = new InstancedMesh(geo, material, list.length);
        const rects = new Float32Array(list.length * 4);
        const glow = new Float32Array(list.length);
        const lift = new Float32Array(list.length);
        list.forEach((it, k) => {
          mesh.setMatrixAt(k, it.m);
          mesh.setColorAt(k, it.color);
          rects.set(it.rect, k * 4);
          glow[k] = it.glow;
          lift[k] = it.lift;
        });
        // Per instance on a copy of the shape, so each tile's mesh has its own.
        const g = geo.clone();
        g.setAttribute('uvRect', new InstancedBufferAttribute(rects, 4));
        g.setAttribute('glow', new InstancedBufferAttribute(glow, 1));
        g.setAttribute('lift', new InstancedBufferAttribute(lift, 1));
        mesh.geometry = g;
        mesh.computeBoundingSphere();
        mesh.name = `facade-props-${key}-${kind}`;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.visible = false;
        meshes.push(mesh);
        group.add(mesh);
      });
      propTiles.push({ meshes, cx: (gx + 0.5) * TILE, cz: (gz + 0.5) * TILE });
    }
    this.tiles.clear();
    return group;
  }
}

/** The props' material: instance colors, the atlas pictures on the faces that have one, signs lit after dark. */
function createPropsMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.62, metalness: 0.05 });
  const texture = atlas();
  patchMaterial(material, 'facade-props', (shader) => {
    shader.uniforms.propsAtlas = { value: texture };
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 uvRect;\nattribute float glow;\nattribute float lift;\nvarying vec2 vPropsUv;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPropsUv = uv.x < -0.5 ? vec2( -1.0 ) : uvRect.xy + uv * uvRect.zw;\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D propsAtlas;\nuniform float cityLights;\nvarying vec2 vPropsUv;\nvarying float vGlow;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
if ( vPropsUv.x >= 0.0 ) {
	vec4 picture = texture2D( propsAtlas, vPropsUv );
	diffuseColor.rgb = mix( diffuseColor.rgb, picture.rgb, picture.a );
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        // Box signs are lit from inside after dark: the whole face glows in its colors.
        '#include <emissivemap_fragment>\nif ( cityLights > 0.0 && vGlow > 0.0 && vPropsUv.x >= 0.0 ) totalEmissiveRadiance += diffuseColor.rgb * vGlow * cityLights * 0.9;',
      );
  });
  addLampLight(material, { perVertex: true, height: 'lift', strength: 0.8 });
  return material;
}

const propTiles: { meshes: InstancedMesh[]; cx: number; cz: number }[] = [];

/** Shows the facade clutter on tiles near the camera only. */
export function updateFacadeProps(camera: Camera, altitude: number): void {
  const { x, z } = camera.position;
  const above = Math.max(altitude - 30, 0);
  for (const t of propTiles) {
    const dx = Math.max(Math.abs(x - t.cx) - TILE / 2, 0);
    const dz = Math.max(Math.abs(z - t.cz) - TILE / 2, 0);
    const visible = Math.hypot(dx, dz, above) < RANGE;
    for (const m of t.meshes) m.visible = visible;
  }
}
