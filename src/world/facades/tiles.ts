import type { FacadeStyle } from '../../data/cityData';
import { GLASS, Painter, type Mat } from './painter';
import { STYLE_SPECS } from './styles';

/**
 * The tiles of each style, in the order of the texture array layers:
 * three upper-storey variants, two ground-floor variants, the top band,
 * a blank wall, and the roof.
 */
export const LAYERS_PER_STYLE = 8;
export const LAYER = { upper: 0, ground: 3, top: 5, blank: 6, roof: 7 } as const;
export const ROOF_TILE = 8; // meters covered by the roof tile

const WHITE_FRAME = '#e9e6df';
const WOOD = '#5a3b24';
const DARK_METAL = '#3c3f43';
const ALUMINUM = '#a9adb0';

/**
 * Where a modern building's glazed balcony (tile 1) and bay window (extra tile 14) stand out
 * of the wall in 3D: their sides as fractions of the bay, and how far out, meters.
 */
export const MODERN_BOX = { x0: 0.047, x1: 0.953, depth: 0.9 } as const;
export const MODERN_BAY = { x0: 0.07, x1: 0.93, depth: 0.7 } as const;

const stone = (color: string, h = 0.5, rough = 0.85): Mat => ({ color, h, tint: 1, rough });

type Draw = (p: Painter) => void;

// ---------------------------------------------------------------------------
// Limestone blocks of the oil boom and the Stalin era: tall windows in carved
// surrounds with hoods, arched heads or balconies; a rusticated ground floor
// with arched shopfronts; a heavy cornice with dentils.

function classicWall(p: Painter): void {
  p.fill(p.rect(0, 0, p.w, p.h), stone('#eeeeee'));
  p.ashlar(0.45, 1.13, '#d6d6d6', 0.014);
  // String course along the floor line.
  p.fill(p.rect(0, 0, p.w, 0.2), stone('#f6f6f6', 0.68));
  p.fill(p.rect(0, 0.2, p.w, 0.035), stone('#e4e4e4', 0.6));
  p.shade(0, 0.235, p.w, 0.08, 0.25, 0);
}

function classicUpper(variant: number): Draw {
  return (p) => {
    classicWall(p);
    const c = p.w / 2;
    const ww = 1.32;
    const top = 3.12;
    const sill = variant === 2 ? 0.38 : 0.95;
    const sw = 0.18;
    const rise = variant === 1 ? ww / 2 : 0;
    // Carved surround, with a stepped inner moulding.
    if (rise) {
      p.fill(p.arch(c - ww / 2 - sw, sill, ww + 2 * sw, top - sill + sw, rise + sw), stone('#f3f3f3', 0.6));
      p.fill(p.arch(c - ww / 2 - 0.06, sill, ww + 0.12, top - sill + 0.06, rise + 0.06), stone('#e8e8e8', 0.55));
    } else {
      p.fill(p.rect(c - ww / 2 - sw, sill, ww + 2 * sw, top - sill + sw), stone('#f3f3f3', 0.6));
      p.fill(p.rect(c - ww / 2 - 0.06, sill, ww + 0.12, top - sill + 0.06), stone('#e8e8e8', 0.55));
    }
    p.window(c - ww / 2, sill, ww, top - sill, {
      frame: variant === 1 ? WOOD : WHITE_FRAME,
      rise,
      transom: (top - sill) * 0.7,
      revealColor: '#9a9a9a',
    });
    if (variant === 0) {
      // Frieze and a cornice hood on brackets.
      p.fill(p.rect(c - ww / 2 - sw, top + sw, ww + 2 * sw, 0.2), stone('#efefef', 0.62));
      p.fill(p.rect(c - ww / 2 - 0.34, top + sw + 0.2, ww + 0.68, 0.17), stone('#fafafa', 0.82));
      p.shade(c - ww / 2 - 0.34, top + sw + 0.12, ww + 0.68, 0.08, 0, 0.4);
      for (const s of [-1, 1]) p.fill(p.rect(c + s * (ww / 2 + sw + 0.07) - 0.07, top + 0.02, 0.14, sw + 0.18), stone('#f5f5f5', 0.72));
    } else if (variant === 1) {
      // Keystone.
      const ky = top + sw - 0.06;
      p.fill(p.poly([[c - 0.12, ky - 0.05], [c + 0.12, ky - 0.05], [c + 0.17, ky + 0.3], [c - 0.17, ky + 0.3]]), stone('#fbfbfb', 0.78));
    }
    if (variant === 2) {
      // Balcony: slab on brackets and a stone balustrade in front of a French door.
      const bw = 2.5;
      p.fill(p.rect(c - bw / 2, 0.2, bw, 0.18), stone('#f7f7f7', 0.86));
      p.shade(c - bw / 2, 0.05, bw, 0.15, 0.1, 0.45);
      for (const s of [-1, 1]) p.fill(p.poly([[c + s * 0.95 - 0.08, 0.2], [c + s * 0.95 + 0.08, 0.2], [c + s * 0.95 + 0.04, 0.02], [c + s * 0.95 - 0.04, 0.02]]), stone('#f2f2f2', 0.8));
      p.fill(p.rect(c - bw / 2, 0.38, bw, 0.09), stone('#f4f4f4', 0.84));
      p.fill(p.rect(c - bw / 2 - 0.02, 1.2, bw + 0.04, 0.12), stone('#fbfbfb', 0.88));
      const n = 11;
      for (let k = 0; k < n; k++) {
        const x = c - bw / 2 + 0.16 + (k * (bw - 0.32)) / (n - 1);
        const end = k === 0 || k === n - 1;
        if (end) {
          p.fill(p.rect(x - 0.09, 0.47, 0.18, 0.73), stone('#f6f6f6', 0.86));
        } else {
          p.fill(p.rect(x - 0.03, 0.47, 0.06, 0.73), stone('#f2f2f2', 0.82));
          p.fill(p.ellipse(x, 0.72, 0.065, 0.16), stone('#f2f2f2', 0.82));
        }
      }
      p.shade(c - bw / 2, 0.47, bw, 0.73, 0.15, 0.05);
    } else {
      // Sill on two small corbels, and rain grime below it.
      p.fill(p.rect(c - ww / 2 - 0.26, sill - 0.13, ww + 0.52, 0.13), stone('#f8f8f8', 0.8));
      for (const s of [-1, 1]) p.fill(p.rect(c + s * (ww / 2 + 0.05) - 0.07, sill - 0.3, 0.14, 0.17), stone('#f1f1f1', 0.72));
      p.shade(c - ww / 2, sill - 0.9, ww, 0.75, 0, 0.12);
    }
  };
}

