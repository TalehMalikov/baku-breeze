import {
  AdditiveBlending,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
} from 'three';
import { addLampLight } from '../../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { DrapeBuilder } from '../drape';
import type { Terrain } from '../terrain';
import { QUALITY } from '../../render/quality';
import { addMesh, nightGlow, siteUniforms, withWorld } from './crescentKit';
import type { XZ } from './crescentLayout';
import { MeshBuilder, offsetRing, ringArea } from './meshBuilder';
import { nearOnly } from './nearOnly';

/**
 * The Crescent's fountain pool, as the photographs show it (the owner's from
 * the mall, 2025; "Opening of Crescent Mall 01", 2024): a long, shallow,
 * bright turquoise basin whose pale floor shows through, edged with a band of
 * blue mosaic, behind a low granite coping and a stainless railing. In the
 * water lie the show's nozzles: three rings, each round a tall middle jet,
 * strung on a line of small jets down the pool's spine, and a long row of jets
 * curving along the far side under the hotel's drive. By day the rings pulse
 * and the row dances in waves; after dark the jets and the water round them
 * are lit violet, blue and magenta, and small glass globes along the far edge
 * glow.
 */

const RIM = 0.42; // the coping's width...
const RIM_TOP = 0.2; // ...and its top above the paving
const WATER = 0.04; // the water's surface above the paving
const BAND = 1.7; // the mosaic band round the edge, meters
const RAIL = 1.05; // the railing's height above the coping

/** Where a vertical line x = const crosses a ring: the smallest and largest z (or null). */
function spanAt(ring: XZ[], x: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
    const z = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  return lo < hi ? [lo, hi] : null;
}

interface Jet {
  x: number;
  z: number;
  /** Full height in meters. */
  h: number;
  /** 0..1 along its group, for the waves. */
  phase: number;
  /** 0 ring nozzles, 1 ring middles, 2 the spine, 3 the far row. */
  group: number;
}

