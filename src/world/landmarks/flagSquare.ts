import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LandmarkData } from '../../data/landmarkData';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, ringArea, toV2, type ProfilePoint, type V2 } from './meshBuilder';
import { stoneMaterial } from './stone';

/** Animation time for the flag, seconds. */
export const flagUniforms = { flagTime: { value: 0 } };

const FLAG_LENGTH = 72; // meters (the flag raised in 2024 measured 36 x 72 m)
const FLAG_HEIGHT = 36;
const POLE_BASE_RADIUS = 2.85; // 5.7 m across at the foot
const POLE_TOP_RADIUS = 1.03; // 2.06 m across at the top
const POLE_SECTIONS = 10;
const PEDESTAL = 6.1; // the museum's roof, where the pole starts: 195 m pole, about 201 m in all
/** The retaining walls around the upper square: tiers, how far each steps out, and how much each drops. */
const TIERS = 3;
const TERRACE = 2.6;
const RISE = 2.5;
const COPING = 0.35;
const LAMP_SPACING = 30; // meters between the square's lamps along its edge
const LAMP_INSET = 9; // meters in from the edge
/** The wind's heading: the flag streams east-southeast, toward the city. */
const WIND: V2 = [Math.cos(0.3), Math.sin(0.3)];

/**
 * State Flag Square on the Bayil cape: the paved upper square, the National
 * Flag Museum shaped as an eight-pointed star under the pole, the tapered
 * ten-section flagpole and the flag itself, waving in the wind and floodlit
 * at night.
 */
