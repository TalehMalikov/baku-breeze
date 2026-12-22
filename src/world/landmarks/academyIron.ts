import { CanvasTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, NoColorSpace } from 'three';
import { patchMaterial } from '../../render/patches';
import type { MeshBuilder, V3 } from './meshBuilder';

/**
 * Black wrought iron for the Academy and its street: the balcony railing's
 * scrollwork, the spear-and-scroll cresting on the garden walls, the street's
 * pedestrian railings, chains, posts and bars. Pierced work is a flat panel
 * cut out by an alpha atlas drawn in code; solid bars are plain geometry.
 * One material, one draw call.
 */

/**
 * Atlas tiles (the iron tag's y), each one repeating period across, 1 tile tall.
 * The tag's x: 0 solid black iron, 1 pierced panel, 2 stainless steel, 3 white painted metal.
 */
export const IRON = {
  railing: 0, // balcony railing: C-scrolls between bars
  cresting: 1, // spears and scrolls over the garden walls
  street: 2, // the street's pedestrian railing: bars with a ring band
  gate: 3, // the kiosk's grille
} as const;
/** Meters per tile [across, tall]. */
const TILE: [number, number][] = [
  [0.62, 0.9],
  [0.48, 0.42],
  [1.4, 0.86],
  [0.5, 0.5],
];

const S = 256;

