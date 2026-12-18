import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, normalize, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';
import { mirrorSurroundings } from './crescentGlass';
import { glassMaterial, orientedBox } from './towerKit';

/**
 * The Crescent Hotel as it stands (its shell was finished in 2024): a glass
 * disc as wide as its OSM footprint is long, standing on edge on a terraced
 * podium at the water's edge. An arch is cut out of the disc's lower half,
 * framed in pale metal; inside it, two glass towers with rounded inner
 * corners carry the arch's crown, leaving a tall opening between them. The
 * podium steps down toward the land in curved tiers with white slab edges and
 * glass balustrades, around a broad stepped plaza up to a glass hall under a
 * wavy metal canopy with a wooden soffit. After dark a blue LED line traces
 * the disc's rim, the arch and the canopy's edge.
 *
 * Proportions follow the owner's photographs measured against the footprint
 * (176 m long, 33 m deep): the disc's top stands about 143 m up (OSM says
 * 166 m, but the photos and the hotel's 32 storeys put it lower), the opening
 * is about 66 m wide between the towers and its crown about 99 m up.
 */

// The disc, in meters above the ground.
const TOP = 143;
/** The arch's inner edge is a half-ellipse springing at this height (hidden by the podium)... */
const SPRING = 18;
/** ...with this half-width and rise; below the springing line its legs drop straight down. */
const ARCH_A = 72.6;
const ARCH_B = 80.8;
/** The disc starts inside the podium. */
const CLIP = 16;
const TOWER_IN = 33; // the towers' inner faces, from the middle
const TOWER_RECESS = 3.5; // how far the towers sit back from the disc's faces
const CORNER = 4.5; // radius of their rounded inner corners
const FRAME = 2.2; // width of the arch's metal frame on the faces
const FRAME_OUT = 0.4; // how far it stands proud of the glass
const TRIM = 0.9; // the rim's metal edge on the faces
const TRIM_OUT = 0.25;
const DISC_COLUMN = 1.45; // meters between the disc's mullions
const TOWER_COLUMN = 2.2;

// The podium.
const DECK0 = 7; // the ground floor's roof terrace, where the bridge arrives
const DECK1 = 12.5;
const DECK2 = 18; // the terrace in front of the glass hall
const ROOF_IN = 31; // the canopy's height where it meets the disc
const STEPS = 20;
const STAIR_HALF = 30; // the stepped plaza's half-width
const STAIR_FRONT = -80; // its foot (v) on the ground floor's terrace...
const STAIR_BACK = -44; // ...and its head at the hall terrace
const LANDING = 3.5; // depth of the landings between its flights

/** The local frame: u along the disc, v across it (positive toward the sea), y up from the ground. */
interface Frame {
  c: V2;
  a: V2;
  n: V2;
  g: number;
}

const at = (f: Frame, u: number, y: number, v: number): V3 => [f.c[0] + f.a[0] * u + f.n[0] * v, f.g + y, f.c[1] + f.a[1] * u + f.n[1] * v];
const dir = (f: Frame, du: number, dy: number, dv: number): V3 => normalize([f.a[0] * du + f.n[0] * dv, dy, f.a[1] * du + f.n[1] * dv]);
const plan = (f: Frame, [u, v]: V2): V2 => [f.c[0] + f.a[0] * u + f.n[0] * v, f.c[1] + f.a[1] * u + f.n[1] * v];
const local = (f: Frame, [x, z]: V2): V2 => {
  const dx = x - f.c[0];
  const dz = z - f.c[1];
  return [dx * f.a[0] + dz * f.a[1], dx * f.n[0] + dz * f.n[1]];
};
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** The canopy's front edge: high over the entrance, dipping to either side, lifting again at the tips. */
const eaveHeight = (u: number) => 21 + 9 * Math.exp(-((u / 34) ** 2)) + 4 * smoothstep(64, 100, Math.abs(u));
const fasciaDepth = (u: number) => 1.0 + 1.0 * Math.exp(-((u / 40) ** 2));
/** Height of the arch's inner edge above u (the springing line outside the ellipse). */
const intradosAt = (u: number) => SPRING + ARCH_B * Math.sqrt(Math.max(0, 1 - (u / ARCH_A) ** 2));

/**
 * A rounded plan in (u, v): a superellipse reaching `front` toward the land
 * (negative v) and `back` toward the sea. A notch pulls the front back to
 * v = -notch.v between u = -notch.w and notch.w (for the stepped plaza).
 * Samples share their angles for equal `n`, so rings can be paired up.
 */
