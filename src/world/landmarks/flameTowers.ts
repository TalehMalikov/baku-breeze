import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector4 } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { LED_FLOOR, LED_GLSL } from './flameLed';
import { createFlamePodium } from './flamePodium';
import { ringArea, toV2, type V2 } from './meshBuilder';
import { fixWinding, norm2, resample } from './towerKit';

/**
 * The Flame Towers: three glass towers shaped like flames (182, 165 and 161 m)
 * whose facades become one LED screen after dark (see flameLed.ts).
 *
 * Each tower rises from its OSM footprint. The footprints are flame-shaped in
 * plan, with a flat side facing the other two and a pointed end facing out.
 * Going up, the plan shrinks toward a point a fifth of the way in from that
 * pointed end: the outer edge stays nearly upright and swells a little before
 * curving in near the top, while the face toward the other towers rises
 * steeply and then rolls over into a full, rounded head that ends in a sharp
 * tip, so each tower leans out like a flame, as in photos of the towers.
 */
const COLUMN = 1.5; // meters between mullions at the base
const FLOOR = LED_FLOOR; // meters per floor
const RING_SAMPLES = 160;
const ROWS = 64;
const BAY_BEARING = 88; // each ring starts on the side facing the bay and the Boulevard, where the LED pictures are centered
const LOBBY = 8.4; // the two lobby floors at the foot, darker glass behind a canopy

/**
 * Per tower, from photos: the heights (as shares of the tower's height) of the
 * pairs of dark plant-floor bands that cut across the glass, 0 for none.
 */
const BANDS: Record<string, [number, number]> = {
  'Tower 1': [0.78, 0],
  'Tower 2': [0.7, 0.39],
  'Tower 3': [0.74, 0.43],
};

// The towers' coated glass tints what it mirrors blue, even at grazing angles
// (an uncoated mirror would turn white there and read as milky plastic), but
// lightly: under a clear sky the towers go deep blue from the sky they mirror,
// under haze or at sunset silver and gold, as in photos.
const GLASS = 0x3a84b0;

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
  /** How bright the sky looks in the glass, relative to the sky itself, and the reflectance at grazing angles. */
  ftReflect: { value: 0.85 },
  ftGrazing: { value: 0.42 },
};

/*
 * How the plan shrinks with height fraction t (0 at the base, 1 at the tip),
 * measured off photos of the towers from the Boulevard, the bay and the city.
 * Each tower leans out over its pointed end, so its plan shrinks differently
 * along that lean and across it, as distances from the tip's axis:
 *
 * - Behind the tip (the face toward the other towers) the face rises steeply
 *   for the lower half, then rolls over into a full head and a sharp tip.
 * - In front of the tip (the outer edge) the tower swells a little and curves
 *   in only near the top. With the face behind rolling over, that is the flame.
 * - Across the lean (the width seen from the side) it keeps its width up to
 *   about two thirds of the height, then closes like a pointed arch.
 *
 * The outer powers stay above a half so the tip ends in a point, not a dome.
 */
const behind = (t: number) => (1 - 0.15 * t) * Math.pow(Math.max(1 - Math.pow(Math.max(t, 0), 3.9), 0), 0.7);
const ahead = (t: number) => (1 + 0.15 * Math.sin(Math.PI * 0.9 * t)) * Math.pow(Math.max(1 - t * t, 0), 0.6);
const across = (t: number) => (1 + 0.04 * Math.sin(Math.PI * t)) * Math.pow(Math.max(1 - Math.pow(Math.max(t, 0), 3.5), 0), 0.65);
const TIP_INSET = 0.2; // the tip sits this share of the way from the pointed end to the middle
const BLEND = 8; // meters over which the front and back profiles meet

function slope(f: (t: number) => number, t: number): number {
  // Kept inside 0..1: a fractional power of a negative number is NaN, and a
  // NaN normal at the foot turned the glass there into NaN pixels.
  const e = 1e-3;
  const a = Math.min(Math.max(t, e), 0.995);
  return (f(a + e) - f(a - e)) / (2 * e);
}