function classicGround(variant: number): Draw {
  return (p) => {
    const c = p.w / 2;
    p.fill(p.rect(0, 0, p.w, p.h), stone('#e6e6e6', 0.55));
    // Rustication: deep horizontal channels.
    const rows = 8;
    const ch = (p.h - 0.6) / rows;
    for (let r = 0; r <= rows; r++) {
      p.fill(p.rect(0, 0.45 + r * ch - 0.025, p.w, 0.05), stone('#b8b8b8', 0.3, 0.95));
      p.shade(0, 0.45 + r * ch + 0.025, p.w, 0.05, 0.25, 0);
    }
    // Plinth.
    p.fill(p.rect(0, 0, p.w, 0.45), stone('#cfcfcf', 0.62, 0.8));
    // Band below the first floor.
    p.fill(p.rect(0, p.h - 0.32, p.w, 0.32), stone('#f4f4f4', 0.72));
    p.shade(0, p.h - 0.4, p.w, 0.08, 0, 0.35);
    if (variant === 0) {
      // Arched shopfront with voussoirs and a keystone.
      const ow = 2.2;
      const oh = 3.55;
      p.fill(p.arch(c - ow / 2 - 0.26, 0, ow + 0.52, oh + 0.26, ow / 2 + 0.26), stone('#ededed', 0.62));
      p.window(c - ow / 2, 0.06, ow, oh - 0.06, { frame: DARK_METAL, rise: ow / 2, transom: 2.5, mullions: 2, revealColor: '#8c8c8c' });
      p.fill(p.poly([[c - 0.14, oh - 0.08], [c + 0.14, oh - 0.08], [c + 0.2, oh + 0.3], [c - 0.2, oh + 0.3]]), stone('#fbfbfb', 0.8));
      p.fill(p.rect(c - ow / 2, 0.06, ow, 0.5), { color: '#4a4c4f', h: 0.3, tint: 0, rough: 0.6 });
    } else {
      // Panelled double door under a fanlight, with pilasters.
      const dw = 1.6;
      const dh = 2.7;
      for (const s of [-1, 1]) p.fill(p.rect(c + s * (dw / 2 + 0.2) - 0.2, 0, 0.4, 3.75), stone('#f2f2f2', 0.66));
      p.window(c - dw / 2, 2.85, dw, 0.75, { frame: WOOD, rise: dw / 2, mullions: 2, revealColor: '#8c8c8c' });
      p.fill(p.rect(c - dw / 2, 0, dw, dh), { color: '#4b3020', h: 0.3, tint: 0, rough: 0.7 });
      const wood: Mat = { color: '#5e3d27', h: 0.36, tint: 0, rough: 0.65 };
      for (const s of [-1, 1]) {
        const x0 = c + (s < 0 ? -dw / 2 + 0.1 : 0.06);
        p.fill(p.rect(x0, 0.2, dw / 2 - 0.16, 1.0), wood);
        p.fill(p.rect(x0, 1.35, dw / 2 - 0.16, 1.2), wood);
      }
      p.fill(p.rect(c - 0.015, 0, 0.03, dh), { color: '#2e1d12', h: 0.25, tint: 0, rough: 0.7 });
      p.fill(p.rect(c - dw / 2 - 0.1, dh, dw + 0.2, 0.15), stone('#f6f6f6', 0.75));
    }
  };
}

function classicTop(p: Painter): void {
  p.fill(p.rect(0, 0, p.w, p.h), stone('#efefef', 0.5));
  p.fill(p.rect(0, 0, p.w, 0.06), stone('#f4f4f4', 0.62));
  // Dentils under the corona.
  p.fill(p.rect(0, 0.36, p.w, 0.14), stone('#cfcfcf', 0.5));
  const n = Math.round(p.w / 0.19);
  for (let k = 0; k < n; k++) p.fill(p.rect((k + 0.25) * (p.w / n), 0.36, (p.w / n) * 0.55, 0.14), stone('#f6f6f6', 0.72));
  p.fill(p.rect(0, 0.5, p.w, 0.05), stone('#e8e8e8', 0.78));
  p.fill(p.rect(0, 0.55, p.w, 0.26), stone('#fbfbfb', 0.92));
  p.shade(0, 0.3, p.w, 0.06, 0, 0.5);
  // Parapet with recessed panels and a coping.
  p.fill(p.rect(0, 0.81, p.w, p.h - 0.81), stone('#ececec', 0.55));
  p.fill(p.rect(0.25, 0.95, p.w / 2 - 0.4, 0.38), stone('#e2e2e2', 0.48));
  p.fill(p.rect(p.w / 2 + 0.15, 0.95, p.w / 2 - 0.4, 0.38), stone('#e2e2e2', 0.48));
  p.fill(p.rect(0, p.h - 0.09, p.w, 0.09), stone('#f7f7f7', 0.7));
}

// ---------------------------------------------------------------------------
// The Old City: irregular limestone courses, small deep windows (some with
// pointed heads), wooden shah-nishin balconies, heavy wooden doors.

function rubble(p: Painter, seed: number, y0 = 0, y1 = p.h): void {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  p.fill(p.rect(0, y0, p.w, y1 - y0), stone('#e9e4da', 0.42, 0.95));
  let y = y0;
  while (y < y1 - 0.05) {
    const ch = Math.min(0.22 + rnd() * 0.2, y1 - y);
    let x = -rnd() * 0.6;
    while (x < p.w) {
      const bw = 0.35 + rnd() * 0.6;
      const v = 222 + Math.round((rnd() - 0.5) * 34);
      const color = `rgb(${v},${v - 3},${v - 9})`;
      const h = 0.5 + rnd() * 0.08;
      const x0 = Math.max(x, 0) + 0.02;
      const x1 = Math.min(x + bw, p.w) - 0.02;
      if (x1 > x0) p.fill(p.rect(x0, y + 0.02, x1 - x0, ch - 0.04), stone(color, h, 0.9));
      if (x + bw > p.w) {
        // Wrap the block that crosses the right edge onto the left edge.
        const over = x + bw - p.w - 0.02;
        if (over > 0) p.fill(p.rect(0, y + 0.02, over, ch - 0.04), stone(color, h, 0.9));
      }
      x += bw;
    }
    y += ch;
  }
}

