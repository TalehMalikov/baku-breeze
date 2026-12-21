import { CanvasTexture, ClampToEdgeWrapping, EquirectangularReflectionMapping, LinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';

/*
 * The carriage's textures, painted on canvases at startup: varnished wood
 * grain, the seats' upholstery with rows of buta (the paisley of Azerbaijani
 * carpets and kalaghayi scarves), a carpet runner, wisps of steam, and a small
 * warm room for reflections in brass, glass and varnish.
 */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function texture(c: HTMLCanvasElement, repeat = true, srgb = true): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = repeat ? RepeatWrapping : ClampToEdgeWrapping;
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A small seeded random generator. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wood grain, near white with darker streaks (the parts' vertex colors give the
 * species): fine straight fibers along U with a soft ribbon figure, tiling both ways.
 */
export function woodTexture(): Texture {
  const W = 512;
  const H = 512;
  const [c, ctx] = canvas(W, H);
  const img = ctx.createImageData(W, H);
  const r = rng(11);
  // Gentle periodic waves (integer periods across the tile) bend the fibers a little.
  const waves = Array.from({ length: 4 }, (_, i) => ({ k: i + 1, a: (r() * 3) / (i + 1), p: r() * 6.28 }));
  // Grain lines at a few spacings (whole periods per tile), mixed so the spacing looks irregular.
  const grain = [37, 53, 71, 97].map((k) => ({ k, a: 0.5 + r() * 0.5, p: r() * 6.28 }));
  // Per-row fibers: a random brightness for every pixel row, smoothed a little.
  const fiber = new Float32Array(H);
  for (let y = 0; y < H; y++) fiber[y] = r() - 0.5;
  for (let pass = 0; pass < 2; pass++) for (let y = 0; y < H; y++) fiber[y] = (fiber[y] * 2 + fiber[(y + 1) % H] + fiber[(y + H - 1) % H]) / 4;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x / W) * Math.PI * 2;
      let bend = 0;
      for (const w of waves) bend += w.a * Math.sin(u * w.k + w.p);
      const yy = y + bend;
      const t = (yy / H) * Math.PI * 2;
      let g = 0;
      for (const w of grain) g += w.a * Math.sin(t * w.k + w.p);
      g = Math.max(0, g / 2.4) ** 2; // thin dark lines
      const ribbon = Math.sin(t * 3 + 1.3 + Math.sin(u * 2) * 0.4) * 0.5 + 0.5;
      const f = fiber[((Math.round(yy) % H) + H) % H];
      const pore = r() < 0.015 ? 0.08 : 0;
      const v = 0.86 - 0.16 * g - 0.08 * ribbon + 0.16 * f - pore;
      const i = (y * W + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, 255 * v));
      img.data[i + 1] = Math.max(0, Math.min(255, 255 * (v * 0.95)));
      img.data[i + 2] = Math.max(0, Math.min(255, 255 * (v * 0.9)));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return texture(c);
}