function blob(A: number, front: number, back: number, p: number, n: number, notch?: { w: number; v: number }): V2[] {
  const se = (c: number) => Math.sign(c) * Math.pow(Math.abs(c), 2 / p);
  const frontAt = (u: number) => -front * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u) / A, p)), 1 / p);
  const out: V2[] = [];
  let notched = false;
  for (let i = 0; i < n; i++) {
    const t = -Math.PI + (2 * Math.PI * i) / n;
    const s = Math.sin(t);
    const u = A * se(Math.cos(t));
    const v = (s < 0 ? front : back) * se(s);
    if (notch && s < 0 && Math.abs(u) < notch.w) {
      if (!notched) out.push([-notch.w, frontAt(notch.w)], [-notch.w, -notch.v], [notch.w, -notch.v], [notch.w, frontAt(notch.w)]);
      notched = true;
      continue;
    }
    out.push([u, v]);
  }
  return out;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Triangles for curtain-wall glass with the `facade` attribute that
 * {@link glassMaterial} reads (mullion column, meters up, unused, seed).
 */
class GlassBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly fac: number[] = [];
  constructor(private readonly seed: number) {}

  tri(p: V3[], n: V3[], f: V2[]): void {
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    if (Math.hypot(c[0], c[1], c[2]) < 1e-9) return;
    const avg: V3 = [n[0][0] + n[1][0] + n[2][0], n[0][1] + n[1][1] + n[2][1], n[0][2] + n[1][2] + n[2][2]];
    for (const k of dot(c, avg) < 0 ? [0, 2, 1] : [0, 1, 2]) {
      this.pos.push(...p[k]);
      this.nor.push(...n[k]);
      this.fac.push(f[k][0], f[k][1], 0, this.seed);
    }
  }

  quad(p: V3[], n: V3[], f: V2[]): void {
    this.tri([p[0], p[1], p[2]], [n[0], n[1], n[2]], [f[0], f[1], f[2]]);
    this.tri([p[0], p[2], p[3]], [n[0], n[2], n[3]], [f[0], f[2], f[3]]);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('facade', new Float32BufferAttribute(this.fac, 4));
    g.computeBoundingSphere();
    return g;
  }
}

/** Gives a MeshBuilder's walls the `facade` attribute from their uvs (meters along, world height). */
function withFacade(g: BufferGeometry, column: number, ground: number, seed: number): BufferGeometry {
  const uv = g.getAttribute('uv');
  const fac = new Float32Array(uv.count * 4);
  for (let i = 0; i < uv.count; i++) {
    fac[i * 4] = uv.getX(i) / column;
    fac[i * 4 + 1] = uv.getY(i) - ground;
    fac[i * 4 + 3] = seed;
  }
  g.setAttribute('facade', new Float32BufferAttribute(fac, 4));
  return g;
}

interface SurfaceGlsl {
  /** Runs after the base color; may set float variables used by the other parts. */
  color?: string;
  roughness?: string;
  metalness?: string;
  emissive?: string;
}

/**
 * Fine surface detail painted in the shader from the mesh's uvs (meters):
 * panel joints, fins, slats, seams, and lights after dark.
 */
function surface(material: MeshStandardMaterial, key: string, glsl: SurfaceGlsl, tagged = false): MeshStandardMaterial {
  patchMaterial(material, `crescent-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vPUv;${tagged ? '\nattribute vec4 tag;\nvarying vec4 vPTag;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPUv = uv;${tagged ? '\nvPTag = tag;' : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vPUv;
${tagged ? 'varying vec4 vPTag;' : ''}
float pHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
// 1 on a line every 'period' meters, 'hw' wide either side; fades to its average coverage far away.
float pLine( float x, float period, float hw ) {
	float fw = max( fwidth( x ), 1e-4 );
	float d = abs( fract( x / period + 0.5 ) - 0.5 ) * period;
	float l = 1.0 - smoothstep( hw - fw * 0.5, hw + fw * 0.5, d );
	return mix( l, min( 2.0 * hw / period, 1.0 ), smoothstep( 0.25, 0.6, fw / period ) );
}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${glsl.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${glsl.roughness ?? ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${glsl.metalness ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nif ( cityLights > 0.0 ) {\n${glsl.emissive ?? ''}\n}`);
  });
  return material;
}