export function createFlagSquare(square: LandmarkData['flagSquare'], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'state-flag-square';
  const [px, pz] = square.pole;
  const ground = terrain.heightAt(px, pz);
  const top = ground + 0.25;

  // The upper square: a granite deck on a fortress of dark split-face stone, three
  // stepped tiers of retaining wall with pale coping, around its real outline and
  // rounded bastions.
  const platform = toV2(square.platform);
  if (ringArea(platform) < 0) platform.reverse();
  const deck = new MeshBuilder();
  deck.floodlit = false;
  deck.cap(platform, top);
  const walls = new MeshBuilder();
  let upper = platform;
  for (let k = 0; k < TIERS; k++) {
    const ring = k === 0 ? platform : offsetRing(platform, k * TERRACE);
    const yTop = top - k * RISE;
    const low = terrain.minHeightUnder(ring.flat()) - 1;
    const yBottom = k === TIERS - 1 ? low : Math.max(yTop - RISE, low);
    walls.prism(ring, yBottom, yTop - COPING);
    const lip = offsetRing(ring, 0.15);
    deck.prism(lip, yTop - COPING, yTop);
    deck.cap(lip, yTop, true, [upper]); // the coping strip (k = 0) or the terrace out to it
    upper = lip;
  }
  // The two stone blocks flanking the main stairs, a little below the square; the southern
  // one carries the square's name in big white letters, as in photos.
  let sign: Mesh | null = null;
  (square.blocks ?? []).forEach((stored) => {
    const ring = toV2(stored);
    if (ringArea(ring) < 0) ring.reverse();
    const yTop = top - RISE * 0.5;
    walls.prism(ring, terrain.minHeightUnder(stored) - 1, yTop - COPING);
    const lip = offsetRing(ring, 0.15);
    deck.prism(lip, yTop - COPING, yTop);
    deck.cap(lip, yTop);
    const cz = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    if (sign || cz < pz) return;
    // The face looking most directly away from the pole.
    let best = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, bz - az);
      const n: V2 = [(bz - az) / len, -(bx - ax) / len];
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const score = (n[0] * (mx - px) + n[1] * (mz - pz)) / Math.hypot(mx - px, mz - pz) + len * 0.01;
      if (len < 8 || score <= best) continue;
      best = score;
      const ground = terrain.heightAt(mx, mz);
      sign = nameSign(Math.min(len * 0.8, 26));
      sign.position.set(mx + n[0] * 0.08, Math.max(ground + 1.5, (ground + yTop) / 2 + 0.6), mz + n[1] * 0.08);
      sign.rotation.y = Math.atan2(n[0], n[1]);
    }
  });
  if (sign) group.add(sign);
  const granite = stoneMaterial('granite', { roughness: 0.55 });
  const deckMesh = new Mesh(deck.build(), granite);
  deckMesh.receiveShadow = true;
  deckMesh.castShadow = true;
  deckMesh.name = 'flag-square-deck';
  const wallMesh = new Mesh(walls.build(), stoneMaterial('rubble', { roughness: 0.92 }));
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = true;
  wallMesh.name = 'flag-square-walls';
  group.add(deckMesh, wallMesh, squareLamps(platform, top));

  // The museum: two tiers of eight-pointed stars, white marble over a dark glass band.
  const marble = stoneMaterial('marble', { roughness: 0.45 });
  const museum = new MeshBuilder();
  museum.ground = top;
  const lower = star(px, pz, 24, 0);
  museum.prism(star(px, pz, 24.2, 0), top, top + 0.9);
  museum.cap(star(px, pz, 24.2, 0), top + 0.9);
  museum.prism(star(px, pz, 24.4, 0), top + 3.6, top + 4.5);
  museum.cap(star(px, pz, 24.4, 0), top + 4.5);
  museum.cap(star(px, pz, 24.4, 0), top + 3.6, false);
  museum.prism(star(px, pz, 15, Math.PI / 8), top + 4.5, top + PEDESTAL);
  museum.cap(star(px, pz, 15, Math.PI / 8), top + PEDESTAL);
  const museumMesh = new Mesh(museum.build(), marble);
  museumMesh.castShadow = true;
  museumMesh.receiveShadow = true;
  museumMesh.name = 'flag-museum';
  group.add(museumMesh);

  const band = new MeshBuilder();
  band.floodlit = false;
  band.prism(star(px, pz, 23.6, 0), top + 0.9, top + 3.6);
  const glass = new MeshStandardMaterial({ color: 0x1c2730, metalness: 0.6, roughness: 0.12, emissive: 0xffd9a0, emissiveIntensity: 0 });
  patchMaterial(glass, 'museum-glass', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.82, 0.6 ) * 0.5 * cityLights;');
  });
  const bandMesh = new Mesh(band.build(), glass);
  bandMesh.name = 'flag-museum-glass';
  group.add(bandMesh);

  // Gilded trim: a rim around the upper star.
  const gold = new MeshStandardMaterial({ color: 0xd4a640, metalness: 1, roughness: 0.3 });
  addFloodlight(gold, 0.3);
  const trim = new MeshBuilder();
  trim.ground = top;
  trim.prism(star(px, pz, 15.25, Math.PI / 8), top + PEDESTAL - 0.35, top + PEDESTAL + 0.05);
  const trimMesh = new Mesh(trim.build(), gold);
  trimMesh.name = 'flag-gold';
  group.add(trimMesh);

  // The pole: ten sections tapering from 5.7 m to 2.06 m, with flanged joints, painted
  // white, under a plain cap and a lightning rod.
  const paint = new MeshStandardMaterial({ color: 0xecedea, metalness: 0.15, roughness: 0.36 });
  addFloodlight(paint, 0.5, 40);
  const pole = new MeshBuilder();
  pole.ground = top + PEDESTAL;
  pole.lathe(px, pz, poleProfile(top + PEDESTAL), 28);
  const capY = top + PEDESTAL + 195;
  pole.lathe(px, pz, [
    { r: POLE_TOP_RADIUS + 0.08, y: capY },
    { r: POLE_TOP_RADIUS + 0.08, y: capY + 0.7 },
    { r: 0.55, y: capY + 1.2 },
    { r: 0.1, y: capY + 1.35 },
    { r: 0.07, y: capY + 5.5 },
    { r: 0, y: capY + 5.6 },
  ], 16);
  const poleMesh = new Mesh(pole.build(), paint);
  poleMesh.castShadow = true;
  poleMesh.name = 'flagpole';
  group.add(poleMesh);

  // The flag hangs from just below the top, on the downwind side.
  const flag = new Mesh(flagGeometry(), flagMaterial());
  const flagTop = top + PEDESTAL + 195 - 1.5;
  flag.position.set(px + WIND[0] * (POLE_TOP_RADIUS + 0.4), flagTop - FLAG_HEIGHT / 2, pz + WIND[1] * (POLE_TOP_RADIUS + 0.4));
  flag.rotation.y = -Math.atan2(WIND[1], WIND[0]);
  flag.name = 'state-flag';
  flag.frustumCulled = false; // the shader moves it beyond its plane's bounds
  group.add(flag);

  return { group, footprints: [footprintFromRing(lower)] };
}

