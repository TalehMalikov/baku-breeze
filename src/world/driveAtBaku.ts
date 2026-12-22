import {
  BufferAttribute,
  Group,
  Matrix3,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { STOP_LAYOUT, type BusStopsData } from '../data/busStopsData';
import type { CityData } from '../data/cityData';
import type { PropsData } from '../data/propsData';
import { addFarShadow, type FarShadow } from '../render/farShadow';
import { addLampLight } from '../render/lampLight';
import { addBounce, addHaze, cityLightUniforms, patchMaterial } from '../render/patches';
import { addSnow } from '../render/snowCover';
import { prepareSnowKerbs } from './snowKerbs';
import { QUALITY } from '../render/quality';
import { compileFor } from '../render/warmUp';
import { AZADLIQ_OUTLINE, onAzadliqAvenue } from './azadliqLayout';
import { setDrapeHole } from './drape';
import { makeDabArea, type DabArea } from './driveAtBakuArea';
import { DAB_CLOSED, DAB_OUTLINE, DAB_ROADS } from './driveAtBakuOutline';
import { DAB_REGION, DAB_TRANSFORM } from './driveAtBakuRegion';
import type { Terrain } from './terrain';

/**
 * The district drawn from DriveAtBaku's map (see CREDITS.md and
 * driveAtBakuRegion.ts): photo-textured buildings, roads with their curbs and
 * markings, pavements and plazas, cut to the district by `npm run data:dab`.
 * On desktops it follows his whole circuit (driveAtBakuOutline.ts); phones
 * get the Government House district only. Our own buildings, roads and
 * ground stand aside inside it; our landmarks stay, Government House included
 * (unless `?dab-gh=1`).
 */

const params = new URLSearchParams(location.search);
/** `?dab=0` draws the district from OpenStreetMap like the rest of the city. */
export const DAB_ON = params.get('dab') !== '0';
/** Phones, and `?dab=gh` anywhere, get the Government House district only (the phone version). */
export const DAB_SMALL = QUALITY.low || params.get('dab') === 'gh';
/** `?dab-gh=1` shows DriveAtBaku's Government House instead of ours, for comparing them. */
export const DAB_THEIR_GOVERNMENT_HOUSE = params.get('dab-gh') === '1';
/** Whose trees stand in the district: ours (default) or theirs (`?dab-trees=theirs`). */
export const DAB_TREES: 'ours' | 'theirs' = params.get('dab-trees') === 'theirs' ? 'theirs' : 'ours';

/** Districts already on their way (DriveAtBaku.prefetch): downloaded, parsed and laid onto our terrain, by base URL. */
const prefetched = new Map<string, Promise<Laid>>();

let area: DabArea | null = null;
/** The district's outline, cut into indexed triangles on first use. Azadliq Square, ours, is a hole in it. */
export function dabArea(): DabArea {
  return (area ??= DAB_SMALL ? makeDabArea([[DAB_REGION, AZADLIQ_OUTLINE]]) : makeDabArea(DAB_OUTLINE, 0.1));
}

/**
 * Before the city is built: the land, roads and areas leave the district bare
 * for their ground, and Azadliq Square for ours (azadliqSquare.ts, laid before this).
 */
export function prepareDriveAtBaku(): void {
  if (!DAB_ON) return;
  const a = dabArea();
  const square = makeDabArea([[AZADLIQ_OUTLINE]]);
  const [b, s] = [a.box, square.box];
  setDrapeHole({
    box: { x0: Math.min(b.x0, s.x0), z0: Math.min(b.z0, s.z0), x1: Math.max(b.x1, s.x1), z1: Math.max(b.z1, s.z1) },
    outside: (poly) => a.outside(poly).flatMap((p) => square.outside(p)),
  });
}

/** A world x, z box. */
interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const hidden: { test: (x: number, z: number) => boolean; box: Box | null }[] = [];
/**
 * Leaves out his building faces whose middle passes `test` (where we draw our own, as along Bülbül
 * Avenue). `box`, if given, holds every point the test can pass: faces elsewhere aren't tested.
 */
export function hideDabBuildings(test: (x: number, z: number) => boolean, box?: Box): void {
  hidden.push({ test, box: box ?? null });
}

/** Drops the triangles of a laid-out building mesh whose middle a hidden test claims. */
function dropHidden(g: BufferGeometry, pos: Float32Array): void {
  if (!hidden.length) return;
  // Only the tests whose box reaches the mesh's (the same triangles go: the others pass nothing here).
  let [mx0, mz0, mx1, mz1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const z = pos[i + 2];
    if (x < mx0) mx0 = x;
    if (x > mx1) mx1 = x;
    if (z < mz0) mz0 = z;
    if (z > mz1) mz1 = z;
  }
  const tests = hidden.filter(({ box: b }) => !b || (b.x0 <= mx1 && b.x1 >= mx0 && b.z0 <= mz1 && b.z1 >= mz0));
  if (!tests.length) return;
  const index = g.getIndex();
  const count = index ? index.count : pos.length / 3;
  const at = (k: number) => (index ? index.getX(k) : k);
  const keep: number[] = [];
  let dropped = 0;
  for (let t = 0; t + 2 < count; t += 3) {
    const a = at(t);
    const b = at(t + 1);
    const c = at(t + 2);
    const x = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3;
    const z = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
    if (tests.some(({ test, box: q }) => (!q || (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1)) && test(x, z))) dropped++;
    else keep.push(a, b, c);
  }
  if (dropped) g.setIndex(keep);
}

/** Our landmarks' own ground inside the district (convex rings, flat world x, z, counterclockwise). */
const keepOut: number[][] = [];

/**
 * A landmark that lays its own ground where the district reaches into it (Sahil
 * Garden's lawns along Xaqani Street): his ground and paint aren't drawn inside
 * this convex ring (flat world x, z, either winding). Call before the district loads.
 */
export function dabKeepOut(ring: readonly number[]): void {
  const n = ring.length / 2;
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = area < 0 ? n - 1 - k : k;
    out.push(ring[i * 2], ring[i * 2 + 1]);
  }
  keepOut.push(out);
}

