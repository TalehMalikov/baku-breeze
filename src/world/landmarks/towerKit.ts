import { BufferGeometry, Float32BufferAttribute, MeshStandardMaterial } from 'three';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { V2 } from './meshBuilder';

/** Ring and grid helpers shared by the glass towers. */

/** Rounds a closed ring's corners by Chaikin corner cutting. */
export function chaikin(ring: V2[], iterations: number): V2[] {
  let r = ring;
  for (let it = 0; it < iterations; it++) {
    const out: V2[] = [];
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    r = out;
  }
  return r;
}

/** The smallest-area rectangle around a ring: center, unit long axis, and half extents (long, short). */
export function orientedBox(ring: V2[]): { center: V2; axis: V2; half: V2 } {
  let best = { area: Infinity, center: [0, 0] as V2, axis: [1, 0] as V2, half: [0, 0] as V2 };
  for (let deg = 0; deg < 180; deg += 0.5) {
    const a = (deg * Math.PI) / 180;
    const ax: V2 = [Math.cos(a), Math.sin(a)];
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ax[0] + z * ax[1];
      const v = -x * ax[1] + z * ax[0];
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) {
      const uc = (u0 + u1) / 2;
      const vc = (v0 + v1) / 2;
      const long = u1 - u0 >= v1 - v0;
      best = {
        area,
        center: [uc * ax[0] - vc * ax[1], uc * ax[1] + vc * ax[0]],
        axis: long ? ax : [-ax[1], ax[0]],
        half: long ? [(u1 - u0) / 2, (v1 - v0) / 2] : [(v1 - v0) / 2, (u1 - u0) / 2],
      };
    }
  }
  return best;
}

/** An ellipse ring (counterclockwise in x/z) with n points. */
export function ellipseRing(center: V2, axis: V2, a: number, b: number, n: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const u = Math.cos(t) * a;
    const v = Math.sin(t) * b;
    out.push([center[0] + u * axis[0] - v * axis[1], center[1] + u * axis[1] + v * axis[0]]);
  }
  return out;
}

/** Resamples a closed ring to n points evenly spaced along it, starting nearest `start`. */
export function resample(ring: V2[], n: number, startDir: V2, center: V2): { pts: V2[]; perimeter: number } {
  // Start at the vertex reaching farthest toward startDir, so u = 0 faces the bay.
  let best = 0;
  let bestDot = -Infinity;
  ring.forEach(([x, z], i) => {
    const d = (x - center[0]) * startDir[0] + (z - center[1]) * startDir[1];
    if (d > bestDot) {
      bestDot = d;
      best = i;
    }
  });
  const r = ring.slice(best).concat(ring.slice(0, best));
  const lens: number[] = [];
  let perimeter = 0;
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i];
    const [bx, bz] = r[(i + 1) % r.length];
    const l = Math.hypot(bx - ax, bz - az);
    lens.push(l);
    perimeter += l;
  }
  const pts: V2[] = [];
  let seg = 0;
  let acc = 0;
  for (let k = 0; k < n; k++) {
    const target = (k / n) * perimeter;
    while (acc + lens[seg] < target && seg < r.length - 1) acc += lens[seg++];
    const t = lens[seg] > 0 ? (target - acc) / lens[seg] : 0;
    const [ax, az] = r[seg];
    const [bx, bz] = r[(seg + 1) % r.length];
    pts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
  }
  return { pts, perimeter };
}

export function norm2(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

export function fixWinding(index: number[], p: number[], n: number[]): void {
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    const e1 = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
    const e2 = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const nx = n[a * 3] + n[b * 3] + n[c * 3];
    const ny = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1];
    const nz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) {
      index[i + 1] = c;
      index[i + 2] = b;
    }
  }
}