/** An eight-pointed star of two overlapping squares: points at radius r, turned by `phase`. */
function star(cx: number, cz: number, r: number, phase: number): V2[] {
  const inner = (r * Math.cos(Math.PI / 4)) / Math.cos(Math.PI / 8);
  const out: V2[] = [];
  for (let i = 0; i < 16; i++) {
    const a = phase + (i / 16) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : inner;
    out.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]);
  }
  return out;
}

/** "DÖVLƏT BAYRAĞI MEYDANI" (State Flag Square) in white capitals on two lines, `width` meters across. */
function nameSign(width: number): Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 250px Georgia, "Times New Roman", serif';
  ctx.fillText('DÖVLƏT BAYRAĞI', 1024, 175, 2000);
  ctx.fillText('MEYDANI', 1024, 470, 2000);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new MeshStandardMaterial({ map: texture, alphaTest: 0.5, roughness: 0.4, metalness: 0.2, color: 0xe8e8e4 });
  const mesh = new Mesh(new PlaneGeometry(width, (width * 640) / 2048), material);
  mesh.name = 'flag-square-name';
  return mesh;
}

/**
 * A ring moved outward by d meters (inward if negative), mitered at the
 * corners. The ring is counterclockwise in x/z, so edge normals (dz, -dx) point out.
 */
function offsetRing(ring: V2[], d: number): V2[] {
  const n = ring.length;
  return ring.map(([x, z], i) => {
    const [ax, az] = ring[(i + n - 1) % n];
    const [bx, bz] = ring[(i + 1) % n];
    const l0 = Math.hypot(x - ax, z - az) || 1;
    const l1 = Math.hypot(bx - x, bz - z) || 1;
    const n0: V2 = [(z - az) / l0, -(x - ax) / l0];
    const n1: V2 = [(bz - z) / l1, -(bx - x) / l1];
    let mx = n0[0] + n1[0];
    let mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    const k = d / Math.max(mx * n1[0] + mz * n1[1], 0.4);
    return [x + mx * k, z + mz * k];
  });
}

/**
 * The square's lamps: a dark post that opens into a heart-shaped loop, with an
 * arm on each side carrying a flat lamp head, as on the State Flag Square.
 * Lined up a few meters in from the upper square's edge.
 */
function squareLamps(platform: V2[], y: number): Group {
  const metal: BufferGeometry[] = [];
  const tube = (pts: [number, number][], r: number) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = new Vector3(pts[i][0], pts[i][1], 0);
      const b = new Vector3(pts[i + 1][0], pts[i + 1][1], 0);
      const len = a.distanceTo(b);
      const g = new CylinderGeometry(r, r, len + r, 6, 1, true);
      g.translate(0, len / 2, 0);
      g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
      g.translate(a.x, a.y, a.z);
      metal.push(g);
    }
  };
  tube([[0, 0], [0, 6.4]], 0.1);
  metal.push(new CylinderGeometry(0.2, 0.24, 0.8, 8).translate(0, 0.4, 0));
  for (const s of [-1, 1]) {
    // One lobe of the heart: out from the post's top and back in to meet above it.
    const lobe: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const a = -Math.PI / 2 + t * Math.PI * 1.25;
      lobe.push([s * (0.32 + 0.32 * Math.cos(a)) * (1 - 0.35 * (1 - t)), 7.1 + 0.62 * Math.sin(a) + 0.08 * t]);
    }
    lobe[0] = [0, 6.4];
    tube(lobe, 0.045);
    // The arm reaching out from the top of the lobe, rising slightly.
    tube([[s * 0.3, 7.7], [s * 0.9, 7.85], [s * 1.55, 7.95]], 0.045);
  }
  const heads: BufferGeometry[] = [-1, 1].map((s) => new BoxGeometry(0.85, 0.12, 0.3).translate(s * 1.7, 7.95, 0));
  const strip = (list: BufferGeometry[]) => {
    const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)).map((x) => (x.deleteAttribute('uv'), x)));
    if (!g) throw new Error('Could not build the square lamps');
    return g;
  };

  const spots: { x: number; z: number; angle: number }[] = [];
  const edge = offsetRing(platform, -LAMP_INSET);
  let carry = LAMP_SPACING / 2;
  for (let i = 0; i < edge.length; i++) {
    const [ax, az] = edge[i];
    const [bx, bz] = edge[(i + 1) % edge.length];
    const len = Math.hypot(bx - ax, bz - az);
    while (carry < len) {
      const t = carry / len;
      spots.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, angle: -Math.atan2(bz - az, bx - ax) });
      carry += LAMP_SPACING;
    }
    carry -= len;
  }

  const posts = new InstancedMesh(strip(metal), new MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.6, roughness: 0.45 }), spots.length);
  const glow = new MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.4, roughness: 0.4 });
  patchMaterial(glow, 'square-lamp-heads', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        // The heads glow after dark.
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.86, 0.66 ) * 6.0 * cityLights;',
      );
  });
  const lights = new InstancedMesh(strip(heads), glow, spots.length);
  const m = new Matrix4();
  spots.forEach((p, i) => {
    m.makeRotationY(p.angle).setPosition(p.x, y, p.z);
    posts.setMatrixAt(i, m);
    lights.setMatrixAt(i, m);
  });
  posts.castShadow = true;
  posts.receiveShadow = true;
  const group = new Group();
  group.name = 'flag-square-lamps';
  group.add(posts, lights);
  return group;
}