/** Leaves the keep-out rings undrawn: a fragment inside one is discarded. */
function addKeepOut(material: MeshStandardMaterial): void {
  if (!keepOut.length) return;
  const f = (v: number) => v.toFixed(2);
  const tests = keepOut.map((r) => {
    const n = r.length / 2;
    const edges: string[] = [];
    for (let i = 0; i < n; i++) {
      const [ax, az, bx, bz] = [r[i * 2], r[i * 2 + 1], r[((i + 1) % n) * 2], r[((i + 1) % n) * 2 + 1]];
      // Inside is left of every edge: the ring runs counterclockwise (positive area in x, z).
      edges.push(`( ${f(bx - ax)} ) * ( p.y - ( ${f(az)} ) ) - ( ${f(bz - az)} ) * ( p.x - ( ${f(ax)} ) ) > 0.0`);
    }
    return `if ( ${edges.join(' && ')} ) discard;`;
  });
  patchMaterial(material, `dab-keep-out-${keepOut.length}`, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDabKeepXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDabKeepXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDabKeepXZ;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n{\n\tvec2 p = vDabKeepXZ;\n\t${tests.join('\n\t')}\n}`);
  });
}

/** OSM buildings the district draws instead: those whose outline's middle lies inside it. */
export function dabBuildings(data: CityData): Set<number> {
  const out = new Set<number>();
  if (!DAB_ON) return out;
  const s = 1 / data.precision;
  const { inside } = dabArea();
  for (const [id, , , , polygon] of data.buildings) {
    const r = polygon[0];
    let a = 0;
    let cx = 0;
    let cz = 0;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const cross = r[j] * r[i + 1] - r[i] * r[j + 1];
      a += cross;
      cx += (r[j] + r[i]) * cross;
      cz += (r[j + 1] + r[i + 1]) * cross;
    }
    if (Math.abs(a) < 1e-9) continue;
    if (inside((cx / (3 * a)) * s, (cz / (3 * a)) * s)) out.add(id);
  }
  return out;
}

let roads: DabArea | null = null;
/** His carriageways in and round the district. */
const dabRoads = (): DabArea => (roads ??= makeDabArea(DAB_ROADS, 0.1));

/**
 * Where something standing in his carriageway steps to: the nearest point
 * beyond its edge within `reach` meters (sought a meter at a time, which is
 * plenty for this and keeps startup quick), `clear` meters past it; null if
 * there's none.
 */
function stepAside(x: number, z: number, reach: number, clear: number): [number, number] | null {
  const r = dabRoads();
  for (let d = 0.5; d <= reach; d++) {
    for (let a = 0; a < 16; a++) {
      const dx = Math.cos((a * Math.PI) / 8);
      const dz = Math.sin((a * Math.PI) / 8);
      if (r.inside(x + dx * d, z + dz * d)) continue;
      const nx = x + dx * (d + clear);
      const nz = z + dz * (d + clear);
      if (!r.inside(nx, nz)) return [nx, nz];
    }
  }
  return null;
}

/**
 * Our trees, lamps and benches in the district. OSM puts them beside its
 * streets, which are often narrower than his: those that would stand in his
 * carriageway step onto his pavement beside it (or go, with nowhere near to
 * go). Our trees all go when his stand there instead (`?dab-trees=theirs`).
 */
export function dabProps(props: PropsData): PropsData {
  if (!DAB_ON) return props;
  const k = props.precision;
  const { inside } = dabArea();
  /**
   * Items (flat, x and z first) moved out of his carriageway (`reach` > 0), or
   * dropped with nowhere to go (`reach` 0, or always with `reach` < 0); with
   * which went, if any did.
   */
  const sift = (flat: readonly number[], stride: number, reach: number, clear: number): { flat: number[]; gone: Uint8Array | null } => {
    const out = flat.slice();
    const gone = new Uint8Array(flat.length / stride);
    let drops = 0;
    for (let i = 0, n = 0; i < flat.length; i += stride, n++) {
      const x = flat[i] / k;
      const z = flat[i + 1] / k;
      if (!inside(x, z) || (reach >= 0 && !dabRoads().inside(x, z))) continue;
      const p = reach > 0 ? stepAside(x, z, reach, clear) : null;
      if (p) {
        out[i] = Math.round(p[0] * k);
        out[i + 1] = Math.round(p[1] * k);
      } else {
        gone[n] = 1;
        drops++;
      }
    }
    return drops ? { flat: out.filter((_, i) => !gone[(i / stride) | 0]), gone } : { flat: out, gone: null };
  };
  const trees = sift(props.trees, 4, DAB_TREES === 'theirs' ? -1 : 4, 1);
  // Each tree's bed is one character, so it has to go with its tree.
  let beds = props.treeBeds;
  if (beds && trees.gone) {
    const kept: string[] = [];
    for (let n = 0; n < beds.length; n++) if (!trees.gone[n]) kept.push(beds[n]);
    beds = kept.join('');
  }
  return {
    ...props,
    trees: trees.flat,
    treeBeds: beds,
    lamps: sift(props.lamps, 4, 5, 0.6).flat,
    benches: sift(props.benches, 3, 0, 0).flat,
  };
}

/**
 * Inside the district and on his carriageway, or on Neftchilar Avenue before
 * Azadliq Square, where our roads don't draw it (null without the district).
 */
export function dabCarriageway(): ((x: number, z: number) => boolean) | null {
  if (!DAB_ON) return null;
  const a = dabArea();
  return (x, z) => (a.inside(x, z) && dabRoads().inside(x, z)) || onAzadliqAvenue(x, z);
}

/** Where his buildings stand on our streets, which our cars keep out of (null without the district). */
export function dabClosed(): Pick<DabArea, 'box' | 'inside'> | null {
  if (!DAB_ON || !DAB_CLOSED.length) return null;
  const a = dabArea();
  const closed = makeDabArea(DAB_CLOSED, 0.1);
  return { box: closed.box, inside: (x, z) => a.inside(x, z) && closed.inside(x, z) };
}

/** How far a bus stop may move back from OSM's curb onto his pavement. */
const STOP_REACH = 5;

/**
 * Our bus stops in the district. OSM's curb often lies inside his wider
 * carriageway, so a stop's pole and shelter move back onto his pavement (up
 * to STOP_REACH meters); a stop further out than that goes. Returns the stops
 * to draw and wait at, and those for the buses, which still pull up at the
 * edge of our lanes (each list in the same order, so the stops' indices agree).
 */
export function dabBusStops(data: BusStopsData): { drawn: BusStopsData; served: BusStopsData } {
  if (!DAB_ON) return { drawn: data, served: data };
  const road = dabCarriageway();
  const k = data.precision;
  const L = STOP_LAYOUT;
  const drawn: number[] = [];
  const served: number[] = [];
  const S = data.stops;
  for (let i = 0; i < S.length; i += 5) {
    const x = S[i] / k;
    const z = S[i + 1] / k;
    const h = (S[i + 2] * Math.PI) / 180;
    const [dx, dz] = [-Math.sin(h), -Math.cos(h)];
    const [nx, nz] = [-dz, dx]; // back from the curb
    const setback = S[i + 4] / k;
    // The pole, and the front of the shelter along its length, a little clear of his road.
    const marks = S[i + 3] === 1 ? [[0, L.poleSetback], [L.shelterFrom, setback], [(L.shelterFrom + L.shelterTo) / 2, setback], [L.shelterTo, setback]] : [[0, L.poleSetback]];
    let shift = 0;
    for (; shift <= STOP_REACH; shift += 0.5) {
      if (!marks.some(([a, b]) => road?.(x + dx * a + nx * (b + shift - 0.3), z + dz * a + nz * (b + shift - 0.3)))) break;
    }
    if (shift > STOP_REACH) continue;
    served.push(...S.slice(i, i + 5));
    drawn.push(Math.round((x + nx * shift) * k), Math.round((z + nz * shift) * k), ...S.slice(i + 2, i + 5));
  }
  return { drawn: { ...data, stops: drawn }, served: { ...data, stops: served } };
}

interface DistrictInfo {
  version: 2;
  /** Grid points at whole cells from (x0, z0). */
  relief: { x0: number; z0: number; cell: number; w: number; h: number; step: number };
}

/** The heights of their walkable ground above their road level, sampled bilinearly (8 bits per point). */
async function loadRelief(url: string, info: DistrictInfo['relief']): Promise<(x: number, z: number) => number> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas for the district heights');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { x0, z0, cell, w, h, step } = info;
  const grid = new Uint8Array(w * h);
  // A band of rows at a time, so the RGBA copy stays small.
  for (let r = 0; r < h; r += 256) {
    const rows = Math.min(256, h - r);
    const px = ctx.getImageData(0, r, w, rows).data;
    for (let k = 0; k < w * rows; k++) grid[r * w + k] = px[k * 4];
  }
  return (x, z) => {
    const u = (x - x0) / cell;
    const v = (z - z0) / cell;
    if (!(u >= 0 && v >= 0 && u < w - 1 && v < h - 1)) return 0;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const k = j * w + i;
    const top = grid[k] * (1 - fu) + grid[k + 1] * fu;
    const bottom = grid[k + w] * (1 - fu) + grid[k + w + 1] * fu;
    return (top * (1 - fv) + bottom * fv - 128) * step;
  };
}

/** Resolves on the next animation frame: long jobs yield to rendering between slices. */
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
/** Milliseconds of loading work per frame. */
const SLICE_MS = 6;

/** The district's model laid onto our terrain in world coordinates, with each mesh's kind, and their walkable ground's heights. */
interface Laid {
  meshes: Mesh[];
  kinds: string[];
  relief: (x: number, z: number) => number;
}

/** Laid districts not yet taken, by base URL (so `attachNow` can tell without waiting). */
const ready = new Map<string, Laid>();

/** Downloads a file in a worker (fetchWorker.ts), so it keeps coming while the page is busy; on the page if there's no worker. */
function fetchOffThread(url: string): Promise<ArrayBuffer> {
  const onPage = () =>
    fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Failed to load the district: ${res.status}`);
      return res.arrayBuffer();
    });
  let worker: Worker;
  try {
    worker = new Worker(new URL('./fetchWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return onPage();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<{ buffer?: ArrayBuffer; error?: string }>) => {
      worker.terminate();
      if (e.data.buffer) resolve(e.data.buffer);
      else reject(new Error(e.data.error));
    };
    worker.onerror = () => {
      worker.terminate();
      onPage().then(resolve, reject);
    };
    worker.postMessage({ url: new URL(url, location.href).href });
  });
}