/** How a tower's plan changes with height. */
export interface SculptOptions {
  /** Plan scale at height fraction t (0 at the base, 1 at the top). */
  scale: (t: number) => number;
  /** Extra roof height in meters at a point of the top ring (world x/z): slopes and notches. */
  top?: (x: number, z: number) => number;
  /** The point the plan scales toward; the footprint's centroid by default. */
  anchor?: V2;
  samples?: number;
  rows?: number;
  /** Meters between mullions at the base. */
  column?: number;
}

/**
 * A glass tower rising from a footprint ring, its plan scaled by a profile.
 * Carries a `facade` attribute (mullion column, meters up, columns around,
 * height) for {@link glassMaterial}; the roof is marked with y = -1.
 */
export function sculptedTower(ring: V2[], base: number, height: number, o: SculptOptions): BufferGeometry {
  const center: V2 = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const anchor = o.anchor ?? center;
  const { pts, perimeter } = resample(ring, o.samples ?? 128, [1, 0], center);
  const column = o.column ?? 1.5;
  const cols = Math.max(Math.round(perimeter / column), 8);
  const n = pts.length;
  const rows = o.rows ?? 40;
  const top = o.top ?? (() => 0);

  // Columns, doubled at sharp corners so the faces either side stay crisp.
  const columns: { p: V2; col: number }[] = [];
  for (let j = 0; j <= n; j++) {
    const p = pts[j % n];
    const tin = norm2([p[0] - pts[(j - 1 + n) % n][0], p[1] - pts[(j - 1 + n) % n][1]]);
    const tout = norm2([pts[(j + 1) % n][0] - p[0], pts[(j + 1) % n][1] - p[1]]);
    const col = (j / n) * cols;
    const turn = Math.acos(Math.max(-1, Math.min(1, tin[0] * tout[0] + tin[1] * tout[1])));
    columns.push({ p, col });
    if (turn > 0.6 && j > 0 && j < n) columns.push({ p, col });
  }
  const nc = columns.length;
  const s1 = o.scale(1);
  const positions: number[] = [];
  const facade: number[] = [];
  const index: number[] = [];
  for (let k = 0; k <= rows; k++) {
    const t = k / rows;
    const s = o.scale(t);
    for (const c of columns) {
      const tx = anchor[0] + (c.p[0] - anchor[0]) * s1;
      const tz = anchor[1] + (c.p[1] - anchor[1]) * s1;
      const h = height + top(tx, tz);
      const y = base + t * h;
      positions.push(anchor[0] + (c.p[0] - anchor[0]) * s, y, anchor[1] + (c.p[1] - anchor[1]) * s);
      facade.push(c.col, y - base, cols, height);
    }
  }
  for (let k = 0; k < rows; k++) {
    for (let j = 0; j + 1 < nc; j++) {
      if (columns[j].p === columns[j + 1].p) continue;
      const a = k * nc + j;
      index.push(a, a + 1, a + nc + 1, a, a + nc + 1, a + nc);
    }
  }
  // Face outward: test the first quad against the direction away from the center.
  {
    const [a, b, c] = [index[0], index[1], index[2]];
    const p = (i: number) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
    const [pa, pb, pc] = [p(a), p(b), p(c)];
    const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (nx * (pa[0] - center[0]) + nz * (pa[2] - center[1]) < 0) {
      for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    }
  }
  // Roof: a fan from the anchor, with its own vertices so its normals stay up.
  const roofStart = positions.length / 3;
  const ax = anchor[0];
  const az = anchor[1];
  positions.push(ax, base + height + top(ax, az), az);
  facade.push(0, -1, cols, height);
  for (let j = 0; j < nc; j++) {
    const i = rows * nc + j;
    positions.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    facade.push(0, -1, cols, height);
  }
  for (let j = 0; j + 1 < nc; j++) {
    const a = roofStart + 1 + j;
    const b = a + 1;
    // Counterclockwise seen from above: (center, b, a) for an outward-facing (counterclockwise in x/z) ring.
    const cross = (positions[a * 3] - ax) * (positions[b * 3 + 2] - az) - (positions[a * 3 + 2] - az) * (positions[b * 3] - ax);
    index.push(...(cross > 0 ? [roofStart, b, a] : [roofStart, a, b]));
  }

  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('facade', new Float32BufferAttribute(facade, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  // The seam column and its duplicate share a position: average their normals,
  // unless the seam sits on a corner.
  const nrm = g.getAttribute('normal');
  const seamTurn = (() => {
    const p = pts[0];
    const tin = norm2([p[0] - pts[n - 1][0], p[1] - pts[n - 1][1]]);
    const tout = norm2([pts[1][0] - p[0], pts[1][1] - p[1]]);
    return Math.acos(Math.max(-1, Math.min(1, tin[0] * tout[0] + tin[1] * tout[1])));
  })();
  for (let k = 0; k <= rows && seamTurn <= 0.6; k++) {
    const a = k * nc;
    const b = k * nc + nc - 1;
    const x = nrm.getX(a) + nrm.getX(b);
    const y = nrm.getY(a) + nrm.getY(b);
    const z = nrm.getZ(a) + nrm.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    nrm.setXYZ(a, x / l, y / l, z / l);
    nrm.setXYZ(b, x / l, y / l, z / l);
  }
  g.computeBoundingSphere();
  return g;
}

export interface GlassOptions {
  /** Glass color (it is mostly a mirror, so this tints the reflections). */
  tint: number;
  /** Mullion and spandrel color. */
  frame?: [number, number, number];
  /** Meters per floor. */
  floor: number;
  /** Share of windows lit after dark. */
  occupancy?: number;
  /** 0 for cool office light, 1 for warm homes and hotel rooms. */
  warmth?: number;
  /** A band of light around the top after dark (r, g, b), or none. */
  crown?: [number, number, number];
  /**
   * 0 for a framed curtain wall; toward 1 the mullions and spandrels are glass
   * too, mirroring like the panes, so from afar the tower reads as one sheet.
   */
  seamless?: number;
  /** Floor band height as a share of the floor (0.1 by default). */
  band?: number;
  /** Mullion half-width as a share of the column (0.035 by default). */
  mullion?: number;
}

/**
 * Curtain-wall glass: a mullion grid and floor bands that blend into their
 * average far away, slightly uneven panes, and lit windows after dark. Reads
 * the `facade` attribute written by {@link sculptedTower}.
 */
export function glassMaterial(o: GlassOptions): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: o.tint, metalness: 0.78, roughness: 0.1 });
  const frame = o.frame ?? [0.55, 0.58, 0.6];
  const occupancy = o.occupancy ?? 0.35;
  const warmth = o.warmth ?? 0.3;
  const crown = o.crown;
  const seamless = o.seamless ?? 0;
  const band = o.band ?? 0.1;
  const mullion = o.mullion ?? 0.035;
  const lines = o.band === undefined && o.mullion === undefined ? '' : `-${band}-${mullion}`;
  patchMaterial(material, `glass-2-${o.tint}-${o.floor}-${occupancy}-${warmth}-${crown?.join(',') ?? ''}-${frame.join(',')}-${seamless}${lines}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec4 vFacade;
float glassHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	bool gRoof = vFacade.y < 0.0;
	vec2 gCell = vec2( vFacade.x, vFacade.y / ${o.floor.toFixed(2)} );
	vec2 gW = max( fwidth( gCell ), vec2( 1e-4 ) );
	float gFar = smoothstep( 0.25, 0.8, max( gW.x, gW.y ) );
	float gMull = 1.0 - smoothstep( ${mullion.toFixed(3)}, ${mullion.toFixed(3)} + gW.x * 1.5, 0.5 - abs( fract( gCell.x ) - 0.5 ) );
	float gBand = 1.0 - smoothstep( ${band.toFixed(3)}, ${band.toFixed(3)} + gW.y * 1.5, fract( gCell.y ) );
	float gFrame = gRoof ? 0.0 : mix( max( gMull * 0.8, gBand ), 0.2, gFar ) * ${(1 - 0.8 * seamless).toFixed(3)};
	vec2 gId = floor( gCell );
	float gPane = glassHash( gId + 0.37 );
	if ( gRoof ) diffuseColor.rgb = vec3( 0.32, 0.33, 0.34 );
	else diffuseColor.rgb *= mix( 1.0, 0.93 + 0.14 * gPane, 1.0 - gFar );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( ${frame.map((v) => v.toFixed(3)).join(', ')} ), gFrame );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = gRoof ? 0.85 : mix( roughnessFactor + 0.05 * gPane * ( 1.0 - gFar ), 0.5, gFrame );',
      )
      .replace(
        // No two panes sit quite flat: each tilts a hair, so reflections break into a faint patchwork.
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
	if ( !gRoof ) {
		vec3 gTilt = vec3( glassHash( gId + 1.3 ) - 0.5, glassHash( gId + 2.7 ) - 0.5, glassHash( gId + 4.1 ) - 0.5 );
		normal = normalize( normal + ( viewMatrix * vec4( gTilt * 0.045 * ( 1.0 - gFar ), 0.0 ) ).xyz );
	}`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\n\tmetalnessFactor = gRoof ? 0.0 : mix( metalnessFactor, 0.3, gFrame );',
      )
      .replace(
        '#include <lights_fragment_maps>',
        '#include <lights_fragment_maps>\n\tradiance *= mix( 1.0, 0.1, clamp( cityLights / 0.6, 0.0, 1.0 ) );\n\tiblIrradiance *= mix( 1.0, 0.4, clamp( cityLights / 0.6, 0.0, 1.0 ) );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 && !gRoof ) {
		// Rooms two mullions wide; the lowest floor is a lobby, always lit.
		vec2 room = vec2( floor( gCell.x / 2.0 ), gId.y );
		float r = glassHash( room * vec2( 1.0, 7.0 ) + vFacade.w );
		float lit = gId.y < 0.5 ? 1.0 : step( r, ${occupancy.toFixed(2)} );
		vec3 warm = mix( vec3( 0.75, 0.85, 1.0 ), vec3( 1.0, 0.72, 0.45 ), ${warmth.toFixed(2)} );
		// Most rooms dimly lit, a few bright, the odd one under cool LEDs.
		float rb = fract( r * 13.7 );
		vec3 tone = mix( warm, vec3( 0.85, 0.92, 1.0 ), step( 0.82, fract( r * 5.3 ) ) * 0.7 ) * ( 0.35 + rb * rb );
		float glass = 1.0 - max( gMull * 0.85, gBand );
		// Farther off, pairs of rooms still read lit or dark, so a tower is speckled rather than one
		// glowing slab; only once a pair is under a pixel do they average out.
		float gB = glassHash( floor( gCell / vec2( 2.0, 1.0 ) ) * vec2( 1.0, 5.0 ) + vFacade.w + 9.1 );
		float gBlockFar = smoothstep( 0.25, 0.7, max( gW.x / 2.0, gW.y ) );
		vec3 far = warm * ${(occupancy * 0.5).toFixed(3)} * mix( 0.35 + 1.05 * gB * gB, 0.7, gBlockFar );
		vec3 lights = mix( tone * lit * glass, far, gFar ) * 0.5;
		${crown ? `float gTop = smoothstep( vFacade.w - 6.0, vFacade.w - 1.5, vFacade.y );
		lights += vec3( ${crown.map((v) => v.toFixed(3)).join(', ')} ) * gTop;` : ''}
		totalEmissiveRadiance += lights * cityLights;
	}`,
      );
  });
  // Mirror glass reflects the sky at its real brightness, not the dimmed ambient copy.
  addSkyReflection(material, 1);
  return material;
}