function materials() {
  return {
    // The disc: pale blue-gray mirror glass in a fine grid of thin dark lines. The hotel hasn't
    // opened, so only a few rooms are lit after dark.
    disc: glassMaterial({ tint: 0xa3afba, floor: 3.4, occupancy: 0.035, warmth: 0.75, frame: [0.17, 0.19, 0.22], seamless: 0.2, band: 0.05, mullion: 0.04 }),
    // The towers inside the arch: bigger, bluer panes between heavy dark floor bands.
    tower: glassMaterial({ tint: 0x7393b2, floor: 4.2, occupancy: 0.1, warmth: 0.75, frame: [0.07, 0.08, 0.09], band: 0.13, mullion: 0.025 }),
    // The podium's glass: dark green-gray, shops and halls lit warm after dark.
    podium: glassMaterial({ tint: 0x56676a, floor: 5.5, occupancy: 0.55, warmth: 0.85, frame: [0.13, 0.14, 0.14], seamless: 0.1 }),
    // Pale champagne metal: the sides of the arch's frame and of the rim's edge, the canopy's fascia.
    metal: surface(new MeshStandardMaterial({ color: 0xdad6ce, metalness: 0.65, roughness: 0.32 }), 'metal', {
      color: 'diffuseColor.rgb *= 1.0 - 0.3 * max( pLine( vPUv.x, 3.0, 0.02 ), pLine( vPUv.y, 1.6, 0.02 ) );',
    }),
    // The arch's underside: duller metal panels, in shadow most of the day.
    soffit: surface(new MeshStandardMaterial({ color: 0x8d887f, metalness: 0.3, roughness: 0.5 }), 'soffit', {
      color: 'diffuseColor.rgb *= 1.0 - 0.3 * max( pLine( vPUv.x, 2.9, 0.025 ), pLine( vPUv.y, 4.1, 0.025 ) );',
    }),
    // The faces of the rim's edge and the arch's frame, and a strip on the canopy's fascia: pale
    // metal by day; after dark a blue LED line runs along one edge (uv.y = meters from it). Far
    // away the line widens to stay a couple of pixels wide, dimming a little as it does.
    led: surface(new MeshStandardMaterial({ color: 0xdad6ce, metalness: 0.65, roughness: 0.32 }), 'led', {
      color: 'diffuseColor.rgb *= 1.0 - 0.3 * max( pLine( vPUv.x, 3.0, 0.02 ), pLine( vPUv.y - 0.8, 1.6, 0.02 ) );',
      emissive: /* glsl */ `float pPx = max( fwidth( vPUv.y ), 1e-4 );
	float pCore = clamp( 1.8 * pPx, 0.3, 1.0 );
	float pLed = 1.0 - smoothstep( pCore - pPx * 0.5, pCore + pPx * 0.5, vPUv.y );
	totalEmissiveRadiance += vec3( 0.06, 0.28, 1.0 ) * 0.6 * pLed * sqrt( 0.3 / pCore ) * cityLights;`,
    }),
    beacon: surface(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }), 'beacon', {
      emissive: 'totalEmissiveRadiance += vec3( 1.0, 0.96, 0.92 ) * 3.0 * cityLights;',
    }),
    // White slab edges, uplit warm after dark.
    white: surface(new MeshStandardMaterial({ color: 0xe7e3db, roughness: 0.5 }), 'white', {
      color: 'diffuseColor.rgb *= 1.0 - 0.2 * pLine( vPUv.x, 2.4, 0.012 );',
      emissive: 'totalEmissiveRadiance += vec3( 1.0, 0.8, 0.56 ) * 0.055 * clamp( cityLights / 0.5, 0.0, 1.0 );',
    }),
    // The ground floor: dark glass behind pairs of slender red-bronze fins.
    louver: surface(new MeshStandardMaterial({ color: 0xffffff, metalness: 0.8, roughness: 0.1 }), 'louver', {
      color: /* glsl */ `float pFin = max( pLine( vPUv.x, 2.2, 0.14 ), pLine( vPUv.x - 0.62, 2.2, 0.14 ) );
	diffuseColor.rgb = mix( vec3( 0.13, 0.15, 0.16 ), vec3( 0.4, 0.18, 0.1 ), pFin );`,
      roughness: 'roughnessFactor = mix( 0.1, 0.55, pFin );',
      metalness: 'metalnessFactor = mix( 0.8, 0.3, pFin );',
      emissive: `totalEmissiveRadiance += vec3( 1.0, 0.72, 0.42 ) * ( 0.004 + 0.016 * pHash( vec2( floor( vPUv.x / 2.2 ), 3.0 ) ) ) * ( 1.0 - pFin ) * cityLights;`,
    }),
    // The canopy's underside: warm wood slats, with a row of downlights after dark.
    wood: surface(new MeshStandardMaterial({ color: 0x9a6446, roughness: 0.75 }), 'wood', {
      color: 'diffuseColor.rgb *= ( 0.85 + 0.3 * pHash( vec2( floor( vPUv.x / 0.32 ), 7.0 ) ) ) * ( 1.0 - 0.5 * pLine( vPUv.x, 0.32, 0.035 ) );',
      emissive: /* glsl */ `vec2 pDl = vec2( ( fract( vPUv.x / 3.2 + 0.5 ) - 0.5 ) * 3.2, vPUv.y - 2.4 );
	float pSpot = 1.0 - smoothstep( 0.1, 0.17, length( pDl ) );
	totalEmissiveRadiance += ( vec3( 1.0, 0.82, 0.6 ) * pSpot * 3.0 + diffuseColor.rgb * 0.12 ) * cityLights;`,
    }),
    // The canopy's top: gray-green standing-seam metal.
    roof: surface(new MeshStandardMaterial({ color: 0x9ea6a2, metalness: 0.5, roughness: 0.38 }), 'roof', {
      color: 'diffuseColor.rgb *= 1.0 + 0.22 * pLine( vPUv.x, 0.6, 0.025 );',
    }),
    // Pale concrete paving on the terraces and steps; the risers glow under each tread after dark.
    paving: surface(
      new MeshStandardMaterial({ color: 0xbdb7ab, roughness: 0.9 }),
      'paving',
      {
        color: /* glsl */ `bool pRiser = vPTag.x > 0.5;
	float pJ = pRiser ? pLine( vPUv.x, 1.2, 0.01 ) : max( pLine( vPUv.x, 1.2, 0.008 ), pLine( vPUv.y, 0.6, 0.008 ) );
	diffuseColor.rgb *= ( 0.94 + 0.1 * pHash( floor( vPUv / vec2( 1.2, 0.6 ) ) ) ) * ( 1.0 - 0.25 * pJ );`,
        emissive: 'if ( pRiser ) totalEmissiveRadiance += vec3( 1.0, 0.84, 0.62 ) * smoothstep( vPTag.y - 0.14, vPTag.y - 0.04, vPUv.y ) * 0.35 * cityLights;',
      },
      true,
    ),
    dark: new MeshStandardMaterial({ color: 0x2c3032, metalness: 0.6, roughness: 0.35 }),
    railing: new MeshStandardMaterial({ color: 0xa9c2bb, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.3, depthWrite: false, side: DoubleSide }),
  };
}

