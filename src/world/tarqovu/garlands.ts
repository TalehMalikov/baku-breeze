import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, TubeGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import type { Terrain } from '../terrain';
import { tarqovu, type Run } from './layout';

/**
 * Tarqovu in winter: from late November its whole length is hung with giant
 * chandeliers of fairy lights, one over the middle of the street every few
 * dozen meters, each slung on a cable between the facades with swags of
 * lights looping out to the walls. As photographed, each is a slender neck
 * under a crown of curled arms, flaring into a wide round bowl with candle
 * arms round its waist, the whole a net of lights. By day they are white wire
 * frames; after dark every strand is a string of warm bulbs. Computers only.
 */

const EVERY = 36; // meters between chandeliers: over every other gap between the lamps (furniture.ts)
const FIRST = 49; // meters along the first run to the first one, halfway between two lamps
const SEARCH = 5; // meters either way to look for facades to hang one from
const ATTACH = 12.5; // meters up the facades where the cables are made fast (under the eaves of lower buildings)
const LOWEST = 8; // and no lower than this
const CLEAR = 4.8; // meters above the street to the bottom of a chandelier (well over the crowd), smaller ones if need be
const SAG = 0.4; // the cable's sag at the middle, where the chandelier hangs
const STRAND = 0.018; // meters: the strings' radius
const BULB = 0.1; // meters between bulbs

/** A string of lights (lit) or a plain cable through the points, with its length in meters along it. */
function strand(points: Vector3[], lit: boolean, segments: number): BufferGeometry {
  const curve = new CatmullRomCurve3(points);
  const tube = new TubeGeometry(curve, segments, lit ? STRAND : STRAND * 0.6, 4, false);
  const length = curve.getLength();
  const uv = tube.getAttribute('uv');
  const along = new Float32Array(uv.count);
  for (let i = 0; i < uv.count; i++) along[i] = lit ? uv.getX(i) * length : -1;
  tube.setAttribute('strand', new Float32BufferAttribute(along, 1));
  tube.deleteAttribute('uv');
  return tube;
}

/** A sagging line between two points (a parabola, close enough to a catenary). */
function swag(a: Vector3, b: Vector3, sag: number, n: number): Vector3[] {
  const out: Vector3[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    out.push(new Vector3().lerpVectors(a, b, t).add(new Vector3(0, -4 * sag * t * (1 - t), 0)));
  }
  return out;
}

// The chandelier's outline, (radius, meters below the hook): the neck, flaring into the bowl.
const PROFILE: readonly (readonly [number, number])[] = [
  [0.16, 0],
  [0.2, -0.45],
  [0.25, -0.95],
  [0.33, -1.45],
  [0.52, -1.9],
  [0.92, -2.35],
  [1.3, -2.8],
  [1.46, -3.25],
  [1.36, -3.7],
  [0.98, -4.1],
  [0.42, -4.38],
  [0.06, -4.48],
];
const RIBS = 18;
const WAIST = 7; // the profile point at the bowl's widest, where the candle arms are
const NECK = -1.0; // where the swags meet the neck

/** One chandelier hanging from `top`, in world space, `scale` times full size. */
function chandelier(top: Vector3, scale: number, parts: BufferGeometry[]): void {
  const p = (r: number, a: number, y: number) => new Vector3(top.x + Math.cos(a) * r * scale, top.y + y * scale, top.z + Math.sin(a) * r * scale);
  for (let k = 0; k < RIBS; k++) {
    const a = (k / RIBS) * Math.PI * 2;
    parts.push(strand(PROFILE.map(([r, y]) => p(r, a, y)), true, 24));
  }
  // Rings round the neck, and closely down the bowl (a ring between each two points of the outline).
  const rings: [number, number][] = [];
  for (let i = 1; i < PROFILE.length - 1; i++) {
    if (i < 4 && i % 2 === 0) continue;
    rings.push([PROFILE[i][0], PROFILE[i][1]]);
    if (i >= 4 && i < PROFILE.length - 2) rings.push([(PROFILE[i][0] + PROFILE[i + 1][0]) / 2, (PROFILE[i][1] + PROFILE[i + 1][1]) / 2]);
  }
  for (const [r, y] of rings) {
    const ring: Vector3[] = [];
    const n = r > 0.6 ? 28 : 12;
    for (let k = 0; k <= n; k++) ring.push(p(r, (k / n) * Math.PI * 2, y));
    parts.push(strand(ring, true, n));
  }
  // The crown: curled arms over the neck.
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * Math.PI * 2;
    parts.push(strand([p(0.16, a, 0), p(0.36, a, 0.22), p(0.55, a, 0.5), p(0.52, a, 0.68), p(0.4, a, 0.62), p(0.42, a, 0.5)], true, 8));
  }
  // Candle arms round the bowl's waist, each with a short candle standing on it.
  const [wr, wy] = PROFILE[WAIST];
  for (let k = 0; k < 6; k++) {
    const a = ((k + 0.25) / 6) * Math.PI * 2;
    parts.push(strand([p(wr, a, wy), p(wr + 0.3, a, wy - 0.12), p(wr + 0.55, a, wy - 0.02), p(wr + 0.62, a, wy + 0.25)], true, 6));
    parts.push(strand([p(wr + 0.62, a, wy + 0.25), p(wr + 0.62, a, wy + 0.42), p(wr + 0.62, a, wy + 0.5)], true, 2));
  }
  // The hook, and a drop under the bowl.
  parts.push(strand([p(0, 0, 0.75), p(0, 0, 0)], false, 1));
  parts.push(strand([p(0.06, 0, -4.48), p(0.02, 0, -4.7), p(0, 0, -4.85)], true, 3));
}

