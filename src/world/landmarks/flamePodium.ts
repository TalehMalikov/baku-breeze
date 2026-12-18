import { Group, Mesh, MeshStandardMaterial } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';

/**
 * The podium the Flame Towers stand on, after aerial photos: a white base of
 * glass-fronted floors between the towers' feet, terraced along the street
 * on the east with white blocks stepping up above the roof deck. On the deck,
 * a vaulted glass roof over the atrium in front of the hotel tower, a curving
 * pool with its white coping, white pavilions among lawns, and between the
 * hotel and office towers the red-clad block with its glass drum. A curved
 * glass canopy shelters the office tower's entrance.
 *
 * Positions are offsets from the middle of the three towers, read off the
 * photos against the OSM outline; anything that would fall outside the
 * outline is left out.
 */
const FLOOR = 3.5;

/** White cladding with a strip of dark glass on every floor, lit warm after dark. */
function claddingMaterial(base: number): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xeeebe4, roughness: 0.55, metalness: 0 });
  patchMaterial(material, `flame-podium-2-${base.toFixed(2)}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPodium;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPodium = vec2( uv.x, uv.y - ${base.toFixed(2)} );`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec2 vPodium;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	// Each floor: a white parapet band over a strip of dark glass with mullions.
	vec2 pw = max( fwidth( vPodium ), vec2( 1e-4 ) );
	float fy = fract( vPodium.y / ${FLOOR.toFixed(1)} ) * ${FLOOR.toFixed(1)};
	float podGlass = smoothstep( 1.1 - pw.y, 1.1 + pw.y, fy ) * ( 1.0 - smoothstep( 3.4 - pw.y, 3.4 + pw.y, fy ) );
	podGlass *= 1.0 - 0.7 * ( 1.0 - smoothstep( 0.04, 0.04 + pw.x * 1.5, 0.5 - abs( fract( vPodium.x / 1.6 ) - 0.5 ) ) );
	podGlass = mix( podGlass, 0.6, smoothstep( 0.2, 0.6, pw.y ) );
	float podRoom = fract( sin( dot( floor( vPodium / vec2( 6.4, ${FLOOR.toFixed(1)} ) ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.06, 0.08, 0.1 ), podGlass );`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.1, podGlass );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = mix( metalnessFactor, 0.6, podGlass );')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.8, 0.55 ) * podGlass * ( 0.05 + 0.2 * podRoom ) * clamp( cityLights / 0.5, 0.0, 1.0 );',
      );
  });
  addSkyReflection(material, 1);
  return material;
}

/** Red cladding in tall panels, as on the block between the hotel and the office tower. */
function redMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xb3141c, roughness: 0.45, metalness: 0.1 });
  patchMaterial(material, 'flame-podium-red', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRed;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRed = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec2 vRed;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 rw = max( fwidth( vRed ), vec2( 1e-4 ) );
	float seam = 1.0 - smoothstep( 0.03, 0.03 + rw.x * 1.5, 0.5 - abs( fract( vRed.x / 1.8 ) - 0.5 ) );
	seam = max( seam, 1.0 - smoothstep( 0.02, 0.02 + rw.y * 1.5, 0.5 - abs( fract( vRed.y / 4.5 ) - 0.5 ) ) );
	diffuseColor.rgb *= 1.0 - 0.45 * seam * ( 1.0 - smoothstep( 0.2, 0.6, rw.x ) );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.05 * clamp( cityLights / 0.5, 0.0, 1.0 );',
      );
  });
  return material;
}

/** Blue glass on a fine grid of ribs (the vault, the drum, the canopy); faintly lit from inside at night. */
function ribbedGlass(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x2c6488, roughness: 0.08, metalness: 0.85 });
  patchMaterial(material, 'flame-podium-glass', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRib;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRib = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec2 vRib;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 cell = vRib / vec2( 2.4, 1.8 );
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	vec2 ribLine = 1.0 - smoothstep( vec2( 0.04 ), vec2( 0.04 ) + cw * 1.5, 0.5 - abs( fract( cell ) - 0.5 ) );
	float rib = max( ribLine.x, ribLine.y ) * ( 1.0 - smoothstep( 0.3, 0.8, max( cw.x, cw.y ) ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.75, 0.77, 0.78 ), rib );`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.4, rib );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = mix( metalnessFactor, 0.3, rib );')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 0.75, 0.85, 1.0 ) * ( 1.0 - rib ) * 0.03 * clamp( cityLights / 0.5, 0.0, 1.0 );',
      );
  });
  addSkyReflection(material, 1);
  return material;
}