function oldCityUpper(variant: number): Draw {
  return (p) => {
    rubble(p, 101 + variant * 7);
    const c = p.w / 2;
    if (variant === 0) {
      p.window(c - 0.45, 1.05, 0.9, 1.25, { frame: WOOD, transom: 0.85, reveal: 0.1, revealColor: '#8f8a80' });
      p.fill(p.rect(c - 0.62, 2.3, 1.24, 0.2), stone('#f2efe8', 0.66));
      p.fill(p.rect(c - 0.55, 0.96, 1.1, 0.1), stone('#f0ede6', 0.66));
    } else if (variant === 1) {
      p.fill(p.arch(c - 0.58, 0.95, 1.16, 1.75, 0.7, true), stone('#efebe3', 0.58));
      p.window(c - 0.42, 1.0, 0.84, 1.55, { frame: WOOD, rise: 0.56, pointed: true, transom: 0.9, reveal: 0.1, revealColor: '#8f8a80' });
    } else {
      // Shah-nishin: an enclosed wooden balcony with latticed windows.
      const bw = 2.5;
      const x0 = c - bw / 2;
      const wood: Mat = { color: '#6a4529', h: 0.8, tint: 0, rough: 0.75 };
      for (const s of [-1, 1]) p.fill(p.poly([[c + s * 1.0 - 0.07, 0.62], [c + s * 1.0 + 0.07, 0.62], [c + s * 1.0 + 0.03, 0.2], [c + s * 1.0 - 0.03, 0.2]]), { ...wood, h: 0.7 });
      p.shade(x0, 0.1, bw, 0.55, 0.05, 0.4);
      p.fill(p.rect(x0, 0.62, bw, 2.4), wood);
      p.fill(p.rect(x0 - 0.08, 2.98, bw + 0.16, 0.16), { color: '#4b3020', h: 0.9, tint: 0, rough: 0.7 });
      for (let k = 0; k < 3; k++) p.fill(p.rect(x0 + 0.12 + k * 0.78, 0.75, 0.66, 0.55), { color: '#5a3a22', h: 0.74, tint: 0, rough: 0.75 });
      p.fill(p.rect(x0 + 0.1, 1.42, bw - 0.2, 1.42), GLASS);
      const lattice: Mat = { color: '#5c3b23', h: 0.84, tint: 0, rough: 0.7 };
      for (let k = 0; k <= 8; k++) p.fill(p.rect(x0 + 0.1 + (k * (bw - 0.2)) / 8 - 0.025, 1.42, 0.05, 1.42), lattice);
      for (let k = 0; k <= 5; k++) p.fill(p.rect(x0 + 0.1, 1.42 + (k * 1.42) / 5 - 0.025, bw - 0.2, 0.05), lattice);
    }
  };
}

function oldCityGround(variant: number): Draw {
  return (p) => {
    rubble(p, 211 + variant * 5);
    const c = p.w / 2;
    p.fill(p.rect(0, 0, p.w, 0.3), stone('#d9d4ca', 0.56, 0.95));
    if (variant === 0) {
      // Arched wooden door with studs.
      p.fill(p.arch(c - 0.85, 0, 1.7, 2.75, 0.85), stone('#f0ece4', 0.6));
      p.fill(p.arch(c - 0.65, 0, 1.3, 2.55, 0.65), { color: '#563620', h: 0.24, tint: 0, rough: 0.75 });
      p.fill(p.rect(c - 0.01, 0, 0.02, 1.9), { color: '#2d1c10', h: 0.2, tint: 0, rough: 0.8 });
      for (let r = 0; r < 5; r++) {
        for (const s of [-1, 1]) p.fill(p.ellipse(c + s * 0.35, 0.35 + r * 0.38, 0.025, 0.025), { color: '#2b2b2b', h: 0.3, tint: 0, rough: 0.4 });
      }
    } else {
      // Small shop: a window with folded-back wooden shutters.
      p.window(c - 0.7, 0.75, 1.4, 1.5, { frame: WOOD, mullions: 1, transom: 1.05, reveal: 0.08, revealColor: '#8f8a80' });
      const shutter: Mat = { color: '#4f6b5c', h: 0.56, tint: 0, rough: 0.7 };
      for (const s of [-1, 1]) {
        p.fill(p.rect(c + s * 1.05 - 0.33, 0.75, 0.66, 1.5), shutter);
        for (let k = 0; k < 6; k++) p.fill(p.rect(c + s * 1.05 - 0.28, 0.85 + k * 0.23, 0.56, 0.05), { ...shutter, color: '#3f584b', h: 0.52 });
      }
      p.fill(p.rect(c - 0.85, 2.25, 1.7, 0.18), stone('#f2efe8', 0.66));
    }
  };
}

function oldCityTop(p: Painter): void {
  rubble(p, 307);
  p.fill(p.rect(0, p.h - 0.16, p.w, 0.16), stone('#f1ede5', 0.7));
  p.shade(0, p.h - 0.24, p.w, 0.08, 0, 0.3);
}

// ---------------------------------------------------------------------------
// Soviet panel blocks: concrete panels, windows, and the glazed and open
// balconies that residents have closed in every way imaginable.

function panelWall(p: Painter): void {
  p.fill(p.rect(0, 0, p.w, p.h), stone('#e6e4de', 0.5, 0.9));
  p.fill(p.rect(0, 0, p.w, 0.035), stone('#9a9890', 0.4));
  p.fill(p.rect(0, 0, 0.035, p.h), stone('#9a9890', 0.4));
  p.fill(p.rect(p.w - 0.035, 0, 0.035, p.h), stone('#9a9890', 0.4));
}

function sovietUpper(variant: number): Draw {
  return (p) => {
    panelWall(p);
    const c = p.w / 2;
    if (variant === 0) {
      p.window(c - 0.75, 0.85, 1.5, 1.45, { frame: WHITE_FRAME, transom: 1.0, mullions: 1, reveal: 0.06, revealColor: '#9a9a9a' });
      p.fill(p.rect(c - 0.82, 0.78, 1.64, 0.07), { color: '#b9bcbd', h: 0.65, tint: 0, rough: 0.4 });
      p.shade(c - 0.75, 0.15, 1.5, 0.63, 0, 0.18);
    } else if (variant === 1) {
      // Glazed-in loggia: cladding below, a ribbon of mismatched frames above.
      const x0 = 0.18;
      const x1 = p.w - 0.18;
      p.fill(p.rect(x0, 0.05, x1 - x0, 2.75), { color: '#ffffff', h: 0.78, tint: 1, rough: 0.8 });
      p.fill(p.rect(x0, 0.05, x1 - x0, 1.0), { color: '#d9d4c6', h: 0.8, tint: 0, rough: 0.7 });
      for (let k = 0; k < 14; k++) p.fill(p.rect(x0 + k * ((x1 - x0) / 14), 0.05, 0.03, 1.0), { color: '#c4bfb1', h: 0.78, tint: 0, rough: 0.7 });
      p.fill(p.rect(x0, 1.05, x1 - x0, 1.6), { color: ALUMINUM, h: 0.8, tint: 0, rough: 0.4 });
      const panes = 4;
      for (let k = 0; k < panes; k++) {
        const pw = (x1 - x0) / panes;
        p.fill(p.rect(x0 + k * pw + 0.05, 1.1, pw - 0.1, 1.5), { ...GLASS, h: 0.74 });
      }
      p.fill(p.rect(x0 - 0.04, 2.65, x1 - x0 + 0.08, 0.12), { color: '#8f8f8a', h: 0.85, tint: 0, rough: 0.5 });
      p.shade(x0, 0.0, x1 - x0, 0.06, 0.4, 0);
    } else {
      // Open balcony: slab, a railing, and a door and window behind.
      p.fill(p.rect(0.3, 0.05, p.w - 0.6, 2.6), { color: '#8e8c86', h: 0.3, tint: 1, rough: 0.9 });
      p.window(0.55, 0.2, 0.8, 2.2, { frame: WHITE_FRAME, transom: 1.6, mullions: 0, reveal: 0.05 });
      p.window(1.55, 1.0, 1.3, 1.4, { frame: WHITE_FRAME, transom: 1.0, mullions: 1, reveal: 0.05 });
      p.shade(0.3, 1.9, p.w - 0.6, 0.75, 0, 0.5);
      p.fill(p.rect(0.2, 0.05, p.w - 0.4, 0.14), stone('#dcdad4', 0.85));
      const rail: Mat = { color: '#3a3c3e', h: 0.85, tint: 0, rough: 0.45 };
      p.fill(p.rect(0.2, 1.05, p.w - 0.4, 0.05), rail);
      for (let k = 0; k <= 18; k++) p.fill(p.rect(0.22 + (k * (p.w - 0.44)) / 18 - 0.012, 0.19, 0.024, 0.86), rail);
    }
  };
}