/** The station within SEARCH meters of `s` with buildings both sides to hang from, and how high; or null. */
function hangingAt(run: Run, s: number): { i: number; attach: number } | null {
  const st = run.stations;
  let best: { i: number; attach: number } | null = null;
  let bestD = Infinity;
  for (let i = 1; i + 1 < st.length; i++) {
    const d = Math.abs(st[i].s - s);
    if (d > SEARCH || d >= bestD) continue;
    const near = st.slice(i - 1, i + 2);
    // Buildings both sides (not lawns), tall enough to carry the cable well above the crowd.
    const low = Math.min(...near.map((n) => (n.wallLeft && n.wallRight ? Math.min(n.topLeft, n.topRight) : 0)));
    const attach = Math.min(ATTACH, low - 0.8);
    if (attach < LOWEST) continue;
    best = { i, attach };
    bestD = d;
  }
  return best;
}

/** The chandeliers, cables and swags along one run, merged in world space. */
function runGarlands(run: Run, first: number, terrain: Terrain): BufferGeometry | null {
  const parts: BufferGeometry[] = [];
  const st = run.stations;
  const s0 = st[0].s;
  for (let s = first; s < run.length - 4; s += EVERY) {
    const at = hangingAt(run, s0 + s);
    if (!at) continue;
    const c = st[at.i];
    const near = st.slice(at.i - 1, at.i + 2);
    const left = Math.min(...near.map((n) => n.left)) - 0.6;
    const right = Math.min(...near.map((n) => n.right)) - 0.6;
    const ground = terrain.heightAt(c.x, c.z);
    const a = new Vector3(c.x + c.nx * left, ground + at.attach, c.z + c.nz * left);
    const b = new Vector3(c.x - c.nx * right, ground + at.attach, c.z - c.nz * right);
    // Over the furniture down the middle, on the center line.
    const top = new Vector3(c.x, ground + at.attach - SAG, c.z);
    const scale = Math.min(Math.max((top.y - ground - CLEAR) / 4.85, 0.62), 1);
    parts.push(strand([a, top.clone().add(new Vector3(0, 0.75 * scale, 0)), b], false, 8));
    chandelier(top, scale, parts);
    // Swags of lights out to each wall from the neck: bands of four strings.
    for (const wall of [a, b]) {
      const out = new Vector3().subVectors(wall, top).setY(0).normalize();
      for (let k = 0; k < 4; k++) {
        const from = new Vector3(top.x + out.x * 0.3 * scale, top.y + (NECK - k * 0.12) * scale, top.z + out.z * 0.3 * scale);
        const to = wall.clone().add(new Vector3(-out.x * 0.4, -0.3 - k * 0.12, -out.z * 0.4));
        parts.push(strand(swag(from, to, 1.5 - k * 0.08, 12), true, 26));
      }
    }
  }
  if (!parts.length) return null;
  const merged = mergeGeometries(parts);
  if (merged) merged.computeBoundingSphere();
  return merged;
}

/** White wire by day; after dark, warm bulbs every 10 cm, widened far off so the strings don't break up. */
function garlandMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: '#d9d4c8', roughness: 0.45, metalness: 0.1 });
  patchMaterial(material, 'tarqovu-garlands', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float strand;\nvarying float vStrand;\nvarying float vThin;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vStrand = strand;
{
	// At least about half a pixel wide (a pixel is about a thousandth of the distance across).
	float dist = length( ( modelViewMatrix * vec4( transformed, 1.0 ) ).xyz );
	float grow = max( dist * 0.0006 - ${STRAND.toFixed(3)}, 0.0 );
	transformed += objectNormal * grow;
	vThin = ${STRAND.toFixed(3)} / ( ${STRAND.toFixed(3)} + grow );
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vStrand;\nvarying float vThin;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nif ( vStrand < 0.0 ) diffuseColor.rgb *= 0.3;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 && vStrand >= 0.0 ) {
	float b = vStrand / ${BULB.toFixed(2)};
	float bw = fwidth( b );
	float bulb = 1.0 - smoothstep( 0.12, 0.12 + bw * 1.5, abs( fract( b ) - 0.5 ) );
	bulb = mix( bulb, 0.3, smoothstep( 0.3, 0.8, bw ) );
	// Warm gold, the strings glowing between their bulbs; dimmed a little as they widen far off.
	totalEmissiveRadiance += vec3( 1.0, 0.6, 0.27 ) * ( 0.5 + 1.9 * bulb ) * sqrt( vThin ) * cityLights;
}`,
      );
  });
  return material;
}

/** The chandeliers over the street, near the camera only. Null on phones. */
export function createTarqovuGarlands(terrain: Terrain): Group | null {
  const street = tarqovu();
  if (!street || QUALITY.low) return null;
  const group = new Group();
  group.name = 'tarqovu-garlands';
  const material = garlandMaterial();
  street.runs.forEach((run, r) => {
    // Halfway between two lamps: the lamps start 6 m into the later runs.
    const geometry = runGarlands(run, r === 0 ? FIRST : 15, terrain);
    if (!geometry) return;
    const mesh = new Mesh(geometry, material);
    mesh.name = `tarqovu-garlands-${r}`;
    group.add(nearOnly(mesh, 320, 0));
  });
  return group.children.length ? group : null;
}
