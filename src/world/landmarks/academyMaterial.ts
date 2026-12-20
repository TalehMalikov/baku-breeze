import {
  CanvasTexture,
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type Texture,
} from 'three';
import { addLampLight } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * The Academy of Public Administration's stone, drawn in code: courses of
 * sawn Absheron limestone with the horizontal rustication grooves of its
 * facades, and an atlas of the carvings (the interlace band round the portal,
 * the girih field over its arch, narrow girih bands, the pierced lattice of
 * the metro's vent kiosk, flutes, rosettes, a relief panel) and the two
 * painted things on it (the state emblem in the arch, the black plaque by the
 * door).
 *
 * One material draws the whole building: what a surface is comes from the
 * `tag` attribute (MeshBuilder.tag), so the walls, trim, carvings, glass,
 * doors, roof and garden soil are a single draw call. UVs are meters.
 */

/** Surface kinds, the tag's x. */
export const AK = {
  wall: 0, // rusticated ashlar (the masonry texture); tag.w: floodlight boost
  trim: 1, // smooth dressed stone: cornices, surrounds, sills, plinths; tag.w: floodlight boost
  carve: 2, // (panel, pierced, boost): a carving from the atlas, uv meters from the panel's corner
  decal: 3, // (panel): painted from the atlas
  glass: 4, // (id, width, height): a window, uv meters from its bottom left
  door: 5, // (id, width, height): white panelled double doors
  roof: 6, // flat roof membrane
  soil: 7, // garden beds
  panels: 8, // the garden wall: upright slabs with recessed joints
  dark: 9, // deep shadow (vents, the backs of openings)
  fanlight: 10, // (id, width, height): glass in an arched head
  zinc: 11, // a light grey metal dome laid in diamond-shaped scales (uv meters)
  tin: 12, // pale blue-grey painted sheet metal with standing seams (a mansard roof; uv meters, u across the seams)
  granite: 13, // (tone): polished granite, speckled; tone 0 the underpasses' red, 1 gray (stair treads)
} as const;

/** The tag's z on walls and trim: how far the stone leans to the yellower cream of the St. Nina school (0..1). */
export const CREAM = 1;

/** Atlas panels: [x, y, width, height] in pixels of the atlas, the meters the panel spans across, and whether it tiles. */
export const PANEL = {
  band: 0, // the portal's interlace band (vertical strip, tiles along its length)
  narrow: 1, // a narrow girih band (vertical strip, tiles along its length)
  field: 2, // the girih field round the arch (tiles both ways)
  lattice: 3, // the vent kiosk's pierced screen (tiles both ways)
  flutes: 4, // a fluted pilaster (vertical strip, tiles along its length)
  rosette: 5, // a carved medallion (once)
  emblem: 6, // the state emblem (once, painted)
  plaque: 7, // the black plaque by the door (once, painted)
  relief: 8, // the portal plinth's carved panel (once)
} as const;

const ATLAS_W = 1024;
const ATLAS_H = 512;
// x, y, w, h (px), meters across (width), tiles (0 none, 1 vertical, 2 both).
const PANELS: [number, number, number, number, number, number][] = [
  [0, 0, 128, 512, 0.55, 1],
  [128, 0, 128, 512, 0.5, 1],
  [256, 0, 256, 256, 0.9, 2],
  [512, 0, 256, 256, 0.64, 2],
  [768, 0, 128, 256, 0.5, 1],
  [896, 0, 128, 128, 0.6, 0],
  [256, 256, 256, 256, 1.0, 0],
  [512, 256, 128, 208, 0.62, 0],
  [640, 256, 384, 192, 1.6, 0],
];

/** Meters a panel spans: [width, height]. */
export function panelSize(p: number): [number, number] {
  const [, , w, h, m] = PANELS[p];
  return [m, (m * h) / w];
}

/** Albedo of the Academy's limestone (sRGB 0..1), from the reference photos. */
export const ACADEMY_STONE: [number, number, number] = [0.8, 0.735, 0.625];

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise on a size x size grid, octaves from `big` to `small` pixels, 0..1. */
function noise(size: number, random: () => number, big: number, small: number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let cs = big; cs >= small; cs /= 2) {
    const g = Math.max(1, Math.round(size / cs));
    const grid = new Float32Array(g * g).map(() => random());
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * g;
      const y0 = Math.floor(gy) % g;
      const y1 = (y0 + 1) % g;
      let fy = gy - Math.floor(gy);
      fy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * g;
        const x0 = Math.floor(gx) % g;
        const x1 = (x0 + 1) % g;
        let fx = gx - Math.floor(gx);
        fx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * g + x0] + (grid[y0 * g + x1] - grid[y0 * g + x0]) * fx;
        const b = grid[y1 * g + x0] + (grid[y1 * g + x1] - grid[y1 * g + x0]) * fx;
        out[y * size + x] += (a + (b - a) * fy) * amp;
      }
    }
    total += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

// Phones get the textures at half size (a quarter of the memory).
const MASONRY = { size: QUALITY.low ? 256 : 512, meters: 4, course: 0.4, groove: 0.036 };

/**
 * Rusticated ashlar: courses 0.4 m high with a V-groove between them (the
 * strong horizontal lines of the facades), blocks of 0.8 to 1.7 m with fine
 * vertical joints, each block a little lighter, darker or yellower.
 */