/**
 * Downloads, parses and lays the district (see DriveAtBaku.prefetch): meshopt decodes in
 * workers and images decode off the main thread; laying it onto the terrain goes a slice per frame.
 */
async function layDistrict(base: string, terrain: Terrain): Promise<Laid> {
  const suffix = DAB_SMALL ? '-low' : '';
  const url = `${base}district${suffix}.glb`;
  const model = fetchOffThread(url);
  void model.then(() => performance.mark('load:dab-fetched'), () => undefined);
  const info = fetch(`${base}district${suffix}.json`).then((res) => {
    if (!res.ok) throw new Error(`Failed to load the district: ${res.status}`);
    return res.json() as Promise<DistrictInfo>;
  });
  MeshoptDecoder.useWorkers(2);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Their Government House is a file of its own, fetched only when it's shown.
  const [gltf, relief, theirs] = await Promise.all([
    model.then((buffer) => loader.parseAsync(buffer, base), () => loader.loadAsync(url)),
    info.then((i) => loadRelief(`${base}relief${suffix}.png`, i.relief)),
    DAB_THEIR_GOVERNMENT_HOUSE ? loader.loadAsync(`${base}district-gh.glb`).catch(() => null) : null,
  ]);
  performance.mark('load:dab-parsed');

  // Lay their flat district onto our terrain, in world coordinates.
  const meshes: Mesh[] = [];
  for (const root of theirs ? [gltf.scene, theirs.scene] : [gltf.scene]) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh);
    });
  }
  const kinds: string[] = [];
  const p = new Vector3();
  const n = new Vector3();
  const normalMatrix = new Matrix3();
  const y0 = DAB_TRANSFORM.y0;
  let start = performance.now();
  for (const mesh of meshes) {
    if (performance.now() - start > SLICE_MS) {
      await nextFrame();
      start = performance.now();
    }
    const { kind: kindData, uvPerMeter } = (mesh.material as MeshStandardMaterial).userData as { kind?: string; uvPerMeter?: number };
    const kind = String(kindData ?? 'building');
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const count = pos.count;
    const out = new Float32Array(count * 3);
    const outN = new Float32Array(count * 3);
    const above = new Float32Array(count);
    // The filler's texture runs with the world.
    const uv = uvPerMeter ? new Float32Array(count * 2) : null;
    normalMatrix.getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      above[i] = p.y - y0;
      out[i * 3] = p.x;
      out[i * 3 + 1] = terrain.heightIn(terrain.col(p.x), terrain.row(p.z), p.x, p.z) + p.y - y0;
      out[i * 3 + 2] = p.z;
      if (uv && uvPerMeter) {
        uv[i * 2] = p.x * uvPerMeter;
        uv[i * 2 + 1] = p.z * uvPerMeter;
      }
      if (nrm) {
        n.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
        outN[i * 3] = n.x;
        outN[i * 3 + 1] = n.y;
        outN[i * 3 + 2] = n.z;
      }
    }
    g.setAttribute('position', new BufferAttribute(out, 3));
    if (nrm) g.setAttribute('normal', new BufferAttribute(outN, 3));
    if (uv) g.setAttribute('uv', new BufferAttribute(uv, 2));
    if (kind === 'building' || kind === 'gh') g.setAttribute('dabAbove', new BufferAttribute(above, 1));
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.updateMatrix();
    mesh.removeFromParent();
    kinds.push(kind);
  }
  performance.mark('load:dab-laid');
  const laid = { meshes, kinds, relief };
  ready.set(base, laid);
  return laid;
}