/**
 * Also returns the podium's outline and the height of its first terrace (where
 * the bridge arrives), for the plaza around it.
 */
export function createCrescentHotel(hotel: LandmarkData['crescentHotel'], terrain: Terrain): { group: Group; footprints: Footprint[]; podium: V2[]; deckY: number } {
  const group = new Group();
  group.name = 'crescent-hotel';
  const ring = toV2(hotel.ring);
  const box = orientedBox(ring);
  // v grows toward the sea (south): the stepped front faces the land and the Crescent Mall.
  let a: V2 = box.axis;
  if (a[0] < 0) a = [-a[0], -a[1]];
  let n: V2 = [-a[1], a[0]];
  if (n[1] < 0) n = [-n[0], -n[1]];
  const f: Frame = { c: box.center, a, n, g: terrain.minHeightUnder(hotel.ring) - 0.3 };
  const R = box.half[0];
  const hd = box.half[1];
  const mats = materials();
  addSkyReflection(mats.metal, 0.7);
  addSkyReflection(mats.led, 0.7);
  mirrorSurroundings(mats.disc, 'disc', n, 3.4, { nightLights: 0.55 });
  mirrorSurroundings(mats.tower, 'tower', n, 4.2, { nightLights: 0.8 });
  // The podium's halls after dark: warm and dim, not white.
  patchMaterial(mats.podium, 'crescent-podium-night', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n\ttotalEmissiveRadiance *= vec3( 0.42, 0.33, 0.22 );');
  });

  const add = (geometry: BufferGeometry, material: MeshStandardMaterial, name: string, shadow = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Pale metal and the LED-lined trims are shared by the disc and the canopy.
  const metal = new MeshBuilder();
  metal.floodlit = false;
  const led = new MeshBuilder();
  led.floodlit = false;
  const disc = buildDisc(f, R, hd, metal, led);
  add(disc.glass, mats.disc, 'crescent-disc');
  add(disc.towers, mats.tower, 'crescent-towers');
  add(disc.soffit, mats.soffit, 'crescent-arch-soffit');
  add(disc.beacon, mats.beacon, 'crescent-beacon', false);

  const podium = buildPodium(f, metal, led);
  add(podium.glass, mats.podium, 'crescent-podium-glass');
  add(podium.white, mats.white, 'crescent-podium-slabs');
  add(podium.louver, mats.louver, 'crescent-podium-base');
  add(podium.paving, mats.paving, 'crescent-terraces');
  add(podium.wood, mats.wood, 'crescent-soffit', false);
  add(podium.roof, mats.roof, 'crescent-canopy');
  add(podium.dark, mats.dark, 'crescent-portal');
  add(podium.railing, mats.railing, 'crescent-railings', false);
  add(metal.build(), mats.metal, 'crescent-metal');
  add(led.build(), mats.led, 'crescent-trims', false);

  return { group, footprints: [footprintFromRing(podium.outline)], podium: podium.outline, deckY: f.g + DECK0 };
}

interface Edge {
  u: number;
  y: number;
  /** Unit normal in (u, y). */
  nu: number;
  ny: number;
  /** Meters along the curve. */
  s: number;
}

function withLength(pts: Omit<Edge, 's'>[]): Edge[] {
  let s = 0;
  return pts.map((p, i) => {
    if (i > 0) s += Math.hypot(p.u - pts[i - 1].u, p.y - pts[i - 1].y);
    return { ...p, s };
  });
}