function masonryTextures(): { map: Texture; normalMap: Texture } {
  const { size, meters, course, groove } = MASONRY;
  const random = rng(29);
  const ppm = size / meters;
  const fine = noise(size, random, 16, 1);
  const broad = noise(size, random, 128, 16);
  const courses = Math.round(meters / course);
  const height = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 4);
  const [sr, sg, sb] = ACADEMY_STONE;
  for (let c = 0; c < courses; c++) {
    // Block joints along this course (wrapping), staggered from the course below.
    const joints: number[] = [];
    let x = random() * meters;
    const start = x;
    while (x < start + meters - 0.7) {
      joints.push(x % meters);
      x += 0.8 + random() * 0.9;
    }
    const tones = joints.map(() => [random(), random()]);
    const y0 = Math.round(c * course * ppm);
    const y1 = Math.round((c + 1) * course * ppm);
    for (let y = y0; y < y1; y++) {
      const dy = Math.min(y - y0 + 0.5, y1 - y - 0.5) / ppm; // meters to the nearest groove
      for (let px = 0; px < size; px++) {
        const xm = (px + 0.5) / ppm;
        let k = 0;
        let dj = Infinity;
        for (let j = 0; j < joints.length; j++) {
          const d = Math.abs(xm - joints[j]);
          dj = Math.min(dj, d, meters - d);
          // The block this pixel is in: the last joint at or before it (wrapping).
          if (joints[j] <= xm) k = j;
          else if (j === 0) k = joints.length - 1;
        }
        if (xm < joints[0]) k = joints.length - 1;
        const i = y * size + px;
        const n = fine[i];
        // The groove: a V channel; vertical joints are hairlines.
        const g = Math.min(dy / (groove / 2), 1);
        const vj = Math.min(dj / 0.004, 1);
        const face = Math.sqrt(g) * (0.75 + 0.25 * vj);
        const [t0, t1] = tones[k];
        const tone = (1 + (t0 - 0.5) * 0.12) * (0.9 + 0.2 * n) * (1 - Math.max(broad[i] - 0.6, 0) * 0.5);
        const warm = (t1 - 0.5) * 0.06;
        const shade = 0.72 + 0.28 * face;
        color[i * 4] = Math.min(sr * tone * shade * (1 + warm), 1) * 255;
        color[i * 4 + 1] = Math.min(sg * tone * shade, 1) * 255;
        color[i * 4 + 2] = Math.min(sb * tone * shade * (1 - warm), 1) * 255;
        color[i * 4 + 3] = 255;
        height[i] = 0.3 + 0.7 * g * (0.85 + 0.15 * vj) + (n - 0.5) * 0.06;
      }
    }
  }
  const normal = normalFromHeight(height, size, size, 2.4, true);
  const tex = (data: Uint8Array, srgb: boolean): Texture => {
    const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.repeat.set(1 / meters, 1 / meters);
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(color, true), normalMap: tex(normal, false) };
}

