import { DoubleSide, Group, Mesh, MeshStandardMaterial } from 'three';
import type { CrescentData } from '../../data/crescentData';
import { addLampLight } from '../../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { DrapeBuilder } from '../drape';
import { GROUND_KIND } from '../groundDetail';
import { landmarkFountains } from '../streetFurniture';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { indexForPhones, PHASH } from './crescentKit';
import { plazaLayout, resampleLine, smoothLine, type XZ } from './crescentLayout';
import { createCrescentPlaza } from './crescentPlaza';
import { createCrescentPool } from './crescentPool';
import { MeshBuilder, normalize, toV2, type V2, type V3 } from './meshBuilder';

export { siteUniforms } from './crescentKit';

/**
 * The plaza of the Crescent Development, between the Crescent Mall and the
 * Crescent Hotel (see crescentLayout.ts and crescentPlaza.ts for its paving,
 * planters and furniture), the turquoise fountain pool with its rings and rows
 * of jets (they dance, and glow violet and blue after dark), and the bridge
 * that carries the hotel's drive from the street up to its podium on round
 * piers, with railings and a row of lamps along its outer edge.
 * Shapes follow the OSM outlines in crescent.json.
 */

const RAMP = 110; // meters over which the bridge climbs from the street to the podium's terrace
const DECK_DEPTH = 1.5; // the deck's edge beams, top of the parapet curb to the soffit
const WALK = 1.8; // the walkways either side of the roadway
const PIER_SPACING = 27;
const LAMP_SPACING = 22;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * `podium` is the hotel podium's outline and `deckY` the height of its first
 * terrace, where the bridge arrives.
 */
export function createCrescentSite(site: CrescentData, podium: V2[], deckY: number, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crescent-site';
  void podium;
  const pool = toV2(site.pool);
  const bridgeLine = smoothLine(toV2(site.bridge.line), 3);
  const half = site.bridge.width / 2;
  const samples = resampleLine(bridgeLine, 2);

  const layout = plazaLayout(site, samples, half);
  const plaza = createCrescentPlaza(layout, pool, terrain);
  group.add(plaza.group);
  group.add(createCrescentPool(pool, terrain));
  landmarkFountains.push(pool);
  group.add(createBridge(samples, half, deckY, terrain));
  indexForPhones(group);
  return { group, footprints: plaza.footprints };
}

/**
 * The hotel's drive on its bridge, as "Opening of Crescent Mall 01" shows it:
 * an asphalt deck with walkways between slate-gray edge beams and steel bar
 * railings, climbing from the street to the podium's first terrace on single
 * round columns that flare into hammerhead caps; lamps along its outer edge.
 */
