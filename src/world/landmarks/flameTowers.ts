import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector4 } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2 } from './meshBuilder';
import { ellipseRing, fixWinding, norm2, resample } from './towerKit';

/**
 * The Flame Towers: three glass towers shaped like flames (182, 165 and 161 m)
 * whose facades become one LED screen after dark, showing flames, the flag of
 * Azerbaijan and water filling the towers.
 *
 * Each tower rises from its OSM footprint. The footprints are flame-shaped in
 * plan, with a flat side facing the other two and a pointed end facing out.
 * Going up, the section swells a little, then shrinks toward a point about a
 * third of the way in from that pointed end. Both sides curve in to the tip,
 * the face toward the other towers much more than the outer edge, so each
 * tower leans out like a flame, as in photos of the towers.
 */
const COLUMN = 1.5; // meters between mullions at the base
const FLOOR = 4.2; // meters per floor
const RING_SAMPLES = 160;
const ROWS = 56;
const BAY_BEARING = 135; // the facade facing the bay (south-east) starts each ring

const REFLECTION = 0.85; // how bright the sky looks in the glass, relative to the sky itself
// The towers' coated glass tints what it mirrors a deep blue, even at grazing
// angles (an uncoated mirror would turn white there and read as milky plastic).
const GLASS = 0x2a78a8;
const GRAZING = 0.42;

/** Shared by the LED shader; advanced every frame. */
export const ledUniforms = {
  ledTime: { value: 0 },
};

/**
 * Where the three towers stand, so each can mirror the other two: center x
 * and z, footprint radius, height, and the height of the base. Unused slots
 * sit far away.
 */
const mirrorUniforms = {
  ftTower: { value: [0, 1, 2].map(() => new Vector4(1e6, 1e6, 1, 1)) },
  ftTowerBase: { value: [0, 0, 0] },
  ftGlass: { value: new Color(GLASS) },
};

/*
 * How the plan shrinks with height fraction t (1 at the base, 0 at the tip),
 * measured off photos of the towers from the Boulevard and from the city.
 * Each tower leans out over its pointed end, so its plan shrinks differently
 * along that lean and across it:
 *
 * - Behind the tip (the side toward the other towers) the face tapers almost
 *   in a straight line from the wide base, then rolls over into a rounded head
 *   at the top. With the outer edge nearly upright, that is the flame's bend.
 * - In front of the tip (the outer edge) the tower swells a little and only
 *   curves in near the top.
 * - Across the lean (the width seen from the side) it keeps most of its width
 *   up to about two thirds of the height, then domes over to the tip.
 */
const behind = (t: number) => (1 - 0.48 * t) * Math.pow(Math.max(1 - Math.pow(t, 8), 0), 0.75);
const ahead = (t: number) => (1 + 0.25 * Math.sin(Math.PI * 0.9 * t)) * Math.max(1 - Math.pow(t, 3), 0);
const across = (t: number) => (1 + 0.09 * Math.sin(Math.PI * t)) * Math.pow(Math.max(1 - Math.pow(t, 4), 0), 0.9);
const TIP_INSET = 0.2; // the tip sits this share of the way from the pointed end to the middle
const BLEND = 8; // meters over which the front and back profiles meet

function slope(f: (t: number) => number, t: number): number {
  const a = Math.min(t, 0.995);
  const e = 1e-3;
  return (f(a + e) - f(a - e)) / (2 * e);
}