/** A tangent-space normal map (rgba bytes) from a height field, +v up the texture's rows. */
function normalFromHeight(height: Float32Array, w: number, h: number, strength: number, wrap: boolean): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => {
    if (wrap) return height[((y + h) % h) * w + ((x + w) % w)];
    return height[Math.min(Math.max(y, 0), h - 1) * w + Math.min(Math.max(x, 0), w - 1)];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      // Rows run down the image, v runs up the wall.
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const o = (y * w + x) * 4;
      out[o] = (dx / l) * 127.5 + 127.5;
      out[o + 1] = (dy / l) * 127.5 + 127.5;
      out[o + 2] = (1 / l) * 127.5 + 127.5;
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---- The carving atlas: drawn on a canvas, height in alpha, paint in rgb. ----

type Ctx = CanvasRenderingContext2D;

/** Draws `draw` into the panel's rectangle, clipped, with (0,0) at its top left and `ppm` pixels a meter. */
function inPanel(g: Ctx, p: number, draw: (g: Ctx, w: number, h: number, ppm: number) => void): void {
  const [x, y, w, h, m] = PANELS[p];
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.translate(x, y);
  draw(g, w, h, w / m);
  g.restore();
}

/** Strokes a path several times, narrowing and brightening, so the strap gets a rounded (carved) profile in the height. */
function strap(g: Ctx, path: () => void, width: number): void {
  const steps = 5;
  for (let s = 0; s < steps; s++) {
    const t = s / (steps - 1);
    const v = Math.round(110 + 145 * Math.sqrt(t));
    g.strokeStyle = `rgb(${v},${v},${v})`;
    g.lineWidth = width * (1 - 0.7 * t);
    g.beginPath();
    path();
    g.stroke();
  }
}

/**
 * Adds the strapwork of an eight-fold star lattice in cells of size s to the current path: in
 * each cell two squares (one turned 45 degrees) make an eight-pointed star round a small
 * octagon, and bars join each star's points to its neighbours'. Drawn for the 3x3 cells
 * round the tile so it wraps.
 */
function khatam(g: Ctx, s: number, ox: number, oy: number): void {
  const R = s * 0.4;
  const d = R * Math.SQRT1_2;
  for (let cx = -1; cx <= 1; cx++) {
    for (let cy = -1; cy <= 1; cy++) {
      const x0 = ox + cx * s + s / 2;
      const y0 = oy + cy * s + s / 2;
      for (const rot of [0, Math.PI / 4]) {
        for (let k = 0; k <= 4; k++) {
          const a = rot + (k * Math.PI) / 2;
          const px = x0 + Math.cos(a) * R;
          const py = y0 + Math.sin(a) * R;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
      }
      for (let k = 0; k <= 8; k++) {
        const a = Math.PI / 8 + (k * Math.PI) / 4;
        const px = x0 + Math.cos(a) * R * 0.42;
        const py = y0 + Math.sin(a) * R * 0.42;
        if (k === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      // Bars to the next cells, straight and diagonal.
      g.moveTo(x0 + R, y0);
      g.lineTo(x0 + s - R, y0);
      g.moveTo(x0, y0 + R);
      g.lineTo(x0, y0 + s - R);
      g.moveTo(x0 + d, y0 + d);
      g.lineTo(x0 + s - d, y0 + s - d);
      g.moveTo(x0 - d, y0 + d);
      g.lineTo(x0 - s + d, y0 + s - d);
    }
  }
}

/**
 * Adds the star-and-cross lattice (khatam) to the current path: eight-pointed stars of two
 * squares centered on a grid of pitch P, their axis points touching, so the gaps between them
 * are crosses; a small octagon inside each star. Covers -1..n cells so tiles wrap.
 */
function starCross(g: Ctx, P: number, ox: number, oy: number, nx: number, ny: number, inner = true): void {
  const R = P / 2;
  const r = R * Math.cos(Math.PI / 4) / Math.cos(Math.PI / 8);
  for (let i = -1; i <= nx; i++) {
    for (let j = -1; j <= ny; j++) {
      const x0 = ox + i * P;
      const y0 = oy + j * P;
      for (let k = 0; k <= 16; k++) {
        const a = (k * Math.PI) / 8;
        const rr = k % 2 === 0 ? R : r;
        const px = x0 + Math.cos(a) * rr;
        const py = y0 + Math.sin(a) * rr;
        if (k === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      if (inner) {
        for (let k = 0; k <= 8; k++) {
          const a = Math.PI / 8 + (k * Math.PI) / 4;
          const px = x0 + Math.cos(a) * r * 0.55;
          const py = y0 + Math.sin(a) * r * 0.55;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
      }
    }
  }
}

function carvingAtlas(): { atlas: Texture } {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const g = canvas.getContext('2d')!;
  // Height is drawn as gray first (black deep, white proud), then moved into alpha.
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, ATLAS_W, ATLAS_H);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // The interlace band: two strands looping round a chain of rings, between plain fillets.
  inPanel(g, PANEL.band, (g, w, h, ppm) => {
    g.fillStyle = 'rgb(70,70,70)';
    g.fillRect(0.12 * ppm, 0, w - 0.24 * ppm, h);
    const cx = w / 2;
    const pitch = h / 6; // tiles: a whole number of loops per panel
    const amp = (w / 2 - 0.15 * ppm) * 0.95;
    for (const phase of [0, Math.PI]) {
      strap(g, () => {
        for (let y = -pitch; y <= h + pitch; y += 2) {
          const x = cx + Math.sin((y / pitch) * Math.PI * 2 + phase) * amp;
          if (y === -pitch) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
      }, 0.055 * ppm);
    }
    for (let k = -1; k <= 6; k++) {
      strap(g, () => {
        g.moveTo(cx + amp * 0.42, (k + 0.5) * pitch);
        g.arc(cx, (k + 0.5) * pitch, amp * 0.42, 0, Math.PI * 2);
      }, 0.04 * ppm);
      strap(g, () => {
        g.moveTo(cx + amp * 0.16, k * pitch);
        g.arc(cx, k * pitch, amp * 0.16, 0, Math.PI * 2);
      }, 0.03 * ppm);
    }
    // Fillets either side.
    g.fillStyle = 'rgb(235,235,235)';
    g.fillRect(0, 0, 0.07 * ppm, h);
    g.fillRect(w - 0.07 * ppm, 0, 0.07 * ppm, h);
  });

  // A narrow girih band: a column of small eight-pointed stars and crosses.
  inPanel(g, PANEL.narrow, (g, w, h, ppm) => {
    g.fillStyle = 'rgb(80,80,80)';
    g.fillRect(0.06 * ppm, 0, w - 0.12 * ppm, h);
    const s = w - 0.12 * ppm;
    g.save();
    g.translate(0.06 * ppm, 0);
    for (let y = -s; y < h + s; y += s) strap(g, () => khatam(g, s, 0, y), 0.022 * ppm);
    g.restore();
    g.fillStyle = 'rgb(235,235,235)';
    g.fillRect(0, 0, 0.05 * ppm, h);
    g.fillRect(w - 0.05 * ppm, 0, 0.05 * ppm, h);
  });

  // The girih field: the star-and-cross lattice, two stars across the tile, tiling both ways.
  inPanel(g, PANEL.field, (g, w, h, ppm) => {
    g.fillStyle = 'rgb(70,70,70)';
    g.fillRect(0, 0, w, h);
    const P = w / 2;
    // The crosses' middles carry a small raised boss.
    g.fillStyle = 'rgb(170,170,170)';
    for (let i = 0; i <= 2; i++) {
      for (let j = 0; j <= 2; j++) {
        g.beginPath();
        g.arc((i + 0.5) * P - P, (j + 0.5) * P - P, P * 0.07, 0, Math.PI * 2);
        g.arc((i + 0.5) * P, (j + 0.5) * P, P * 0.07, 0, Math.PI * 2);
        g.fill();
      }
    }
    strap(g, () => starCross(g, P, 0, 0, 2, 2), 0.026 * ppm);
  });

  // The kiosk's pierced screen: the same lattice, holes through the stars' middles and the crosses.
  inPanel(g, PANEL.lattice, (g, w, h, ppm) => {
    g.fillStyle = 'rgb(150,150,150)';
    g.fillRect(0, 0, w, h);
    const P = w / 2;
    g.fillStyle = 'rgb(0,0,0)';
    for (let i = -1; i <= 2; i++) {
      for (let j = -1; j <= 2; j++) {
        g.beginPath();
        g.arc(i * P, j * P, P * 0.17, 0, Math.PI * 2);
        g.fill();
        g.beginPath();
        g.arc((i + 0.5) * P, (j + 0.5) * P, P * 0.2, 0, Math.PI * 2);
        g.fill();
        // The star's points between its middle and its outline: small piercings.
        for (let k = 0; k < 8; k++) {
          const a = Math.PI / 8 + (k * Math.PI) / 4;
          g.beginPath();
          g.arc(i * P + Math.cos(a) * P * 0.3, j * P + Math.sin(a) * P * 0.3, P * 0.05, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    strap(g, () => starCross(g, P, 0, 0, 2, 2, false), 0.03 * ppm);
  });

  // Flutes: five round channels down a pilaster.
  inPanel(g, PANEL.flutes, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    const n = 5;
    for (let k = 0; k <= n * 8; k++) {
      const t = k / (n * 8);
      const u = (t * n) % 1;
      const edge = t < 0.08 || t > 0.92;
      const v = edge ? 240 : Math.round(110 + 130 * Math.abs(u - 0.5) * 2);
      grad.addColorStop(t, `rgb(${v},${v},${v})`);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });

  // A rosette: a carved eight-petal flower in a ring.
  inPanel(g, PANEL.rosette, (g, w, h, ppm) => {
    g.fillStyle = 'rgb(200,200,200)';
    g.fillRect(0, 0, w, h);
    const c = w / 2;
    g.fillStyle = 'rgb(90,90,90)';
    g.beginPath();
    g.arc(c, c, w * 0.42, 0, Math.PI * 2);
    g.fill();
    strap(g, () => g.arc(c, c, w * 0.42, 0, Math.PI * 2), 0.03 * ppm);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      strap(g, () => {
        g.moveTo(c, c);
        g.quadraticCurveTo(c + Math.cos(a - 0.4) * w * 0.3, c + Math.sin(a - 0.4) * w * 0.3, c + Math.cos(a) * w * 0.36, c + Math.sin(a) * w * 0.36);
        g.quadraticCurveTo(c + Math.cos(a + 0.4) * w * 0.3, c + Math.sin(a + 0.4) * w * 0.3, c, c);
      }, 0.05 * ppm);
    }
    g.fillStyle = 'rgb(255,255,255)';
    g.beginPath();
    g.arc(c, c, w * 0.07, 0, Math.PI * 2);
    g.fill();
  });

  // The plinth's relief panel: a moulded frame round an arabesque, a rosette in the middle and
  // scrolling stems with leaves either side, mirrored.
  inPanel(g, PANEL.relief, (g, w, h, ppm) => {
    g.fillStyle = 'rgb(230,230,230)';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgb(110,110,110)';
    g.fillRect(0.09 * ppm, 0.09 * ppm, w - 0.18 * ppm, h - 0.18 * ppm);
    strap(g, () => g.rect(0.09 * ppm, 0.09 * ppm, w - 0.18 * ppm, h - 0.18 * ppm), 0.035 * ppm);
    const cx = w / 2;
    const cy = h / 2;
    const half = cx - 0.16 * ppm;
    for (const side of [-1, 1]) {
      g.save();
      g.translate(cx, cy);
      g.scale(side, 1);
      // A stem in two waves from the rosette to the end, a spiral at each crest, leaves along it.
      strap(g, () => {
        for (let x = 0.12 * ppm; x <= half; x += 2) {
          const y = Math.sin(((x - 0.12 * ppm) / (half - 0.12 * ppm)) * Math.PI * 2) * h * 0.2;
          if (x === 0.12 * ppm) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
      }, 0.035 * ppm);
      for (const [t, up] of [[0.25, -1], [0.75, 1]] as const) {
        const x = 0.12 * ppm + t * (half - 0.12 * ppm);
        const y = up * h * 0.2;
        strap(g, () => {
          for (let k = 0; k <= 40; k++) {
            const a = (k / 40) * Math.PI * 1.7;
            const rr = 0.075 * ppm * (1 - k / 55);
            const px = x + Math.sin(a) * rr;
            const py = y - up * (0.075 * ppm - Math.cos(a) * rr);
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
        }, 0.022 * ppm);
        // Two leaves off the stem.
        g.fillStyle = 'rgb(200,200,200)';
        for (const dx of [-0.09, 0.09]) {
          g.beginPath();
          g.ellipse(x + dx * ppm, -up * h * 0.06, 0.05 * ppm, 0.018 * ppm, dx * up * 4, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.restore();
    }
    // The rosette.
    g.fillStyle = 'rgb(140,140,140)';
    g.beginPath();
    g.arc(cx, cy, 0.11 * ppm, 0, Math.PI * 2);
    g.fill();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      g.fillStyle = 'rgb(215,215,215)';
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * 0.06 * ppm, cy + Math.sin(a) * 0.06 * ppm, 0.045 * ppm, 0.018 * ppm, a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgb(250,250,250)';
    g.beginPath();
    g.arc(cx, cy, 0.022 * ppm, 0, Math.PI * 2);
    g.fill();
  });

  // Move the gray height into alpha; the painted panels below are drawn afterwards over opaque alpha.
  const img = g.getImageData(0, 0, ATLAS_W, ATLAS_H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i + 3] = d[i];
    d[i] = d[i + 1] = d[i + 2] = 255;
  }
  g.putImageData(img, 0, 0);

  // The state emblem: the white eight-pointed star on blue, red and green, the flame in its middle,
  // a wreath of oak leaves and wheat round the lower half.
  inPanel(g, PANEL.emblem, (g, w) => {
    const c = w / 2;
    g.fillStyle = '#d8cfb8';
    g.fillRect(0, 0, w, w);
    const R = w * 0.47;
    // Wreath.
    g.lineWidth = w * 0.07;
    g.strokeStyle = '#3d6b2e';
    g.beginPath();
    g.arc(c, c, R * 0.93, Math.PI * 0.1, Math.PI * 0.9);
    g.stroke();
    g.strokeStyle = '#c99a3a';
    g.lineWidth = w * 0.03;
    g.beginPath();
    g.arc(c, c, R * 0.98, Math.PI * 0.15, Math.PI * 0.85);
    g.stroke();
    // Tricolour ring.
    const ring = (r: number, col: string) => {
      g.fillStyle = col;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.fill();
    };
    ring(R * 0.8, '#1d3f8f');
    ring(R * 0.7, '#ffffff');
    // The star.
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#1d3f8f';
    g.lineWidth = w * 0.012;
    g.beginPath();
    for (let k = 0; k < 16; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 8;
      const r = k % 2 === 0 ? R * 0.78 : R * 0.5;
      const x = c + Math.cos(a) * r;
      const y = c + Math.sin(a) * r;
      if (k === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    g.stroke();
    ring(R * 0.4, '#1d3f8f');
    ring(R * 0.33, '#c8102e');
    ring(R * 0.26, '#00925a');
    // The flame.
    g.fillStyle = '#e8402a';
    g.beginPath();
    g.moveTo(c, c - R * 0.24);
    g.quadraticCurveTo(c + R * 0.16, c - R * 0.02, c + R * 0.08, c + R * 0.16);
    g.lineTo(c - R * 0.08, c + R * 0.16);
    g.quadraticCurveTo(c - R * 0.16, c - R * 0.02, c, c - R * 0.24);
    g.fill();
    g.fillStyle = '#ffd34a';
    g.beginPath();
    g.ellipse(c, c + R * 0.06, R * 0.04, R * 0.09, 0, 0, Math.PI * 2);
    g.fill();
  });

  // The plaque: polished black stone with the emblem and the Academy's name in gold.
  inPanel(g, PANEL.plaque, (g, w, h) => {
    g.fillStyle = '#0c0c0e';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#a7854a';
    g.lineWidth = 2;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#c9a35a';
    g.beginPath();
    g.arc(w / 2, 34, 15, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#0c0c0e';
    g.beginPath();
    g.arc(w / 2, 34, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d9b56c';
    g.textAlign = 'center';
    g.font = 'bold 11px Arial, sans-serif';
    const lines = ['AZƏRBAYCAN', 'RESPUBLİKASININ', 'PREZİDENTİ YANINDA', 'DÖVLƏT İDARƏÇİLİK', 'AKADEMİYASI'];
    lines.forEach((t, i) => g.fillText(t, w / 2, 76 + i * 22, w - 14));
  });

  // Panels are addressed in fractions of the atlas, so phones can take it at half size.
  let image: HTMLCanvasElement = canvas;
  if (QUALITY.low) {
    image = document.createElement('canvas');
    image.width = ATLAS_W / 2;
    image.height = ATLAS_H / 2;
    const h = image.getContext('2d')!;
    h.imageSmoothingQuality = 'high';
    h.drawImage(canvas, 0, 0, ATLAS_W / 2, ATLAS_H / 2);
  }
  const atlas = new CanvasTexture(image);
  atlas.colorSpace = SRGBColorSpace;
  atlas.wrapS = atlas.wrapT = ClampToEdgeWrapping;
  atlas.minFilter = LinearMipmapLinearFilter;
  atlas.magFilter = LinearFilter;
  atlas.anisotropy = 8;
  // Alpha is height, not coverage: keep it out of premultiplication.
  atlas.premultiplyAlpha = false;
  // Rows as drawn: v runs down the canvas (acPanelUv counts from the top).
  atlas.flipY = false;
  return { atlas };
}

const glslPanels = () =>
  PANELS.map(([x, y, w, h, m, tile], i) => `if ( p == ${i} ) { o = vec4( ${x}.0, ${y}.0, ${w}.0, ${h}.0 ); ppm = ${(w / m).toFixed(2)}; tiles = ${tile}; }`).join('\n\telse ');

const GLSL = /* glsl */ `
uniform sampler2D acAtlas;
varying vec4 vAcTag;
varying vec2 vAcUv;
varying vec3 vAcW;

float acHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
float acNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	vec2 o = vec2( 0.0, 1.0 );
	float a = mix( mix( acHash( i.xy + i.z * 17.1 ), acHash( i.xy + o.yx + i.z * 17.1 ), f.x ), mix( acHash( i.xy + o.xy + i.z * 17.1 ), acHash( i.xy + o.yy + i.z * 17.1 ), f.x ), f.y );
	float b = mix( mix( acHash( i.xy + ( i.z + 1.0 ) * 17.1 ), acHash( i.xy + o.yx + ( i.z + 1.0 ) * 17.1 ), f.x ), mix( acHash( i.xy + o.xy + ( i.z + 1.0 ) * 17.1 ), acHash( i.xy + o.yy + ( i.z + 1.0 ) * 17.1 ), f.x ), f.y );
	return mix( a, b, f.z );
}
// Coverage of a box (half sizes hs round c), antialiased over fw.
float acBox( vec2 p, vec2 c, vec2 hs, vec2 fw ) {
	vec2 d = abs( p - c ) - hs;
	vec2 m = 1.0 - smoothstep( -fw, fw, d );
	return m.x * m.y;
}
float acLine( float x, float at, float w, float fw ) {
	return 1.0 - smoothstep( w - fw, w + fw, abs( x - at ) );
}
// Atlas texel coordinates of a panel point (meters from its bottom left), and the pixels-per-meter.
vec2 acPanelUv( int p, vec2 m, out float ppm ) {
	vec4 o = vec4( 0.0 );
	int tiles = 0;
	ppm = 1.0;
	${glslPanels()}
	vec2 px = m * ppm;
	if ( tiles >= 1 ) px.y = mod( px.y, o.w );
	if ( tiles >= 2 ) px.x = mod( px.x, o.z );
	px = clamp( px, vec2( 0.5 ), o.zw - 0.5 );
	// Rows run down the canvas: flip v.
	return vec2( o.x + px.x, o.y + o.w - px.y ) / vec2( ${ATLAS_W}.0, ${ATLAS_H}.0 );
}
`;

export interface AcademyMaterials {
  /** The building: stone, carvings, glass, doors, roof and soil (see AK). */
  stone: MeshStandardMaterial;
}

let shared: AcademyMaterials | null = null;

/** The Academy's materials, made once (at startup, so the warm-up prepares them). */
export function academyMaterials(): AcademyMaterials {
  if (shared) return shared;
  const { map, normalMap } = masonryTextures();
  const { atlas } = carvingAtlas();
  const stone = new MeshStandardMaterial({ map, normalMap, roughness: 0.86, metalness: 0 });
  stone.name = 'academy-stone';
  stone.userData.atlas = atlas;
  // Lit from below at night, the way Baku floodlights its stone (amber, fading up the wall).
  addFloodlight(stone, 0.12, 5);
  patchMaterial(stone, 'academy-facade', (shader) => {
    shader.uniforms.acAtlas = { value: atlas };
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vAcTag;\nvarying vec2 vAcUv;\nvarying vec3 vAcW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAcTag = tag;\nvAcUv = uv;\nvAcW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
	float acKind = floor( vAcTag.x + 0.5 );
	vec2 acFw = max( fwidth( vAcUv ), vec2( 1e-4 ) );
	float acNear = 1.0 - smoothstep( 0.03, 0.09, max( acFw.x, acFw.y ) );
	vec2 acDx = dFdx( vAcUv );
	vec2 acDy = dFdy( vAcUv );
	float acRough = -1.0; // overrides the roughness when set
	float acFlat = 0.0; // 1: no masonry normal
	vec3 acCarveN = vec3( 0.0, 0.0, 1.0 );
	float acCarved = 0.0;
	vec3 acGlow = vec3( 0.0 ); // emitted at night
	float acShade = 1.0; // the share of the sun and sky that reaches it (the underpass passage's dark)
	float acGlass = 0.0;
	float acBoost = 0.0;
	vec3 acStone = vec3( ${ACADEMY_STONE.map((c) => (c ** 2.2).toFixed(4)).join(', ')} );
	// Slow patches of lighter and darker, warmer and greyer stone, so long walls don't repeat.
	float acBig = acNoise( vAcW / 19.0 + 3.1 );
	float acMid = acNoise( vAcW / 5.3 + 7.7 );
	float acWeather = 0.86 + 0.18 * acBig + 0.1 * acMid;
	vec3 acTint = mix( vec3( 1.03, 1.0, 0.95 ), vec3( 0.97, 0.99, 1.03 ), acBig );
	// The school's stone is a yellower cream than the Academy's.
	vec3 acCream = mix( vec3( 1.0 ), vec3( 1.02, 0.985, 0.82 ), clamp( vAcTag.z, 0.0, 1.0 ) * step( acKind, ${AK.trim}.5 ) );
	if ( acKind == ${AK.wall}.0 ) {
		diffuseColor.rgb *= acWeather * acTint * acCream;
		acBoost = vAcTag.w;
	} else if ( acKind == ${AK.trim}.0 || acKind == ${AK.panels}.0 ) {
		float n = acNoise( vAcW * 3.7 ) * 0.6 + acNoise( vAcW * 11.0 ) * 0.4;
		diffuseColor.rgb = acStone * ( 0.95 + 0.1 * n ) * acWeather * acTint * acCream;
		acFlat = 1.0;
		acBoost = vAcTag.w;
		if ( acKind == ${AK.panels}.0 ) {
			// Upright slabs, about 0.9 m wide, with recessed joints and a darker foot.
			float j = acLine( fract( vAcUv.x / 0.92 + 0.5 ) * 0.92, 0.46, 0.012, acFw.x );
			diffuseColor.rgb *= 1.0 - 0.35 * j * acNear;
		}
	} else if ( acKind == ${AK.carve}.0 || acKind == ${AK.decal}.0 ) {
		float ppm;
		int p = int( vAcTag.y + 0.5 );
		vec2 auv = acPanelUv( p, vAcUv, ppm );
		vec2 sc = ppm / vec2( ${ATLAS_W}.0, ${ATLAS_H}.0 );
		vec2 gx = acDx * sc * vec2( 1.0, -1.0 );
		vec2 gy = acDy * sc * vec2( 1.0, -1.0 );
		vec4 t = textureGrad( acAtlas, auv, gx, gy );
		if ( acKind == ${AK.decal}.0 ) {
			diffuseColor.rgb = t.rgb;
			acFlat = 1.0;
			acRough = 0.45;
		} else {
			float h = t.a;
			// Slopes from neighbouring texels (one texel a step), for the carving's normal.
			vec2 e = vec2( 1.0 / ${ATLAS_W}.0, 1.0 / ${ATLAS_H}.0 );
			float hu = textureGrad( acAtlas, auv + vec2( e.x, 0.0 ), gx, gy ).a;
			float hv = textureGrad( acAtlas, auv - vec2( 0.0, e.y ), gx, gy ).a;
			float depth = 0.022 * ppm; // meters of relief over a texel's meters
			acCarveN = normalize( vec3( ( h - hu ) * depth * acNear, ( h - hv ) * depth * acNear, 1.0 ) );
			acCarved = 1.0;
			float n = acNoise( vAcW * 5.0 );
			diffuseColor.rgb = acStone * ( 0.97 + 0.06 * n ) * acWeather * acTint;
			// Recesses hold shadow and grime; seen from far the carving reads as a fine darker texture.
			diffuseColor.rgb *= mix( 0.82, 0.5 + 0.55 * h, acNear );
			// Pierced: the holes are dark.
			if ( vAcTag.z > 0.5 ) diffuseColor.rgb *= mix( 0.06, 1.0, smoothstep( 0.05, 0.3, h ) );
			acBoost = vAcTag.w;
		}
	} else if ( acKind == ${AK.glass}.0 || acKind == ${AK.fanlight}.0 ) {
		// A window: white uPVC frames (a transom near the top, casements below), dark rooms behind the
		// glass, blinds or curtains in many.
		vec2 q = vAcUv;
		float W = vAcTag.z;
		float H = vAcTag.w;
		// The id snapped to its whole number (interpolation leaves it a hair off, which the hash would
		// turn into speckle); a half id (BROWN_FRAMES) marks brown frames.
		float id = floor( vAcTag.y + 0.25 );
		bool brown = fract( vAcTag.y + 0.25 ) > 0.5;
		float r = acHash( vec2( id * 1.37, 7.1 ) );
		float fr = 0.065;
		float frame = 1.0 - acBox( q, vec2( W, H ) * 0.5, vec2( W, H ) * 0.5 - fr, acFw );
		float transom = H * ( H > 2.4 ? 0.78 : 0.72 );
		if ( acKind == ${AK.fanlight}.0 ) transom = -1.0;
		float mull = 0.0;
		if ( transom > 0.0 ) {
			mull = max( mull, acLine( q.y, transom, 0.035, acFw.y ) );
			float cas = W > 1.6 ? 3.0 : 2.0;
			float cx = W / cas;
			if ( q.y < transom ) mull = max( mull, acLine( fract( q.x / cx + 0.5 ) * cx, cx * 0.5, 0.03, acFw.x ) * step( fr, q.x ) * step( q.x, W - fr ) );
		}
		frame = max( frame, mull * acNear );
		float drop = ( 0.25 + 0.6 * fract( r * 9.1 ) ) * max( transom, 0.0 );
		float blinds = step( 0.45, r ) * step( transom - drop, q.y ) * step( q.y, transom );
		// Basement windows (negative ids) have welded grilles.
		if ( id < -0.5 ) {
			float bars = max( acLine( fract( q.x / 0.13 + 0.5 ) * 0.13, 0.065, 0.011, acFw.x ), max( acLine( q.y, H * 0.33, 0.012, acFw.y ), acLine( q.y, H * 0.66, 0.012, acFw.y ) ) );
			frame = max( frame, bars * acNear );
			blinds = 0.0;
		}
		vec3 room = vec3( 0.03, 0.033, 0.036 ) * ( 0.8 + 0.4 * fract( r * 3.3 ) );
		vec3 blind = vec3( 0.34, 0.33, 0.3 ) * ( 0.7 + 0.3 * fract( r * 5.7 ) );
		vec3 glassCol = mix( room, blind, blinds * 0.85 );
		// Brown wooden frames on half ids (BROWN_FRAMES, the school's), white uPVC otherwise.
		vec3 frameCol = id < -0.5 ? vec3( 0.03, 0.03, 0.03 ) : brown ? vec3( 0.2, 0.068, 0.02 ) : vec3( 0.78, 0.78, 0.76 );
		diffuseColor.rgb = mix( glassCol, frameCol, frame );
		acRough = mix( 0.14, 0.45, frame );
		acFlat = 1.0;
		acGlass = 1.0 - frame;
		// At night some offices are still lit: warm or cool white, many dim.
		float lit = step( r, 0.32 );
		float k = fract( r * 13.7 );
		vec3 warm = k < 0.5 ? vec3( 1.0, 0.7, 0.42 ) : k < 0.85 ? vec3( 1.0, 0.84, 0.66 ) : vec3( 0.86, 0.92, 1.0 );
		acGlow = warm * lit * mix( 0.12, 0.5, fract( r * 41.3 ) ) * ( 1.0 - 0.5 * blinds ) * ( 1.0 - frame );
	} else if ( acKind == ${AK.door}.0 ) {
		// White double doors: two leaves of raised panels.
		vec2 q = vAcUv;
		float W = vAcTag.z;
		float H = vAcTag.w;
		float x = q.x < W * 0.5 ? q.x : W - q.x; // from the leaf's hinge side
		float lw = W * 0.5;
		float panel = acBox( vec2( x, q.y ), vec2( lw * 0.5, H * 0.17 ), vec2( lw * 0.32, H * 0.11 ), acFw )
			+ acBox( vec2( x, q.y ), vec2( lw * 0.5, H * 0.47 ), vec2( lw * 0.32, H * 0.15 ), acFw )
			+ acBox( vec2( x, q.y ), vec2( lw * 0.5, H * 0.8 ), vec2( lw * 0.32, H * 0.13 ), acFw );
		float edge = 1.0 - acBox( vec2( x, q.y ), vec2( lw * 0.5, H * 0.47 ), vec2( lw * 0.32 + 0.025, H * 0.15 + 0.025 ), acFw );
		float gap = acLine( q.x, W * 0.5, 0.008, acFw.x );
		vec3 paint = fract( vAcTag.y + 0.25 ) > 0.5 ? vec3( 0.075, 0.035, 0.016 ) : vec3( 0.82, 0.82, 0.8 );
		diffuseColor.rgb = paint * ( 1.0 - 0.18 * gap ) * ( 0.9 + 0.1 * panel ) * ( 1.0 - 0.12 * ( 1.0 - edge ) * ( 1.0 - panel ) * acNear );
		// The handles.
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.55, 0.48, 0.3 ), acBox( q, vec2( W * 0.5, H * 0.45 ), vec2( 0.05, 0.12 ), acFw ) * ( 1.0 - acBox( q, vec2( W * 0.5, H * 0.45 ), vec2( 0.012, 0.12 ), acFw ) ) );
		acRough = 0.45;
		acFlat = 1.0;
	} else if ( acKind == ${AK.roof}.0 ) {
		float n = acNoise( vAcW * 0.6 ) * 0.5 + acNoise( vAcW * 2.3 ) * 0.5;
		diffuseColor.rgb = vec3( 0.2, 0.2, 0.2 ) * ( 0.8 + 0.4 * n );
		acRough = 0.95;
		acFlat = 1.0;
	} else if ( acKind == ${AK.zinc}.0 ) {
		// Diamond scales of zinc sheet, each a slightly different grey, with dark seams.
		vec2 d = vec2( vAcUv.x + vAcUv.y, vAcUv.x - vAcUv.y ) / 0.42;
		vec2 cell = floor( d );
		vec2 f = abs( fract( d ) - 0.5 );
		float seam = smoothstep( 0.44, 0.5, max( f.x, f.y ) ) * acNear;
		float tone = 0.9 + 0.18 * acHash( cell );
		diffuseColor.rgb = vec3( 0.36, 0.37, 0.38 ) * tone * ( 1.0 - 0.45 * seam );
		acRough = 0.38;
		acFlat = 1.0;
	} else if ( acKind == ${AK.tin}.0 ) {
		// Standing seams every 0.55 m across the sheets, each sheet a touch lighter or darker, and a faint
		// cross joint every 2 m up the slope.
		float sheet = acHash( vec2( floor( vAcUv.x / 0.55 ), floor( vAcUv.y / 2.0 ) ) );
		float seam = acLine( fract( vAcUv.x / 0.55 + 0.5 ) * 0.55, 0.275, 0.014, acFw.x ) * acNear;
		float joint = acLine( fract( vAcUv.y / 2.0 + 0.5 ) * 2.0, 1.0, 0.01, acFw.y ) * acNear;
		float n = acNoise( vAcW * 0.9 );
		diffuseColor.rgb = vec3( 0.37, 0.44, 0.49 ) * ( 0.93 + 0.1 * sheet + 0.06 * n ) * ( 1.0 + 0.18 * seam - 0.15 * joint );
		acRough = 0.42;
		acFlat = 1.0;
	} else if ( acKind == ${AK.granite}.0 ) {
		// Polished granite: a fine mottle of feldspar and dark mica flecks, glossy.
		float n = acNoise( vAcW * 19.0 ) * 0.5 + acNoise( vAcW * 53.0 ) * 0.5;
		float fleck = smoothstep( 0.66, 0.74, acNoise( vAcW * 91.0 + 3.1 ) );
		vec3 base = mix( vec3( 0.43, 0.23, 0.19 ), vec3( 0.36, 0.355, 0.345 ), clamp( vAcTag.y, 0.0, 1.0 ) );
		diffuseColor.rgb = base * ( 0.8 + 0.36 * n ) * ( 1.0 - 0.5 * fleck );
		acRough = mix( 0.24, 0.6, clamp( vAcTag.y, 0.0, 1.0 ) );
		acFlat = 1.0;
		// Lit (tag.z): the underpass passage's surfaces (1), a wall lamp's diffuser (2), a passage lamp (3).
		if ( vAcTag.z > 2.5 ) {
			diffuseColor.rgb = vec3( 0.62, 0.58, 0.5 );
			acGlow = vec3( 1.0, 0.8, 0.56 ) * 0.5;
		} else if ( vAcTag.z > 1.5 ) {
			diffuseColor.rgb = vec3( 0.75, 0.74, 0.7 );
			acGlow = vec3( 1.0, 0.96, 0.88 ) * 1.6;
		} else if ( vAcTag.z > 0.5 ) {
			// Fading into the dark going in (uv.x: meters from the mouth): slab walls (tag.w 0), granite floor
			// (0.5), a dark ceiling (1); after dark a dim warm light that falls off with depth.
			float fall = exp( - max( vAcUv.x, 0.0 ) / 1.8 );
			vec3 tone = vAcTag.w < 0.25 ? vec3( 0.46, 0.4, 0.31 ) : vAcTag.w < 0.75 ? vec3( 0.3, 0.3, 0.29 ) * ( 0.8 + 0.36 * n ) : vec3( 0.16, 0.155, 0.15 );
			diffuseColor.rgb = tone;
			// Daylight (and the sky's sheen at a glance) reaches only the first meters.
			acShade = 0.03 + 0.97 * fall * fall;
			acGlow = tone * vec3( 1.0, 0.76, 0.5 ) * 0.11 * ( 0.06 + 0.94 * fall );
			acRough = 0.8;
		}
	} else if ( acKind == ${AK.soil}.0 ) {
		// Dark soil under low ground cover: patches of muted green.
		float n = acNoise( vAcW * 4.0 ) * 0.6 + acNoise( vAcW * 13.0 ) * 0.4;
		float leaf = smoothstep( 0.35, 0.7, acNoise( vAcW * 1.7 + 5.0 ) * 0.7 + n * 0.3 );
		diffuseColor.rgb = mix( mix( vec3( 0.05, 0.037, 0.026 ), vec3( 0.085, 0.068, 0.045 ), n ), vec3( 0.05, 0.075, 0.03 ) * ( 0.8 + 0.4 * n ), leaf );
		acRough = 1.0;
		acFlat = 1.0;
	} else {
		diffuseColor.rgb = vec3( 0.02 );
		acFlat = 1.0;
		acRough = 1.0;
	}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\tif ( acRough >= 0.0 ) roughnessFactor = acRough;',
      )
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\n\treflectedLight.directDiffuse *= acShade;\n\treflectedLight.directSpecular *= acShade;\n\treflectedLight.indirectDiffuse *= acShade;\n\treflectedLight.indirectSpecular *= acShade;',
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        /* glsl */ `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	if ( acFlat > 0.5 ) mapN = vec3( 0.0, 0.0, 1.0 );
	if ( acCarved > 0.5 ) mapN = acCarveN;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		totalEmissiveRadiance += acGlow * cityLights;
		// Uplights at the piers: fans of light up the wall from the garden and the sidewalk,
		// stronger on the portal (tag.w), and a band under the cornice.
		if ( vGlow >= 0.0 && acGlass < 0.5 && acKind != ${AK.roof}.0 && acKind != ${AK.soil}.0 && acKind != ${AK.tin}.0 ) {
			float pier = 0.5 + 0.5 * cos( 6.2832 * ( vAcUv.x / 3.4 ) );
			pier *= pier;
			float fan = mix( pier * pier, 0.6, smoothstep( 0.0, 12.0, vGlow ) );
			float flood = exp( - vGlow / 5.5 ) * ( 0.1 + 0.9 * fan ) * ( 1.0 + 1.4 * acBoost );
			totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.6, 0.28 ) * flood * 0.2 * cityLights;
		}
	}`,
      );
  });
  // The street lamps light the lower floors.
  // (Below -1.5 the glow is a sunk stairwell's: the lamps that far above it.)
  addLampLight(stone, { height: 'vGlow < -1.5 ? -vGlow : max( vGlow, 0.0 )', strength: 0.8 });
  shared = { stone };
  return shared;
}