function createBridge(samples: { p: XZ; t: XZ; s: number }[], half: number, deckY: number, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'crescent-bridge';
  const total = samples[samples.length - 1].s;
  const start = terrain.heightAt(samples[0].p[0], samples[0].p[1]) + 0.05;
  const yAt = (s: number) => start + (deckY - start) * smoothstep(0, RAMP, s);
  // Which side is outside the curve: the lamps stand there.
  let turn = 0;
  for (let i = 1; i < samples.length; i++) turn += samples[i - 1].t[0] * samples[i].t[1] - samples[i - 1].t[1] * samples[i].t[0];
  const outSide = turn > 0 ? -1 : 1; // +1: to the right of the direction of travel (x/z: (-tz, tx))

  const deck = new MeshBuilder();
  deck.floodlit = false;
  const white = new MeshBuilder();
  white.floodlit = false;
  const glass = new MeshBuilder();
  glass.floodlit = false;
  const across = (o: { p: XZ; t: XZ }, d: number, y: number): V3 => [o.p[0] - o.t[1] * d, y, o.p[1] + o.t[0] * d];
  const CURB = 0.18;
  const PARAPET = 0.35;
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const ya = yAt(a.s);
    const yb = yAt(b.s);
    // Roadway and walkways (uv: meters along, meters across from the middle).
    const strips: [number, number, number][] = [
      [-half + 0.4, -half + 0.4 + WALK, CURB],
      [-half + 0.4 + WALK, half - 0.4 - WALK, 0],
      [half - 0.4 - WALK, half - 0.4, CURB],
    ];
    for (const [d0, d1, lift] of strips) {
      deck.tag = [lift > 0 ? 1 : 0, 0, 0, 0];
      deck.face([across(a, d0, ya + lift), across(b, d0, yb + lift), across(b, d1, yb + lift), across(a, d1, ya + lift)], [0, 1, 0], [[a.s, d0], [b.s, d0], [b.s, d1], [a.s, d1]]);
    }
    // Curb faces.
    for (const d of [-half + 0.4 + WALK, half - 0.4 - WALK]) {
      const side = d < 0 ? 1 : -1;
      const n = normalize([-a.t[1] * side, 0, a.t[0] * side]);
      deck.tag = [1, 0, 0, 0];
      deck.face([across(a, d, ya), across(b, d, yb), across(b, d, yb + CURB), across(a, d, ya + CURB)], n, [[a.s, 0], [b.s, 0], [b.s, CURB], [a.s, CURB]]);
    }
    // White edge beams: parapet curb, outer faces, the soffit between them.
    for (const side of [-1, 1]) {
      const dOut = side * half;
      const dIn = side * (half - 0.4);
      const out = normalize([-a.t[1] * side, 0, a.t[0] * side]);
      white.face([across(a, dIn, ya + PARAPET), across(b, dIn, yb + PARAPET), across(b, dOut, yb + PARAPET), across(a, dOut, ya + PARAPET)], [0, 1, 0], [[a.s, 0], [b.s, 0], [b.s, 0.4], [a.s, 0.4]]);
      white.face([across(a, dOut, ya - DECK_DEPTH), across(b, dOut, yb - DECK_DEPTH), across(b, dOut, yb + PARAPET), across(a, dOut, ya + PARAPET)], out, [[a.s, ya - DECK_DEPTH], [b.s, yb - DECK_DEPTH], [b.s, yb + PARAPET], [a.s, ya + PARAPET]]);
      white.face([across(a, dIn, ya + CURB), across(b, dIn, yb + CURB), across(b, dIn, yb + PARAPET), across(a, dIn, ya + PARAPET)], [-out[0], 0, -out[2]], [[a.s, 0], [b.s, 0], [b.s, 0.2], [a.s, 0.2]]);
      // The steel railing on the parapet (bars drawn by its shader; uv: meters along, up).
      glass.face([across(a, side * (half - 0.2), ya + PARAPET), across(b, side * (half - 0.2), yb + PARAPET), across(b, side * (half - 0.2), yb + PARAPET + 1.1), across(a, side * (half - 0.2), ya + PARAPET + 1.1)], out, [[a.s, 0], [b.s, 0], [b.s, 1.1], [a.s, 1.1]]);
    }
    // Soffit, slightly narrower with chamfered edges.
    white.face([across(a, -half, ya - DECK_DEPTH), across(b, -half, yb - DECK_DEPTH), across(b, half, yb - DECK_DEPTH), across(a, half, ya - DECK_DEPTH)], [0, -1, 0], [[a.s, -half], [b.s, -half], [b.s, half], [a.s, half]]);
  }
  // The end at the street, where the deck meets the ground.
  {
    const a = samples[0];
    const back = normalize([-a.t[0], 0, -a.t[1]]);
    white.face([across(a, -half, start - DECK_DEPTH), across(a, half, start - DECK_DEPTH), across(a, half, start + PARAPET), across(a, -half, start + PARAPET)], back, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }

  // Piers where the deck is high enough to need them; lamps along the outer edge.
  const piers = new MeshBuilder();
  piers.floodlit = true;
  const poles = new MeshBuilder();
  poles.floodlit = false;
  const heads = new MeshBuilder();
  heads.floodlit = false;
  const lampAt: number[] = [];
  const sampleAt = (s: number) => samples[Math.min(Math.round((s / total) * (samples.length - 1)), samples.length - 1)];
  for (let s = RAMP * 0.55; s < total - 6; s += PIER_SPACING) {
    const o = sampleAt(s);
    const y = yAt(o.s) - DECK_DEPTH;
    const g = terrain.heightAt(o.p[0], o.p[1]) - 0.3;
    if (y - g < 2.2) continue;
    piers.ground = g;
    // One round column under the middle of the deck, flaring into a hammerhead cap.
    const c = across(o, 0, 0);
    const capY = y - 1.3;
    piers.lathe(c[0], c[2], [
      { r: 0.8, y: g },
      { r: 0.8, y: Math.max(capY - 1.6, g + 0.5) },
      { r: 0.95, y: capY - 0.7 },
      { r: 1.25, y: capY - 0.15 },
      { r: 1.35, y: capY },
    ], 20);
    const angle = Math.atan2(o.t[1], o.t[0]);
    piers.box(c[0], c[2], capY, y, 1.5, half * 2 - 2.6, angle);
    piers.box(c[0], c[2], capY - 0.45, capY, 1.2, half * 2 - 5.2, angle);
  }
  for (let s = 8; s < total - 4; s += LAMP_SPACING) {
    const o = sampleAt(s);
    const y = yAt(o.s) + PARAPET;
    const base = across(o, outSide * (half - 0.25), y);
    const angle = Math.atan2(o.t[1], o.t[0]);
    poles.box(base[0], base[2], y, y + 8, 0.16, 0.16, angle);
    // The head reaches back over the deck.
    const arm = across(o, outSide * (half - 1.3), y);
    poles.box((base[0] + arm[0]) / 2, (base[2] + arm[2]) / 2, y + 7.85, y + 8.0, 0.14, 1.2, angle);
    heads.box(arm[0], arm[2], y + 7.75, y + 7.95, 0.7, 0.28, angle);
    lampAt.push(o.s);
  }

  // Asphalt, walkway slabs and markings; lamp pools on the deck at night.
  const deckMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  patchMaterial(deckMat, 'crescent-bridge-deck', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec2 vDeckUv;\nvarying float vWalk;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeckUv = uv;\nvWalk = tag.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float cityLights;\nvarying vec2 vDeckUv;\nvarying float vWalk;\n${PHASH}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 du = vDeckUv;
	vec2 dw = max( fwidth( du ), vec2( 1e-4 ) );
	if ( vWalk > 0.5 ) {
		vec2 c = abs( fract( du / vec2( 0.8, 0.4 ) ) - 0.5 ) * vec2( 0.8, 0.4 );
		float j = 1.0 - smoothstep( 0.008, 0.008 + max( dw.x, dw.y ), min( 0.4 - c.x * 2.0, 0.2 - c.y * 2.0 ) * 0.5 );
		diffuseColor.rgb = vec3( 0.55, 0.53, 0.5 ) * ( 1.0 - 0.3 * j );
	} else {
		float grain = sHash( floor( du * 6.0 ) );
		vec3 asphalt = vec3( 0.11, 0.11, 0.115 ) * ( 0.9 + 0.2 * grain );
		// A dashed center line and solid edge lines.
		float centre = ( 1.0 - smoothstep( 0.06, 0.06 + dw.y, abs( du.y ) ) ) * step( 0.5, fract( du.x / 8.0 ) );
		float edge = 1.0 - smoothstep( 0.06, 0.06 + dw.y, abs( abs( du.y ) - ${(half - 0.4 - WALK - 0.35).toFixed(2)} ) );
		diffuseColor.rgb = mix( asphalt, vec3( 0.62, 0.62, 0.6 ), max( centre, edge ) * 0.85 );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		// Pools of light under the lamps (every ${LAMP_SPACING} m from 8 m on, over the outer lane).
		float k = floor( ( du.x - 8.0 ) / ${LAMP_SPACING.toFixed(1)} + 0.5 );
		float dl = length( vec2( du.x - 8.0 - k * ${LAMP_SPACING.toFixed(1)}, ( du.y - ${(outSide * (half - 1.3)).toFixed(2)} ) * 0.8 ) );
		float pool = exp( - dl * dl / 60.0 ) * step( 0.0, k ) * step( k, ${(lampAt.length - 1).toFixed(1)} );
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.82, 0.62 ) * pool * 1.6 * cityLights;
	}`,
      );
  });
  const whiteMat = new MeshStandardMaterial({ color: 0x646b72, roughness: 0.62 });
  const glassMat = new MeshStandardMaterial({ color: 0x8b9196, metalness: 0.6, roughness: 0.4, transparent: true, depthWrite: false, side: DoubleSide });
  // Square bars every 12 cm between a top rail and a bottom rail, posts every 1.6 m; far away the
  // bars blend into their average coverage rather than flickering.
  patchMaterial(glassMat, 'crescent-bridge-railing', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRailUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRailUv = uv;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRailUv;').replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
	{
		vec2 ru = vRailUv;
		vec2 fw = max( fwidth( ru ), vec2( 1e-4 ) );
		float d = abs( fract( ru.x / 0.12 ) - 0.5 ) * 0.12;
		float bar = clamp( ( 0.011 - d ) / fw.x + 0.5, 0.0, 1.0 );
		bar = mix( bar, 0.19, smoothstep( 0.03, 0.12, fw.x ) );
		float dp = abs( fract( ru.x / 1.6 ) - 0.5 ) * 1.6;
		float post = clamp( ( 0.03 - dp ) / fw.x + 0.5, 0.0, 1.0 );
		float rails = clamp( ( ru.y - 1.04 ) / fw.y + 0.5, 0.0, 1.0 ) + clamp( ( 0.035 - abs( ru.y - 0.08 ) ) / fw.y + 0.5, 0.0, 1.0 );
		diffuseColor.a = clamp( max( max( bar, post ), rails ), 0.0, 1.0 );
	}`,
    );
  });
  const pierMat = new MeshStandardMaterial({ color: 0x5f666d, roughness: 0.65 });
  const poleMat = new MeshStandardMaterial({ color: 0x5d6266, metalness: 0.6, roughness: 0.4 });
  const headMat = new MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.3 });
  patchMaterial(headMat, 'crescent-lamp-head', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 1.0, 0.86, 0.68 ) * 2.5 * cityLights;');
  });
  const add = (b: MeshBuilder, mat: MeshStandardMaterial, name: string, cast = true) => {
    const mesh = new Mesh(b.build(), mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add(deck, deckMat, 'crescent-bridge-deck', false);
  add(white, whiteMat, 'crescent-bridge-beams');
  add(glass, glassMat, 'crescent-bridge-glass', false);
  add(piers, pierMat, 'crescent-bridge-piers');
  add(poles, poleMat, 'crescent-bridge-lamps');
  add(heads, headMat, 'crescent-bridge-lamp-heads', false);

  // The service road under the deck is drawn by the street code; pave over it where the deck flies.
  const cover = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  cover.setSurface(GROUND_KIND.plaza);
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (yAt(a.s) - terrain.heightAt(a.p[0], a.p[1]) < 3) continue;
    const p = [across(a, -3.2, 0), across(b, -3.2, 0), across(b, 3.2, 0), across(a, 3.2, 0)];
    cover.triangle(p[0][0], p[0][2], p[1][0], p[1][2], p[2][0], p[2][2]);
    cover.triangle(p[0][0], p[0][2], p[2][0], p[2][2], p[3][0], p[3][2]);
  }
  const coverMat = surfaceMaterial({ vertexColors: false, color: '#8f8b84', roughness: 0.8 });
  addLampLight(coverMat);
  group.add(surfaceMesh(cover.build(), coverMat, LAYER.roads + 0.5, 'crescent-bridge-shade'));
  return group;
}