function buildTower(ring: V2[], height: number, base: number, groupCenter: V2): BufferGeometry {
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  // Anchor (where the tip ends up): the footprint's edge point farthest from
  // the group's middle, its pointed end, moved a little way in. The tower
  // leans along u, from its middle toward that end.
  let ax = cx;
  let az = cz;
  let bestD = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [px, pz] = ring[i];
    const [qx, qz] = ring[(i + 1) % ring.length];
    for (let s = 0; s <= 20; s++) {
      const x = px + ((qx - px) * s) / 20;
      const z = pz + ((qz - pz) * s) / 20;
      const d = Math.hypot(x - groupCenter[0], z - groupCenter[1]);
      if (d > bestD) {
        bestD = d;
        ax = x;
        az = z;
      }
    }
  }
  const ul = Math.hypot(ax - cx, az - cz) || 1;
  const u: V2 = [(ax - cx) / ul, (az - cz) / ul];
  const v: V2 = [-u[1], u[0]];
  ax += (cx - ax) * TIP_INSET;
  az += (cz - az) * TIP_INSET;

  const bay: V2 = [Math.sin((BAY_BEARING * Math.PI) / 180), -Math.cos((BAY_BEARING * Math.PI) / 180)];
  const { pts, perimeter } = resample(ring, RING_SAMPLES, bay, [cx, cz]);
  const cols = Math.max(Math.round(perimeter / COLUMN), 8);
  const n = pts.length;

  // Columns: one per sample, plus a duplicate of the first to close the seam (u = 1).
  // Sharp corners get a second vertex column so the faces either side stay crisp.
  type Column = { p: V2; col: number; tangent: V2 };
  const columns: Column[] = [];
  for (let j = 0; j <= n; j++) {
    const p = pts[j % n];
    const prev = pts[(j - 1 + n) % n];
    const next = pts[(j + 1) % n];
    const tin = norm2([p[0] - prev[0], p[1] - prev[1]]);
    const tout = norm2([next[0] - p[0], next[1] - p[1]]);
    const col = (j / n) * cols;
    const turn = Math.acos(Math.max(-1, Math.min(1, tin[0] * tout[0] + tin[1] * tout[1])));
    if (turn > 0.6 && j > 0 && j < n) {
      columns.push({ p, col, tangent: tin }, { p, col, tangent: tout });
    } else {
      columns.push({ p, col, tangent: norm2([tin[0] + tout[0], tin[1] + tout[1]]) });
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const facade: number[] = [];
  const index: number[] = [];
  const rowT: number[] = [];
  for (let k = 0; k <= ROWS; k++) rowT.push(1 - Math.pow(1 - k / ROWS, 1.6));
  const nc = columns.length;
  for (const t of rowT) {
    const fb = behind(t);
    const ff = ahead(t);
    const fw = across(t);
    const db = slope(behind, t);
    const df = slope(ahead, t);
    const dw = slope(across, t);
    const y = base + t * height;
    for (const c of columns) {
      // Plan offset from the anchor, along the lean (a) and across it (b).
      const ox = c.p[0] - ax;
      const oz = c.p[1] - az;
      const a = ox * u[0] + oz * u[1];
      const b = ox * v[0] + oz * v[1];
      // Front and back profiles meet smoothly around the tip.
      const k = Math.min(Math.max((a + BLEND) / (2 * BLEND), 0), 1);
      const m = k * k * (3 - 2 * k);
      const dm = Math.abs(a) < BLEND ? (6 * k * (1 - k)) / (2 * BLEND) : 0;
      const fa = fb + (ff - fb) * m;
      const sa = a * fa;
      const sb = b * fw;
      positions.push(ax + u[0] * sa + v[0] * sb, y, az + u[1] * sa + v[1] * sb);
      // Normal from the surface's tangents: around the ring and up it.
      const ta = c.tangent[0] * u[0] + c.tangent[1] * u[1];
      const tb = c.tangent[0] * v[0] + c.tangent[1] * v[1];
      const ka = fa + a * (ff - fb) * dm;
      const tx = u[0] * ta * ka + v[0] * tb * fw;
      const tz = u[1] * ta * ka + v[1] * tb * fw;
      const ua = a * (db + (df - db) * m);
      const ub = b * dw;
      const vx = u[0] * ua + v[0] * ub;
      const vy = height;
      const vz = u[1] * ua + v[1] * ub;
      // n = v x t, flipped to point outward (right of the tangent for a counterclockwise ring).
      let nx = vy * tz;
      let ny = vz * tx - vx * tz;
      let nz = -vy * tx;
      if (nx * tz - nz * tx < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) {
        // The tip, where the ring has shrunk to a point and the surface has no
        // tangents: carry on the normal of the row below. A zero normal here
        // made the glass shader return NaN at the tip's pixel, which the bloom
        // then smeared over the whole screen (the view flashed gray).
        const i = normals.length - nc * 3;
        if (i >= 0) normals.push(normals[i], normals[i + 1], normals[i + 2]);
        else normals.push(0, 1, 0);
      } else {
        normals.push(nx / l, ny / l, nz / l);
      }
      facade.push(c.col, y - base, cols, height);
    }
  }
  for (let k = 0; k < ROWS; k++) {
    for (let j = 0; j + 1 < nc; j++) {
      // Skip the zero-width quad between the two vertex columns at a corner.
      if (columns[j].p === columns[j + 1].p) continue;
      const a = k * nc + j;
      const b = a + 1;
      const c = a + nc + 1;
      const d = a + nc;
      index.push(a, b, c, a, c, d);
    }
  }
  // Make the triangles face outward (counterclockwise seen from outside).
  fixWinding(index, positions, normals);

  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setAttribute('facade', new Float32BufferAttribute(facade, 4));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Glass by day (mullions, floor bands, reflections); an LED screen after dark. */
function towerMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: GLASS, metalness: 0.88, roughness: 0.06 });
  patchMaterial(material, 'flame-towers', (shader) => {
    shader.uniforms.ledTime = ledUniforms.ledTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;')
      .replace('#include <common>', '#include <common>\nvarying vec3 vFtWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;\nvFtWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    Object.assign(shader.uniforms, mirrorUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LED_GLSL}\n${MIRROR_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	// Facade grid: mullions every column, a spandrel band at every floor.
	vec2 cell = vec2( vFacade.x, vFacade.y / ${FLOOR.toFixed(1)} );
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	// Lines stay until they're thinner than a pixel, then fade to their average
	// coverage, so the facade keeps its weave from far away instead of going flat.
	float gridFar = smoothstep( 0.45, 0.9, cw.x );
	float floorFar = smoothstep( 0.55, 1.1, cw.y );
	float mullion = mix( 0.8 * ( 1.0 - smoothstep( 0.04, 0.04 + cw.x * 1.5, abs( fract( cell.x ) - 0.5 ) * -1.0 + 0.5 ) ), 0.035, gridFar );
	float spandrel = mix( 1.0 - smoothstep( 0.1, 0.1 + cw.y * 1.5, fract( cell.y ) ), 0.05, floorFar );
	float frame = 1.0 - ( 1.0 - mullion ) * ( 1.0 - spandrel );
	// From farther off, every third floor and fourth column still reads, and
	// panes vary a little in tone, so the towers never look like smooth shells.
	vec2 coarse = cell / vec2( 4.0, 3.0 );
	vec2 kw = max( fwidth( coarse ), vec2( 1e-4 ) );
	float coarseFar = smoothstep( 0.25, 0.7, max( kw.x, kw.y ) );
	float coarseLine = max(
		1.0 - smoothstep( 0.02, 0.02 + kw.x * 1.5, 0.5 - abs( fract( coarse.x ) - 0.5 ) ),
		1.0 - smoothstep( 0.05, 0.05 + kw.y * 1.5, fract( coarse.y ) ) );
	frame = max( frame, coarseLine * gridFar * ( 1.0 - coarseFar ) * 0.25 );
	float pane = fract( sin( dot( floor( mix( cell, coarse, gridFar ) ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	diffuseColor.rgb *= 0.95 + 0.1 * pane * ( 1.0 - coarseFar );
	// Up close the frames are bright aluminium; farther off, once they're only a few
	// pixels apart, they read as the darker joints of the glass skin.
	float frameFar = smoothstep( 0.08, 0.3, cw.x );
	diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.42, 0.46, 0.5 ), vec3( 0.14, 0.18, 0.24 ), frameFar ), frame );
	// Plant floors: a pair of dark bands about three quarters of the way up, and
	// a fainter pair lower down, the lines that stand out in photos by day.
	float bandFw = max( fwidth( vFacade.y ), 1e-3 );
	// They stay at least most of a pixel tall at full strength, so they still
	// cut across the towers from the far side of the bay, as they do in photos.
	float bandW = max( 0.55, bandFw * 0.4 );
	float bandK = 1.0;
	#define FT_BAND( c ) ( ( 1.0 - smoothstep( bandW, bandW + bandFw, abs( vFacade.y - ( c ) ) ) ) * bandK )
	float plant = max( max( FT_BAND( 0.765 * vFacade.w ), FT_BAND( 0.765 * vFacade.w + 3.6 ) ),
		0.7 * max( FT_BAND( 0.43 * vFacade.w ), FT_BAND( 0.43 * vFacade.w + 3.6 ) ) );
	plant *= step( 0.0, vFacade.y );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1, 0.12, 0.14 ), clamp( plant, 0.0, 1.0 ) );
	frame = max( frame, clamp( plant, 0.0, 1.0 ) );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.45, frame );',
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>\n\tmaterial.specularF90 = mix( ${GRAZING.toFixed(2)}, 1.0, frame );`,
      )
      .replace(
        // Each pane sits at a slightly different angle, which breaks the
        // reflections into the tiled-mirror look of real curtain walls.
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
	{
		vec2 paneId = floor( cell );
		vec3 tilt = vec3(
			fract( sin( dot( paneId, vec2( 41.3, 17.9 ) ) ) * 24634.6 ),
			fract( sin( dot( paneId, vec2( 13.1, 61.7 ) ) ) * 35791.3 ),
			fract( sin( dot( paneId, vec2( 29.7, 7.3 ) ) ) * 12345.7 ) ) - 0.5;
		normal = normalize( normal + tilt * 0.05 * ( 1.0 - gridFar ) );
		// Whole rows of panes sit at slightly different pitches, which bands the
		// reflections floor by floor; it reads from much farther than single panes.
		float rowTilt = fract( sin( floor( cell.y ) * 12.9898 + floor( cell.x / 7.0 ) * 4.137 ) * 43758.5453 ) - 0.5;
		normal = normalize( normal + ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz * rowTilt * 0.045 * ( 1.0 - floorFar ) );
	}`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        /* glsl */ `#include <lights_fragment_maps>
	{
		// The glass mirrors the city around it, not just the sky: from the lower
		// floors the nearby blocks rise above the horizon, higher up they sink
		// below it, and toward the bay (south-east) the ground is the sea.
		vec3 rw = inverseTransformDirection( reflect( -geometryViewDir, geometryNormal ), viewMatrix );
		// Straight up or down the bearing is undefined (and atan( 0, 0 ) NaN).
		float bearing = atan( rw.x, abs( rw.x ) + abs( rw.z ) < 1e-6 ? 1.0 : -rw.z );
		float b1 = fract( sin( floor( bearing * 24.0 ) * 91.73 ) * 4375.85 );
		float b2 = fract( sin( floor( bearing * 67.0 + 3.0 ) * 37.13 ) * 2531.77 );
		float skyline = ( 24.0 + 46.0 * b1 * b1 + 14.0 * b2 - vFacade.y ) / 320.0;
		float bay = smoothstep( 0.3, 0.7, dot( rw.xz * inversesqrt( max( dot( rw.xz, rw.xz ), 1e-10 ) ), vec2( 0.7071, 0.7071 ) ) );
		skyline = mix( skyline, -0.03 - vFacade.y / 1500.0, bay );
		float edge = max( fwidth( rw.y ), 2e-3 );
		float ground = 1.0 - smoothstep( skyline - edge, skyline + edge, rw.y );
		vec3 lit = iblIrradiance * RECIPROCAL_PI;
		#if NUM_DIR_LIGHTS > 0
			lit += directionalLights[ 0 ].color * 0.28;
		#endif
		vec2 win = vec2( bearing * 150.0, rw.y * 120.0 );
		float winFar = smoothstep( 0.3, 1.0, max( fwidth( win.x ), fwidth( win.y ) ) );
		float w = mix( fract( sin( dot( floor( win ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ), 0.5, winFar );
		vec3 city = lit * mix( vec3( 0.44, 0.39, 0.31 ), vec3( 0.16, 0.17, 0.17 ), w * 0.7 ) * ( 0.75 + 0.5 * b2 );
		vec3 sea = radiance * vec3( 0.42, 0.52, 0.6 );
		vec3 skyRadiance = radiance;
		radiance = mix( radiance, mix( city, sea, bay * step( rw.y, 0.0 ) ), ground );
		// The other towers, nearer than the city, mirror the sky in their own glass.
		vec2 other = ftMirror( vFtWorld, rw, max( fwidth( rw.x ) + fwidth( rw.y ) + fwidth( rw.z ), 1e-4 ) );
		radiance = mix( radiance, skyRadiance * ftGlass * 2.4 * ( 1.0 - 0.8 * other.y ), other.x );
	}
	// The scene's environment is dimmed to suit ambient light; a mirror should
	// show the sky as bright as it looks, so the glass undoes most of that.
	// Farther off, where the frames blend into the glass, they'd wash it out white, so there
	// only the glass gets it; up close the aluminium keeps its shine.
	radiance *= mix( clamp( ${REFLECTION.toFixed(2)} / max( envMapIntensity, 1e-3 ), 1.0, 3.0 ), 1.0, frame * frameFar );
	radiance *= mix( 1.0, 0.1, clamp( cityLights / 0.6, 0.0, 1.0 ) );
	iblIrradiance *= mix( 1.0, 0.4, clamp( cityLights / 0.6, 0.0, 1.0 ) );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	float ledOn = clamp( cityLights / 0.45, 0.0, 1.0 );
	if ( ledOn > 0.0 ) totalEmissiveRadiance += ledScreen( vFacade, ledTime ) * ledOn;`,
      );
  });
  return material;
}