/** One buta (the curled teardrop of Azerbaijani ornament) at (x, y), `s` tall, tip curling to the right. */
function buta(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, flip: boolean, fill: string, line: string): void {
  ctx.save();
  ctx.translate(x, y);
  if (flip) ctx.scale(-1, 1);
  ctx.beginPath();
  ctx.moveTo(0, s * 0.5);
  ctx.bezierCurveTo(-s * 0.42, s * 0.48, -s * 0.46, -s * 0.05, -s * 0.18, -s * 0.28);
  ctx.bezierCurveTo(0.0, -s * 0.44, s * 0.18, -s * 0.5, s * 0.26, -s * 0.38);
  ctx.bezierCurveTo(s * 0.33, -s * 0.28, s * 0.22, -s * 0.2, s * 0.14, -s * 0.26);
  ctx.bezierCurveTo(s * 0.34, -s * 0.05, s * 0.4, s * 0.46, 0, s * 0.5);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = s * 0.045;
  ctx.strokeStyle = line;
  ctx.stroke();
  // The inner drop and a row of dots, as woven.
  ctx.beginPath();
  ctx.ellipse(-s * 0.02, s * 0.14, s * 0.12, s * 0.2, -0.25, 0, Math.PI * 2);
  ctx.strokeStyle = line;
  ctx.lineWidth = s * 0.03;
  ctx.stroke();
  ctx.fillStyle = line;
  for (let k = 0; k < 5; k++) {
    const a = -0.6 + k * 0.55;
    ctx.beginPath();
    ctx.arc(-s * 0.02 + Math.cos(a) * s * 0.26, s * 0.14 + Math.sin(a) * s * 0.33, s * 0.022, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** The upholstery: deep madder red with rows of gold and indigo buta, in a woven texture. */
export function upholsteryTexture(): Texture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = '#6e1a1c';
  ctx.fillRect(0, 0, S, S);
  // A faint weave.
  const r = rng(5);
  for (let y = 0; y < S; y += 2) {
    ctx.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.05})`;
    ctx.fillRect(0, y, S, 1);
  }
  for (let x = 0; x < S; x += 2) {
    ctx.fillStyle = `rgba(255,220,200,${0.02 + r() * 0.03})`;
    ctx.fillRect(x, 0, 1, S);
  }
  // Two rows of motifs per tile, the second offset by half and mirrored (wrapping copies keep it seamless).
  const cells = 2;
  const cw = S / cells;
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const x = col * cw + (row % 2 ? cw / 2 : cw / 4) + cw / 4 - cw / 4;
      const y = row * cw + cw / 2;
      const gold = (row + col) % 2 === 0;
      for (const dx of [-S, 0, S]) {
        for (const dy of [-S, 0, S]) {
          buta(ctx, x + dx, y + dy, cw * 0.62, row % 2 === 1, gold ? '#b8863f' : '#22304f', gold ? '#3a1410' : '#c9a35a');
        }
      }
    }
  }
  return texture(c);
}

/** The carpet runner: a dark red field with a lattice of small medallions and a border along both edges (V runs across). */
export function carpetTexture(): Texture {
  const W = 256;
  const H = 256;
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#5a1416';
  ctx.fillRect(0, 0, W, H);
  // Borders along the runner's length (left and right edges of V).
  ctx.fillStyle = '#1d2540';
  ctx.fillRect(0, 0, W, 38);
  ctx.fillRect(0, H - 38, W, 38);
  ctx.fillStyle = '#b48a46';
  ctx.fillRect(0, 34, W, 4);
  ctx.fillRect(0, H - 38, W, 4);
  ctx.fillRect(0, 10, W, 2);
  ctx.fillRect(0, H - 12, W, 2);
  // Small stepped medallions in the field.
  for (let i = 0; i < 4; i++) {
    const cx = i * 64 + 32;
    const cy = H / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#c49a52';
    ctx.fillRect(-20, -20, 40, 40);
    ctx.fillStyle = '#1d2540';
    ctx.fillRect(-13, -13, 26, 26);
    ctx.fillStyle = '#7d2622';
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
  }
  // Running hooks in the borders.
  ctx.fillStyle = '#c49a52';
  for (let x = 0; x < W; x += 16) {
    ctx.fillRect(x + 4, 18, 6, 6);
    ctx.fillRect(x + 4, H - 24, 6, 6);
  }
  const r = rng(9);
  const img = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 26;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  return texture(c);
}

/** Wisps of steam: soft white plumes on transparent (alpha in the red channel's copy). */
export function steamTexture(): Texture {
  const W = 128;
  const H = 256;
  const [c, ctx] = canvas(W, H);
  const r = rng(21);
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 40; k++) {
    const y = r() * H;
    const t = y / H;
    const x = W / 2 + Math.sin(t * 9 + r() * 2) * W * 0.16 * (1 - t * 0.5);
    const rad = W * (0.05 + 0.12 * (1 - t)) * (0.6 + r() * 0.8);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const a = 0.08 + 0.1 * r();
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const t = texture(c, true, false);
  t.wrapS = ClampToEdgeWrapping;
  return t;
}

/**
 * A tiny equirectangular room for reflections: warm wood all round, the lamp's
 * glow, a pale ceiling and the dark blue night in the window.
 */
export function roomTexture(): Texture {
  const W = 256;
  const H = 128;
  const [c, ctx] = canvas(W, H);
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#6a5440');
  sky.addColorStop(0.35, '#3a2318');
  sky.addColorStop(0.6, '#2a160f');
  sky.addColorStop(1, '#160b07');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  // The window (on +X: the middle of the left half in three's equirect), deep blue with a band of lights.
  ctx.fillStyle = '#0d1a2e';
  ctx.fillRect(W * 0.18, H * 0.3, W * 0.14, H * 0.24);
  ctx.fillStyle = '#c88a4a';
  for (let i = 0; i < 12; i++) ctx.fillRect(W * 0.18 + i * 3, H * 0.47, 1, 1);
  // The lamp's glow.
  const g = ctx.createRadialGradient(W * 0.37, H * 0.5, 0, W * 0.37, H * 0.5, W * 0.12);
  g.addColorStop(0, 'rgba(255,214,150,1)');
  g.addColorStop(0.15, 'rgba(255,170,90,0.7)');
  g.addColorStop(1, 'rgba(255,140,60,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const t = texture(c, false);
  t.mapping = EquirectangularReflectionMapping;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  return t;
}

/** Frosted glass in the door, lit from the corridor: brighter in the middle, with a faint etched border. */
export function frostTexture(): Texture {
  const W = 64;
  const H = 128;
  const [c, ctx] = canvas(W, H);
  const g = ctx.createRadialGradient(W / 2, H * 0.45, 4, W / 2, H * 0.45, H * 0.7);
  g.addColorStop(0, '#f6dfb8');
  g.addColorStop(1, '#8a6a4a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(6, 6, W - 12, H - 12);
  return texture(c, false);
}
