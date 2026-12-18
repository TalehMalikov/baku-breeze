/**
 * Materials for the Palace of the Shirvanshahs drawn in code: the stone
 * lattices (shebeke) of its windows, the glass of its lanterns, wooden doors,
 * wrought iron, and the burial vault's dome with its carved net of stars.
 */
import { CanvasTexture, Color, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';

/** Adds `glow` (a warm color times K) to a material's emission after dark only. */
function nightGlow(material: MeshStandardMaterial, key: string, k: number, useMap = false): void {
  patchMaterial(material, `palace-night-${key}`, (shader) => {
    shader.uniforms.palaceLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float palaceLights;')
      .replace(
        '#include <emissivemap_fragment>',
        useMap
          ? `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= ${k.toFixed(3)} * palaceLights;`
          : `#include <emissivemap_fragment>\ntotalEmissiveRadiance = emissive * ${k.toFixed(3)} * palaceLights;`,
      );
  });
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function texture(c: HTMLCanvasElement, srgb: boolean): Texture {
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * The window lattices: a net of six-pointed stars cut through a stone panel,
 * as in the palace's shebeke screens. The atlas has two halves, the same
 * pattern; in the right half the gaps glow warm at night (rooms lit inside).
 */
export function latticeMaterial(): MeshStandardMaterial {
  const S = 256;
  const [c, g] = canvas(S * 2, S);
  const [ec, eg] = canvas(S * 2, S);
  eg.fillStyle = '#000';
  eg.fillRect(0, 0, S * 2, S);
  for (let half = 0; half < 2; half++) {
    const ox = half * S;
    g.fillStyle = '#c9b28a';
    g.fillRect(ox, 0, S, S);
    // Gaps: a hexagonal grid of stars and the small triangles between them.
    const cells = 8;
    const r = S / cells / 2;
    const holes = (ctx: CanvasRenderingContext2D, style: string) => {
      ctx.fillStyle = style;
      for (let j = -1; j <= cells; j++) {
        for (let i = -1; i <= cells; i++) {
          const cx = ox + (i + 0.5 + (j % 2 ? 0.5 : 0)) * r * 2;
          const cy = (j + 0.5) * r * 2;
          ctx.save();
          ctx.beginPath();
          ctx.rect(ox, 0, S, S);
          ctx.clip();
          ctx.beginPath();
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * Math.PI * 2 + Math.PI / 12;
            const rr = k % 2 ? r * 0.42 : r * 0.78;
            ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
    };
    holes(g, '#1b1510');
    if (half === 1) holes(eg, '#ffb45a');
  }
  const map = texture(c, true);
  const emissiveMap = texture(ec, true);
  const m = new MeshStandardMaterial({ map, emissiveMap, emissive: new Color(1, 1, 1), roughness: 0.92, metalness: 0 });
  addFloodlight(m);
  nightGlow(m, 'lattice', 0.9, true);
  return m;
}

/** Lantern glass: pale by day, warm and bright after dark. */
export function lampGlassMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xf3ead8, emissive: new Color(1.0, 0.72, 0.42), roughness: 0.3, metalness: 0 });
  nightGlow(m, 'glass', 5.0);
  return m;
}

/** Wrought iron: lanterns, railings, gates. */
export function ironMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x1d1c1b, roughness: 0.55, metalness: 0.55 });
}

/** Dark oiled wood of the gates and doors, with planks. */
export function doorMaterial(): MeshStandardMaterial {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#4a2c1a';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 8; i++) {
    const x = i * 16;
    g.fillStyle = i % 2 ? '#52331f' : '#432717';
    g.fillRect(x + 1, 0, 14, 128);
    g.fillStyle = '#24150c';
    g.fillRect(x, 0, 1.5, 128);
    for (let k = 0; k < 6; k++) {
      g.fillStyle = `rgba(30,18,10,${0.15 + ((i * 7 + k * 3) % 5) * 0.04})`;
      g.fillRect(x + 3 + ((k * 5) % 9), (k * 23 + i * 11) % 128, 1, 18);
    }
  }
  const map = texture(c, true);
  map.repeat.set(0.9, 0.9);
  return new MeshStandardMaterial({ map, roughness: 0.78, metalness: 0 });
}

/**
 * The burial vault's dome: limestone courses carved with a net of stars and
 * lozenges (once glazed turquoise), one bay between ribs per texture repeat
 * across (u) and the springing-to-apex height up (v, 0..1).
 */
export function turbeDomeMaterial(): MeshStandardMaterial {
  const W = 256;
  const H = 512;
  const [c, g] = canvas(W, H);
  // Pale stone with mottling.
  g.fillStyle = '#d8c8a6';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 900; i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const y = (Math.sin(i * 78.233) * 12345.678) % 1;
    g.fillStyle = `rgba(${i % 3 ? 120 : 250},${i % 3 ? 100 : 240},${i % 3 ? 70 : 220},0.06)`;
    g.beginPath();
    g.arc(Math.abs(x) * W, Math.abs(y) * H, 3 + (i % 7) * 2, 0, Math.PI * 2);
    g.fill();
  }
  // Horizontal joints of the courses.
  g.strokeStyle = 'rgba(110,90,60,0.35)';
  g.lineWidth = 1.5;
  for (let y = 0; y < H; y += 32) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  // The carved net: a column of lozenges with six-pointed stars between them,
  // shrinking toward the apex as the bay narrows (v = 0 at the bottom of the canvas).
  const rows = [
    { y: 0.08, h: 0.2 },
    { y: 0.32, h: 0.17 },
    { y: 0.53, h: 0.14 },
    { y: 0.71, h: 0.11 },
  ];
  g.lineWidth = 3;
  for (const r of rows) {
    const cy = H * (1 - (r.y + r.h / 2));
    const hh = (H * r.h) / 2;
    const hw = W * 0.42;
    // Lozenge spanning the bay, the field inside a little darker (where the glaze was).
    g.fillStyle = 'rgba(150,130,100,0.25)';
    g.beginPath();
    g.moveTo(W / 2, cy - hh);
    g.lineTo(W / 2 + hw, cy);
    g.lineTo(W / 2, cy + hh);
    g.lineTo(W / 2 - hw, cy);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(95,75,50,0.75)';
    g.stroke();
    // A star inside it.
    g.beginPath();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 - Math.PI / 2;
      const rr = k % 2 ? hh * 0.32 : hh * 0.62;
      g.lineTo(W / 2 + Math.cos(a) * rr * (hw / hh) * 0.6, cy + Math.sin(a) * rr);
    }
    g.closePath();
    g.fillStyle = 'rgba(245,235,212,0.55)';
    g.fill();
    g.strokeStyle = 'rgba(95,75,50,0.7)';
    g.stroke();
    // Half-lozenges at the bay's edges, meeting the next bay's.
    g.strokeStyle = 'rgba(95,75,50,0.6)';
    g.beginPath();
    g.moveTo(0, cy - hh * 1.6);
    g.lineTo(W * 0.08, cy);
    g.lineTo(0, cy + hh * 1.6);
    g.moveTo(W, cy - hh * 1.6);
    g.lineTo(W * 0.92, cy);
    g.lineTo(W, cy + hh * 1.6);
    g.stroke();
  }
  const map = texture(c, true);
  const m = new MeshStandardMaterial({ map, roughness: 0.85, metalness: 0 });
  addFloodlight(m);
  return m;
}

/** Leafy hedge and shrub green for the garden beds. */
export function shrubMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x3c5a2a, roughness: 1, metalness: 0, flatShading: true });
}