/**
 * Finds the nearest other tower along a reflected ray. Each tower is a round
 * shaft of its footprint's area that narrows toward the tip like the towers
 * do. Returns its coverage (soft at the edges so it doesn't shimmer) and how
 * much of a plant-floor band the ray lands on.
 */
const MIRROR_GLSL = /* glsl */ `
uniform vec4 ftTower[ 3 ];
uniform float ftTowerBase[ 3 ];
uniform vec3 ftGlass;
varying vec3 vFtWorld;

vec2 ftMirror( vec3 origin, vec3 dir, float dirFw ) {
	float l2 = dot( dir.xz, dir.xz );
	if ( l2 < 1e-4 ) return vec2( 0.0 );
	float inv = inversesqrt( l2 );
	vec2 d2 = dir.xz * inv;
	float best = 1e9;
	vec2 result = vec2( 0.0 );
	for ( int i = 0; i < 3; i++ ) {
		vec4 tw = ftTower[ i ];
		vec2 oc = origin.xz - tw.xy;
		float b = dot( oc, d2 );
		// Skip the tower this fragment is on, and towers behind the ray.
		if ( dot( oc, oc ) < tw.z * tw.z * 2.25 || b > 0.0 ) continue;
		float perp = sqrt( max( dot( oc, oc ) - b * b, 0.0 ) );
		float r = tw.z;
		float s = 0.0;
		float f = 0.0;
		for ( int k = 0; k < 2; k++ ) {
			s = -b - sqrt( max( r * r - perp * perp, 0.0 ) );
			f = ( origin.y + dir.y * s * inv - ftTowerBase[ i ] ) / tw.w;
			float fc = clamp( f, 0.0, 1.0 );
			r = tw.z * pow( max( 1.0 - fc * fc * fc * fc, 0.0 ), 0.9 );
		}
		float dist = s * inv;
		float edge = max( dist * dirFw, 0.3 );
		float cover = smoothstep( -edge, edge, r - perp ) * step( 0.0, f ) * step( f, 1.0 );
		if ( cover > 0.0 && dist < best ) {
			best = dist;
			float y = f * tw.w;
			float band = min( abs( y - 0.765 * tw.w ), abs( y - 0.765 * tw.w - 3.6 ) );
			result = vec2( cover, 1.0 - smoothstep( 0.6, 0.6 + edge, band ) );
		}
	}
	return result;
}
`;