function atlas(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = S * 4;
  canvas.height = S;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S * 4, S);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // 0: balcony railing. A bar at each edge and the middle, C-scrolls back to back between them, a band at top and bottom.
  {
    const ox = 0;
    const lw = 7;
    g.lineWidth = lw;
    for (const x of [lw / 2, S / 2, S - lw / 2]) {
      g.beginPath();
      g.moveTo(ox + x, 0);
      g.lineTo(ox + x, S);
      g.stroke();
    }
    g.lineWidth = 9;
    for (const y of [12, S - 12]) {
      g.beginPath();
      g.moveTo(ox, y);
      g.lineTo(ox + S, y);
      g.stroke();
    }
    g.lineWidth = 6;
    for (const cx of [S / 4, (3 * S) / 4]) {
      for (const [cy, flip] of [[S * 0.33, 1], [S * 0.67, -1]] as const) {
        // An S of two scrolls about (cx, cy).
        for (const s of [-1, 1]) {
          g.beginPath();
          const r = S * 0.1;
          g.arc(ox + cx + s * r * 0.9, cy - flip * s * r * 0.4, r, 0, Math.PI * 2 * 0.8);
          g.stroke();
        }
      }
      g.beginPath();
      g.moveTo(ox + cx, 16);
      g.lineTo(ox + cx, S - 16);
      g.stroke();
    }
  }
  // 1: cresting. A spear on a bar, a pair of scrolls between, a rail at the foot.
  {
    const ox = S;
    // A rail along the coping.
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(ox, S - 8);
    g.lineTo(ox + S, S - 8);
    g.stroke();
    // In the middle a spear standing on a pair of C-scrolls; half scrolls at the edges meet the next tile's.
    const cx = ox + S / 2;
    g.lineWidth = 13;
    g.beginPath();
    g.moveTo(cx, S);
    g.lineTo(cx, S * 0.3);
    g.stroke();
    g.beginPath();
    g.moveTo(cx, S * 0.04);
    g.lineTo(cx + S * 0.08, S * 0.26);
    g.lineTo(cx, S * 0.34);
    g.lineTo(cx - S * 0.08, S * 0.26);
    g.closePath();
    g.fill();
    g.lineWidth = 12;
    for (const s of [-1, 1]) {
      // A big scroll from the spear's foot curling up and outward, its end rolled inward.
      g.beginPath();
      g.moveTo(cx, S * 0.92);
      g.bezierCurveTo(cx + s * S * 0.05, S * 0.5, cx + s * S * 0.3, S * 0.36, cx + s * S * 0.36, S * 0.56);
      g.stroke();
      g.beginPath();
      g.arc(cx + s * S * 0.29, S * 0.6, S * 0.07, 0, Math.PI * 2);
      g.stroke();
      // A small scroll down at the tile's edge.
      g.beginPath();
      g.arc(ox + (s < 0 ? 0 : S), S * 0.72, S * 0.14, Math.PI, Math.PI * 2);
      g.stroke();
    }
  }
  // 2: street railing. Bars, a band of rings a third of the way up, top and bottom rails.
  {
    const ox = S * 2;
    g.lineWidth = 9;
    for (const y of [10, S - 30]) {
      g.beginPath();
      g.moveTo(ox, y);
      g.lineTo(ox + S, y);
      g.stroke();
    }
    g.lineWidth = 5;
    for (let k = 0; k < 10; k++) {
      const x = ((k + 0.5) / 10) * S;
      g.beginPath();
      g.moveTo(ox + x, 10);
      g.lineTo(ox + x, S - 30);
      g.stroke();
    }
    for (let k = 0; k < 10; k++) {
      g.beginPath();
      g.arc(ox + (k / 10) * S, S * 0.66, S * 0.035, 0, Math.PI * 2);
      g.stroke();
    }
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(ox, S * 0.58);
    g.lineTo(ox + S, S * 0.58);
    g.moveTo(ox, S * 0.74);
    g.lineTo(ox + S, S * 0.74);
    g.stroke();
  }
  // 3: a square grille.
  {
    const ox = S * 3;
    g.lineWidth = 10;
    for (let k = 0; k <= 4; k++) {
      const t = (k / 4) * S;
      g.beginPath();
      g.moveTo(ox + t, 0);
      g.lineTo(ox + t, S);
      g.moveTo(ox, t);
      g.lineTo(ox + S, t);
      g.stroke();
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = NoColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

let shared: MeshStandardMaterial | null = null;

/** The iron material (shared). */
export function academyIron(): MeshStandardMaterial {
  if (shared) return shared;
  shared = ironMaterial(atlas(), 'academy-iron');
  return shared;
}

/**
 * Black iron with pierced work cut out by `tex` (an atlas of four tiles laid
 * out as the Academy's): other landmarks' iron with their own patterns, drawn
 * by the same shader program.
 */
export function ironMaterial(tex: CanvasTexture, name: string): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.55, metalness: 0.55, side: DoubleSide });
  m.name = name;
  patchMaterial(m, 'academy-iron', (shader) => {
    shader.uniforms.ironAtlas = { value: tex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vIronTag;\nvarying vec2 vIronUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIronTag = tag;\nvIronUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D ironAtlas;\nvarying vec4 vIronTag;\nvarying vec2 vIronUv;')
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
	// Derivatives outside the branch; a finer mip than the screen asks for, so thin bars don't fade out with distance.
	vec2 ironT = vIronUv / max( vIronTag.zw, vec2( 1e-3 ) );
	vec2 ironDx = dFdx( ironT ) * vec2( 0.25, 1.0 ) * 0.45;
	vec2 ironDy = dFdy( ironT ) * vec2( 0.25, 1.0 ) * 0.45;
	if ( abs( vIronTag.x - 1.0 ) < 0.5 ) {
		vec2 at = vec2( ( vIronTag.y + fract( ironT.x ) ) * 0.25, clamp( ironT.y, 0.002, 0.998 ) );
		if ( textureGrad( ironAtlas, at, ironDx, ironDy ).r < 0.5 ) discard;
	}`,
      )
      .replace(
        '#include <map_fragment>',
        // Stainless steel (bollards): lighter and smoother.
        '#include <map_fragment>\n\tif ( vIronTag.x > 2.5 ) diffuseColor.rgb = vec3( 0.62, 0.62, 0.6 );\n\telse if ( vIronTag.x > 1.5 ) diffuseColor.rgb = vec3( 0.42, 0.43, 0.45 );',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\tif ( vIronTag.x > 2.5 ) roughnessFactor = 0.55;\n\telse if ( vIronTag.x > 1.5 ) roughnessFactor = 0.28;',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        // White painted sheet metal (air conditioners): not metallic.
        '#include <metalnessmap_fragment>\n\tif ( vIronTag.x > 2.5 ) metalnessFactor = 0.0;',
      );
  });
  return m;
}

/** A pierced iron panel standing from a to b (bottom points, y ignored), from y0 to y1, of tile `kind`. */
export function ironPanel(mb: MeshBuilder, a: V3, b: V3, y0: number, y1: number, kind: number): void {
  const [tw] = TILE[kind];
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (len < 1e-4) return;
  // Whole tiles along the run, stretched a little to fit.
  const n = Math.max(1, Math.round(len / tw));
  const w = len / n;
  const h = y1 - y0;
  mb.tag = [1, kind, w, h];
  const nx = (b[2] - a[2]) / len;
  const nz = -(b[0] - a[0]) / len;
  mb.face([[a[0], y0, a[2]], [b[0], y0, b[2]], [b[0], y1, b[2]], [a[0], y1, a[2]]], [nx, 0, nz], [[0, 0], [len, 0], [len, h], [0, h]]);
}

/** Meters per tile of an iron panel kind. */
export function ironTile(kind: number): [number, number] {
  return TILE[kind];
}
