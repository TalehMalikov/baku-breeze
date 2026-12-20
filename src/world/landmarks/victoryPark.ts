import { CanvasTexture, CatmullRomCurve3, Group, Mesh, MeshStandardMaterial, SRGBColorSpace, TubeGeometry, Vector3 } from 'three';
import type { VictoryParkData } from '../../data/victoryParkData';
import { addLampLight, addLandmarkLamps } from '../../render/lampLight';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { addDrapeCut } from '../drape';
import type { Terrain } from '../terrain';
import { createGovernmentFlag } from './governmentFlag';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';
import { ARCH_PASSAGE, createVictoryArch, Frame, lampMaterial } from './victoryArch';
import { flagMound, memorialGarden } from './victoryGarden';
import { buildingSite, paintEarth } from './victoryLot';

/**
 * Victory Park (Zəfər Parkı, opened 8 November 2024; Simmetrico), on the
 * seafront east of Port Baku: the Victory Arch at its entrance, then the round
 * Victory Museum (2025) under a tilted roof lawn ringed in white, with a Karabakh
 * carpet motif paved into the lawn and the silver Victory Monument at its
 * middle; past it the cascade pools, the stepped terraces, a fan of paths
 * through rows of young trees with white sculptures on round plazas, and the
 * flag at the far end. Layout from OSM; forms after the owner's photos and
 * Wikimedia Commons (President.az, CC BY 4.0).
 */

/** The roof lawn rises from this far above the ground at its far (east) edge to this at the arch's side. */
const ROOF_EAST = 1.6;
const ROOF_WEST = 7.8;
/** The walkway around the lawn, and the white ring outside it. */
const WALK = 3;
const RING = 1.6;
const PARAPET = 1.1;
/** How far the white ring's fascia reaches down where the roof is high; the museum's glass stands below. */
const FASCIA = 3.2;
const GLASS_SET = 3; // how far the glass stands back from the fascia's face
const BOLLARDS = 28; // low lamps round the walkway
const OUTER_TOP = 8.5; // the outer ring's walkway at its west ends, by the arch
/** The museum's name board in the roof texture (u0, v0, width, height), in its bottom-right corner. */
const SIGN_UV = [0.865, 0.04, 0.13, 0.022] as const;

function material(color: number, roughness: number, opts: { metalness?: number; flood?: [number, number] } = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color, roughness, metalness: opts.metalness ?? 0 });
  if (opts.flood) addFloodlight(m, opts.flood[0], opts.flood[1]);
  return m;
}

/** Tints for the park's stone (MeshBuilder tags: linear r, g, b and 2 to apply). */
const GRANITE: [number, number, number, number] = [0.035, 0.036, 0.04, 2];

/**
 * The park's white stone. Vertices tagged with a color (w = 2) take it
 * instead: the monument's dark granite, the memorial garden's tiles, the
 * building site's fence, so they share one draw call.
 */
function stoneMaterial(): MeshStandardMaterial {
  const m = material(0xefece5, 0.55, { flood: [0.5, 10] });
  patchMaterial(m, 'victory-tint', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vTint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tag;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vTint;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nif ( vTint.w > 1.5 ) diffuseColor.rgb = vTint.rgb;');
  });
  return m;
}

/** Dark glass with warm rooms behind it after dark. */
function glassMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0x24333a, roughness: 0.08, metalness: 0.75 });
  patchMaterial(m, 'victory-glass', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.8, 0.55 ) * 0.55 * cityLights;',
      );
  });
  return m;
}

/**
 * The Karabakh carpet motif in the roof lawn, after the owner's photos (from
 * above the arch, photo 6): a white-bordered lawn diamond round the monument
 * in a field of pale paving that breaks into stepped fingers, fourteen arms
 * of dark planting running out from it to white rosettes ("loops") with dark
 * beds: three to each quarter, parallel to its diagonal and ending in a
 * staggered row, and one at either end of the cross axis with a white spike
 * beyond; and the white axis path across the whole lawn.
 * Drawn at k px per meter round (cx, cy), the axis along canvas x; R is the lawn's radius.
 */