/**
 * The LED show. The facade is a coarse screen: one pixel per mullion column
 * and half floor. Each pixel shows the image at its center; far away the
 * pixels blend into their average so the screen doesn't shimmer.
 */
const LED_GLSL = /* glsl */ `
uniform float ledTime;
uniform float cityLights;
varying vec4 vFacade;

float ledHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
float ledNoise( vec3 p ) {
	vec3 i = floor( p );
	vec3 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( mix( ledHash( i ), ledHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( ledHash( i + vec3( 0, 1, 0 ) ), ledHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( ledHash( i + vec3( 0, 0, 1 ) ), ledHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( ledHash( i + vec3( 0, 1, 1 ) ), ledHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
		f.z );
}
float ledFbm( vec3 p ) {
	float v = 0.0;
	float a = 0.5;
	for ( int i = 0; i < 4; i++ ) {
		v += a * ledNoise( p );
		p = p * 2.03 + vec3( 1.7, 9.2, 3.1 );
		a *= 0.5;
	}
	return v;
}

// Flames licking up the tower. u: 0..1 around, h: 0..1 up.
vec3 ledFire( float u, float h, float cols, float seed, float t ) {
	float ang = u * 6.2831853;
	float r = cols / 6.2831853 / 7.0;
	vec3 p = vec3( cos( ang ) * r, sin( ang ) * r, h * 5.0 - t * 1.1 ) + seed;
	float warp = ledFbm( p * 0.7 + vec3( 0.0, 0.0, -t * 0.4 ) );
	float f = ledFbm( vec3( p.xy * 1.3, p.z * 0.75 ) + warp * 1.6 );
	float heat = ( f - 0.5 ) * 2.4 + 0.56 - h * 0.28;
	heat = clamp( heat, 0.0, 1.0 );
	vec3 c = mix( vec3( 0.0 ), vec3( 0.55, 0.02, 0.0 ), smoothstep( 0.18, 0.36, heat ) );
	c = mix( c, vec3( 1.0, 0.2, 0.0 ), smoothstep( 0.36, 0.55, heat ) );
	c = mix( c, vec3( 1.0, 0.55, 0.06 ), smoothstep( 0.55, 0.72, heat ) );
	c = mix( c, vec3( 1.0, 0.86, 0.45 ), smoothstep( 0.72, 0.92, heat ) );
	return c;
}

// The flag of Azerbaijan waving across the towers: blue, red and green bands
// with the white crescent and eight-pointed star on the side facing the bay.
vec3 ledFlag( float u, float h, float cols, float height, float t ) {
	float du = u > 0.5 ? u - 1.0 : u;
	float wave = 0.035 * sin( u * 12.566 + t * 2.2 + h * 4.0 ) + 0.015 * sin( u * 31.4 - t * 3.1 );
	float hw = h + wave;
	// The flag's official colors (#00B5E2, #EF3340, #509E2F) in linear light.
	vec3 blue = vec3( 0.0, 0.46, 0.76 );
	vec3 red = vec3( 0.86, 0.034, 0.05 );
	vec3 green = vec3( 0.08, 0.34, 0.028 );
	vec3 c = hw > 0.62 ? blue : hw > 0.34 ? red : green;
	// Crescent and star in meters on the facade, centered in the red band.
	// h is below zero at the foot of the tower, and pow() of a negative number is
	// NaN, which this code would leak even by day (the compiler runs it unbranched).
	float hc = clamp( h, 0.0, 1.0 );
	float s = ( 1.0 + 0.09 * sin( 3.14159 * h ) ) * pow( max( 1.0 - hc * hc * hc * hc, 0.0 ), 0.9 ); // across()
	vec2 m = vec2( du * cols * ${COLUMN.toFixed(1)} * s, ( hw - 0.48 ) * height );
	float band = 0.28 * height;
	float outer = length( m - vec2( -0.02 * band, 0.0 ) ) - 0.3 * band;
	float inner = length( m - vec2( 0.05 * band, 0.0 ) ) - 0.25 * band;
	float crescent = step( outer, 0.0 ) * step( 0.0, inner );
	vec2 q = m - vec2( 0.3 * band, 0.0 );
	// cos( 4 * angle ) without atan(), which is undefined at the star's center.
	vec2 qn = q * inversesqrt( max( dot( q, q ), 1e-8 ) );
	float c2 = qn.x * qn.x - qn.y * qn.y;
	float c4 = abs( 2.0 * c2 * c2 - 1.0 );
	float starR = 0.13 * band * ( 0.55 + 0.45 * c4 * c4 * c4 * c4 );
	float star = step( length( q ), starR );
	return mix( c, vec3( 1.0 ), max( crescent, star ) * step( 0.34, hw ) * step( hw, 0.62 ) );
}

// The towers filling with water like huge tanks.
vec3 ledWater( float u, float h, float level, float t ) {
	float surface = level + 0.012 * sin( u * 37.7 + t * 3.0 ) + 0.008 * sin( u * 88.0 - t * 4.3 );
	float below = step( h, surface );
	float crest = exp( -abs( h - surface ) * 90.0 );
	float bubbles = step( 0.985, ledHash( vec3( floor( u * 300.0 ), floor( ( h - t * 0.05 ) * 120.0 ), 7.0 ) ) );
	vec3 water = mix( vec3( 0.0, 0.18, 0.75 ), vec3( 0.1, 0.55, 1.0 ), h / max( surface, 0.05 ) );
	return below * ( water + bubbles * 0.6 ) + crest * vec3( 0.6, 0.85, 1.0 ) + ( 1.0 - below ) * vec3( 0.0, 0.01, 0.05 );
}

vec3 ledScreen( vec4 f, float time ) {
	float cols = f.z;
	float height = f.w;
	// Pixel grid.
	vec2 cell = vec2( f.x, f.y / ${(FLOOR / 2).toFixed(2)} );
	vec2 id = floor( cell );
	vec2 fr = fract( cell );
	vec2 w = max( fwidth( cell ), vec2( 1e-4 ) );
	float u = ( id.x + 0.5 ) / cols;
	float h = ( id.y + 0.5 ) * ${(FLOOR / 2).toFixed(2)} / height;
	float seed = height * 0.37;
	// The show: flames, then the flag, then water, then flames again.
	float cycle = mod( time, 140.0 );
	float flagW = smoothstep( 68.0, 71.0, cycle ) * ( 1.0 - smoothstep( 98.0, 101.0, cycle ) );
	float waterW = smoothstep( 98.0, 101.0, cycle ) * ( 1.0 - smoothstep( 125.0, 128.0, cycle ) );
	float fireW = 1.0 - flagW - waterW;
	vec3 c = vec3( 0.0 );
	if ( fireW > 0.0 ) c += ledFire( u, h, cols, seed, time ) * fireW;
	if ( flagW > 0.0 ) c += ledFlag( u, h, cols, height, time ) * flagW;
	if ( waterW > 0.0 ) c += ledWater( u, h, clamp( ( cycle - 100.0 ) / 22.0, 0.0, 1.0 ) * 1.05, time ) * waterW;
	// Each LED is a soft square in its cell.
	vec2 d = smoothstep( vec2( 0.42 ) + w, vec2( 0.42 ) - w, abs( fr - 0.5 ) );
	float lamp = d.x * d.y;
	float far = smoothstep( 0.3, 0.8, max( w.x, w.y ) );
	return c * mix( lamp, 0.62, far ) * 0.46;
}
`;