function buildTower(ring: V2[], height: number, base: number, groupCenter: V2, bands: [number, number]): BufferGeometry {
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
  // Meters around the ring from the bay-facing point, and the ring's girth, per row.
  const arc: number[] = [];
  const index: number[] = [];
  const rowT: number[] = [];
  for (let k = 0; k <= ROWS; k++) rowT.push(1 - Math.pow(1 - k / ROWS, 1.7));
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
    // Distances around this row, now that its points are placed.
    const row = positions.length / 3 - nc;
    let along = 0;
    const around: number[] = [0];
    for (let j = 1; j < nc; j++) {
      const a = (row + j - 1) * 3;
      const b = (row + j) * 3;
      along += Math.hypot(positions[b] - positions[a], positions[b + 2] - positions[a + 2]);
      around.push(along);
    }
    for (const d of around) arc.push(d, Math.max(along, 1e-3));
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
  g.setAttribute('ftArc', new Float32BufferAttribute(arc, 2));
  const info = new Float32Array((positions.length / 3) * 2);
  for (let i = 0; i < info.length; i += 2) {
    info[i] = bands[0] * height;
    info[i + 1] = bands[1] * height;
  }
  g.setAttribute('ftBands', new Float32BufferAttribute(info, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Glass by day (mullions, floor bands, reflections); an LED screen after dark. */
function towerMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: GLASS, metalness: 0.9, roughness: 0.05 });
  patchMaterial(material, 'flame-towers-2', (shader) => {
    shader.uniforms.ledTime = ledUniforms.ledTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    Object.assign(shader.uniforms, mirrorUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 facade;\nattribute vec2 ftArc;\nattribute vec2 ftBands;\nvarying vec4 vFacade;\nvarying vec2 vFtArc;\nvarying vec2 vFtBands;\nvarying vec3 vFtWorld;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFacade = facade;\nvFtArc = ftArc;\nvFtBands = ftBands;\nvFtWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float cityLights;\nvarying vec4 vFacade;\nvarying vec2 vFtArc;\nvarying vec2 vFtBands;\n${LED_GLSL}\n${MIRROR_GLSL}\n${LINES_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	// Facade grid: mullions every column, a spandrel band at every floor.
	vec2 cell = vec2( vFacade.x, vFacade.y / ${FLOOR.toFixed(1)} );
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	// Lines stay until they're thinner than a pixel, then fade to their average
	// coverage, so the facade keeps its weave from far away instead of going flat.
	float gridFar = smoothstep( 0.45, 0.9, cw.x );
	float floorFar = smoothstep( 0.6, 1.3, cw.y );
	float mullion = mix( 0.8 * ( 1.0 - smoothstep( 0.04, 0.04 + cw.x * 1.5, 0.5 - abs( fract( cell.x ) - 0.5 ) ) ), 0.035, gridFar );
	float spandrel = mix( 1.0 - smoothstep( 0.14, 0.14 + cw.y * 1.5, fract( cell.y ) ), 0.12, floorFar );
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
	diffuseColor.rgb *= 0.94 + 0.12 * pane * ( 1.0 - coarseFar );
	// Up close the frames are bright aluminium; farther off, once they're only a few
	// pixels apart, they read as the darker joints of the glass skin.
	float frameFar = smoothstep( 0.08, 0.3, cw.x );
	diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.42, 0.46, 0.5 ), vec3( 0.12, 0.16, 0.22 ), frameFar ), frame );
	// Plant floors: pairs of dark bands, at heights of their own on each tower,
	// the lines that stand out in photos by day.
	float bandFw = max( fwidth( vFacade.y ), 1e-3 );
	// They stay at least most of a pixel tall at full strength, so they still
	// cut across the towers from the far side of the bay, as they do in photos.
	float bandW = max( 0.55, bandFw * 0.4 );
	#define FT_BAND( c ) ( 1.0 - smoothstep( bandW, bandW + bandFw, abs( vFacade.y - ( c ) ) ) )
	float plant = max( FT_BAND( vFtBands.x ), FT_BAND( vFtBands.x + 3.6 ) );
	if ( vFtBands.y > 0.0 ) plant = max( plant, 0.8 * max( FT_BAND( vFtBands.y ), FT_BAND( vFtBands.y + 3.6 ) ) );
	// The lobby floors at the foot: darker glass under a white canopy edge.
	float lobby = 1.0 - smoothstep( ${LOBBY.toFixed(1)} - bandFw, ${LOBBY.toFixed(1)} + bandFw, vFacade.y );
	float canopy = 1.0 - smoothstep( 0.45, 0.45 + bandFw, abs( vFacade.y - ${LOBBY.toFixed(1)} ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1, 0.12, 0.14 ), clamp( plant, 0.0, 1.0 ) );
	diffuseColor.rgb *= 1.0 - 0.45 * lobby;
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.75, 0.76, 0.76 ), canopy );
	frame = max( frame, clamp( max( plant, canopy ), 0.0, 1.0 ) );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.45, frame );',
      )
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n\tmaterial.specularF90 = mix( ftGrazing, 1.0, frame );',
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
		radiance = mix( radiance, skyRadiance * ftGlass * 1.6 * ( 1.0 - 0.8 * other.y ), other.x );
	}
	// The scene's environment is dimmed to suit ambient light; a mirror should
	// show the sky as bright as it looks, so the glass undoes most of that.
	// Farther off, where the frames blend into the glass, they'd wash it out white, so there
	// only the glass gets it; up close the aluminium keeps its shine.
	radiance *= mix( clamp( ftReflect / max( envMapIntensity, 1e-3 ), 1.0, 3.0 ), 1.0, frame * frameFar );
	radiance *= mix( 1.0, 0.1, clamp( cityLights / 0.6, 0.0, 1.0 ) );
	iblIrradiance *= mix( 1.0, 0.4, clamp( cityLights / 0.6, 0.0, 1.0 ) );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	float ledOn = clamp( cityLights / 0.45, 0.0, 1.0 );
	if ( ledOn > 0.0 ) totalEmissiveRadiance += ftNight( ledTime ) * ledOn;`,
      );
  });
  return material;
}

/**
 * The facade after dark: a line of LEDs along every floor showing the show
 * (flameLed.ts), and between the lines the dark glass with a few rooms lit
 * behind it. Far away, once the lines are under a pixel apart, they blend
 * into their average so the towers don't shimmer.
 */
const LINES_GLSL = /* glsl */ `
vec3 ftNight( float time ) {
	float height = vFacade.w;
	float fl = vFacade.y / ${FLOOR.toFixed(1)};
	float fw = max( fwidth( fl ), 1e-4 );
	float fy = fract( fl );
	float far = smoothstep( 0.3, 0.75, fw );
	// The line of fixtures just above each slab, a quarter of the floor tall,
	// broken by a hair at every mullion.
	float line = 1.0 - smoothstep( 0.12 - fw, 0.12 + fw, abs( fy - 0.17 ) );
	float colW = max( fwidth( vFacade.x ), 1e-4 );
	float gap = smoothstep( 0.035, 0.035 + colW, 0.5 - abs( fract( vFacade.x ) - 0.5 ) );
	line *= mix( gap, 1.0, smoothstep( 0.15, 0.45, colW ) );
	line = mix( line, 0.3, far );
	// Each fixture shows the picture at its own floor and mullion bay.
	float hm = mix( ( floor( fl ) + 0.17 ) * ${FLOOR.toFixed(1)}, vFacade.y, far );
	float girth = vFtArc.y;
	float bayW = girth / vFacade.z;
	float arc = vFtArc.x - ( fract( vFacade.x ) - 0.5 ) * bayW * ( 1.0 - smoothstep( 0.3, 0.7, colW ) );
	float ang = 6.2831853 * arc / girth;
	vec2 ring = vec2( cos( ang ), sin( ang ) ) * girth / 6.2831853;
	if ( arc > 0.5 * girth ) arc -= girth;
	// No lights in the lobby floors or the narrow tip.
	float onTower = step( ${LOBBY.toFixed(1)}, hm ) * ( 1.0 - smoothstep( 0.92 * height, 0.94 * height, hm ) );
	vec3 c = vec3( 0.0 );
	if ( onTower * line > 0.0 ) c = ledShow( arc, ring, hm, height, time ) * line * onTower * 0.6;
	// A few rooms lit behind the glass between the lines.
	vec2 room = vec2( floor( vFacade.x / 2.0 ), floor( fl ) );
	float lit = step( 0.86, ledHash( vec3( room, height ) ) ) * ( 1.0 - line ) * ( 1.0 - far );
	return c + vec3( 1.0, 0.72, 0.45 ) * lit * 0.006 * step( ${LOBBY.toFixed(1)}, vFacade.y );
}
`;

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
uniform float ftReflect;
uniform float ftGrazing;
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
			r = tw.z * pow( max( 1.0 - fc * fc * fc * sqrt( fc ), 0.0 ), 0.65 );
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
    const mesh = new Mesh(buildTower(rings[i], t.height + 0.2, base, middle, BANDS[t.name] ?? [0.76, 0]), material);
    mesh.name = `flame-tower-${t.name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    footprints.push(footprintFromRing(rings[i]));
  });
  group.add(createFlamePodium(podium, terrain, middle));
  footprints.push(footprintFromRing(toV2(podium.ring)));
  return { group, footprints };
}