/** The roof deck: pale stone slabs with darker joints (uv is world x/z on the deck). */
function pavingMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xd9d4ca, roughness: 0.8, metalness: 0 });
  patchMaterial(material, 'flame-podium-paving', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPave;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPave = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPave;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 slab = vPave / vec2( 1.2, 0.6 );
	vec2 sw = max( fwidth( slab ), vec2( 1e-4 ) );
	slab.x += 0.5 * mod( floor( slab.y ), 2.0 );
	vec2 joint = 1.0 - smoothstep( vec2( 0.03 ), vec2( 0.03 ) + sw * 1.5, 0.5 - abs( fract( slab ) - 0.5 ) );
	float fade = 1.0 - smoothstep( 0.25, 0.6, max( sw.x, sw.y ) );
	float tone = fract( sin( dot( floor( slab ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	diffuseColor.rgb *= 1.0 - fade * ( 0.25 * max( joint.x, joint.y ) + 0.06 * tone );`,
      );
  });
  return material;
}

function insideRing(ring: V2[], [x, z]: V2): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** A rectangle (counterclockwise in x/z) centered at c, w along the angle's axis and d across it. */
function rect(c: V2, w: number, d: number, angle: number): V2[] {
  const cs = Math.cos(angle);
  const sn = Math.sin(angle);
  const p = (u: number, v: number): V2 => [c[0] + u * cs - v * sn, c[1] + u * sn + v * cs];
  const r = [p(-w / 2, -d / 2), p(w / 2, -d / 2), p(w / 2, d / 2), p(-w / 2, d / 2)];
  return ringArea(r) < 0 ? r.reverse() : r;
}

/**
 * A barrel vault of glass along the angle's axis: `length` long, `width`
 * across, rising `rise` above y, with glass end walls. uv in meters.
 */
function vault(b: MeshBuilder, c: V2, length: number, width: number, rise: number, y: number, angle: number): void {
  const ax: V2 = [Math.cos(angle), Math.sin(angle)];
  const ac: V2 = [-ax[1], ax[0]];
  const steps = 14;
  // A segmental arch: the circle through both springings and the crown.
  const half = width / 2;
  const r = (half * half + rise * rise) / (2 * rise);
  const a0 = Math.asin(Math.min(half / r, 1));
  const arch: { s: number; h: number; n: V2; v: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = -a0 + (2 * a0 * i) / steps;
    arch.push({ s: r * Math.sin(a), h: r * Math.cos(a) - (r - rise), n: [Math.sin(a), Math.cos(a)], v: r * (a + a0) });
  }
  const at = (u: number, k: number): V3 => {
    const q = arch[k];
    return [c[0] + ax[0] * u + ac[0] * q.s, y + q.h, c[1] + ax[1] * u + ac[1] * q.s];
  };
  const nAt = (k: number): V3 => {
    const q = arch[k];
    return [ac[0] * q.n[0], q.n[1], ac[1] * q.n[0]];
  };
  for (let k = 0; k < steps; k++) {
    const p0 = at(-length / 2, k);
    const p1 = at(length / 2, k);
    const p2 = at(length / 2, k + 1);
    const p3 = at(-length / 2, k + 1);
    const n0 = nAt(k);
    const n1 = nAt(k + 1);
    const out: V3 = [(n0[0] + n1[0]) / 2, (n0[1] + n1[1]) / 2, (n0[2] + n1[2]) / 2];
    const v0 = arch[k].v;
    const v1 = arch[k + 1].v;
    b.triangle(p0, p1, p2, n0, n0, n1, [0, v0], [length, v0], [length, v1], out);
    b.triangle(p0, p2, p3, n0, n1, n1, [0, v0], [length, v1], [0, v1], out);
  }
  // End walls: fans under the arch.
  for (const sgn of [-1, 1]) {
    const u = (sgn * length) / 2;
    const n: V3 = [ax[0] * sgn, 0, ax[1] * sgn];
    const foot: V3 = [c[0] + ax[0] * u, y, c[1] + ax[1] * u];
    for (let k = 0; k < steps; k++) {
      const pa = at(u, k);
      const pb = at(u, k + 1);
      b.triangle(foot, pa, pb, n, n, n, [0, 0], [arch[k].s, arch[k].h], [arch[k + 1].s, arch[k + 1].h], n);
    }
  }
}

/** A flat blob: an ellipse with a gentle kidney bulge, counterclockwise in x/z. */
function blob(c: V2, a: number, b: number, angle: number, n: number): V2[] {
  const cs = Math.cos(angle);
  const sn = Math.sin(angle);
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const k = 1 + 0.16 * Math.sin(2 * t + 0.7) + 0.06 * Math.cos(3 * t);
    const u = Math.cos(t) * a * k;
    const v = Math.sin(t) * b * (1 - 0.35 * Math.max(Math.cos(t - 0.4), 0) * Math.max(Math.sin(t), 0));
    out.push([c[0] + u * cs - v * sn, c[1] + u * sn + v * cs]);
  }
  return ringArea(out) < 0 ? out.reverse() : out;
}

export function createFlamePodium(data: LandmarkData['flamePodium'], terrain: Terrain, middle: V2): Group {
  let ring = toV2(data.ring);
  if (ringArea(ring) < 0) ring = ring.slice().reverse();
  const base = terrain.minHeightUnder(data.ring) - 0.3;
  const top = base + data.height;
  const at = (dx: number, dz: number): V2 => [middle[0] + dx, middle[1] + dz];
  const fits = (r: V2[]) => r.every((p) => insideRing(ring, p));

  const walls = new MeshBuilder();
  walls.floodlit = false;
  walls.prism(ring, base, top);
  const deck = new MeshBuilder();
  deck.floodlit = false;
  // A slim white parapet around the roof deck.
  deck.prism(offsetRing(ring, 0.25), top, top + 1.1);
  deck.cap(offsetRing(ring, 0.25), top + 1.1, true, [ring]);
  deck.cap(ring, top, true);
  const glass = new MeshBuilder();
  glass.floodlit = false;
  const red = new MeshBuilder();
  red.ground = top;
  const lawn = new MeshBuilder();
  lawn.floodlit = false;
  const water = new MeshBuilder();
  water.floodlit = false;

  const block = (r: V2[], y0: number, y1: number, b = walls) => {
    b.prism(r, y0, y1);
    deck.cap(r, y1, true);
  };

  // The terraced white front along the street: blocks stepping up from the deck
  // along the east edge, between the office tower and the residential tower.
  const edgeA = at(46, -32);
  const edgeB = at(66, 48);
  const along = Math.atan2(edgeB[1] - edgeA[1], edgeB[0] - edgeA[0]);
  const inward: V2 = [-Math.sin(along), Math.cos(along)];
  const steps = [
    { f: 0.06, w: 12, d: 10, h: 7 },
    { f: 0.22, w: 16, d: 13, h: 3.5 },
    { f: 0.4, w: 15, d: 9, h: 10.5 },
    { f: 0.57, w: 14, d: 12, h: 3.5 },
    { f: 0.74, w: 15, d: 10, h: 7 },
    { f: 0.92, w: 11, d: 13, h: 10.5 },
  ];
  for (const s of steps) {
    const p: V2 = [edgeA[0] + (edgeB[0] - edgeA[0]) * s.f, edgeA[1] + (edgeB[1] - edgeA[1]) * s.f];
    const r = rect([p[0] + inward[0] * (s.d / 2 + 2.5), p[1] + inward[1] * (s.d / 2 + 2.5)], s.w, s.d, along);
    if (fits(r)) block(r, top, top + s.h);
  }

  // The glass vault over the atrium, in front of the hotel tower.
  const vaultC = at(5, 2);
  if (fits(rect(vaultC, 40, 16, along))) {
    vault(glass, vaultC, 40, 16, 5.5, top, along);
  }

  // The pool, with a white coping, between the vault and the terraces.
  const poolC = at(26, 9);
  const pool = blob(poolC, 12, 5, along, 40);
  if (fits(offsetRing(pool, 1.4))) {
    const coping = offsetRing(pool, 1.4);
    deck.prism(coping, top, top + 0.35);
    deck.cap(coping, top + 0.35, true, [pool]);
    water.cap(pool, top + 0.2, true);
  }

  // White pavilions among lawns on the deck between the residential and hotel towers.
  for (const [dx, dz, w, d, h] of [
    [-10, 38, 7, 6, 4],
    [4, 44, 6, 6, 3.5],
    [-22, 28, 6, 7, 4.5],
  ] as const) {
    const r = rect(at(dx, dz), w, d, along);
    if (fits(r)) block(r, top, top + h);
  }
  for (const [dx, dz, w, d] of [
    [-6, 28, 12, 7],
    [10, 33, 9, 6],
    [-18, 42, 8, 6],
    [18, 22, 14, 5],
    [8, -22, 16, 6],
    [-12, -30, 10, 5],
  ] as const) {
    const r = rect(at(dx, dz), w, d, along);
    if (!fits(r)) continue;
    lawn.prism(r, top, top + 0.5);
    lawn.cap(r, top + 0.5, true);
  }

  // The red block in the wing between the hotel and the office tower, with its glass drum.
  const wing = Math.atan2(-38, 43);
  const redC = at(-28, -44);
  const redRing = rect(redC, 24, 16, wing);
  if (fits(redRing)) {
    red.prism(redRing, top, top + 13);
    red.cap(redRing, top + 13, true);
    const drum: V2 = [redC[0] + Math.cos(wing) * 15, redC[1] + Math.sin(wing) * 15];
    glass.lathe(drum[0], drum[1], [{ r: 4.5, y: top }, { r: 4.5, y: top + 15 }, { r: 0.01, y: top + 15 }], 24);
  }

  // The curved glass canopy over the office tower's entrance, by the street.
  const canopy = at(44, -50);
  const canopyRing = blob(canopy, 11, 4.5, along + 0.3, 28);
  const canopyY = terrain.heightAt(canopy[0], canopy[1]) + 6.5;
  glass.cap(canopyRing, canopyY, true);
  glass.cap(canopyRing, canopyY - 0.25, false);
  glass.prism(canopyRing, canopyY - 0.25, canopyY);

  const group = new Group();
  group.name = 'flame-podium';
  const deckMaterial = pavingMaterial();
  const waterMaterial = new MeshStandardMaterial({ color: 0x2fa9c4, roughness: 0.05, metalness: 0.1, emissive: 0x05303a });
  const lawnMaterial = new MeshStandardMaterial({ color: 0x4f7d34, roughness: 0.95, metalness: 0 });
  for (const [b, material, shadow] of [
    [walls, claddingMaterial(base), true],
    [deck, deckMaterial, true],
    [glass, ribbedGlass(), true],
    [red, redMaterial(), true],
    [lawn, lawnMaterial, false],
    [water, waterMaterial, false],
  ] as const) {
    if (b.vertexCount === 0) continue;
    const mesh = new Mesh(b.build(), material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
