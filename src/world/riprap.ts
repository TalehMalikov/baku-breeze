import {
  BufferGeometry,
  Color,
  Euler,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LOD,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Vector3,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';

/**
 * The rock armour at the foot of the Boulevard's walkway, after photos: a
 * bank of dark, rounded boulders sloping from just under the walkway's edge
 * into the sea, wet and weedy at the waterline. The bank is one low strip of
 * geometry per stretch whose shader packs it with boulders (cells of a
 * Voronoi pattern, each domed, a little different in tone, with dark gaps
 * between them); near the camera real boulders lie on top of it, so its edge
 * against the water and the walkway breaks up.
 */

/** A point on the shore run, s meters along it: its position and its seaward miter vector. */
export type RunSampler = (s: number) => [x: number, z: number, mx: number, mz: number];

const BAND_CHUNK = 250;
const ROCK_CHUNK = 100;
const ROCK_NEAR = 110; // meters from a rock chunk's center: detailed boulders within, simpler ones beyond
const ROCK_DRAW = 250; // and beyond this, the boulders are a few pixels and the bank's own pattern carries the look
const STEP = 1.1; // meters between the bank's cross-sections along the shore
const ROCK_COLOR = 0x7d776d;
// The bank's cross-section: meters out from the walkway's outer edge, height (relative to the
// walkway for the first, else above the sea), and how much it is jostled.
const ROWS: { out: number; y: (walk: number) => number; jitter: number }[] = [
  { out: 0, y: (w) => w - 0.12, jitter: 0 },
  { out: 0.9, y: () => 0.0, jitter: 0.03 },
  { out: 2.0, y: () => -0.28, jitter: 0.03 },
  { out: 3.2, y: () => -0.95, jitter: 0 },
];
// Boulders on the bank: rows (meters out), spacing along the shore, and sizes (half-extent in meters).
const BOULDER_ROWS: { out: number; y: (walk: number) => number; size: number }[] = [
  { out: 0.36, y: (w) => w - 0.34, size: 0.34 },
  { out: 1.05, y: () => -0.04, size: 0.42 },
  { out: 1.85, y: () => -0.2, size: 0.46 },
];
const BOULDER_SPACING = 0.85;

function fract(v: number): number {
  return v - Math.floor(v);
}
function hash2(x: number, z: number): number {
  return fract(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453);
}

interface Strip {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

export class Riprap {
  private readonly strips = new Map<string, Strip>();
  private readonly boulders = new Map<string, number[]>(); // x, y, z, scale, yaw, tone, row per boulder

  /** Adds the bank along a run of `total` meters whose walkway's outer edge is `edge` meters out, at height `walk`. */
  add(point: RunSampler, total: number, edge: number, walk: number): void {
    const count = Math.max(Math.ceil(total / STEP), 1);
    const rows = ROWS.length;
    // The grid of points: cross-sections along the run, rows across it.
    const grid: number[][] = [];
    for (let j = 0; j <= count; j++) {
      const s = (total * j) / count;
      const [x, z, mx, mz] = point(s);
      const ml = Math.hypot(mx, mz) || 1;
      for (const row of ROWS) {
        const o = edge + row.out;
        const px = x + mx * o;
        const pz = z + mz * o;
        // Jostled up and down, and a little along, so the rows don't run dead straight.
        const h = hash2(px * 0.71, pz * 0.71);
        const y = row.y(walk) + (h - 0.5) * 2 * row.jitter;
        const sx = row.jitter ? (hash2(pz, px) - 0.5) * 0.4 : 0;
        grid.push([px + (-mz / ml) * sx, y, pz + (mx / ml) * sx, s + sx, row.out]);
      }
    }
    const at = (j: number, r: number) => grid[Math.min(Math.max(j, 0), count) * rows + Math.min(Math.max(r, 0), rows - 1)];
    // Normals from the grid's neighbours, so the strip is smooth across its chunks.
    const normal = (j: number, r: number): number[] => {
      const a = at(j + 1, r);
      const b = at(j - 1, r);
      const c = at(j, r + 1);
      const d = at(j, r - 1);
      const ux = a[0] - b[0];
      const uy = a[1] - b[1];
      const uz = a[2] - b[2];
      const vx = c[0] - d[0];
      const vy = c[1] - d[1];
      const vz = c[2] - d[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      if (ny < 0) [nx, ny, nz] = [-nx, -ny, -nz];
      const l = Math.hypot(nx, ny, nz) || 1;
      return [nx / l, ny / l, nz / l];
    };
    let st: Strip | null = null;
    let key = '';
    let prev = -1; // first vertex of the previous cross-section in the current piece
    const section = (strip: Strip, jj: number): number => {
      const base = strip.positions.length / 3;
      for (let r = 0; r < rows; r++) {
        const g = at(jj, r);
        strip.positions.push(g[0], g[1], g[2]);
        strip.normals.push(...normal(jj, r));
        strip.uvs.push(g[3], g[4]);
      }
      return base;
    };
    for (let j = 0; j <= count; j++) {
      const p = at(j, 0);
      const k = `${Math.floor(p[0] / BAND_CHUNK)},${Math.floor(p[2] / BAND_CHUNK)}`;
      if (k !== key || !st) {
        key = k;
        st = this.strips.get(k) ?? null;
        if (!st) this.strips.set(k, (st = { positions: [], normals: [], uvs: [], indices: [] }));
        // A new piece starts with the previous cross-section again, so the pieces join.
        prev = j > 0 ? section(st, j - 1) : -1;
      }
      const base = section(st, j);
      if (prev >= 0) {
        for (let r = 0; r + 1 < rows; r++) st.indices.push(prev + r, base + r, prev + r + 1, prev + r + 1, base + r, base + r + 1);
      }
      prev = base;
    }

    // Boulders: staggered rows, each a different size and tone.
    for (const [ri, row] of BOULDER_ROWS.entries()) {
      for (let s = (ri % 2) * BOULDER_SPACING * 0.5; s < total; s += BOULDER_SPACING) {
        const [x, z, mx, mz] = point(s);
        const h = hash2(x * 1.7 + ri, z * 1.3);
        const o = edge + row.out + (fract(h * 5.3) - 0.5) * 0.3;
        const bx = x + mx * o;
        const bz = z + mz * o;
        const scale = row.size * (0.7 + 0.6 * fract(h * 9.7));
        const k = `${Math.floor(bx / ROCK_CHUNK)},${Math.floor(bz / ROCK_CHUNK)}`;
        let list = this.boulders.get(k);
        if (!list) this.boulders.set(k, (list = []));
        list.push(bx, row.y(walk) + (fract(h * 3.1) - 0.5) * 0.12, bz, scale, h * Math.PI * 2, fract(h * 13.1), ri);
      }
    }
  }

  build(group: Group): void {
    const bank = new MeshStandardMaterial({ color: ROCK_COLOR, roughness: 0.9, metalness: 0 });
    addRiprapShader(bank);
    addLampLight(bank);
    for (const [key, st] of this.strips) {
      if (!st.indices.length) continue;
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(st.positions, 3));
      g.setAttribute('normal', new Float32BufferAttribute(st.normals, 3));
      g.setAttribute('rockUv', new Float32BufferAttribute(st.uvs, 2));
      g.setIndex(st.indices);
      g.computeBoundingSphere();
      const mesh = new Mesh(g, bank);
      mesh.name = `riprap-${key}`;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    const geometry = boulderShape(1);
    const simple = boulderShape(0);
    const material = new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88, metalness: 0 });
    addBoulderWet(material);
    addLampLight(material, { perVertex: true });
    const m = new Matrix4();
    const q = new Quaternion();
    const e = new Euler();
    const v = new Vector3();
    const sc = new Vector3();
    const c = new Color();
    const base = new Color(ROCK_COLOR);
    const pale = new Color(0xa49a88);
    const brown = new Color(0x6e5a48);
    for (const [key, r] of this.boulders) {
      const n = r.length / 7;
      if (!n) continue;
      const [gx, gz] = key.split(',').map(Number);
      const cx = (gx + 0.5) * ROCK_CHUNK;
      const cz = (gz + 0.5) * ROCK_CHUNK;
      const mesh = new InstancedMesh(geometry, material, n);
      // Farther off: twenty-face boulders, and only the rows standing out of the water.
      let far = 0;
      for (let k = 0; k < n; k++) if (r[k * 7 + 6] < 2) far++;
      const farMesh = new InstancedMesh(simple, material, far);
      let f = 0;
      for (let k = 0; k < n; k++) {
        const [x, y, z, s, yaw, tone, row] = r.slice(k * 7, k * 7 + 7);
        e.set(Math.sin(yaw * 3.1) * 0.35, yaw, Math.cos(yaw * 2.3) * 0.3);
        q.setFromEuler(e);
        sc.set(s * (1.0 + 0.35 * fract(tone * 7.7)), s * (0.75 + 0.22 * fract(tone * 3.3)), s);
        m.compose(v.set(x - cx, y, z - cz), q, sc);
        mesh.setMatrixAt(k, m);
        if (row < 2) farMesh.setMatrixAt(f, m);
        // Grays and browns, some paler limestone among them.
        c.copy(base).multiplyScalar(0.7 + 0.5 * tone);
        if (fract(tone * 17.3) > 0.8) c.lerp(pale, 0.6);
        else if (fract(tone * 23.9) > 0.7) c.lerp(brown, 0.5);
        mesh.setColorAt(k, c);
        if (row < 2) farMesh.setColorAt(f++, c);
      }
      const lod = new LOD();
      lod.position.set(cx, 0, cz);
      for (const [level, at] of [[mesh, 0], [farMesh, ROCK_NEAR]] as const) {
        if (!level.count) {
          lod.addLevel(new Object3D(), at);
          continue;
        }
        level.computeBoundingSphere();
        level.name = `boulders-${key}`;
        level.receiveShadow = true;
        lod.addLevel(level, at);
      }
      lod.addLevel(new Object3D(), ROCK_DRAW);
      lod.name = `boulders-lod-${key}`;
      group.add(lod);
    }
  }
}

/** A rounded, lumpy boulder (80 faces, or 20 for the far ones; smooth normals), a little darker in its hollows. */
function boulderShape(detail: 0 | 1): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, detail).deleteAttribute('normal').deleteAttribute('uv'));
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 0.8 + 0.3 * hash2(x * 3.1 + y * 1.7, z * 2.3 - y) + 0.08 * Math.sin(x * 4.0 + z * 3.0);
    pos.setXYZ(i, x * k, Math.max(y, -0.55) * k, z * k);
    const ao = 0.75 + 0.25 * (k - 0.8) / 0.38;
    colors.set([ao, ao, ao], i * 3);
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** GLSL shared by the bank and the boulders: wet and darker toward the waterline, weedy just above it. */
const WET = /* glsl */ `
float rWet = 1.0 - smoothstep( 0.0, 0.35, vRockY );
float rWeed = rWet * ( 1.0 - smoothstep( -0.1, 0.12, vRockY ) );
diffuseColor.rgb *= mix( 1.0, 0.55, rWet );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.75, 0.9, 0.55 ), rWeed );`;