function sovietGround(variant: number): Draw {
  return (p) => {
    panelWall(p);
    const c = p.w / 2;
    p.fill(p.rect(0, 0, p.w, 0.35), stone('#c4c1b8', 0.55));
    if (variant === 0) {
      // Shopfront with a sign band.
      p.window(0.25, 0.35, p.w - 0.5, 2.25, { frame: DARK_METAL, mullions: 1, transom: 1.9, reveal: 0.04 });
      p.fill(p.rect(0.2, 2.68, p.w - 0.4, 0.5), { color: '#ffffff', h: 0.62, tint: 1, rough: 0.6 });
    } else {
      // Entrance with a canopy.
      p.fill(p.rect(c - 0.6, 0.35, 1.2, 2.1), { color: '#56483a', h: 0.3, tint: 0, rough: 0.6 });
      p.window(c - 0.55, 0.4, 1.1, 1.95, { frame: '#6b5a48', mullions: 1, transom: 1.4, reveal: 0.04 });
      p.fill(p.rect(c - 1.0, 2.55, 2.0, 0.12), stone('#d8d6d0', 0.9));
      p.shade(c - 1.0, 2.25, 2.0, 0.3, 0, 0.4);
      p.window(c - 0.5, 2.85, 1.0, 0.45, { frame: WHITE_FRAME, mullions: 1, reveal: 0.04 });
    }
  };
}

function sovietTop(p: Painter): void {
  panelWall(p);
  p.fill(p.rect(0, p.h - 0.12, p.w, 0.12), { color: '#8b8d8e', h: 0.7, tint: 0, rough: 0.4 });
  p.shade(0, 0, p.w, p.h - 0.12, 0.05, 0.2);
}

// ---------------------------------------------------------------------------
/// Glass curtain walls: vision glass between slim mullions, spandrels of dark
// fritted glass at the floor slabs. The building color tints the glass. Each
// tower picks one system for all its walls: a spandrel band, vertical fins, or
// flush structural glazing with only a thin slab line.

function curtain(p: Painter, variant: number, spandrel = variant === 2 ? 0.6 : variant === 1 ? 0.85 : 1.05): void {
  // Spandrel: opaque glass (smooth, so it reflects like the vision glass, but dark and unlit at night).
  p.fill(p.rect(0, 0, p.w, spandrel), { color: '#7e8b93', h: 0.5, tint: 1, rough: 0.12 });
  p.fill(p.rect(0, spandrel, p.w, p.h - spandrel), { color: '#c9d6de', h: 0.48, glass: 1, tint: 1, rough: 0.04 });
  const mullion: Mat = { color: '#59616a', h: 0.6, tint: 0, rough: 0.35 };
  const mw = variant === 1 ? 0.14 : variant === 2 ? 0.03 : 0.06;
  p.fill(p.rect(0, 0, mw / 2, p.h), mullion);
  p.fill(p.rect(p.w - mw / 2, 0, mw / 2, p.h), mullion);
  if (variant === 1) {
    // Fins: a deeper, paler cap on every mullion, so the tower reads in vertical lines.
    const fin: Mat = { color: '#9aa1a7', h: 0.9, tint: 0, rough: 0.3 };
    p.fill(p.rect(0, 0, 0.04, p.h), fin);
    p.fill(p.rect(p.w - 0.04, 0, 0.04, p.h), fin);
  }
  p.fill(p.rect(0, spandrel - (variant === 2 ? 0.01 : 0.025), p.w, variant === 2 ? 0.02 : 0.05), mullion);
  p.fill(p.rect(0, 0, p.w, variant === 2 ? 0.025 : 0.04), mullion);
  if (variant === 0) p.fill(p.rect(0, p.h - 0.9, p.w, 0.035), mullion); // a transom under the head
}

function glassUpper(variant: number): Draw {
  return (p) => curtain(p, variant);
}

function glassGround(variant: number): Draw {
  return (p) => {
    // The lobby: tall glazing in dark frames, a transom, and a canopy band.
    p.fill(p.rect(0, 0, p.w, p.h), { color: '#c9d6de', h: 0.48, glass: 1, tint: 1, rough: 0.04 });
    const frame: Mat = { color: '#4a5056', h: 0.62, tint: 0, rough: 0.35 };
    p.fill(p.rect(0, 0, 0.05, p.h), frame);
    p.fill(p.rect(p.w - 0.05, 0, 0.05, p.h), frame);
    p.fill(p.rect(0, 3.4, p.w, 0.07), frame);
    if (variant === 1) {
      p.fill(p.rect(0.15, 0, p.w - 0.3, 2.5), { color: '#3e4448', h: 0.4, tint: 0, rough: 0.3 });
      p.fill(p.rect(0.22, 0, p.w - 0.44, 2.42), GLASS);
      p.fill(p.rect(p.w / 2 - 0.02, 0, 0.04, 2.42), frame);
    }
    p.fill(p.rect(0, 0, p.w, 0.12), { color: '#6f767c', h: 0.6, tint: 0, rough: 0.4 });
    p.fill(p.rect(0, p.h - 0.45, p.w, 0.45), { color: '#7e8b93', h: 0.66, tint: 1, rough: 0.12 });
    p.fill(p.rect(0, p.h - 0.48, p.w, 0.05), frame);
  };
}

function glassTop(p: Painter): void {
  p.fill(p.rect(0, 0, p.w, p.h), { color: '#7e8b93', h: 0.5, tint: 1, rough: 0.12 });
  p.fill(p.rect(0, p.h - 0.12, p.w, 0.12), { color: '#6a7177', h: 0.72, tint: 0, rough: 0.3 });
  p.fill(p.rect(0, 0, p.w, 0.05), { color: '#59616a', h: 0.62, tint: 0, rough: 0.35 });
  p.fill(p.rect(0, 0, 0.03, p.h), { color: '#59616a', h: 0.62, tint: 0, rough: 0.35 });
}