function drawMotif(g: CanvasRenderingContext2D, k: number, cx: number, cy: number, R: number, rnd: () => number): void {
  const PAVE = '#d3cdc1';
  const WHITE = '#ece8df';
  const LAWN = '#5d8238';
  const DARK = ['#3a2c24', '#40302a', '#33382a'];
  // Arms: the canvas angle they run at, their offset across it, how far out the rosette sits along
  // it, where the paved finger ends, and whether it ends the cross axis.
  const arms: { a: number; o: number; r: number; end: number; tip: boolean }[] = [];
  for (const su of [1, -1]) {
    for (const sv of [1, -1]) {
      // Offsets toward the cross axis and the rosettes' distance along the quarter's diagonal.
      for (const [oc, along] of [[0.16, 0.6], [-0.04, 0.63], [-0.22, 0.56]]) {
        arms.push({ a: Math.atan2(sv, su), o: oc * R * su * sv, r: along * R, end: (along - 0.12) * R, tip: false });
      }
    }
  }
  for (const sv of [1, -1]) arms.push({ a: (sv * Math.PI) / 2, o: 0, r: 0.585 * R, end: 0.48 * R, tip: true });
  const inArm = (arm: { a: number; o: number }, draw: () => void) => {
    g.save();
    g.translate(cx, cy);
    g.rotate(arm.a);
    g.scale(k, k); // meters from here on: x out along the arm, y across it
    g.translate(0, arm.o);
    draw();
    g.restore();
  };
  const ellipse = (x: number, y: number, rx: number, ry: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  };
  const diamond = (d: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(cx - d * k, cy);
    g.lineTo(cx, cy - d * k);
    g.lineTo(cx + d * k, cy);
    g.lineTo(cx, cy + d * k);
    g.closePath();
    g.fill();
  };
  const D = 0.33 * R; // the diamond's outer half diagonal
  const edge = D / Math.SQRT2; // where a quarter's arms leave the diamond, along its diagonal
  // The paved field: a finger along every arm, stepped in near its end, joined to its
  // neighbours most of the way out and round the diamond.
  g.fillStyle = PAVE;
  for (const arm of arms) {
    const w = arm.tip ? 7.6 : 5.8;
    inArm(arm, () => {
      g.fillRect(0, -w / 2, arm.end, w);
      g.fillRect(arm.end - 4, -w / 2 + 1.2, 4, w - 2.4); // a step in
      g.fillRect(arm.end - 0.2, -1.4, arm.r - arm.end, 2.8); // a neck out to the rosette
    });
  }
  for (let q = 0; q < 4; q++) {
    const quarter = arms.slice(q * 3, q * 3 + 3);
    for (let i = 0; i < 2; i++) {
      const [p, n] = [quarter[i], quarter[i + 1]];
      const reach = Math.min(p.end, n.end) - 8;
      g.save();
      g.translate(cx, cy);
      g.rotate(p.a);
      g.scale(k, k);
      g.fillRect(0, Math.min(p.o, n.o), reach, Math.abs(p.o - n.o));
      g.restore();
    }
  }
  diamond(D + 4.5, PAVE);
  // The diamond: a white border round a lawn.
  diamond(D, WHITE);
  diamond(D - 1.4, LAWN);
  // The arms: a dark planted line from an oval bed by the diamond out to the rosette.
  for (const arm of arms) {
    const start = arm.tip ? D : edge;
    inArm(arm, () => {
      g.fillStyle = DARK[2];
      g.fillRect(start + 2.2, -0.32, arm.r - start - 4, 0.64);
      ellipse(start + 3.2, 0, 1.1, 0.55, DARK[0]);
      if (!arm.tip) ellipse(start + 8.6, 0, 0.9, 0.45, DARK[1]);
      else {
        ellipse(arm.end - 2.2, -1.5, 1.2, 0.7, DARK[0]);
        ellipse(arm.end - 2.2, 1.5, 1.2, 0.7, DARK[0]);
        // The spike out past the rosette.
        g.fillStyle = WHITE;
        g.beginPath();
        g.moveTo(arm.r + 2, -0.35);
        g.lineTo(0.74 * R, 0);
        g.lineTo(arm.r + 2, 0.35);
        g.closePath();
        g.fill();
      }
      // The rosette: a white eight-lobed frame round a dark bed.
      g.fillStyle = WHITE;
      for (let l = 0; l < 8; l++) {
        const t = (l / 8) * Math.PI * 2 + Math.PI / 8;
        g.beginPath();
        g.arc(arm.r + Math.cos(t) * 1.9, Math.sin(t) * 1.9, 1.1, 0, Math.PI * 2);
        g.fill();
      }
      ellipse(arm.r, 0, 2.4, 2.4, WHITE);
      ellipse(arm.r, 0, 1.3, 1.3, DARK[rnd() < 0.5 ? 0 : 1]);
      // Clipped shrubs in the bed.
      for (let s = 0; s < 6; s++) {
        const t = (s / 6) * Math.PI * 2;
        ellipse(arm.r + Math.cos(t) * 0.75, Math.sin(t) * 0.75, 0.3, 0.3, 'rgba(120, 70, 55, 0.6)');
      }
    });
  }
  // The axis path, white, straight across the lawn and through the diamond.
  g.fillStyle = WHITE;
  g.fillRect(cx - R * k, cy - 1.1 * k, 2 * R * k, 2.2 * k);
}

/**
 * The roof lawn and its walkway, seen from above: grass with the paved motif
 * (from OSM's outline), dark planting in the motif's lobes, the monument's
 * base, and the pale stone walkway around the edge. Covers ±half meters in
 * the museum's frame (x along the axis, y to its left).
 */