/**
 * Their facades are photographs with dark glass: after dark the glass in
 * about half the rooms (cells a storey high and a bay wide) lights up in
 * warm or cool shades, like the windows of our own buildings.
 */
function addWindowLights(material: MeshStandardMaterial): void {
  patchMaterial(material, 'dab-windows', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float dabAbove;\nvarying float vDabAbove;\nvarying vec3 vDabWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDabAbove = dabAbove;\nvDabWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vDabAbove;\nvarying vec3 vDabWorld;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 && vDabAbove > 2.4 ) {
	vec3 c = diffuseColor.rgb;
	float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	// Dark, not brown (wooden doors, stone recesses), or clearly blue curtain glass.
	float dark = smoothstep( 0.07, 0.02, lum ) * step( c.r, c.b + 0.02 );
	float blue = smoothstep( 0.04, 0.12, c.b - c.r ) * smoothstep( 0.02, 0.08, c.b );
	// Only on walls: their blue-grey slate and dark tar roofs would light up in squares.
	float wall = 1.0 - smoothstep( 0.3, 0.5, abs( inverseTransformDirection( normal, viewMatrix ).y ) );
	float glass = max( dark, blue * 0.45 ) * wall;
	vec3 cell = floor( vec3( vDabWorld.x / 3.4, vDabAbove / 3.3, vDabWorld.z / 3.4 ) );
	float h = fract( sin( dot( cell, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
	float h2 = fract( h * 13.37 + 0.17 );
	float lit = step( 0.5, h ) * ( 0.35 + 0.65 * h2 );
	vec3 shade = mix( vec3( 1.0, 0.6, 0.3 ), vec3( 0.75, 0.85, 1.0 ), step( 0.82, h2 ) );
	totalEmissiveRadiance += shade * glass * ( lit * 0.75 + 0.03 ) * cityLights;
}`,
      );
  });
}

export class DriveAtBaku {
  readonly group = new Group();
  private theirs: Object3D | null = null;

  constructor() {
    this.group.name = 'drive-at-baku';
  }

  /**
   * Starts on the district right away, while the intro's title card is up: downloads its model
   * (14.7 MB on desktop), parses it (meshopt decodes in workers, images off the main thread) and
   * lays it onto our terrain a few milliseconds per frame, so it's on hand when the city is built.
   * Fetched only then, on a first visit the mist waited for it, holding up the story's lines.
   */
  static prefetch(base: string, terrain: Terrain): void {
    if (prefetched.has(base)) return;
    const laid = layDistrict(base, terrain);
    laid.catch(() => undefined); // load() reports it
    prefetched.set(base, laid);
  }

  /**
   * Puts the district into the scene now if its model is already laid (on a first visit, it was
   * downloaded and laid while the city was built), to be compiled and uploaded with the rest of
   * the city; `finish` completes it once the city is readied. False if it isn't laid yet: `load`
   * brings it in the background then.
   */
  attachNow(base: string, scene: Scene): boolean {
    const laid = ready.get(base);
    if (!laid) return false;
    prefetched.delete(base);
    ready.delete(base);
    this.attach(laid, scene);
    return true;
  }

  /** After the city is readied: the district's ground heights for walking, and its walls in the far shadows. */
  finish(terrain: Terrain, farShadow: FarShadow): void {
    if (!this.laid) return;
    terrain.relief = this.laid.relief;
    // The far shadow map ignores cutouts: only solid walls go in.
    for (const mesh of this.laid.meshes) if (mesh.castShadow && !((mesh.material as MeshStandardMaterial).alphaTest > 0)) farShadow.addCasters(mesh);
    farShadow.invalidate();
    performance.mark('load:dab-done');
  }

  private laid: Laid | null = null;

  /** Sorts the laid meshes into their kinds' groups, drops the faces our buildings replace, and sets up their materials. */
  private attach(laid: Laid, scene: Scene): void {
    this.laid = laid;
    const groups = new Map<string, Group>();
    laid.meshes.forEach((mesh, i) => this.place(mesh, laid.kinds[i], groups));
    this.theirs = groups.get('gh') ?? null;
    const trees = groups.get('tree');
    if (trees) trees.visible = DAB_TREES === 'theirs';
    scene.add(this.group);
    this.showTheirGovernmentHouse(DAB_THEIR_GOVERNMENT_HOUSE, scene);
  }

  /** One laid mesh: our buildings' faces dropped, bounds, into its kind's group, its material set up. */
  private place(mesh: Mesh, kind: string, groups: Map<string, Group>): Group {
    const g = mesh.geometry;
    if (kind === 'building') dropHidden(g, g.getAttribute('position').array as Float32Array);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    let parent = groups.get(kind);
    if (!parent) {
      groups.set(kind, (parent = new Group()));
      parent.name = `drive-at-baku-${kind}`;
      this.group.add(parent);
    }
    this.setUp(mesh, kind);
    parent.add(mesh);
    return parent;
  }

  /**
   * Loads the district in the background (the laying begun by `prefetch`) and adds it to the
   * scene, a little per frame: compiling its shaders and uploading its textures and geometry are
   * spread over frames.
   */
  async load(
    base: string,
    terrain: Terrain,
    scene: Scene,
    farShadow: FarShadow,
    renderer?: WebGLRenderer,
    camera?: Camera,
    /** Readies the district before it's first seen (shaders, textures, buffers); called with it in the scene but hidden. */
    prepare?: (root: Object3D) => Promise<void>,
  ): Promise<void> {
    const laid = await (prefetched.get(base) ?? layDistrict(base, terrain));
    prefetched.delete(base);
    ready.delete(base);
    this.laid = laid;
    const { meshes } = laid;
    const groups = new Map<string, Group>();
    let start = performance.now();
    for (let i = 0; i < meshes.length; i++) {
      if (performance.now() - start > SLICE_MS) {
        await nextFrame();
        start = performance.now();
      }
      const mesh = meshes[i];
      mesh.userData.dabParent = this.place(mesh, laid.kinds[i], groups);
      mesh.removeFromParent();
    }
    this.theirs = groups.get('gh') ?? null;
    const trees = groups.get('tree');
    if (trees) trees.visible = DAB_TREES === 'theirs';
    performance.mark('load:dab-placed');

    // Shaders compile in parallel before anything is drawn (the meshes stand in a scratch group).
    if (renderer && camera) {
      const staging = new Group();
      for (const mesh of meshes) staging.add(mesh);
      await compileFor(renderer, staging, camera, scene);
      performance.mark('load:dab-compiled');
      // Textures go up a few at a time.
      const textures = new Set<Texture>();
      for (const mesh of meshes) {
        const parent = mesh.userData.dabParent as Group;
        if (!parent.visible || (parent === this.theirs && !DAB_THEIR_GOVERNMENT_HOUSE)) continue;
        const map = (mesh.material as MeshStandardMaterial).map;
        if (map) textures.add(map);
      }
      start = performance.now();
      for (const t of textures) {
        if (performance.now() - start > SLICE_MS) {
          await nextFrame();
          start = performance.now();
        }
        renderer.initTexture(t);
      }
    }

    // Into the scene a slice at a time, so their geometry uploads over several frames (unless
    // `prepare` readies it all at once, hidden, first).
    if (prepare) this.group.visible = false;
    scene.add(this.group);
    this.showTheirGovernmentHouse(DAB_THEIR_GOVERNMENT_HOUSE, scene);
    let budget = 0;
    performance.mark('load:dab-textures');
    for (const mesh of meshes) {
      (mesh.userData.dabParent as Group).add(mesh);
      delete mesh.userData.dabParent;
      budget += mesh.geometry.getAttribute('position').count;
      if (budget > 150_000) {
        await nextFrame();
        budget = 0;
      }
    }
    if (prepare) {
      await prepare(this.group).catch(() => undefined);
      performance.mark('load:dab-prepared');
      this.group.visible = true;
    }
    this.finish(terrain, farShadow);
  }

  /** Shows their Government House instead of ours (or ours again). */
  showTheirGovernmentHouse(on: boolean, scene: Scene): void {
    if (this.theirs) this.theirs.visible = on;
    const ours = scene.getObjectByName('government-house');
    if (ours) ours.visible = !on;
  }

  private setUp(mesh: Mesh, kind: string): void {
    const m = mesh.material as MeshStandardMaterial;
    mesh.receiveShadow = true;
    mesh.castShadow = kind === 'building' || kind === 'gh' || kind === 'tree';
    mesh.matrixAutoUpdate = false;
    if (kind === 'decal') {
      // Paint lies a centimeter over the asphalt: drawn on top of it.
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -4;
      mesh.renderOrder = 1;
    }
    if (m.map) m.map.anisotropy = kind === 'ground' || kind === 'decal' ? 8 : 4;
    if (kind === 'building' || kind === 'gh') {
      addWindowLights(m);
      addLampLight(m, { height: 'vDabAbove' });
    } else if (kind === 'ground' || kind === 'decal') {
      addKeepOut(m);
      addLampLight(m);
    } else {
      addLampLight(m, { perVertex: true });
    }
    addHaze(m);
    addBounce(m);
    addFarShadow(m);
    // Winter's snow: their ground is asphalt (slushy, wet, laid by lanes from his kerbs on desktops,
    // world/snowKerbs.ts) and paving (trodden), else told apart by color; paint lies on the asphalt.
    if (kind === 'ground' || kind === 'decal') {
      m.userData.snow = QUALITY.low ? (kind === 'ground' ? { trodden: 0.6, road: 'albedo' } : { road: 'all' }) : { trodden: 0.6, road: 'field' };
      if (!QUALITY.low) prepareSnowKerbs();
    }
    addSnow(m);
  }
}