function buildDisc(f: Frame, R: number, hd: number, metal: MeshBuilder, led: MeshBuilder) {
  const yc = TOP - R;
  // The rim: from the right side inside the podium, over the top, down to the left. Normals point out.
  const phi0 = Math.asin((CLIP - yc) / R);
  const rimN = 180;
  const rim = withLength(
    Array.from({ length: rimN + 1 }, (_, i) => {
      const phi = phi0 + ((Math.PI - 2 * phi0) * i) / rimN;
      return { u: R * Math.cos(phi), y: yc + R * Math.sin(phi), nu: Math.cos(phi), ny: Math.sin(phi) };
    }),
  );
  // The arch's inner edge, left to right; normals point into the opening.
  const archN = 96;
  const arch = withLength([
    { u: -ARCH_A, y: CLIP, nu: 1, ny: 0 },
    ...Array.from({ length: archN + 1 }, (_, i) => {
      const t = Math.PI * (1 - i / archN);
      const ou = ARCH_B * Math.cos(t);
      const oy = ARCH_A * Math.sin(t);
      const l = Math.hypot(ou, oy);
      return { u: ARCH_A * Math.cos(t), y: SPRING + ARCH_B * Math.sin(t), nu: -ou / l, ny: -oy / l };
    }),
    { u: ARCH_A, y: CLIP, nu: -1, ny: 0 },
  ]);

  // Glass: the two faces, the rim around them.
  const glass = new GlassBuilder(TOP);
  const contour = [...rim.map((p) => new Vector2(p.u, p.y)), ...arch.map((p) => new Vector2(p.u, p.y))];
  const tris = ShapeUtils.triangulateShape(contour, []);
  for (const side of [-1, 1]) {
    const nrm = dir(f, 0, 0, side);
    for (const t of tris) {
      const q = t.map((k) => contour[k]);
      glass.tri(
        q.map((p) => at(f, p.x, p.y, side * hd)),
        [nrm, nrm, nrm],
        q.map((p): V2 => [p.x / DISC_COLUMN, p.y]),
      );
    }
  }
  for (let i = 0; i < rim.length - 1; i++) {
    const p = rim[i];
    const q = rim[i + 1];
    const np = dir(f, p.nu, p.ny, 0);
    const nq = dir(f, q.nu, q.ny, 0);
    glass.quad(
      [at(f, p.u, p.y, -hd), at(f, q.u, q.y, -hd), at(f, q.u, q.y, hd), at(f, p.u, p.y, hd)],
      [np, nq, nq, np],
      [[-hd / DISC_COLUMN, CLIP + p.s], [-hd / DISC_COLUMN, CLIP + q.s], [hd / DISC_COLUMN, CLIP + q.s], [hd / DISC_COLUMN, CLIP + p.s]],
    );
  }

  // Metal: the arch's soffit (through the whole depth, out to the frames), the frames, the rim's edge.
  const soffit = new MeshBuilder();
  soffit.floodlit = false;
  const soffitHalf = hd + FRAME_OUT;
  for (let i = 0; i < arch.length - 1; i++) {
    const p = arch[i];
    const q = arch[i + 1];
    const np = dir(f, p.nu, p.ny, 0);
    const nq = dir(f, q.nu, q.ny, 0);
    const a0 = at(f, p.u, p.y, -soffitHalf);
    const a1 = at(f, q.u, q.y, -soffitHalf);
    const b1 = at(f, q.u, q.y, soffitHalf);
    const b0 = at(f, p.u, p.y, soffitHalf);
    const facing = dir(f, p.nu + q.nu, p.ny + q.ny, 0);
    soffit.triangle(a0, a1, b1, np, nq, nq, [p.s, -soffitHalf], [q.s, -soffitHalf], [q.s, soffitHalf], facing);
    soffit.triangle(a0, b1, b0, np, nq, np, [p.s, -soffitHalf], [q.s, soffitHalf], [p.s, soffitHalf], facing);
    for (const side of [-1, 1]) {
      const vf = side * (hd + FRAME_OUT);
      const face = dir(f, 0, 0, side);
      // The frame's face, from the inner edge out over the glass (its LED line along the inner edge)...
      const out = (e: Edge, w: number, v: number) => at(f, e.u - e.nu * w, e.y - e.ny * w, v);
      led.face([out(p, 0, vf), out(q, 0, vf), out(q, FRAME, vf), out(p, FRAME, vf)], face, [[p.s, 0], [q.s, 0], [q.s, FRAME], [p.s, FRAME]]);
      // ...and its outer side, down to the glass.
      metal.face(
        [out(p, FRAME, side * hd), out(q, FRAME, side * hd), out(q, FRAME, vf), out(p, FRAME, vf)],
        dir(f, -(p.nu + q.nu), -(p.ny + q.ny), 0),
        [[p.s, 0], [q.s, 0], [q.s, FRAME_OUT], [p.s, FRAME_OUT]],
      );
    }
  }
  for (let i = 0; i < rim.length - 1; i++) {
    const p = rim[i];
    const q = rim[i + 1];
    const radial = (e: Edge, r: number, v: number) => at(f, e.nu * r, yc + e.ny * r, v);
    const out = dir(f, p.nu + q.nu, p.ny + q.ny, 0);
    const inward = dir(f, -(p.nu + q.nu), -(p.ny + q.ny), 0);
    for (const side of [-1, 1]) {
      const vt = side * (hd + TRIM_OUT);
      const face = dir(f, 0, 0, side);
      const r0 = R + 0.05;
      const r1 = R - TRIM;
      led.face([radial(p, r0, vt), radial(q, r0, vt), radial(q, r1, vt), radial(p, r1, vt)], face, [[p.s, 0], [q.s, 0], [q.s, TRIM], [p.s, TRIM]]);
      metal.face([radial(p, r0, side * hd), radial(q, r0, side * hd), radial(q, r0, vt), radial(p, r0, vt)], out, [[p.s, 0], [q.s, 0], [q.s, TRIM_OUT], [p.s, TRIM_OUT]]);
      metal.face([radial(p, r1, side * hd), radial(q, r1, side * hd), radial(q, r1, vt), radial(p, r1, vt)], inward, [[p.s, 0], [q.s, 0], [q.s, TRIM_OUT], [p.s, TRIM_OUT]]);
    }
  }

  // The aircraft-warning light on top.
  const beacon = new MeshBuilder();
  beacon.floodlit = false;
  const top = at(f, 0, TOP, 0);
  beacon.box(top[0], top[2], top[1] - 0.2, top[1] + 1.2, 1.4, 1.4, Math.atan2(f.a[1], f.a[0]));

  // The towers inside the arch: plans in (u, v) from the leg to the rounded inner corners and back.
  const towers = new GlassBuilder(TOP + 7);
  const vt = hd - TOWER_RECESS;
  for (const sign of [-1, 1]) {
    const pts: V2[] = [];
    const line = (from: V2, to: V2) => {
      const k = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 1.5));
      for (let i = 0; i < k; i++) pts.push([from[0] + ((to[0] - from[0]) * i) / k, from[1] + ((to[1] - from[1]) * i) / k]);
    };
    const arc = (cu: number, cv: number, a0: number, a1: number) => {
      for (let i = 0; i < 8; i++) {
        const t = a0 + ((a1 - a0) * i) / 8;
        pts.push([cu + CORNER * Math.cos(t), cv + CORNER * Math.sin(t)]);
      }
    };
    const ci = TOWER_IN + CORNER;
    line([ARCH_A, -vt], [ci, -vt]);
    arc(ci, -vt + CORNER, -Math.PI / 2, -Math.PI);
    line([TOWER_IN, -vt + CORNER], [TOWER_IN, vt - CORNER]);
    arc(ci, vt - CORNER, Math.PI, Math.PI / 2);
    line([ci, vt], [ARCH_A, vt]);
    pts.push([ARCH_A, vt]);
    const plan2 = pts.map(([u, v]): V2 => [u * sign, v]);
    // Outward normals in plan from the neighbours (the corners are rounded, so this stays smooth).
    const normals = plan2.map((_, i) => {
      const p = plan2[Math.max(i - 1, 0)];
      const q = plan2[Math.min(i + 1, plan2.length - 1)];
      return dir(f, -(q[1] - p[1]) * sign, 0, (q[0] - p[0]) * sign);
    });
    let s = 0;
    for (let i = 0; i < plan2.length - 1; i++) {
      const [pu, pv] = plan2[i];
      const [qu, qv] = plan2[i + 1];
      const len = Math.hypot(qu - pu, qv - pv);
      const tp = intradosAt(pu) + 1;
      const tq = intradosAt(qu) + 1;
      const c0 = s / TOWER_COLUMN;
      const c1 = (s + len) / TOWER_COLUMN;
      towers.quad(
        [at(f, pu, CLIP, pv), at(f, qu, CLIP, qv), at(f, qu, tq, qv), at(f, pu, tp, pv)],
        [normals[i], normals[i + 1], normals[i + 1], normals[i]],
        [[c0, CLIP], [c1, CLIP], [c1, tq], [c0, tp]],
      );
      s += len;
    }
  }

  return { glass: glass.build(), towers: towers.build(), soffit: soffit.build(), beacon: beacon.build() };
}

