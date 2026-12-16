import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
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

  // The upper square: a granite deck a step above the leveled ground.
  const platform = toV2(square.platform);
  if (ringArea(platform) < 0) platform.reverse();
  const deck = new MeshBuilder();
  deck.floodlit = false;
  deck.prism(platform, terrain.minHeightUnder(square.platform) - 1, top);
  deck.cap(platform, top);
  const granite = stoneMaterial('granite', { roughness: 0.55 });
  const deckMesh = new Mesh(deck.build(), granite);
  deckMesh.receiveShadow = true;
  deckMesh.name = 'flag-square-deck';
  group.add(deckMesh);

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

  // Gilded trim: a rim around the upper star and a ball on the pole.
  const gold = new MeshStandardMaterial({ color: 0xd4a640, metalness: 1, roughness: 0.3 });
  addFloodlight(gold, 0.3);
  const trim = new MeshBuilder();
  trim.ground = top;
  trim.prism(star(px, pz, 15.25, Math.PI / 8), top + PEDESTAL - 0.35, top + PEDESTAL + 0.05);
  trim.lathe(px, pz, sphere(1.5, top + PEDESTAL + 195 + 1.3), 16);
  const trimMesh = new Mesh(trim.build(), gold);
  trimMesh.name = 'flag-gold';
  group.add(trimMesh);

  // The pole: ten sections tapering from 5.7 m to 2.06 m, with flanged joints.
  const steel = new MeshStandardMaterial({ color: 0xc9ced3, metalness: 0.75, roughness: 0.32 });
  addFloodlight(steel, 0.5, 40);
  const pole = new MeshBuilder();
  pole.ground = top + PEDESTAL;
  pole.lathe(px, pz, poleProfile(top + PEDESTAL), 28);
  const poleMesh = new Mesh(pole.build(), steel);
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

function sphere(r: number, cy: number): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = -Math.PI / 2 + (i / 10) * Math.PI;
    out.push({ r: Math.max(r * Math.cos(t), 0), y: cy + r * Math.sin(t) });
  }
  return out;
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
  const nu = 72;
  const nv = 30;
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
  const material = new MeshStandardMaterial({ roughness: 0.82, metalness: 0, side: DoubleSide });
  patchMaterial(material, 'state-flag', (shader) => {
    shader.uniforms.flagTime = flagUniforms.flagTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    const wave = /* glsl */ `
uniform float flagTime;
varying vec2 vFlagUv;
// Height of the cloth out of its plane, and its slope along x and y.
vec3 flagWave( vec2 p ) {
	float s = p.x / ${FLAG_LENGTH.toFixed(1)};
	float amp = 0.5 + 3.4 * pow( s, 1.25 );
	float dAmp = 3.4 * 1.25 * pow( max( s, 1e-3 ), 0.25 ) / ${FLAG_LENGTH.toFixed(1)};
	float t = flagTime;
	float a1 = p.x * 0.085 - t * 1.25 + p.y * 0.018;
	float a2 = p.x * 0.19 - t * 2.1 + p.y * 0.045 + 1.7;
	float a3 = p.x * 0.05 - t * 0.6 - p.y * 0.03 + 0.4;
	float w = 0.6 * sin( a1 ) + 0.22 * sin( a2 ) + 0.18 * sin( a3 );
	float dwx = 0.6 * 0.085 * cos( a1 ) + 0.22 * 0.19 * cos( a2 ) + 0.18 * 0.05 * cos( a3 );
	float dwy = 0.6 * 0.018 * cos( a1 ) + 0.22 * 0.045 * cos( a2 ) - 0.18 * 0.03 * cos( a3 );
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
        /* glsl */ `vec3 transformed = vec3( position.x * 0.97, position.y - 1.6 * vFlagUv.x * vFlagUv.x, fw.x );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vFlagUv;
vec3 flagColor( vec2 uv ) {
	vec3 c = uv.y > 2.0 / 3.0 ? ${glslColor(0x00b5e2)} : uv.y > 1.0 / 3.0 ? ${glslColor(0xef3340)} : ${glslColor(0x509e2f)};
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
	return mix( c, vec3( 0.86 ), max( outer * inner, starMask ) );
}`,
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n\tdiffuseColor.rgb = flagColor( vFlagUv );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.45 * cityLights;',
      );
  });
  return material;
}