function roofTexture(data: VictoryParkData, f: Frame, half: number, size: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = 8;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const px = (m: number) => ((m + half) / (2 * half)) * size;
  // World x/z to canvas (u right, v up the canvas, matching the disc's texture coordinates).
  const [ax, az] = f.axis;
  const toCanvas = (x: number, z: number): [number, number] => {
    const dx = x - f.origin[0];
    const dz = z - f.origin[1];
    const u = dx * ax + dz * az;
    const v = dx * az - dz * ax;
    return [px(u), size - px(v)];
  };
  g.fillStyle = '#d6d1c6';
  g.fillRect(0, 0, size, size);
  // Earth in the top-right corner outside the round roof (for the building site east of the
  // park), filling the whole corner so mipmaps don't bleed paving into it.
  g.save();
  g.beginPath();
  g.rect(size / 2, 0, size / 2, size / 2);
  g.clip();
  g.fillStyle = '#968670';
  g.beginPath();
  g.rect(size / 2, 0, size / 2, size / 2);
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  g.fill('evenodd');
  g.restore();
  paintEarth(g, size, r);
  // The museum's name over its doors, in the bottom-right corner (uv SIGN_UV).
  const sx = size * SIGN_UV[0];
  const sy = size * (1 - SIGN_UV[1] - SIGN_UV[3]);
  const [sw, sh] = [size * SIGN_UV[2], size * SIGN_UV[3]];
  g.fillStyle = '#1d2226';
  g.fillRect(sx - 2, sy - 2, sw + 4, sh + 4);
  g.fillStyle = '#f4f2ec';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${Math.round(sh * 0.5)}px Arial, sans-serif`;
  g.fillText('ZƏFƏR MUZEYİ', sx + sw / 2, sy + sh * 0.4, sw * 0.94);
  g.font = `${Math.round(sh * 0.2)}px Arial, sans-serif`;
  g.fillText('THE VICTORY MUSEUM', sx + sw / 2, sy + sh * 0.8, sw * 0.7);
  const R = data.museum.radius;
  // The lawn, mottled.
  g.fillStyle = '#5b7f37';
  g.beginPath();
  g.arc(size / 2, size / 2, (R / (2 * half)) * size, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.clip();
  for (let i = 0; i < 1800; i++) {
    const x = r() * size;
    const y = r() * size;
    const l = 40 + r() * 30;
    g.fillStyle = `hsla(${84 + r() * 18}, ${38 + r() * 12}%, ${l * 0.6}%, 0.22)`;
    g.beginPath();
    g.arc(x, y, size * (0.004 + r() * 0.012), 0, Math.PI * 2);
    g.fill();
  }
  drawMotif(g, size / (2 * half), size / 2, size / 2, R, r);
  // The monument's white platform.
  g.fillStyle = '#ebe7de';
  g.beginPath();
  for (let i = 0; i < data.hub.length; i += 2) {
    const [x, y] = toCanvas(data.hub[i], data.hub[i + 1]);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  g.restore();
  // The walkway's joints, and a thin bright curb along the lawn.
  g.strokeStyle = 'rgba(120, 112, 100, 0.35)';
  g.lineWidth = Math.max(1, size / 1400);
  for (let a = 0; a < 360; a += 3) {
    const t = (a * Math.PI) / 180;
    g.beginPath();
    g.moveTo(size / 2 + Math.cos(t) * (px(R) - size / 2), size / 2 + Math.sin(t) * (px(R) - size / 2));
    g.lineTo(size / 2 + Math.cos(t) * (px(R + WALK) - size / 2), size / 2 + Math.sin(t) * (px(R + WALK) - size / 2));
    g.stroke();
  }
  g.strokeStyle = '#eeebe4';
  g.lineWidth = Math.max(2, (0.3 / (2 * half)) * size);
  g.beginPath();
  g.arc(size / 2, size / 2, px(R) - size / 2, 0, Math.PI * 2);
  g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * The silver Victory Monument at the middle of the roof lawn: a ribbon looping
 * up in a tall figure of eight (a stylised xarıbülbül flower), on a stone base
 * (built into `plinth`, the park's white stone, to save a draw call).
 */
function monument(f: Frame, base: number, chrome: MeshStandardMaterial, plinth: MeshBuilder): Mesh {
  const H = 7.6;
  const w = 1.7;
  const pts: Vector3[] = [];
  for (let k = 0; k < 64; k++) {
    const t = (k / 64) * Math.PI * 2;
    const lateral = w * Math.sin(2 * t) * (1 - 0.25 * Math.cos(t));
    const depth = 0.45 * Math.sin(t);
    const p = f.at(depth, lateral, base + 1.6 + (H / 2) * (1 - Math.cos(t)) + 0.35);
    pts.push(new Vector3(p[0], p[1], p[2]));
  }
  const ribbon = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts, true), QUALITY.low ? 40 : 128, 0.26, QUALITY.low ? 4 : 8, true), chrome);
  ribbon.name = 'victory-monument';
  plinth.floodlit = false;
  const octagon = (rad: number): V2[] => {
    const o: V2[] = Array.from({ length: 8 }, (_, k) => f.xz(Math.cos(((k + 0.5) / 8) * Math.PI * 2) * rad, Math.sin(((k + 0.5) / 8) * Math.PI * 2) * rad));
    return ringArea(o) < 0 ? o.reverse() : o;
  };
  // A low white platform, then the base of polished dark granite, tapering to the ribbon's foot (photos 4 and 6).
  const pad = octagon(3.3);
  plinth.prism(pad, f.base + base - 0.3, f.base + base + 0.2);
  plinth.cap(pad, f.base + base + 0.2, true);
  plinth.tag = GRANITE;
  const oct = octagon(2.3);
  const top = octagon(1.5);
  plinth.prism(oct, f.base + base + 0.2, f.base + base + 1.1);
  for (let k = 0; k < 8; k++) {
    const [a, b] = [oct[k], oct[(k + 1) % 8]];
    const [c, d] = [top[(k + 1) % 8], top[k]];
    const mid = f.xz(0, 0);
    const out: V3 = [(a[0] + b[0]) / 2 - mid[0], 0.8, (a[1] + b[1]) / 2 - mid[1]];
    plinth.face([[a[0], f.base + base + 1.1, a[1]], [b[0], f.base + base + 1.1, b[1]], [c[0], f.base + base + 1.95, c[1]], [d[0], f.base + base + 1.95, d[1]]], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  plinth.cap(top, f.base + base + 1.95, true);
  plinth.tag = null;
  ribbon.castShadow = !QUALITY.low;
  ribbon.receiveShadow = true;
  return ribbon;
}

/** A solid strip along an open polyline (world x/z): `width` across, from y0 to y1, with a top. */
function strip(b: MeshBuilder, line: V2[], width: number, y0: number, y1: number): void {
  const left = offsetRing(line, width / 2, false);
  const right = offsetRing(line, -width / 2, false);
  const poly = left.concat(right.slice().reverse());
  if (ringArea(poly) < 0) poly.reverse();
  b.prism(poly, y0, y1);
  b.cap(poly, y1, true);
}

export function createVictoryPark(data: VictoryParkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'victory-park';
  const footprints: Footprint[] = [];
  const axis = data.axis;

  // The arch, on the lowest ground under it.
  const archFrame = new Frame(data.arch, axis, 0);
  const archGround: number[] = [];
  for (const [u, v] of [[-12, -12], [-12, 12], [12, -7], [12, 7], [0, 0]]) archGround.push(...archFrame.xz(u, v));
  // Small lamps (the arch's and the park's) share one mesh.
  const lights = new MeshBuilder();
  lights.floodlit = false;
  const arch = createVictoryArch(data.arch, axis, terrain.minHeightUnder(archGround) - 0.15, lights);
  group.add(arch.group);
  footprints.push(...arch.footprints);

  // The museum: frame at the lawn's middle, roof heights from the ground there.
  const R = data.museum.radius;
  const g0 = terrain.heightAt(data.museum.center[0], data.museum.center[1]);
  const f = new Frame(data.museum.center, axis, g0);
  const roofAt = (u: number) => (ROOF_EAST + ROOF_WEST) / 2 - (u / R) * ((ROOF_WEST - ROOF_EAST) / 2);
  const groundAt = (u: number, v: number) => {
    const [x, z] = f.xz(u, v);
    return terrain.heightAt(x, z) - g0;
  };

  const entranceLamps: V2[] = [];
  const white = stoneMaterial();
  const lawnMat = new MeshStandardMaterial({ map: roofTexture(data, f, R + WALK, QUALITY.low ? 512 : 1024), roughness: 0.92, metalness: 0 });
  // The walkway's lamps light the roof after dark (they're in the baked lamp map, see below).
  addLampLight(lawnMat);
  const glass = glassMaterial();
  const lamps = lampMaterial();
  // Thin water running over grey stone steps: greyer and paler than open water (photos 5 and 6).
  const water = new MeshStandardMaterial({ color: 0x6f8e98, roughness: 0.12, metalness: 0.2 });
  const chrome = material(0xdfe2e5, 0.16, { metalness: 1 });

  // Roof lawn and walkway: one tilted disc.
  const roof = new MeshBuilder();
  roof.floodlit = false;
  const segs = QUALITY.low ? 72 : 128;
  const outerR = R + WALK;
  const ring = (rad: number, k: number): [number, number] => [Math.cos((k / segs) * Math.PI * 2) * rad, Math.sin((k / segs) * Math.PI * 2) * rad];
  const roofUV = (u: number, v: number): V2 => [(u / outerR + 1) / 2, (v / outerR + 1) / 2];
  for (let k = 0; k < segs; k++) {
    const [u0, v0] = ring(outerR, k);
    const [u1, v1] = ring(outerR, k + 1);
    roof.triangle(f.at(0, 0, roofAt(0)), f.at(u0, v0, roofAt(u0)), f.at(u1, v1, roofAt(u1)), [0, 1, 0], [0, 1, 0], [0, 1, 0], roofUV(0, 0), roofUV(u0, v0), roofUV(u1, v1), [0, 1, 0]);
  }
  // The arch's passage is paved (OSM maps lawn under it): a floor in the texture's paving
  // corner, on the roof's lamp-lit material, so the uplights' pool shows on it after dark.
  const PAVING: V2 = [0.012, 0.012];
  const [pw, pe] = [ARCH_PASSAGE.west - 0.8, ARCH_PASSAGE.east + 0.5];
  for (let i = 0; i < 12; i++) {
    const [ua, ub] = [pw + ((pe - pw) * i) / 12, pw + ((pe - pw) * (i + 1)) / 12];
    const [ha, hb] = [ARCH_PASSAGE.halfAt(ua) + 0.3, ARCH_PASSAGE.halfAt(ub) + 0.3];
    for (let j = 0; j < 4; j++) {
      const p = (u: number, h: number, t: number): V3 => {
        const [x, z] = archFrame.xz(u, -h + 2 * h * t);
        return [x, terrain.heightAt(x, z) + 0.06, z];
      };
      roof.face([p(ua, ha, j / 4), p(ub, hb, j / 4), p(ub, hb, (j + 1) / 4), p(ua, ha, (j + 1) / 4)], [0, 1, 0], [PAVING, PAVING, PAVING, PAVING]);
    }
  }

  // The white ring: parapet, top, and the ribbed fascia, which reaches the ground where the roof is low.
  const band = new MeshBuilder();
  band.ground = g0;
  const ribs = QUALITY.low ? 84 : 240;
  const rIn = outerR;
  const rOut = outerR + RING;
  const bottomAt = (u: number, v: number) => Math.max(groundAt(u, v) - 0.3, roofAt(u) - FASCIA);
  const glassR = rOut - GLASS_SET;
  const columns: number[] = [];
  for (let k = 0; k < ribs; k++) {
    const t0 = (k / ribs) * Math.PI * 2;
    const t1 = ((k + 1) / ribs) * Math.PI * 2;
    const tm = (t0 + t1) / 2;
    const at = (t: number, rad: number): V2 => [Math.cos(t) * rad, Math.sin(t) * rad];
    const [ia, ib] = [at(t0, rIn), at(t1, rIn)];
    const top = (p: V2) => roofAt(p[0]) + PARAPET;
    // Parapet's inner face and top.
    band.floodlit = false;
    band.face([f.at(ia[0], ia[1], roofAt(ia[0])), f.at(ib[0], ib[1], roofAt(ib[0])), f.at(ib[0], ib[1], top(ib)), f.at(ia[0], ia[1], top(ia))], f.dir(-Math.cos(tm), -Math.sin(tm)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const [oa, ob] = [at(t0, rOut), at(t1, rOut)];
    band.face([f.at(ia[0], ia[1], top(ia)), f.at(ib[0], ib[1], top(ib)), f.at(ob[0], ob[1], top(ob)), f.at(oa[0], oa[1], top(oa))], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    // The fascia: two faces per rib, the middle set back, so it reads ribbed in raking light.
    band.floodlit = true;
    const om = at(tm, rOut - 0.12);
    for (const [a, c] of [[oa, om], [om, ob]] as [V2, V2][]) {
      let n: V2 = [c[1] - a[1], -(c[0] - a[0])];
      if (n[0] * Math.cos(tm) + n[1] * Math.sin(tm) < 0) n = [-n[0], -n[1]];
      const l = Math.hypot(n[0], n[1]);
      band.face(
        [f.at(a[0], a[1], bottomAt(a[0], a[1])), f.at(c[0], c[1], bottomAt(c[0], c[1])), f.at(c[0], c[1], top(c)), f.at(a[0], a[1], top(a))],
        f.dir(n[0] / l, n[1] / l),
        [[0, 0], [1, 0], [1, 1], [0, 1]],
      );
    }
    // Where the fascia stops short of the ground: its underside, and the glass behind it.
    const ga = at(t0, glassR);
    const gb = at(t1, glassR);
    const clear = (p: V2) => bottomAt(p[0], p[1]) - groundAt(p[0], p[1]);
    if (clear(oa) > 0.2 || clear(ob) > 0.2) {
      band.floodlit = false;
      band.face([f.at(ga[0], ga[1], bottomAt(oa[0], oa[1])), f.at(gb[0], gb[1], bottomAt(ob[0], ob[1])), f.at(ob[0], ob[1], bottomAt(ob[0], ob[1])), f.at(oa[0], oa[1], bottomAt(oa[0], oa[1]))], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      if (k % 6 === 0 && clear(oa) > 2.4) columns.push(tm);
    }
  }
  // The outer ring (photos 1, 4 and 6): a white walkway a few meters out from the museum,
  // rising from the lawns on its east side round both flanks to meet the arch on the west
  // at about the roof's height, its smooth outer face swelling into a tall white wall there.
  {
    const [r0, r1] = [rOut + 3.6, rOut + 7.6];
    const START = (50 * Math.PI) / 180; // from the east
    const END = (154 * Math.PI) / 180; // stops short of the arch and the entrance ramp
    const deckAt = (t: number) => OUTER_TOP * Math.pow((Math.abs(t) - START) / (END - START), 1.3);
    const segs = QUALITY.low ? 16 : 56;
    band.floodlit = true;
    for (const side of [1, -1]) {
      for (let k = 0; k < segs; k++) {
        const [ta, tb] = [side * (START + ((END - START) * k) / segs), side * (START + ((END - START) * (k + 1)) / segs)];
        const at = (t: number, rad: number): V2 => [Math.cos(t) * rad, Math.sin(t) * rad];
        const [ia, ib, oa, ob] = [at(ta, r0), at(tb, r0), at(ta, r1), at(tb, r1)];
        const [ya, yb] = [deckAt(ta), deckAt(tb)];
        const gr = (p: V2) => groundAt(p[0], p[1]) - 0.3;
        const tm = (ta + tb) / 2;
        const out = f.dir(Math.cos(tm), Math.sin(tm));
        const inn = f.dir(-Math.cos(tm), -Math.sin(tm));
        const P = (p: V2, y: number) => f.at(p[0], p[1], y);
        // Deck, outer face up to the parapet's top, inner face, and (desktop) the parapet's top and inner side.
        band.face([P(ia, ya), P(ib, yb), P(ob, yb), P(oa, ya)], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
        band.face([P(oa, gr(oa)), P(ob, gr(ob)), P(ob, yb + PARAPET), P(oa, ya + PARAPET)], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        band.face([P(ia, gr(ia)), P(ib, gr(ib)), P(ib, yb + 0.05), P(ia, ya + 0.05)], inn, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        if (!QUALITY.low) {
          const [pa, pb] = [at(ta, r1 - 0.3), at(tb, r1 - 0.3)];
          band.face([P(pa, ya + PARAPET), P(pb, yb + PARAPET), P(ob, yb + PARAPET), P(oa, ya + PARAPET)], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
          band.face([P(pa, ya), P(pb, yb), P(pb, yb + PARAPET), P(pa, ya + PARAPET)], inn, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        }
      }
      // The tall end by the arch.
      const t = side * END;
      const [i, o] = [[Math.cos(t) * r0, Math.sin(t) * r0] as V2, [Math.cos(t) * r1, Math.sin(t) * r1] as V2];
      const y = deckAt(t) + PARAPET;
      band.face([f.at(i[0], i[1], groundAt(i[0], i[1]) - 0.3), f.at(o[0], o[1], groundAt(o[0], o[1]) - 0.3), f.at(o[0], o[1], y), f.at(i[0], i[1], y)], f.dir(-Math.sin(t) * side, Math.cos(t) * side), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }
  // Slim columns under the fascia where the museum's entrance front is tall.
  band.floodlit = true;
  for (const t of columns) {
    const [u, v] = [Math.cos(t) * (rOut - 0.9), Math.sin(t) * (rOut - 0.9)];
    const [x, z] = f.xz(u, v);
    band.box(x, z, f.base + groundAt(u, v) - 0.3, f.base + bottomAt(u, v), 0.45, 0.45, Math.atan2(axis[1], axis[0]) + t);
  }

  // The museum's glass front under the ring, and the round skylight in the lawn beside it.
  const glazing = new MeshBuilder();
  glazing.floodlit = false;
  for (let k = 0; k < ribs; k += 2) {
    const t0 = (k / ribs) * Math.PI * 2;
    const t1 = ((k + 2) / ribs) * Math.PI * 2;
    const a: V2 = [Math.cos(t0) * glassR, Math.sin(t0) * glassR];
    const b: V2 = [Math.cos(t1) * glassR, Math.sin(t1) * glassR];
    const ta = bottomAt(Math.cos(t0) * rOut, Math.sin(t0) * rOut) + 0.3;
    const tb = bottomAt(Math.cos(t1) * rOut, Math.sin(t1) * rOut) + 0.3;
    const ya = groundAt(a[0], a[1]) - 0.4;
    const yb = groundAt(b[0], b[1]) - 0.4;
    if (ta - ya < 0.9 && tb - yb < 0.9) continue;
    const tm = (t0 + t1) / 2;
    glazing.face([f.at(a[0], a[1], ya), f.at(b[0], b[1], yb), f.at(b[0], b[1], tb), f.at(a[0], a[1], ta)], f.dir(Math.cos(tm), Math.sin(tm)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  // The museum's entrance (Wikimedia photo, Nov 2025): a ramp sunk between white walls
  // along the arch's north side, down to a glass front under the ring with the museum's name.
  {
    const [vA, vB] = [12.6, 20.6]; // the ramp's sides, left of the axis
    const [uStart, uDown] = [-84, -60]; // where it leaves the forecourt, and where it levels out
    const uEnd = -Math.sqrt(glassR * glassR - ((vA + vB) / 2) ** 2) + 0.4;
    const gAt = (u: number, v: number) => groundAt(u, v);
    // As deep as the ground allows (the flat ground beyond the terrain lies at sea level).
    const deepest = Math.min(3, gAt(uDown, (vA + vB) / 2) + f.base - 0.6);
    const floorAt = (u: number, v: number) => (u <= uDown ? gAt(u, v) - deepest * Math.min(1, (u - uStart) / (uDown - uStart)) : gAt(uDown, v) - deepest);
    addDrapeCut([...f.xz(uStart, vA), ...f.xz(uEnd + 0.5, vA), ...f.xz(uEnd + 0.5, vB), ...f.xz(uStart, vB)]);
    const n = QUALITY.low ? 8 : 16;
    for (let i = 0; i < n; i++) {
      const [ua, ub] = [uStart + ((uEnd + 0.5 - uStart) * i) / n, uStart + ((uEnd + 0.5 - uStart) * (i + 1)) / n];
      roof.face(
        [f.at(ua, vA, floorAt(ua, vA)), f.at(ub, vA, floorAt(ub, vA)), f.at(ub, vB, floorAt(ub, vB)), f.at(ua, vB, floorAt(ua, vB))],
        [0, 1, 0],
        [PAVING, PAVING, PAVING, PAVING],
      );
      // The walls: from the ramp's floor to a low curb just above the forecourt (so it reads as
      // sunk into it, as in the photo), both faces and a top.
      band.floodlit = false;
      for (const [v, inward] of [[vA, 1], [vB, -1]] as [number, number][]) {
        const top = (u: number) => gAt(u, v) + 0.3;
        for (const [off, face] of [[0, inward], [-0.35 * inward, -inward]] as [number, number][]) {
          const vv = v + off;
          const bottom = (u: number) => (face === inward ? floorAt(u, v) : gAt(u, vv) - 0.3);
          band.face([f.at(ua, vv, bottom(ua)), f.at(ub, vv, bottom(ub)), f.at(ub, vv, top(ub)), f.at(ua, vv, top(ua))], f.dir(0, face), [[0, 0], [1, 0], [1, 1], [0, 1]]);
        }
        band.face([f.at(ua, v, top(ua)), f.at(ub, v, top(ub)), f.at(ub, v - 0.35 * inward, top(ub)), f.at(ua, v - 0.35 * inward, top(ua))], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      }
    }
    // The glass front at the ramp's foot, up to the fascia, and the name above the doors.
    const fy = (v: number) => bottomAt(uEnd - 2.5, v);
    glazing.face([f.at(uEnd, vA, floorAt(uEnd, vA) - 0.1), f.at(uEnd, vB, floorAt(uEnd, vB) - 0.1), f.at(uEnd, vB, fy(vB) + 0.3), f.at(uEnd, vA, fy(vA) + 0.3)], f.dir(-1, 0), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const yS = floorAt(uEnd, (vA + vB) / 2) + 3.4;
    const [s0, s1] = [SIGN_UV[0], SIGN_UV[0] + SIGN_UV[2]];
    roof.face(
      [f.at(uEnd - 0.08, vB - 1.5, yS), f.at(uEnd - 0.08, vA + 1.5, yS), f.at(uEnd - 0.08, vA + 1.5, yS + 0.9), f.at(uEnd - 0.08, vB - 1.5, yS + 0.9)],
      f.dir(-1, 0),
      [[s0, SIGN_UV[1]], [s1, SIGN_UV[1]], [s1, SIGN_UV[1] + SIGN_UV[3]], [s0, SIGN_UV[1] + SIGN_UV[3]]],
    );
    // Lamps by the doors, in the baked lamp map with the rest.
    for (const v of [vA + 1.5, vB - 1.5]) entranceLamps.push(f.xz(uEnd - 3, v));
  }
  const sk = data.skylight;
  const skyBase = terrain.heightAt(sk.center[0], sk.center[1]);
  const drum: V2[] = Array.from({ length: 24 }, (_, k) => [sk.center[0] + Math.cos((k / 24) * Math.PI * 2) * sk.radius, sk.center[1] + Math.sin((k / 24) * Math.PI * 2) * sk.radius]);
  if (ringArea(drum) < 0) drum.reverse();
  glazing.prism(drum, skyBase - 0.2, skyBase + 1.1);
  glazing.cap(drum, skyBase + 1.1, true);
  const glassMesh = new Mesh(glazing.build(), glass);
  glassMesh.name = 'victory-museum-glass';
  footprints.push(footprintFromRing(drum));

  // White stone in the park: the skylight's rim, the pools' curbs, the terraces' seats, the plazas' sculptures.
  const stone = band; // one mesh for all the white stone, ring included
  stone.floodlit = false;
  const rim = offsetRing(drum, 0.35);
  stone.prism(rim, skyBase - 0.2, skyBase + 0.35);
  stone.cap(rim, skyBase + 0.35, true, [drum]);
  const pools = new MeshBuilder();
  pools.floodlit = false;
  for (const flat of data.pools) {
    const ring = toV2(flat);
    const y = terrain.minHeightUnder(flat);
    const inner = offsetRing(ring, -0.45);
    stone.prism(ring, y - 0.3, y + 0.4);
    stone.prism(inner.slice().reverse(), y + 0.1, y + 0.4);
    stone.cap(ring, y + 0.4, true, [inner]);
    pools.cap(inner, y + 0.22, true);
    // Low weirs right across each pool, where the water steps down in a cascade (photos 5 and 6):
    // a dozen steps along its length on desktop, five on phones.
    const us = inner.map((p) => p[0] * axis[0] + p[1] * axis[1]);
    const [u0, u1] = [Math.min(...us), Math.max(...us)];
    const c = inner.reduce((s, p) => [s[0] + p[0] / inner.length, s[1] + p[1] / inner.length] as V2, [0, 0] as V2);
    const cu = c[0] * axis[0] + c[1] * axis[1];
    const steps = QUALITY.low ? 5 : 13;
    for (let w = 0; w < steps; w++) {
      const du = u0 + 1.5 + ((u1 - u0 - 3) * (w + 0.5)) / steps - cu;
      const along: V2 = [c[0] + axis[0] * du, c[1] + axis[1] * du];
      if (!inside(along, inner)) continue;
      const ends = [1, -1].map((s): V2 => {
        // Walk out across the pool to its curb, then halve the step back and forth onto the edge.
        const at = (d: number): V2 => [along[0] + axis[1] * s * d, along[1] - axis[0] * s * d];
        let [lo, hi] = [0, 60];
        for (let i = 0; i < 18; i++) {
          const mid = (lo + hi) / 2;
          if (inside(at(mid), inner)) lo = mid;
          else hi = mid;
        }
        return at(Math.max(0, lo - 0.1));
      });
      if (Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]) > 2) strip(stone, ends, 0.3, y + 0.1, y + 0.3);
    }
  }
  const poolMesh = new Mesh(pools.build(), water);
  poolMesh.name = 'victory-pools';
  poolMesh.receiveShadow = true;
  for (const flat of data.terraces) {
    // The terraces fan out from the museum in grass strips with white stone seats between
    // them: a seat along one long side of each strip (its long axis from the points' spread).
    const ring = toV2(flat);
    const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length] as V2, [0, 0] as V2);
    let [sxx, sxz, szz] = [0, 0, 0];
    for (const [x, z] of ring) {
      sxx += (x - c[0]) ** 2;
      sxz += (x - c[0]) * (z - c[1]);
      szz += (z - c[1]) ** 2;
    }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const e: V2 = [Math.cos(ang), Math.sin(ang)];
    const nrm: V2 = [-e[1], e[0]];
    const along = ring.map(([x, z]) => (x - c[0]) * e[0] + (z - c[1]) * e[1]);
    const across = Math.max(...ring.map(([x, z]) => (x - c[0]) * nrm[0] + (z - c[1]) * nrm[1]));
    const [t0, t1] = [Math.min(...along) * 0.9, Math.max(...along) * 0.9];
    const off = across + 0.3;
    const line: V2[] = [[c[0] + e[0] * t0 + nrm[0] * off, c[1] + e[1] * t0 + nrm[1] * off], [c[0] + e[0] * t1 + nrm[0] * off, c[1] + e[1] * t1 + nrm[1] * off]];
    if (t1 - t0 < 2) continue;
    const y = terrain.minHeightUnder(flat);
    strip(stone, line, 0.55, y - 0.2, y + 0.45);
  }
  stone.floodlit = true;
  stone.ground = 0;
  for (const [i, p] of data.plazas.entries()) {
    // A white swoop on each round plaza, like a wing or a petal, turned a different way on each.
    const y = terrain.heightAt(p.center[0], p.center[1]);
    stone.ground = y;
    const rad = Math.min(p.radius * 0.5, 4);
    const turn = i * 2.1 + 0.6;
    const n = 18;
    const pt = (k: number, rr: number): V2 => {
      const a = turn + (k / n) * 2.6;
      return [p.center[0] + Math.cos(a) * rr, p.center[1] + Math.sin(a) * rr];
    };
    const hAt = (k: number) => 0.5 + 2.8 * Math.pow(Math.sin((Math.PI * k) / n), 1.6) * (0.6 + 0.4 * (k / n));
    for (let k = 0; k < n; k++) {
      const [ia, ib, oa, ob] = [pt(k, rad - 0.17), pt(k + 1, rad - 0.17), pt(k, rad + 0.17), pt(k + 1, rad + 0.17)];
      const [ha, hb] = [y + hAt(k), y + hAt(k + 1)];
      const out: V3 = [(oa[0] + ob[0]) / 2 - p.center[0], 0, (oa[1] + ob[1]) / 2 - p.center[1]];
      stone.face([[oa[0], y - 0.1, oa[1]], [ob[0], y - 0.1, ob[1]], [ob[0], hb, ob[1]], [oa[0], ha, oa[1]]], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      stone.face([[ia[0], y - 0.1, ia[1]], [ib[0], y - 0.1, ib[1]], [ib[0], hb, ib[1]], [ia[0], ha, ia[1]]], [-out[0], 0, -out[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      stone.face([[ia[0], ha, ia[1]], [ib[0], hb, ib[1]], [ob[0], hb, ob[1]], [oa[0], ha, oa[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }
  // The flag on its mound at the far end, in the memorial garden's rows of stone blocks.
  const flagFoot = flagMound(data.flag, axis, terrain, stone);
  if (data.garden) memorialGarden(data.garden, terrain, stone, QUALITY.low);
  const ribbon = monument(f, roofAt(0), chrome, stone);
  // The building site in the empty lot east of the park: its earth on the roof's material, the rest in stone.
  if (data.lot) buildingSite(data.lot, terrain, roof, stone, QUALITY.low);
  const roofMesh = new Mesh(roof.build(), lawnMat);
  roofMesh.name = 'victory-museum-roof';
  roofMesh.receiveShadow = true;
  const stoneMesh = new Mesh(stone.build(), white);
  stoneMesh.name = 'victory-park-stone';
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;

  // Lights: a line along the fascia's lower edge where the museum's front is glazed, and
  // low lamps along the walkway round the lawn.
  for (let k = 0; k < ribs; k += QUALITY.low ? 6 : 2) {
    const t = (k / ribs) * Math.PI * 2;
    const [u, v] = [Math.cos(t) * (rOut - 0.25), Math.sin(t) * (rOut - 0.25)];
    if (bottomAt(u, v) - groundAt(u, v) > 0.6) {
      const [x, z] = f.xz(u, v);
      lights.box(x, z, f.base + bottomAt(u, v) - 0.08, f.base + bottomAt(u, v) - 0.02, 0.6, 0.12, Math.atan2(axis[1], axis[0]) + t + Math.PI / 2, true);
    }
  }
  // The walkway's bollards: their light joins the baked lamp map (the roof's lawn and
  // walkway read it), with the arch's uplights, which pool warm light through the passage.
  const baked: { x: number; z: number; kind: number; heading: number }[] = [];
  for (let k = 0; k < BOLLARDS; k++) {
    const t = ((k + 0.5) / BOLLARDS) * Math.PI * 2;
    const [lu, lv] = [Math.cos(t) * (rIn - 0.3), Math.sin(t) * (rIn - 0.3)];
    const [x, z] = f.xz(lu, lv);
    // Phones draw every other bollard; the light map has them all either way.
    if (!QUALITY.low || k % 2 === 0) lights.box(x, z, f.base + roofAt(lu), f.base + roofAt(lu) + 0.35, 0.14, 0.14);
    baked.push({ x, z, kind: 0, heading: 0 });
  }
  for (const [x, z] of arch.uplights) baked.push({ x, z, kind: 3, heading: 0 });
  for (const [x, z] of entranceLamps) baked.push({ x, z, kind: 0, heading: 0 });
  addLandmarkLamps(baked);
  const lightMesh = new Mesh(lights.build(), lamps);
  lightMesh.name = 'victory-park-lights';

  group.add(roofMesh, glassMesh, stoneMesh, poolMesh, lightMesh, ribbon);

  // The roof can't be walked onto from the park (it stands above the ground on most sides).
  const disc: V2[] = Array.from({ length: 48 }, (_, k) => f.xz(Math.cos((k / 48) * Math.PI * 2) * rOut, Math.sin((k / 48) * Math.PI * 2) * rOut));
  if (ringArea(disc) < 0) disc.reverse();
  footprints.push(footprintFromRing(disc));

  // The flag, flying southeast on Baku's north wind.
  const heading: V2 = [0.75, 0.66];
  const flag = createGovernmentFlag(data.flag, flagFoot, [-heading[0] / 0.92, -heading[1] / 0.92], [0, 0]);
  // Phones skip the slim pole's and cloth's shadows (two draw calls).
  if (QUALITY.low) flag.traverse((o) => (o.castShadow = false));
  group.add(flag);
  return { group, footprints };
}

function inside(p: V2, ring: V2[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}