function buildPodium(f: Frame, metal: MeshBuilder, led: MeshBuilder) {
  const g = f.g;
  const toWorld = (pts: V2[]) => {
    const w = pts.map((p) => plan(f, p));
    return ringArea(w) < 0 ? w.reverse() : w;
  };
  const l0 = toWorld(blob(100, 84, 44, 2.1, 160));
  const l1 = toWorld(blob(96, 72, 38, 2.3, 160, { w: STAIR_HALF, v: 50 }));
  const l2 = toWorld(blob(93, 58, 33, 2.5, 160, { w: STAIR_HALF, v: -STAIR_BACK }));
  // The glass hall, the canopy's edge and the ring inside the disc where the canopy ends share their sampling.
  const N = 192;
  const hallL = blob(90, 39.5, 27.5, 2.6, N);
  const eaveL = blob(100, 45.5, 33, 2.6, N);
  const innerL = blob(78, 14, 14, 4, N);
  const flip = ringArea(hallL.map((p) => plan(f, p))) < 0;
  const ordered = (pts: V2[]) => (flip ? pts.slice().reverse() : pts);
  const hall = ordered(hallL);
  const eave = ordered(eaveL);
  const inner = ordered(innerL);

  const white = new MeshBuilder();
  const louver = new MeshBuilder();
  const glassB = new MeshBuilder();
  const paving = new MeshBuilder();
  const wood = new MeshBuilder();
  const roof = new MeshBuilder();
  const dark = new MeshBuilder();
  const railing = new MeshBuilder();
  for (const b of [white, louver, glassB, paving, wood, roof, dark, railing]) b.floodlit = false;
  paving.tag = [0, 0, 0, 0];

  /** Glass balustrades along a terrace edge, left open where the steps arrive. */
  const balustrade = (edge: V2[], y: number, open: boolean) => {
    const r = offsetRing(edge, 0.45);
    for (let i = 0; i < r.length; i++) {
      const p = r[i];
      const q = r[(i + 1) % r.length];
      const [pu, pv] = local(f, p);
      const [qu, qv] = local(f, q);
      if (open && Math.abs(pu) < STAIR_HALF + 0.6 && Math.abs(qu) < STAIR_HALF + 0.6 && pv < -40 && qv < -40) continue;
      railing.wall(p[0], p[1], q[0], q[1], g + y, g + y + 1.1, g + y, g + y + 1.1);
    }
  };
  /** A white slab edge standing out `out` meters, with its underside. */
  const slab = (edge: V2[], y0: number, y1: number, out: number) => {
    const o = offsetRing(edge, out);
    white.prism(o, g + y0, g + y1);
    white.cap(o, g + y0, false, [edge]);
    return o;
  };

  // Ground floor: fins over dark glass, a white edge, the terrace on its roof.
  louver.prism(l0, g, g + DECK0 - 1.1);
  const e0 = slab(l0, DECK0 - 1.1, DECK0, 0.35);
  paving.cap(e0, g + DECK0, true, [l1]);
  balustrade(l0, DECK0, false);
  // Two glazed tiers with cantilevered white edges.
  glassB.prism(l1, g + DECK0, g + DECK1 - 1.1);
  const e1 = slab(l1, DECK1 - 1.1, DECK1, 0.6);
  paving.cap(e1, g + DECK1, true, [l2]);
  balustrade(l1, DECK1, true);
  glassB.prism(l2, g + DECK1, g + DECK2 - 1.1);
  const e2 = slab(l2, DECK2 - 1.1, DECK2, 0.6);
  const hallW = hall.map((p) => plan(f, p));
  paving.cap(e2, g + DECK2, true, [hallW]);
  balustrade(l2, DECK2, true);

  // The stepped plaza from the ground floor's terrace up to the hall, its treads bowed toward the land.
  const rise = (DECK2 - DECK0) / STEPS;
  const cols = 24;
  // Four flights of five steps with deeper landings between them.
  const tread = (STAIR_BACK - STAIR_FRONT - 3 * LANDING) / (STEPS - 3);
  const frontAt = (k: number, u: number) =>
    STAIR_FRONT + k * tread + (LANDING - tread) * Math.min(Math.floor(k / 5), 3) - 3 * (1 - (u / STAIR_HALF) ** 2) * (1 - k / STEPS);
  for (let k = 0; k < STEPS; k++) {
    const y = DECK0 + rise * (k + 1);
    for (let j = 0; j < cols; j++) {
      const u0 = -STAIR_HALF + (2 * STAIR_HALF * j) / cols;
      const u1 = -STAIR_HALF + (2 * STAIR_HALF * (j + 1)) / cols;
      const f0 = frontAt(k, u0);
      const f1 = frontAt(k, u1);
      const b0 = frontAt(k + 1, u0);
      const b1 = frontAt(k + 1, u1);
      paving.tag = [0, 0, 0, 0];
      paving.face([at(f, u0, y, f0), at(f, u1, y, f1), at(f, u1, y, b1), at(f, u0, y, b0)], [0, 1, 0], [[u0, f0], [u1, f1], [u1, b1], [u0, b0]]);
      paving.tag = [1, g + y, 0, 0];
      const facing = dir(f, f1 - f0, 0, -(u1 - u0));
      paving.face(
        [at(f, u0, y - rise, f0), at(f, u1, y - rise, f1), at(f, u1, y, f1), at(f, u0, y, f0)],
        facing,
        [[u0, g + y - rise], [u1, g + y - rise], [u1, g + y], [u0, g + y]],
      );
    }
    // The open ends of the treads.
    paving.tag = [0, 0, 0, 0];
    for (const side of [-1, 1]) {
      const u = side * STAIR_HALF;
      const fv = frontAt(k, u);
      const bv = frontAt(k + 1, u);
      paving.face([at(f, u, DECK0, fv), at(f, u, DECK0, bv), at(f, u, y, bv), at(f, u, y, fv)], dir(f, side, 0, 0), [[fv, g + DECK0], [bv, g + DECK0], [bv, g + y], [fv, g + y]]);
    }
  }

  // The glass hall under the canopy, with a dark portal over the main doors.
  const eaveTop = eave.map(([u]) => eaveHeight(u));
  const eaveBottom = eave.map(([u], i) => eaveTop[i] - fasciaDepth(u));
  const hallTop = eaveBottom.map((y) => y + 0.9);
  let s = 0;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const p = plan(f, hall[i]);
    const q = plan(f, hall[j]);
    glassB.wall(p[0], p[1], q[0], q[1], g + DECK2, g + hallTop[i], g + DECK2, g + hallTop[j], s);
    s += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  const portalV = -39.5 - 0.7;
  const angle = Math.atan2(f.a[1], f.a[0]);
  for (const side of [-1, 1]) {
    const c = at(f, side * 8.4, 0, portalV);
    dark.box(c[0], c[2], g + DECK2, g + DECK2 + 8.6, 0.9, 1.4, angle);
  }
  {
    const c = at(f, 0, 0, portalV);
    dark.box(c[0], c[2], g + DECK2 + 7.6, g + DECK2 + 8.6, 17.7, 1.4, angle);
  }

  // The canopy: fascia, wooden soffit back to the glass, and the roof rising from the edge to the disc.
  const eaveW = eave.map((p) => plan(f, p));
  s = 0;
  const eaveS: number[] = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const p = eaveW[i];
    const q = eaveW[j];
    eaveS.push(s);
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    metal.wall(p[0], p[1], q[0], q[1], g + eaveBottom[i], g + eaveTop[i], g + eaveBottom[j], g + eaveTop[j], s);
    const h0 = plan(f, hall[i]);
    const h1 = plan(f, hall[j]);
    const d0 = Math.hypot(h0[0] - p[0], h0[1] - p[1]);
    const d1 = Math.hypot(h1[0] - q[0], h1[1] - q[1]);
    wood.face(
      [[p[0], g + eaveBottom[i], p[1]], [q[0], g + eaveBottom[j], q[1]], [h1[0], g + hallTop[j], h1[1]], [h0[0], g + hallTop[i], h0[1]]],
      [0, -1, 0],
      [[s, 0], [s + len, 0], [s + len, d1], [s, d0]],
    );
    s += len;
  }
  const perimeter = s;
  // A strip along the fascia's lower edge carries its blue line.
  const ledRing = offsetRing(eaveW, 0.03);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const p = ledRing[i];
    const q = ledRing[j];
    const outward: V3 = [q[1] - p[1], 0, -(q[0] - p[0])];
    const s0 = eaveS[i];
    const s1 = j === 0 ? perimeter : eaveS[j];
    led.face(
      [[p[0], g + eaveBottom[i], p[1]], [q[0], g + eaveBottom[j], q[1]], [q[0], g + eaveBottom[j] + 0.6, q[1]], [p[0], g + eaveBottom[i] + 0.6, p[1]]],
      outward,
      [[s0, 0], [s1, 0], [s1, 0.6], [s0, 0.6]],
    );
  }
  const K = 6;
  const grid: V3[][] = [];
  for (let k = 0; k <= K; k++) {
    const t = k / K;
    grid.push(
      eave.map(([eu, ev], i) => {
        const [iu, iv] = inner[i];
        return at(f, eu + (iu - eu) * t, eaveTop[i] + (ROOF_IN - eaveTop[i]) * t, ev + (iv - ev) * t);
      }),
    );
  }
  const normalAt = (k: number, i: number): V3 => {
    const along = sub(grid[k][(i + 1) % N], grid[k][(i - 1 + N) % N]);
    const across = sub(grid[Math.min(k + 1, K)][i], grid[Math.max(k - 1, 0)][i]);
    let nrm = cross(across, along);
    if (nrm[1] < 0) nrm = [-nrm[0], -nrm[1], -nrm[2]];
    const l = Math.hypot(nrm[0], nrm[1], nrm[2]);
    return l > 1e-9 ? [nrm[0] / l, nrm[1] / l, nrm[2] / l] : [0, 1, 0];
  };
  const normals = grid.map((row, k) => row.map((_, i) => normalAt(k, i)));
  for (let k = 0; k < K; k++) {
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const us = eaveS[i];
      const ue = j === 0 ? perimeter : eaveS[j];
      const uvs = (kk: number, u: number): V2 => [u, (kk / K) * 30];
      roof.triangle(grid[k][i], grid[k][j], grid[k + 1][j], normals[k][i], normals[k][j], normals[k + 1][j], uvs(k, us), uvs(k, ue), uvs(k + 1, ue), [0, 1, 0]);
      roof.triangle(grid[k][i], grid[k + 1][j], grid[k + 1][i], normals[k][i], normals[k + 1][j], normals[k + 1][i], uvs(k, us), uvs(k + 1, ue), uvs(k + 1, us), [0, 1, 0]);
    }
  }
  roof.cap(inner.map((p) => plan(f, p)), g + ROOF_IN, true);

  return {
    outline: e0,
    glass: withFacade(glassB.build(), 1.6, g, 31),
    white: white.build(),
    louver: louver.build(),
    paving: paving.build(),
    wood: wood.build(),
    roof: roof.build(),
    dark: dark.build(),
    railing: railing.build(),
  };
}
