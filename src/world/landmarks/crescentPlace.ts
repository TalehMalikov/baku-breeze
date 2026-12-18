import { Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { CrescentData } from '../../data/crescentData';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { mirrorSurroundings } from './crescentGlass';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2 } from './meshBuilder';
import { chaikin, glassMaterial, orientedBox, sculptedTower } from './towerKit';

/**
 * The Crescent Mall and the City Tower rising from its west end, the inland
 * half of the Crescent Development (photographs on Wikimedia Commons, 2024).
 * The mall is a long box clad in tall panels in a barcode of chocolate, bronze
 * and khaki, over a recessed ground floor of dark shop glass, with a glazed
 * bay at its east end. The tower is a rounded triangle of blue-gray glass whose
 * crown is sliced at a slant, rising toward the sea.
 */

const GROUND_FLOOR = 6; // the shop glass, set back under the cladding
const SET_BACK = 1.6;
const BAY = 16; // the glazed bay at the east end, meters along the long fronts

export function createCrescentPlace(site: CrescentData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crescent-place';
  const footprints: Footprint[] = [];

  // --- The mall ---
  let ring = toV2(site.mall.ring);
  if (ringArea(ring) < 0) ring = ring.reverse();
  const base = terrain.minHeightUnder(site.mall.ring) - 0.3;
  const top = base + site.mall.height + 0.3;
  const eastX = Math.max(...ring.map((p) => p[0]));

  const cladding = new MeshBuilder();
  cladding.floodlit = false;
  const shop = new MeshBuilder();
  shop.floodlit = false;
  const bay = new MeshBuilder();
  bay.floodlit = false;
  const roof = new MeshBuilder();
  roof.floodlit = false;
  // Long fronts: cladding above the shop floor, the east end glazed full height.
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nearEast = Math.max(a[0], b[0]) > eastX - BAY && len < 70;
    (nearEast ? bay : cladding).wall(a[0], a[1], b[0], b[1], base + GROUND_FLOOR, top, base + GROUND_FLOOR, top, s);
    s += len;
  }
  // The cladding's underside over the recessed shop floor, and the shop glass.
  const inner = offsetRing(ring, -SET_BACK);
  cladding.cap(ring, base + GROUND_FLOOR, false, [inner.slice().reverse()]);
  shop.prism(inner, base, base + GROUND_FLOOR);
  // Roof: a parapet, the flat roof behind it, and plant rooms.
  const parapet = offsetRing(ring, -0.5);
  roof.prism(parapet.slice().reverse(), top - 1.1, top);
  roof.cap(ring, top, true, [parapet.slice().reverse()]);
  roof.cap(parapet, top - 1.1, true);
  const box = orientedBox(ring);
  const angle = Math.atan2(box.axis[1], box.axis[0]);
  for (const [u, v, w, d] of [[-0.35, 0.1, 18, 9], [0.05, -0.2, 26, 7], [0.4, 0.15, 14, 10]] as const) {
    const cx = box.center[0] + box.axis[0] * u * box.half[0] - box.axis[1] * v * box.half[1];
    const cz = box.center[1] + box.axis[1] * u * box.half[0] + box.axis[0] * v * box.half[1];
    roof.box(cx, cz, top - 1.1, top + 2.6, w, d, angle);
  }

  const claddingMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.25 });
  patchMaterial(claddingMat, 'crescent-mall-cladding', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMallUv;\nvarying float vMallUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMallUv = uv;\nvMallUp = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vMallUv;
varying float vMallUp;
float mHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	float mGlass = 0.0;
	if ( abs( vMallUp ) < 0.5 ) {
		// Panels 1.25 m wide, each column cut into two or three lengths of different tones.
		vec2 p = vec2( vMallUv.x / 1.25, vMallUv.y - ${(base + GROUND_FLOOR).toFixed(2)} );
		vec2 pw = max( fwidth( p ), vec2( 1e-4 ) );
		float col = floor( p.x );
		float cut1 = 3.0 + 9.0 * mHash( vec2( col, 1.0 ) );
		float cut2 = cut1 + 3.0 + 8.0 * mHash( vec2( col, 2.0 ) );
		float seg = p.y < cut1 ? 0.0 : ( p.y < cut2 ? 1.0 : 2.0 );
		float h = mHash( vec2( col, seg + 5.0 ) );
		vec3 tone = h < 0.46 ? vec3( 0.11, 0.085, 0.07 ) : ( h < 0.74 ? vec3( 0.21, 0.16, 0.12 ) : ( h < 0.9 ? vec3( 0.47, 0.4, 0.3 ) : vec3( 0.36, 0.33, 0.28 ) ) );
		// Now and then a column is a slot window of dark glass.
		mGlass = step( 0.93, mHash( vec2( col, 9.0 ) ) ) * step( 1.2, p.y ) * step( p.y, ${(site.mall.height - GROUND_FLOOR - 2).toFixed(1)} );
		float far = smoothstep( 0.3, 1.0, pw.x );
		tone = mix( tone, vec3( 0.2, 0.16, 0.13 ), far );
		float joint = ( 1.0 - smoothstep( 0.012, 0.012 + pw.x * 1.25, 0.625 - abs( fract( p.x ) - 0.5 ) * 1.25 ) ) * ( 1.0 - far );
		diffuseColor.rgb = mix( tone * ( 1.0 - 0.45 * joint ), vec3( 0.05, 0.06, 0.065 ), mGlass );
	} else {
		diffuseColor.rgb = vec3( 0.2, 0.18, 0.16 );
	}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.08, mGlass );')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\tif ( cityLights > 0.0 ) totalEmissiveRadiance += vec3( 1.0, 0.8, 0.55 ) * mGlass * 0.04 * cityLights;',
      );
  });
  addSkyReflection(claddingMat, 0.5);
  // Shop glass and the glazed bay: dark glass, warm shops behind it after dark.
  const shopMat = glassMaterial({ tint: 0x4b5a60, floor: GROUND_FLOOR, occupancy: 1, warmth: 0.85, frame: [0.1, 0.1, 0.1], band: 0.06, mullion: 0.02 });
  const bayMat = glassMaterial({ tint: 0x7d97a6, floor: 4.25, occupancy: 0.6, warmth: 0.6, frame: [0.18, 0.19, 0.2], band: 0.08, mullion: 0.03 });
  const roofMat = new MeshStandardMaterial({ color: 0x8c8a85, roughness: 0.9 });
  const add = (b: MeshBuilder, mat: MeshStandardMaterial, name: string, column?: number) => {
    const g = b.build();
    if (column) {
      const uv = g.getAttribute('uv');
      const fac = new Float32Array(uv.count * 4);
      for (let i = 0; i < uv.count; i++) {
        fac[i * 4] = uv.getX(i) / column;
        fac[i * 4 + 1] = uv.getY(i) - base;
        fac[i * 4 + 3] = 77;
      }
      g.setAttribute('facade', new Float32BufferAttribute(fac, 4));
    }
    const mesh = new Mesh(g, mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add(cladding, claddingMat, 'crescent-mall');
  add(shop, shopMat, 'crescent-mall-shops', 2.5);
  add(bay, bayMat, 'crescent-mall-bay', 1.6);
  add(roof, roofMat, 'crescent-mall-roof');
  footprints.push(footprintFromRing(ring));

  // --- The City Tower ---
  const towerRing = toV2(site.cityTower.ring);
  const plan = chaikin(towerRing, 3);
  const tb = orientedBox(plan);
  const towerBase = terrain.minHeightUnder(site.cityTower.ring) - 0.3;
  // The crown slopes up toward the sea (south): find which way along the box's axes that is.
  const [cx, cz] = tb.center;
  const dirs: V2[] = [tb.axis, [-tb.axis[1], tb.axis[0]]];
  const halves = [tb.half[0], tb.half[1]];
  const k = Math.abs(dirs[0][1]) > Math.abs(dirs[1][1]) ? 0 : 1;
  const sea: V2 = dirs[k][1] > 0 ? dirs[k] : [-dirs[k][0], -dirs[k][1]];
  const slope = 16;
  const geometry = sculptedTower(plan, towerBase, site.cityTower.height - slope, {
    scale: (t) => 1 - 0.07 * t * t,
    top: (x, z) => slope * (0.5 + 0.5 * Math.max(-1, Math.min(1, ((x - cx) * sea[0] + (z - cz) * sea[1]) / halves[k]))),
    rows: 44,
    column: 1.5,
  });
  const towerMat = glassMaterial({ tint: 0x6688a3, floor: 3.9, occupancy: 0.28, warmth: 0.35, frame: [0.1, 0.13, 0.16], seamless: 0.45, band: 0.12, mullion: 0.03 });
  mirrorSurroundings(towerMat, 'city-tower', sea, 3.9);
  const tower = new Mesh(geometry, towerMat);
  tower.name = 'crescent-city-tower';
  tower.castShadow = true;
  tower.receiveShadow = true;
  group.add(tower);
  footprints.push(footprintFromRing(towerRing));
  return { group, footprints };
}