// ---------------------------------------------------------------------------
// Modern stone- and composite-clad buildings, Baku's 2000s-2020s new-builds:
// large-format panels, windows alone or in pairs in slim surrounds, glazed
// balconies in stacks (standing out in 3D near the camera on computers), a
// podium of shopfronts under a sign fascia, and a frieze and cornice on top.
// Window frames take one color per building (dark or white, in the shader).

function cladding(p: Painter): void {
  p.fill(p.rect(0, 0, p.w, p.h), stone('#efefef', 0.52, 0.7));
  p.ashlar(p.h / 4, p.w / 2, '#c9c9c9', 0.014, 0, p.h, 0.46);
}

/** A window in a slim stone surround standing a little proud, with a sill. */
function modernWindow(p: Painter, x: number, sill: number, w: number, h: number, mullions: number, transom: number): void {
  p.fill(p.rect(x - 0.1, sill - 0.02, w + 0.2, h + 0.12), stone('#f7f7f7', 0.6, 0.65));
  p.window(x, sill, w, h, { frame: WHITE_FRAME, transom, mullions, reveal: 0.07, revealColor: '#a2a2a2' });
  p.fill(p.rect(x - 0.16, sill - 0.09, w + 0.32, 0.09), stone('#fbfbfb', 0.72, 0.6));
  p.shade(x - 0.1, sill - 0.75, w + 0.2, 0.66, 0, 0.07);
}

function modernUpper(variant: number): Draw {
  return (p) => {
    cladding(p);
    const c = p.w / 2;
    if (variant === 0) {
      // One window, a bedroom's.
      modernWindow(p, c - 0.75, 0.85, 1.5, 1.8, 1, 1.32);
    } else if (variant === 2) {
      // A pair: a living room's two windows close together.
      for (const s of [-1, 1]) modernWindow(p, c + (s < 0 ? -1.15 : 0.2), 0.85, 0.95, 1.8, 0, 1.32);
    } else {
      // A glazed balcony's front (it stands out of the wall in 3D near the camera on computers):
      // a solid parapet that takes the stack's color, a ribbon of sliding frames, the slab's edge.
      const x0 = MODERN_BOX.x0 * p.w;
      const x1 = MODERN_BOX.x1 * p.w;
      p.fill(p.rect(x0, 0, x1 - x0, 1.05), stone('#f2f2f2', 0.6, 0.7));
      p.fill(p.rect(x0, 0.52, x1 - x0, 0.014), stone('#cdcdcd', 0.5, 0.9));
      p.fill(p.rect(x0, 1.0, x1 - x0, 0.07), { color: ALUMINUM, h: 0.64, tint: 0, rough: 0.5 });
      p.fill(p.rect(x0, 1.07, x1 - x0, 1.85), { color: WHITE_FRAME, h: 0.6, tint: 0, rough: 0.5 });
      const panes = 4;
      const pw = (x1 - x0) / panes;
      for (let k = 0; k < panes; k++) p.fill(p.rect(x0 + k * pw + 0.05, 1.12, pw - 0.1, 1.75), { ...GLASS, h: 0.52 });
      p.fill(p.rect(x0, 2.12, x1 - x0, 0.045), { color: WHITE_FRAME, h: 0.6, tint: 0, rough: 0.5 });
      p.fill(p.rect(x0 - 0.02, 2.92, x1 - x0 + 0.04, p.h - 2.92), stone('#f5f5f5', 0.66, 0.65));
      p.shade(x0, 2.62, x1 - x0, 0.3, 0, 0.32);
      p.shade(x0, 0, x1 - x0, 0.08, 0.3, 0);
    }
  };
}

function modernGround(variant: number): Draw {
  return (p) => {
    const c = p.w / 2;
    // The podium: a slightly darker stone, laid in courses.
    p.fill(p.rect(0, 0, p.w, p.h), stone('#e2e2e2', 0.52, 0.7));
    for (let y = 0.6; y < 4.3; y += 0.6) p.fill(p.rect(0, y - 0.008, p.w, 0.016), stone('#bdbdbd', 0.46, 0.9));
    p.fill(p.rect(0, 0, p.w, 0.12), stone('#c6c6c6', 0.55, 0.85));
    if (variant === 0) {
      // A shopfront under a dark sign fascia (the signs hang on it).
      p.window(0.3, 0.12, p.w - 0.6, 3.45, { frame: DARK_METAL, transom: 2.75, mullions: 1, reveal: 0.06, revealColor: '#8e8e8e' });
      p.fill(p.rect(0.22, 3.62, p.w - 0.44, 0.7), { color: '#2b2d30', h: 0.62, tint: 0, rough: 0.45 });
    } else {
      // The entrance: glass doors under a canopy, side lights, a fanlight.
      p.fill(p.rect(c - 1.1, 0.12, 2.2, 3.0), stone('#f3f3f3', 0.6, 0.65));
      p.window(c - 0.95, 0.12, 1.9, 2.55, { frame: DARK_METAL, mullions: 1, reveal: 0.05, revealColor: '#8e8e8e' });
      p.window(c - 0.95, 2.72, 1.9, 0.45, { frame: DARK_METAL, mullions: 2, reveal: 0.05, revealColor: '#8e8e8e' });
      p.fill(p.rect(c - 1.35, 3.18, 2.7, 0.16), { color: '#3b3e42', h: 0.85, tint: 0, rough: 0.4 });
      p.shade(c - 1.35, 2.7, 2.7, 0.48, 0, 0.35);
      p.fill(p.rect(c + 1.25, 1.6, 0.3, 0.22), { color: '#2f5c8a', h: 0.6, tint: 0, rough: 0.4 }); // house number plate
    }
    // The podium's cornice band.
    p.fill(p.rect(0, 4.36, p.w, 0.44), stone('#f5f5f5', 0.66, 0.65));
    p.shade(0, 4.24, p.w, 0.12, 0, 0.3);
  };
}

function modernTop(p: Painter): void {
  // The crown's frieze: a recessed panel band, then stacked mouldings and a metal coping.
  cladding(p);
  p.fill(p.rect(0, 0, p.w, 0.12), stone('#f6f6f6', 0.64, 0.65));
  p.fill(p.rect(0.12, 0.26, p.w - 0.24, 0.6), stone('#e6e6e6', 0.44, 0.75));
  p.shade(0.12, 0.76, p.w - 0.24, 0.1, 0, 0.3);
  p.fill(p.rect(0, 0.94, p.w, 0.12), stone('#f4f4f4', 0.62, 0.65));
  p.fill(p.rect(0, 1.06, p.w, 0.16), stone('#fbfbfb', 0.78, 0.6));
  p.shade(0, 0.86, p.w, 0.08, 0, 0.4);
  p.fill(p.rect(0, p.h - 0.12, p.w, 0.12), { color: '#8f9294', h: 0.7, tint: 0, rough: 0.35 });
}