export function createCrescentPool(outline: XZ[], terrain: Terrain): Group {
  const group = new Group();
  group.name = 'crescent-pool';
  const ring = ringArea(outline) < 0 ? outline.slice().reverse() : outline;
  const hAt = (p: XZ) => terrain.heightAt(p[0], p[1]);
  const fine: XZ[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (QUALITY.low ? 3.2 : 1.6)));
    for (let k = 0; k < n; k++) fine.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const outer = offsetRing(fine, RIM);
  const bandIn = offsetRing(fine, -BAND);

  // Coping: outer face from below the paving, the top, the inner face down to the water.
  const stone = new MeshBuilder();
  stone.floodlit = false;
  for (let i = 0; i < fine.length; i++) {
    const j = (i + 1) % fine.length;
    const [a, b, oa, ob] = [fine[i], fine[j], outer[i], outer[j]];
    const [ha, hb, hoa, hob] = [hAt(a), hAt(b), hAt(oa), hAt(ob)];
    stone.wall(oa[0], oa[1], ob[0], ob[1], hoa - 0.4, hoa + RIM_TOP, hob - 0.4, hob + RIM_TOP);
    stone.wall(b[0], b[1], a[0], a[1], hb + WATER - 0.3, hb + RIM_TOP, ha + WATER - 0.3, ha + RIM_TOP);
    stone.face([[oa[0], hoa + RIM_TOP, oa[1]], [ob[0], hob + RIM_TOP, ob[1]], [b[0], hb + RIM_TOP, b[1]], [a[0], ha + RIM_TOP, a[1]]], [0, 1, 0], [[oa[0], oa[1]], [ob[0], ob[1]], [b[0], b[1]], [a[0], a[1]]]);
  }
  const stoneMat = new MeshStandardMaterial({ color: 0xc4c0b8, roughness: 0.55 });
  addLampLight(stoneMat);
  addMesh(group, stone.build(), stoneMat, 'crescent-pool-rim', !QUALITY.low);

  // The show's layout: three rings along the spine, the spine's line of small jets, the far row.
  const xs = ring.map((p) => p[0]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const jets: Jet[] = [];
  const rings: [number, number, number][] = [];
  for (const f of [0.2, 0.46, 0.7]) {
    const x = x0 + (x1 - x0) * f;
    const sp = spanAt(ring, x);
    if (!sp) continue;
    const r = Math.min(5.2, (sp[1] - sp[0]) / 2 - 3.2);
    if (r < 2.5) continue;
    const c: XZ = [x, (sp[0] + sp[1]) / 2];
    rings.push([c[0], c[1], r]);
    const n = Math.round((Math.PI * 2 * r) / 1.3);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      jets.push({ x: c[0] + Math.cos(a) * r, z: c[1] + Math.sin(a) * r, h: 3.2, phase: k / n, group: 0 });
    }
    jets.push({ x: c[0], z: c[1], h: 11, phase: f, group: 1 });
  }
  // The spine: from the first ring to the last, small jets every 1.6 m outside the rings.
  const spine: XZ[] = [];
  if (rings.length > 1) {
    const [ra, rb] = [rings[0], rings[rings.length - 1]];
    for (let x = ra[0]; x <= rb[0]; x += QUALITY.low ? 3.2 : 1.6) {
      const sp = spanAt(ring, x);
      if (!sp) continue;
      const z = (sp[0] + sp[1]) / 2;
      spine.push([x, z]);
      if (rings.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + 0.8)) continue;
      jets.push({ x, z, h: 1.8, phase: (x - ra[0]) / Math.max(rb[0] - ra[0], 1), group: 2 });
    }
  }
  // The far row: 2.6 m in from the far (south) edge, every 2 m, where the pool is wide enough.
  const row: XZ[] = [];
  for (let x = x0 + 6; x <= x1 - 4; x += QUALITY.low ? 4 : 2) {
    const sp = spanAt(ring, x);
    if (!sp || sp[1] - sp[0] < 9) continue;
    const z = sp[1] - 2.6;
    row.push([x, z]);
    jets.push({ x, z, h: 7.5, phase: (x - x0) / (x1 - x0), group: 3 });
  }

  // Water: turquoise over a pale floor, a blue mosaic band round the edge, ripples; lit from below at night.
  const water = new DrapeBuilder(terrain, WATER, false);
  for (let i = 0; i < fine.length; i++) {
    const j = (i + 1) % fine.length;
    const [a, b, c, d] = [fine[i], fine[j], bandIn[j], bandIn[i]];
    water.roadTriangle(a[0], a[1], b[0], b[1], c[0], c[1], [0, 0, 0, 0, 0, 1]);
    water.roadTriangle(a[0], a[1], c[0], c[1], d[0], d[1], [0, 0, 0, 1, 0, 1]);
  }
  const contour = bandIn.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) water.roadTriangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y, [0, 1, 0, 1, 0, 1]);
  const waterGeo = water.build();
  const up = waterGeo.getAttribute('normal');
  for (let i = 0; i < up.count; i++) up.setXYZ(i, 0, 1, 0);
  const waterMat = new MeshStandardMaterial({ color: 0x2fb5b8, roughness: 0.05, metalness: 0, envMapIntensity: 0.55, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const ringU = rings.map(([x, z, r]) => `vec3( ${x.toFixed(2)}, ${z.toFixed(2)}, ${r.toFixed(2)} )`);
  while (ringU.length < 3) ringU.push('vec3( 0.0, 0.0, -100.0 )');
  const rowPts = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => row[Math.min(Math.round(f * (row.length - 1)), row.length - 1)] ?? [0, 0]);
  const spineA = spine[0] ?? [0, 0];
  const spineB = spine[spine.length - 1] ?? [0, 0];
  const segDist = /* glsl */ `
float poolSeg( vec2 p, vec2 a, vec2 b ) {
	vec2 ab = b - a;
	float t = clamp( dot( p - a, ab ) / max( dot( ab, ab ), 1e-4 ), 0.0, 1.0 );
	return length( p - a - ab * t );
}
float poolRingDist( vec2 p, vec3 r ) { return abs( length( p - r.xy ) - r.z ); }
float poolNozzles( vec2 p ) {
	float d = 1e3;
	${ringU.map((r) => `d = min( d, poolRingDist( p, ${r} ) );`).join('\n\t')}
	d = min( d, poolSeg( p, vec2( ${spineA[0].toFixed(2)}, ${spineA[1].toFixed(2)} ), vec2( ${spineB[0].toFixed(2)}, ${spineB[1].toFixed(2)} ) ) );
	return d;
}
float poolRow( vec2 p ) {
	float d = 1e3;
	${rowPts.slice(0, -1).map((a, i) => `d = min( d, poolSeg( p, vec2( ${a[0].toFixed(2)}, ${a[1].toFixed(2)} ), vec2( ${rowPts[i + 1][0].toFixed(2)}, ${rowPts[i + 1][1].toFixed(2)} ) ) );`).join('\n\t')}
	return d;
}`;
  withWorld(
    waterMat,
    'pool-water-2',
    /* glsl */ `{
	vec2 wp = vSiteWorld.xz;
	float fw = max( fwidth( wp.x ), fwidth( wp.y ) );
	float near = 1.0 - smoothstep( 0.5, 3.0, fw );
	float tileNear = 1.0 - smoothstep( 0.04, 0.12, fw );
	float mosNear = 1.0 - smoothstep( 0.008, 0.03, fw );
	// The floor: pale tiles seen through clear shallow water, brighter in the middle.
	vec2 tile = abs( fract( wp / 0.5 ) - 0.5 );
	float grout = 1.0 - smoothstep( 0.45, 0.48, max( tile.x, tile.y ) );
	float caustic = sin( wp.x * 2.3 + siteTime * 1.3 + sin( wp.y * 1.7 - siteTime ) ) * sin( wp.y * 2.1 - siteTime * 1.1 + sin( wp.x * 1.3 ) );
	vec3 col = vec3( 0.16, 0.6, 0.62 ) * ( 1.0 - 0.07 * ( 1.0 - grout ) * tileNear ) * ( 1.0 + 0.14 * caustic * near );
	// The blue mosaic band round the edge, with a pale lip where the floor rises to it.
	float band = 1.0 - smoothstep( 0.55, 0.75, vPoolEdge );
	vec2 m = abs( fract( wp / 0.08 ) - 0.5 );
	float mos = sHash( floor( wp / 0.08 ) );
	vec3 mosaic = mix( vec3( 0.03, 0.17, 0.42 ), vec3( 0.07, 0.3, 0.55 ), mos ) * mix( 1.0, 0.85 + 0.3 * step( 0.4, max( m.x, m.y ) ), mosNear );
	col = mix( col, mosaic, band );
	col = mix( col, vec3( 0.5, 0.62, 0.62 ), ( 1.0 - smoothstep( 0.0, 0.12, vPoolEdge ) ) * 0.6 );
	// The nozzles' dark lines on the floor.
	col *= 1.0 - 0.4 * ( 1.0 - smoothstep( 0.1, 0.3, poolNozzles( wp ) ) ) * near;
	col *= 1.0 - 0.35 * ( 1.0 - smoothstep( 0.1, 0.3, poolRow( wp ) ) ) * near;
	diffuseColor.rgb = col;
}`,
    {
      vertex: 'attribute vec4 surface;\nvarying float vPoolEdge;',
      uniforms: `varying float vPoolEdge;\n${segDist}`,
      roughness: 'roughnessFactor = 0.035;',
      // Wind ripples, and rings spreading from the jets.
      normal: /* glsl */ `{
	vec2 wp = vSiteWorld.xz;
	float near = 1.0 - smoothstep( 0.3, 2.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	vec2 g = vec2( cos( wp.x * 3.1 + wp.y * 1.3 + siteTime * 2.1 ), cos( wp.y * 2.7 - wp.x * 0.9 + siteTime * 1.7 ) ) * 0.03;
	g += vec2( cos( wp.x * 7.3 - wp.y * 4.1 - siteTime * 3.3 ), cos( wp.y * 6.1 + wp.x * 3.7 + siteTime * 2.9 ) ) * 0.018;
	float dn = min( poolNozzles( wp ), poolRow( wp ) );
	g += vec2( 0.06 ) * sin( dn * 9.0 - siteTime * 6.0 ) * exp( - dn * 0.8 );
	normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * near );
}`,
      emissive: /* glsl */ `{
	vec2 wp = vSiteWorld.xz;
	float glow = exp( - poolNozzles( wp ) * 0.9 ) * 0.7 + exp( - poolRow( wp ) * 0.6 );
	float cyc = siteTime * 0.11;
	vec3 tint = mix( vec3( 0.45, 0.12, 1.0 ), vec3( 0.1, 0.35, 1.0 ), 0.5 + 0.5 * sin( cyc * 6.2832 + wp.x * 0.05 ) );
	tint = mix( tint, vec3( 0.9, 0.15, 0.75 ), smoothstep( 0.6, 1.0, sin( cyc * 3.1 - wp.x * 0.03 ) ) * 0.7 );
	totalEmissiveRadiance += tint * ( 0.05 * glow + 0.008 ) * cityLights;
}`,
    },
  );
  patchMaterial(waterMat, 'crescent-pool-edge', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPoolEdge = surface.z;');
  });
  const waterMesh = new Mesh(waterGeo, waterMat);
  waterMesh.name = 'crescent-pool-water';
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // The railing: stainless posts every 1.6 m on the coping, a top rail and two rails between.
  const rail = new MeshBuilder();
  rail.floodlit = false;
  const railLine = offsetRing(fine, RIM * 0.6);
  for (let i = 0; i < railLine.length; i++) {
    const [a, b] = [railLine[i], railLine[(i + 1) % railLine.length]];
    const [ha, hb] = [hAt(fine[i]) + RIM_TOP, hAt(fine[(i + 1) % fine.length]) + RIM_TOP];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    rail.box(a[0], a[1], ha, ha + RAIL, 0.05, 0.05, ang);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mid: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const hm = (ha + hb) / 2;
    rail.box(mid[0], mid[1], hm + RAIL - 0.055, hm + RAIL + 0.01, len + 0.05, 0.065, ang);
    for (const y of [0.4, 0.72]) rail.box(mid[0], mid[1], hm + y - 0.016, hm + y + 0.016, len + 0.05, 0.032, ang);
  }
  const railMat = new MeshStandardMaterial({ color: 0xa9aeb2, roughness: 0.3, metalness: 0.8 });
  addLampLight(railMat);
  const railMesh = addMesh(group, rail.build(), railMat, 'crescent-pool-railing', !QUALITY.low, false);
  group.remove(railMesh);
  if (!QUALITY.low) group.add(nearOnly(railMesh, 380, 150));

  // Glass globes on the far coping every 9 m, glowing softly at night.
  const globes = new MeshBuilder();
  globes.floodlit = false;
  {
    let acc = 0;
    for (let i = 0; i < fine.length; i++) {
      const [a, b] = [fine[i], fine[(i + 1) % fine.length]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const out: XZ = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
      acc += l;
      if (acc < 9 || out[1] < 0.3) continue; // only along the far (south) side
      acc = 0;
      const p: XZ = [a[0] + out[0] * RIM * 0.3, a[1] + out[1] * RIM * 0.3];
      const y = hAt(a) + RIM_TOP;
      globes.lathe(p[0], p[1], [{ r: 0.001, y }, { r: 0.2, y: y + 0.04 }, { r: 0.24, y: y + 0.2 }, { r: 0.17, y: y + 0.36 }, { r: 0.001, y: y + 0.41 }], 10);
    }
  }
  const globeMat = nightGlow(new MeshStandardMaterial({ color: 0xe9eef0, roughness: 0.15, transparent: true, opacity: 0.85 }), 'pool-globe', [0.75, 0.85, 1.0], 1.6);
  const globeMesh = addMesh(group, globes.build(), globeMat, 'crescent-pool-globes', false, false);
  if (QUALITY.low) group.remove(globeMesh);

  // Jets: tapered translucent columns; the vertex shader sets each one's height through the show.
  const jetGeo = QUALITY.low ? new CylinderGeometry(0.05, 0.15, 1, 4, 2, true) : new CylinderGeometry(0.04, 0.13, 1, 8, 6, true);
  jetGeo.translate(0, 0.5, 0);
  const jetMesh = new InstancedMesh(jetGeo, jetMaterial(), jets.length);
  const phase = new Float32Array(jets.length * 2);
  const mm = new Matrix4();
  jets.forEach((j, k) => {
    const thick = j.group === 1 ? 2.2 : j.group === 3 ? 1.3 : j.group === 2 ? 0.7 : 0.8;
    jetMesh.setMatrixAt(k, mm.makeScale(thick, j.h, thick).setPosition(j.x, terrain.heightAt(j.x, j.z) + WATER, j.z));
    phase[k * 2] = j.phase;
    phase[k * 2 + 1] = j.group;
  });
  jetGeo.setAttribute('jet', new InstancedBufferAttribute(phase, 2));
  jetMesh.computeBoundingSphere();
  jetMesh.name = 'crescent-pool-jets';
  jetMesh.renderOrder = 4;
  group.add(jetMesh);
  return group;
}

function jetMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: siteUniforms.siteTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute vec2 jet;
uniform float time;
varying vec2 vUv;
varying float vGroup;
varying float vX;
varying float vK;
void main() {
	vUv = uv;
	vGroup = jet.y;
	// The show: the rings pulse in a wave running round them, the tall middles breathe, the spine
	// ripples along the pool, the far row dances in waves; every 40 seconds the patterns trade speed,
	// and now and then the row rises all together.
	float slow = 0.5 + 0.5 * sin( time * 0.157 );
	float k;
	if ( jet.y < 0.5 ) k = 0.5 + 0.5 * sin( time * ( 1.1 + slow ) - jet.x * 6.2832 * 2.0 );
	else if ( jet.y < 1.5 ) k = 0.6 + 0.4 * sin( time * 0.45 + jet.x * 4.0 );
	else if ( jet.y < 2.5 ) k = 0.5 + 0.5 * sin( time * 2.2 - jet.x * 18.0 );
	else {
		float wave = 0.5 + 0.5 * sin( time * ( 1.6 - 0.8 * slow ) - jet.x * 22.0 );
		float all = smoothstep( 0.75, 0.95, sin( time * 0.21 ) );
		k = mix( wave, 0.95, all );
	}
	k = 0.15 + 0.85 * k * k;
	vK = k;
	vec3 p = position;
	// Thicker as they climb and fall back, spreading a little at the top.
	p.xz *= 1.0 + 1.8 * uv.y * uv.y;
	p.y *= k;
	vec4 w = modelMatrix * instanceMatrix * vec4( p, 1.0 );
	vX = w.x;
	gl_Position = projectionMatrix * viewMatrix * w;
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying vec2 vUv;
varying float vGroup;
varying float vX;
varying float vK;
void main() {
	float streak = 0.55 + 0.45 * sin( vUv.x * 40.0 + sin( vUv.x * 11.0 ) * 3.0 ) * sin( vUv.y * 10.0 - time * 8.0 + vUv.x * 17.0 );
	float alpha = streak * ( 0.28 + 0.45 * vUv.y ) * smoothstep( 1.0, 0.78, vUv.y );
	float night = clamp( cityLights / 0.6, 0.0, 1.0 );
	// After dark the jets are lit from below: violet, blue and magenta, drifting through the show.
	float cyc = time * 0.11;
	vec3 lit = mix( vec3( 0.55, 0.2, 1.0 ), vec3( 0.15, 0.45, 1.0 ), 0.5 + 0.5 * sin( cyc * 6.2832 + vX * 0.05 + vGroup ) );
	lit = mix( lit, vec3( 1.0, 0.25, 0.85 ), smoothstep( 0.6, 1.0, sin( cyc * 3.1 - vX * 0.03 ) ) * 0.7 );
	lit *= vGroup > 2.5 ? 1.25 : 1.0;
	vec3 color = mix( vec3( 0.86, 0.91, 0.95 ), lit * ( 0.12 + 0.22 * ( 1.0 - vUv.y ) ), night );
	gl_FragColor = vec4( color * mix( 1.0, alpha * 2.0, night ), mix( alpha, 1.0, night ) );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  });
}