/**
 * The podium the towers stand on: white terraces of glass-fronted floors
 * between the towers' feet, with a pool on the roof deck in the middle.
 */
function podiumMaterial(base: number): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xeeebe4, roughness: 0.55, metalness: 0 });
  patchMaterial(material, `flame-podium-${base.toFixed(2)}`, (shader) => {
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
	float fy = fract( vPodium.y / 3.5 ) * 3.5;
	float podGlass = smoothstep( 1.1 - pw.y, 1.1 + pw.y, fy ) * ( 1.0 - smoothstep( 3.4 - pw.y, 3.4 + pw.y, fy ) );
	podGlass *= 1.0 - 0.7 * ( 1.0 - smoothstep( 0.04, 0.04 + pw.x * 1.5, abs( fract( vPodium.x / 1.6 ) - 0.5 ) * -1.0 + 0.5 ) );
	podGlass = mix( podGlass, 0.6, smoothstep( 0.2, 0.6, pw.y ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.07, 0.09, 0.11 ), podGlass );`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.12, podGlass );')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.8, 0.55 ) * podGlass * 0.35 * clamp( cityLights / 0.5, 0.0, 1.0 );',
      );
  });
  return material;
}

function createPodium(data: LandmarkData['flamePodium'], terrain: Terrain, middle: V2): Group {
  let ring = toV2(data.ring);
  if (ringArea(ring) < 0) ring = ring.slice().reverse();
  const base = terrain.minHeightUnder(data.ring) - 0.3;
  const top = base + data.height;
  const walls = new MeshBuilder();
  walls.floodlit = false;
  walls.prism(ring, base, top);
  // A slim white parapet around the roof deck.
  const parapet = new MeshBuilder();
  parapet.floodlit = false;
  parapet.prism(offsetRing(ring, 0.25), top, top + 1.1);
  parapet.cap(offsetRing(ring, 0.25), top + 1.1, true, [ring]);
  parapet.cap(ring, top, true);
  const group = new Group();
  group.name = 'flame-podium';
  const deck = new MeshStandardMaterial({ color: 0xd9d4ca, roughness: 0.8, metalness: 0 });
  for (const [geometry, material] of [
    [walls.build(), podiumMaterial(base)],
    [parapet.build(), deck],
  ] as const) {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // The pool in the middle of the roof deck, if the deck reaches there.
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > middle[1] !== zj > middle[1] && middle[0] < ((xj - xi) * (middle[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  if (inside) {
    const pool = new MeshBuilder();
    pool.floodlit = false;
    pool.cap(ellipseRing(middle, [0.8, 0.6], 15, 7, 32), top + 0.06, true);
    const water = new MeshStandardMaterial({ color: 0x2fa9c4, roughness: 0.06, metalness: 0.1, emissive: 0x05303a });
    group.add(new Mesh(pool.build(), water));
  }
  return group;
}

export function createFlameTowers(
  towers: LandmarkData['flameTowers'],
  podium: LandmarkData['flamePodium'],
  terrain: Terrain,
): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'flame-towers';
  const rings = towers.map((t) => toV2(t.ring));
  const centers = rings.map((r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length]);
  const middle: V2 = [centers.reduce((s, c) => s + c[0], 0) / centers.length, centers.reduce((s, c) => s + c[1], 0) / centers.length];
  const material = towerMaterial();
  const footprints: Footprint[] = [];
  towers.forEach((t, i) => {
    const base = terrain.minHeightUnder(t.ring) - 0.2;
    if (i < 3) {
      mirrorUniforms.ftTower.value[i].set(centers[i][0], centers[i][1], Math.sqrt(Math.abs(ringArea(rings[i])) / Math.PI), t.height);
      mirrorUniforms.ftTowerBase.value[i] = base;
    }
    const mesh = new Mesh(buildTower(rings[i], t.height + 0.2, base, middle), material);
    mesh.name = `flame-tower-${t.name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    footprints.push(footprintFromRing(rings[i]));
  });
  group.add(createPodium(podium, terrain, middle));
  footprints.push(footprintFromRing(toV2(podium.ring)));
  return { group, footprints };
}