function addBoulderWet(material: MeshStandardMaterial): void {
  patchMaterial(material, 'boulder-wet', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vRockY;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n{ vec4 rw = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\nrw = instanceMatrix * rw;\n#endif\nvRockY = ( modelMatrix * rw ).y; }',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRockY;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n{${WET}\n}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.6, 1.0 - smoothstep( 0.0, 0.25, vRockY ) );');
  });
}

/**
 * The bank's boulders: a Voronoi pattern along the shore, each cell a domed
 * boulder of its own tone with a dark crevice around it, its relief turned
 * into shading (surface gradient), fading to the average where the cells get
 * smaller than a few pixels.
 */
function addRiprapShader(material: MeshStandardMaterial): void {
  patchMaterial(material, 'riprap', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 rockUv;\nvarying vec2 vRockUv;\nvarying float vRockY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRockUv = rockUv;\nvRockY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec2 vRockUv;
varying float vRockY;
float rockH = 0.0;
vec2 rockHash2( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.xx + q.yz ) * q.zy );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
	// Cells about 0.65 m across, a little squashed across the slope.
	vec2 rp = vec2( vRockUv.x, vRockUv.y * 1.3 ) / 0.62;
	vec2 ip = floor( rp );
	vec2 fp = fract( rp );
	float f1 = 8.0;
	float f2 = 8.0;
	vec2 cell = vec2( 0.0 );
	for ( int j = -1; j <= 1; j++ ) {
		for ( int i = -1; i <= 1; i++ ) {
			vec2 g = vec2( float( i ), float( j ) );
			vec2 r = g + 0.1 + 0.8 * rockHash2( ip + g ) - fp;
			float d = dot( r, r );
			if ( d < f1 ) {
				f2 = f1;
				f1 = d;
				cell = ip + g;
			} else if ( d < f2 ) {
				f2 = d;
			}
		}
	}
	float edge = sqrt( f2 ) - sqrt( f1 ); // 0 in the crevice between two boulders
	float px = max( length( fwidth( rp ) ), 1e-4 );
	float near = 1.0 - smoothstep( 0.12, 0.4, px );
	vec2 ch = rockHash2( cell + 17.0 );
	float crevice = 1.0 - smoothstep( 0.0, 0.18 + px, edge );
	// Each boulder its own tone: grays and browns, the odd pale one.
	vec3 tone = mix( vec3( 0.78, 0.76, 0.74 ), vec3( 1.12, 1.04, 0.92 ), ch.x ) * ( 0.75 + 0.45 * ch.y );
	diffuseColor.rgb *= mix( vec3( 0.62 ), tone * mix( 0.85, 0.2, crevice ), near );
	rockH = sqrt( clamp( edge * 1.6, 0.0, 1.0 ) ) * 0.3 * near;
	${WET}
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
	vec3 sp = - vViewPosition;
	vec3 sx = dFdx( sp );
	vec3 sy = dFdy( sp );
	vec2 dh = vec2( dFdx( rockH ), dFdy( rockH ) );
	vec3 r1 = cross( sy, normal );
	vec3 r2 = cross( normal, sx );
	float det = dot( sx, r1 );
	normal = normalize( max( abs( det ), 1e-8 ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 ) );
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.6, 1.0 - smoothstep( 0.0, 0.25, vRockY ) );');
  });
}