// ---------------------------------------------------------------------------
// Roofs: bitumen or gravel with patches and seams; the roof color tints them.

function roof(seed: number, kind: 'kir' | 'membrane' | 'gravel'): Draw {
  return (p) => {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const base = kind === 'kir' ? '#e2e2e2' : '#ededed';
    p.fill(p.rect(0, 0, p.w, p.h), { color: base, h: 0.5, tint: 1, rough: kind === 'kir' ? 0.55 : 0.92 });
    for (let k = 0; k < 14; k++) {
      const w = 0.8 + rnd() * 2.6;
      const h = 0.6 + rnd() * 2.2;
      const v = 205 + Math.round(rnd() * 45);
      p.fill(p.rect(rnd() * p.w, rnd() * p.h, w, h), { color: `rgb(${v},${v},${v - 4})`, h: 0.5 + rnd() * 0.06, tint: 1, rough: kind === 'kir' ? 0.4 + rnd() * 0.3 : 0.92 });
    }
    if (kind === 'membrane') {
      for (let k = 0; k < 8; k++) p.fill(p.rect(0, k, p.w, 0.03), { color: '#cfcfcf', h: 0.56, tint: 1, rough: 0.9 });
    }
  };
}

export const STYLE_TILES: Record<FacadeStyle, Draw[]> = {
  classic: [classicUpper(0), classicUpper(1), classicUpper(2), classicGround(0), classicGround(1), classicTop, classicWall, roof(11, 'gravel')],
  oldcity: [oldCityUpper(0), oldCityUpper(1), oldCityUpper(2), oldCityGround(0), oldCityGround(1), oldCityTop, (p) => rubble(p, 401), roof(23, 'kir')],
  soviet: [sovietUpper(0), sovietUpper(1), sovietUpper(2), sovietGround(0), sovietGround(1), sovietTop, panelWall, roof(37, 'kir')],
  glass: [glassUpper(0), glassUpper(1), glassUpper(2), glassGround(0), glassGround(1), glassTop, (p) => p.fill(p.rect(0, 0, p.w, p.h), { color: '#9aa5ab', h: 0.5, tint: 1, rough: 0.2 }), roof(41, 'membrane')],
  modern: [modernUpper(0), modernUpper(1), modernUpper(2), modernGround(0), modernGround(1), modernTop, cladding, roof(53, 'membrane')],
};

// ---------------------------------------------------------------------------
// Extra tiles, drawn on computers only (phones keep the smaller texture array):
// the oil-boom mansions' wrought-iron balconies, pedimented windows, French
// windows with a low iron rail, and renovated rectangular shopfronts, and the
// Soviet blocks' ground-floor flats behind window grilles.

const IRON: Mat = { color: '#1d1e1f', h: 0.62, tint: 0, rough: 0.45 };

/** The wall behind an iron balcony: a French door over the stone slab, no balustrade (the railing stands out in 3D). */
function classicIronWall(p: Painter): void {
  classicWall(p);
  const c = p.w / 2;
  const ww = 1.32;
  const top = 3.12;
  const sill = 0.38;
  p.fill(p.rect(c - ww / 2 - 0.18, sill, ww + 0.36, top - sill + 0.18), stone('#f3f3f3', 0.6));
  p.fill(p.rect(c - ww / 2 - 0.06, sill, ww + 0.12, top - sill + 0.06), stone('#e8e8e8', 0.55));
  p.window(c - ww / 2, sill, ww, top - sill, { frame: WHITE_FRAME, transom: (top - sill) * 0.72, revealColor: '#9a9a9a' });
  // A shell or cartouche over the door, and the slab on two carved consoles.
  p.fill(p.ellipse(c, top + 0.32, 0.36, 0.16), stone('#fafafa', 0.8));
  p.fill(p.rect(c - 1.3, 0.2, 2.6, 0.18), stone('#f7f7f7', 0.86));
  p.shade(c - 1.3, 0.02, 2.6, 0.18, 0.1, 0.45);
  for (const s of [-1, 1]) p.fill(p.poly([[c + s * 0.95 - 0.09, 0.2], [c + s * 0.95 + 0.09, 0.2], [c + s * 0.95 + 0.05, -0.05], [c + s * 0.95 - 0.05, -0.05]]), stone('#f2f2f2', 0.8));
}

/**
 * A wrought-iron railing on an empty tile (the 3D railing shows only where the
 * iron is; the rest is cut away): top and bottom rails, a frieze of rings
 * under the handrail, bars, and pairs of scrolls between them.
 */
function classicRailing(p: Painter): void {
  p.fill(p.rect(0, 0, p.w, p.h), { color: '#000000', h: 0.5, tint: 1, rough: 0.9 });
  const c = p.w / 2;
  const x0 = c - 1.25;
  const x1 = c + 1.25;
  const y0 = 0.38;
  const y1 = 1.32;
  const empty: Mat = { color: '#000000', h: 0.5, tint: 1, rough: 0.9 };
  p.fill(p.rect(x0, y1 - 0.07, x1 - x0, 0.07), IRON); // handrail
  p.fill(p.rect(x0, y1 - 0.24, x1 - x0, 0.025), IRON); // under the frieze
  p.fill(p.rect(x0, y0, x1 - x0, 0.05), IRON); // bottom rail
  p.fill(p.rect(x0, y0 + 0.16, x1 - x0, 0.02), IRON);
  for (const x of [x0, x1 - 0.05]) p.fill(p.rect(x, y0, 0.05, y1 - y0), IRON); // end posts
  // The frieze: a row of rings.
  const rings = 18;
  for (let k = 0; k < rings; k++) {
    const x = x0 + ((k + 0.5) * (x1 - x0)) / rings;
    p.fill(p.ellipse(x, y1 - 0.155, 0.062, 0.062), IRON);
    p.fill(p.ellipse(x, y1 - 0.155, 0.04, 0.04), empty);
  }
  // Bars, with pairs of C-scrolls back to back between every few.
  const bars = 21;
  for (let k = 1; k < bars; k++) {
    const x = x0 + (k * (x1 - x0)) / bars;
    p.fill(p.rect(x - 0.014, y0, 0.028, y1 - 0.24 - y0), IRON);
  }
  for (let k = 0; k < 5; k++) {
    const x = x0 + ((k + 0.5) * (x1 - x0)) / 5;
    for (const [dy, r] of [
      [0.33, 0.13],
      [0.66, 0.13],
    ]) {
      p.fill(p.ellipse(x, y0 + dy, r, r * 0.9), IRON);
      p.fill(p.ellipse(x, y0 + dy, r - 0.03, r * 0.9 - 0.03), empty);
    }
    p.fill(p.rect(x - 0.016, y0 + 0.18, 0.032, 0.62), IRON);
  }
}