function poleProfile(y0: number): ProfilePoint[] {
  const len = 195;
  const radius = (y: number) => POLE_BASE_RADIUS + (POLE_TOP_RADIUS - POLE_BASE_RADIUS) * (y / len);
  const p: ProfilePoint[] = [
    { r: POLE_BASE_RADIUS + 0.9, y: y0 },
    { r: POLE_BASE_RADIUS + 0.9, y: y0 + 1.2 },
    { r: POLE_BASE_RADIUS + 0.35, y: y0 + 1.6 },
  ];
  for (let k = 1; k < POLE_SECTIONS; k++) {
    const y = (k / POLE_SECTIONS) * len;
    const r = radius(y);
    p.push({ r, y: y0 + y - 0.35 }, { r: r + 0.12, y: y0 + y - 0.3 }, { r: r + 0.12, y: y0 + y + 0.3 }, { r, y: y0 + y + 0.35 });
  }
  p.push({ r: POLE_TOP_RADIUS, y: y0 + len }, { r: 0, y: y0 + len });
  return p;
}

/** A grid in the flag's plane: x from the hoist (0) to the fly, y up from the middle. */
function flagGeometry(): BufferGeometry {
  const nu = 120;
  const nv = 40;
  const pos: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) pos.push((i / nu) * FLAG_LENGTH, (j / nv - 0.5) * FLAG_HEIGHT, 0);
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      index.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(index);
  return g;
}

const glslColor = (hex: number) => {
  const c = new Color(hex);
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
};

/**
 * The flag of Azerbaijan, drawn in the shader: blue, red and green bands with
 * the white crescent and eight-pointed star, on cloth that waves in traveling
 * folds growing toward the fly end.
 */
function flagMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.62, metalness: 0, side: DoubleSide });
  patchMaterial(material, 'state-flag', (shader) => {
    shader.uniforms.flagTime = flagUniforms.flagTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    const wave = /* glsl */ `
uniform float flagTime;
varying vec2 vFlagUv;
varying float vFlagFold;
// Height of the cloth out of its plane, and its slope along x and y. Big billows travel
// down the flag and grow toward the fly end, with finer ripples riding on them, and the
// folds run a little diagonally, the way a huge flag's cloth twists in the wind.
vec3 flagWave( vec2 p ) {
	float s = p.x / ${FLAG_LENGTH.toFixed(1)};
	float amp = 0.5 + 4.0 * pow( s, 1.15 );
	float dAmp = 4.0 * 1.15 * pow( max( s, 1e-3 ), 0.15 ) / ${FLAG_LENGTH.toFixed(1)};
	// Folds about 30, 17 and 57 m long traveling at about the wind's speed, and fine ripples.
	float t = flagTime;
	float a1 = p.x * 0.21 - t * 2.3 + p.y * 0.06;
	float a2 = p.x * 0.37 - t * 4.0 + p.y * 0.11 + 1.7;
	float a3 = p.x * 0.11 - t * 1.2 - p.y * 0.05 + 0.4;
	float a4 = p.x * 0.8 - t * 8.0 + p.y * 0.25 + 0.9;
	float w = 0.52 * sin( a1 ) + 0.24 * sin( a2 ) + 0.18 * sin( a3 ) + 0.06 * sin( a4 );
	float dwx = 0.52 * 0.21 * cos( a1 ) + 0.24 * 0.37 * cos( a2 ) + 0.18 * 0.11 * cos( a3 ) + 0.06 * 0.8 * cos( a4 );
	float dwy = 0.52 * 0.06 * cos( a1 ) + 0.24 * 0.11 * cos( a2 ) - 0.18 * 0.05 * cos( a3 ) + 0.06 * 0.25 * cos( a4 );
	vFlagFold = w;
	return vec3( amp * w, dAmp * w + amp * dwx, amp * dwy );
}`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${wave}`)
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `vec3 fw = flagWave( position.xy );
	vec3 objectNormal = normalize( vec3( - fw.y, - fw.z, 1.0 ) );
	vFlagUv = vec2( position.x / ${FLAG_LENGTH.toFixed(1)}, position.y / ${FLAG_HEIGHT.toFixed(1)} + 0.5 );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,
      )
      .replace(
        '#include <begin_vertex>',
        // The billows take up length, and the fly end sags under its own weight.
        /* glsl */ `vec3 transformed = vec3( position.x * 0.94, position.y - 5.0 * vFlagUv.x * vFlagUv.x, fw.x );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vFlagUv;
varying float vFlagFold;
vec3 flagColor( vec2 uv ) {
	// The official colors, as dyed cloth: a little less light than the printed swatches, so
	// in full sun they stay deep and vivid instead of washing out to pastels.
	vec3 c = ( uv.y > 2.0 / 3.0 ? ${glslColor(0x00b5e2)} : uv.y > 1.0 / 3.0 ? ${glslColor(0xef3340)} : ${glslColor(0x509e2f)} ) * 0.6;
	// In units of the flag's height, from its middle.
	vec2 p = vec2( ( uv.x - 0.5 ) * 2.0, uv.y - 0.5 );
	float aa = max( fwidth( p.x ), fwidth( p.y ) ) * 0.75 + 1e-5;
	float outer = smoothstep( 0.12 + aa, 0.12 - aa, length( p - vec2( -0.02, 0.0 ) ) );
	float inner = smoothstep( 0.1 - aa, 0.1 + aa, length( p - vec2( 0.01, 0.0 ) ) );
	vec2 q = p - vec2( 0.075, 0.0 );
	float sector = PI / 4.0;
	float a = abs( mod( atan( q.y, q.x ) + sector * 0.5, sector ) - sector * 0.5 );
	vec2 f = length( q ) * vec2( cos( a ), sin( a ) );
	vec2 p0 = vec2( 0.05, 0.0 );
	vec2 e = 0.022 * vec2( cos( sector * 0.5 ), sin( sector * 0.5 ) ) - p0;
	float side = ( e.x * ( f.y - p0.y ) - e.y * ( f.x - p0.x ) ) / length( e );
	float starMask = smoothstep( -aa, aa, side );
	// Bands meet with a soft seam.
	return mix( c, vec3( 0.7 ), max( outer * inner, starMask ) );
}`,
      )
      .replace(
        '#include <color_fragment>',
        // Hollows of the folds, seen from either side, are darker: the cloth shades itself there.
        '#include <color_fragment>\n\tdiffuseColor.rgb = flagColor( vFlagUv );\n\tfloat fold = gl_FrontFacing ? vFlagFold : - vFlagFold;\n\tdiffuseColor.rgb *= 0.62 + 0.38 * smoothstep( -0.85, 0.55, fold ) * ( 0.6 + 0.4 * vFlagUv.x ) + 0.15 * ( 1.0 - vFlagUv.x );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.45 * cityLights;',
      );
  });
  return material;
}