/** A tall window under a triangular pediment on consoles, framed by flat pilasters. */
function classicPediment(p: Painter): void {
  classicWall(p);
  const c = p.w / 2;
  const ww = 1.3;
  const top = 3.0;
  const sill = 0.95;
  for (const s of [-1, 1]) {
    p.fill(p.rect(c + s * (ww / 2 + 0.3) - 0.13, sill - 0.1, 0.26, top - sill + 0.3), stone('#f4f4f4', 0.64));
    p.shade(c + s * (ww / 2 + 0.3) + (s < 0 ? 0.13 : -0.17), sill, 0.04, top - sill, 0.12, 0.12);
  }
  p.fill(p.rect(c - ww / 2 - 0.08, sill, ww + 0.16, top - sill + 0.08), stone('#eaeaea', 0.56));
  p.window(c - ww / 2, sill, ww, top - sill, { frame: WHITE_FRAME, transom: (top - sill) * 0.68, revealColor: '#9a9a9a' });
  // Frieze, then the pediment and its cornice.
  p.fill(p.rect(c - ww / 2 - 0.45, top + 0.2, ww + 0.9, 0.14), stone('#fafafa', 0.8));
  p.fill(p.poly([[c - ww / 2 - 0.5, top + 0.34], [c + ww / 2 + 0.5, top + 0.34], [c, top + 0.78]]), stone('#f8f8f8', 0.76));
  p.fill(p.poly([[c - ww / 2 - 0.3, top + 0.4], [c + ww / 2 + 0.3, top + 0.4], [c, top + 0.68]]), stone('#ececec', 0.62));
  p.shade(c - ww / 2 - 0.45, top + 0.06, ww + 0.9, 0.14, 0, 0.4);
  // Sill on corbels, with an apron panel under it.
  p.fill(p.rect(c - ww / 2 - 0.3, sill - 0.13, ww + 0.6, 0.13), stone('#f8f8f8', 0.8));
  p.fill(p.rect(c - ww / 2 + 0.05, sill - 0.62, ww - 0.1, 0.42), stone('#e8e8e8', 0.46));
  p.shade(c - ww / 2, sill - 0.9, ww, 0.75, 0, 0.1);
}

/** A French window to the floor with a low wrought-iron rail across it, under a hood. */
function classicJuliet(p: Painter): void {
  classicWall(p);
  const c = p.w / 2;
  const ww = 1.32;
  const top = 3.12;
  const sill = 0.3;
  p.fill(p.rect(c - ww / 2 - 0.18, sill, ww + 0.36, top - sill + 0.18), stone('#f3f3f3', 0.6));
  p.window(c - ww / 2, sill, ww, top - sill, { frame: WHITE_FRAME, transom: (top - sill) * 0.74, revealColor: '#9a9a9a' });
  p.fill(p.rect(c - ww / 2 - 0.34, top + 0.18, ww + 0.68, 0.17), stone('#fafafa', 0.82));
  p.shade(c - ww / 2 - 0.34, top + 0.1, ww + 0.68, 0.08, 0, 0.4);
  // The rail: a little stone ledge, posts, bars and a band of rings.
  p.fill(p.rect(c - ww / 2 - 0.22, sill - 0.12, ww + 0.44, 0.12), stone('#f8f8f8', 0.84));
  const x0 = c - ww / 2 - 0.12;
  const x1 = c + ww / 2 + 0.12;
  p.fill(p.rect(x0, sill + 0.9, x1 - x0, 0.05), IRON);
  p.fill(p.rect(x0, sill + 0.02, x1 - x0, 0.04), IRON);
  p.fill(p.rect(x0, sill + 0.72, x1 - x0, 0.02), IRON);
  for (let k = 0; k <= 12; k++) p.fill(p.rect(x0 + (k * (x1 - x0)) / 12 - 0.012, sill + 0.02, 0.024, 0.9), IRON);
  for (let k = 0; k < 4; k++) {
    const x = x0 + ((k + 0.5) * (x1 - x0)) / 4;
    p.fill(p.ellipse(x, sill + 0.42, 0.14, 0.16), IRON);
    p.fill(p.ellipse(x, sill + 0.42, 0.11, 0.13), { ...GLASS });
  }
}

/** A renovated shopfront: a rectangular opening in the rustication, a dark fascia over it, a glazed door to one side. */
function classicShopfront(p: Painter): void {
  const c = p.w / 2;
  p.fill(p.rect(0, 0, p.w, p.h), stone('#e6e6e6', 0.55));
  const rows = 8;
  const ch = (p.h - 0.6) / rows;
  for (let r = 0; r <= rows; r++) {
    p.fill(p.rect(0, 0.45 + r * ch - 0.025, p.w, 0.05), stone('#b8b8b8', 0.3, 0.95));
    p.shade(0, 0.45 + r * ch + 0.025, p.w, 0.05, 0.25, 0);
  }
  p.fill(p.rect(0, 0, p.w, 0.45), stone('#cfcfcf', 0.62, 0.8));
  p.fill(p.rect(0, p.h - 0.32, p.w, 0.32), stone('#f4f4f4', 0.72));
  p.shade(0, p.h - 0.4, p.w, 0.08, 0, 0.35);
  const ow = 2.5;
  const oh = 3.2;
  p.fill(p.rect(c - ow / 2 - 0.12, 0, ow + 0.24, oh + 0.12), stone('#ededed', 0.6));
  p.window(c - ow / 2, 0.08, ow, oh - 0.08, { frame: DARK_METAL, mullions: 1, transom: 2.5, revealColor: '#8c8c8c' });
  // The door in the right half: glass to the floor with a push bar.
  p.fill(p.rect(c + 0.08, 0.08, 1.0, 2.38), { color: '#2f3134', h: 0.32, tint: 0, rough: 0.45 });
  p.fill(p.rect(c + 0.14, 0.14, 0.88, 2.26), GLASS);
  p.fill(p.rect(c + 0.18, 1.0, 0.8, 0.04), { color: '#9a9ea2', h: 0.4, tint: 0, rough: 0.3 });
  p.fill(p.rect(c - ow / 2, 0.08, ow / 2, 0.45), { color: '#3c3e41', h: 0.3, tint: 0, rough: 0.6 });
}

/** A Soviet block's ground-floor flat: a window behind a welded iron grille, over a plinth. */
function sovietGrilles(p: Painter): void {
  panelWall(p);
  const c = p.w / 2;
  p.fill(p.rect(0, 0, p.w, 0.6), stone('#c4c1b8', 0.55));
  p.window(c - 0.75, 1.05, 1.5, 1.45, { frame: WHITE_FRAME, transom: 1.0, mullions: 1, reveal: 0.06, revealColor: '#9a9a9a' });
  p.fill(p.rect(c - 0.82, 0.98, 1.64, 0.07), { color: '#b9bcbd', h: 0.65, tint: 0, rough: 0.4 });
  const grille: Mat = { color: '#3a3b3c', h: 0.7, tint: 0, rough: 0.5 };
  const gx0 = c - 0.85;
  const gx1 = c + 0.85;
  for (const y of [1.0, 1.75, 2.55]) p.fill(p.rect(gx0, y, gx1 - gx0, 0.035), grille);
  for (let k = 0; k <= 8; k++) p.fill(p.rect(gx0 + (k * (gx1 - gx0)) / 8 - 0.015, 1.0, 0.03, 1.58), grille);
  // A sunburst over the middle, as Baku's welders like them.
  for (let k = 0; k < 5; k++) {
    const a = (Math.PI * (k + 0.5)) / 5;
    p.fill(p.poly([[c - 0.01, 1.76], [c + 0.01, 1.76], [c + Math.cos(a) * 0.6 + 0.01, 1.76 + Math.sin(a) * 0.75], [c + Math.cos(a) * 0.6 - 0.01, 1.76 + Math.sin(a) * 0.75]]), grille);
  }
  p.shade(c - 0.75, 0.6, 1.5, 0.4, 0, 0.16);
}

/** A modern building's bay window front, standing out in 3D: a spandrel panel, three tall lights with a transom, the slab cap. */
function modernBayWindow(p: Painter): void {
  cladding(p);
  const x0 = MODERN_BAY.x0 * p.w;
  const x1 = MODERN_BAY.x1 * p.w;
  const frame: Mat = { color: WHITE_FRAME, h: 0.6, tint: 0, rough: 0.5 };
  p.fill(p.rect(x0, 0, x1 - x0, 0.9), stone('#f2f2f2', 0.6, 0.7));
  p.fill(p.rect(x0, 0.45, x1 - x0, 0.014), stone('#cdcdcd', 0.5, 0.9));
  p.fill(p.rect(x0, 0.9, x1 - x0, 2.1), frame);
  const n = 3;
  const pw = (x1 - x0) / n;
  for (let k = 0; k < n; k++) p.fill(p.rect(x0 + k * pw + 0.05, 0.95, pw - 0.1, 2.0), { ...GLASS, h: 0.52 });
  p.fill(p.rect(x0, 2.32, x1 - x0, 0.045), frame);
  p.fill(p.rect(x0 - 0.02, 3.0, x1 - x0 + 0.04, p.h - 3.0), stone('#f5f5f5', 0.66, 0.65));
  p.shade(x0, 2.7, x1 - x0, 0.3, 0, 0.3);
}

/** A French window to the floor behind a glass balustrade on steel posts. */
function modernFrench(p: Painter): void {
  cladding(p);
  const c = p.w / 2;
  const steel: Mat = { color: '#b5b9bc', h: 0.7, tint: 0, rough: 0.3 };
  p.fill(p.rect(c - 0.85, 0.02, 1.7, 2.86), stone('#f7f7f7', 0.6, 0.65));
  p.window(c - 0.75, 0.06, 1.5, 2.72, { frame: WHITE_FRAME, transom: 2.15, mullions: 1, reveal: 0.07, revealColor: '#a2a2a2' });
  p.fill(p.rect(c - 0.95, 0.06, 1.9, 0.98), { color: '#93a6ad', h: 0.62, tint: 0, rough: 0.1 });
  p.fill(p.rect(c - 0.97, 1.02, 1.94, 0.05), steel);
  for (const s of [-1, 1]) p.fill(p.rect(c + s * 0.95 - 0.02, 0.06, 0.04, 1.0), steel);
  p.fill(p.rect(c - 1.0, 0, 2.0, 0.07), stone('#fbfbfb', 0.72, 0.6));
}

/** An open loggia under a segmental arch, with a stone balustrade and the flat's window and door at the back. */
function modernArch(p: Painter): void {
  cladding(p);
  const c = p.w / 2;
  const ow = 2.1;
  const oh = 3.0;
  const rise = 0.75;
  p.fill(p.arch(c - ow / 2 - 0.16, 0, ow + 0.32, oh + 0.14, rise + 0.16), stone('#f7f7f7', 0.62, 0.65));
  p.fill(p.arch(c - ow / 2, 0, ow, oh, rise), { color: '#6b6560', h: 0.1, tint: 0.25, rough: 0.92 });
  p.window(c - 0.6, 0.1, 1.2, 2.25, { frame: WHITE_FRAME, transom: 1.75, mullions: 1, reveal: 0.05, revealColor: '#7a746e' });
  p.shade(c - ow / 2, 1.4, ow, oh - 1.4, 0, 0.6);
  p.fill(p.rect(c - ow / 2, 0, ow, 0.14), stone('#f4f4f4', 0.7, 0.7));
  p.fill(p.rect(c - ow / 2 - 0.02, 0.95, ow + 0.04, 0.12), stone('#fafafa', 0.8, 0.65));
  const n = 9;
  for (let k = 0; k < n; k++) {
    const x = c - ow / 2 + 0.15 + (k * (ow - 0.3)) / (n - 1);
    p.fill(p.rect(x - 0.03, 0.14, 0.06, 0.81), stone('#f1f1f1', 0.78, 0.7));
    p.fill(p.ellipse(x, 0.5, 0.06, 0.15), stone('#f1f1f1', 0.78, 0.7));
  }
  p.shade(c - ow / 2, 0.14, ow, 0.81, 0.2, 0.05);
  p.fill(p.poly([[c - 0.1, oh - 0.05], [c + 0.1, oh - 0.05], [c + 0.14, oh + 0.16], [c - 0.14, oh + 0.16]]), stone('#fbfbfb', 0.8, 0.6));
}

/** The extra tiles in layer order after the styles' own (computers only): style, layer kind (for its size), drawing. */
export const EXTRA_TILES: { style: FacadeStyle; kind: number; draw: Draw }[] = [
  { style: 'classic', kind: LAYER.upper, draw: classicIronWall }, // 8
  { style: 'classic', kind: LAYER.upper, draw: classicRailing }, // 9
  { style: 'classic', kind: LAYER.upper, draw: classicPediment }, // 10
  { style: 'classic', kind: LAYER.upper, draw: classicJuliet }, // 11
  { style: 'classic', kind: LAYER.ground, draw: classicShopfront }, // 12
  { style: 'soviet', kind: LAYER.ground, draw: sovietGrilles }, // 13
  { style: 'modern', kind: LAYER.upper, draw: modernBayWindow }, // 14
  { style: 'modern', kind: LAYER.upper, draw: modernFrench }, // 15
  { style: 'modern', kind: LAYER.upper, draw: modernArch }, // 16
];

/** Tile size in meters for each layer kind of a style. */
export function tileMeters(style: FacadeStyle, layer: number): [number, number] {
  const s = STYLE_SPECS[style];
  if (layer === LAYER.roof) return [ROOF_TILE, ROOF_TILE];
  if (layer === LAYER.top) return [s.bay, s.top];
  if (layer === LAYER.ground || layer === LAYER.ground + 1) return [s.bay, s.ground];
  return [s.bay, s.floor];
}
