import {
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  SpotLight,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { Kit, roundedRect } from './kit';
import { BENCH, LAMP, LAMP_POWER, PALETTE, ROOM, SCONCE, SEAT, SPILL, TABLE, WINDOW } from './layout';
import { addProps } from './props';
import { carpetTexture, frostTexture, roomTexture, upholsteryTexture, woodTexture } from './textures';

/*
 * The compartment of a night train, built in code: mahogany panelling with
 * raised panels and a lighter frame round a big round-cornered window, a
 * pale arched ceiling, a bench in madder-red buta upholstery facing the
 * window, a little table under it, velvet curtains tied back, a brass luggage
 * rack with an old suitcase, a sliding door with frosted glass, and a carpet
 * runner. Its own scene, drawn over the city after it (see journey.ts), with
 * its own warm light: the table lamp, a dim ceiling bowl and the cool night
 * through the window.
 * Measurements in layout.ts.
 */

const WALL_T = 0.06;

/** Baked shading: darker into the corners, along the floor and under the table and bench. */
function shade(x: number, y: number, z: number): number {
  const cx = Math.min(ROOM.halfX - Math.abs(x), 0.6) / 0.6;
  const cz = Math.min(ROOM.halfZ - Math.abs(z), 0.6) / 0.6;
  const corner = 0.72 + 0.28 * Math.min(1, Math.sqrt(cx * cx + cz * cz) * 1.2);
  const floor = 0.6 + 0.4 * Math.min(1, y / 0.35);
  const ceiling = 1 - 0.18 * Math.max(0, (y - 1.95) / 0.4);
  const underTable = y < TABLE.top && x > TABLE.x0 - 0.05 && Math.abs(z - TABLE.z) < TABLE.halfZ ? 0.62 : 1;
  const underBench = y < BENCH.seat - 0.05 && x > BENCH.x0 - 0.05 && x < BENCH.x1 + 0.05 ? 0.7 : 1;
  return corner * floor * ceiling * underTable * underBench;
}

export interface CarriageMaterials {
  wood: MeshPhysicalMaterial;
  paint: MeshStandardMaterial;
  fabric: MeshPhysicalMaterial;
  velvet: MeshPhysicalMaterial;
  carpet: MeshStandardMaterial;
  brass: MeshStandardMaterial;
  misc: MeshStandardMaterial;
  leather: MeshStandardMaterial;
  glass: MeshStandardMaterial;
  tea: MeshStandardMaterial;
  glow: MeshBasicMaterial;
  frost: MeshBasicMaterial;
}

function materials(textures: { wood: Texture; uph: Texture; carpet: Texture; frost: Texture }): CarriageMaterials {
  return {
    wood: new MeshPhysicalMaterial({ map: textures.wood, vertexColors: true, roughness: 0.48, clearcoat: 0.55, clearcoatRoughness: 0.22, envMapIntensity: 0.8 }),
    paint: new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, envMapIntensity: 0.5 }),
    fabric: new MeshPhysicalMaterial({ map: textures.uph, vertexColors: true, roughness: 0.92, sheen: 0.7, sheenRoughness: 0.5, sheenColor: new Color('#d08a6a'), envMapIntensity: 0.4 }),
    velvet: new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.9, sheen: 1, sheenRoughness: 0.35, sheenColor: new Color('#4e7a60'), envMapIntensity: 0.4 }),
    carpet: new MeshStandardMaterial({ map: textures.carpet, vertexColors: true, roughness: 0.96, envMapIntensity: 0.3 }),
    brass: new MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: 0.3, envMapIntensity: 1.3 }),
    misc: new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, envMapIntensity: 0.7 }),
    leather: new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, envMapIntensity: 0.6 }),
    glass: new MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.2, roughness: 0.03, metalness: 0, envMapIntensity: 2.2, depthWrite: false }),
    tea: new MeshStandardMaterial({ vertexColors: true, roughness: 0.08, emissive: new Color('#6a1e06'), emissiveIntensity: 0.35, envMapIntensity: 1.2 }),
    glow: new MeshBasicMaterial({ vertexColors: true, color: new Color(1, 1, 1) }),
    frost: new MeshBasicMaterial({ map: textures.frost, vertexColors: true }),
  };
}

/** The window wall: a panel in the plane x = halfX (its face toward the room), with the window's rounded opening. */
function wallWithWindow(): BufferGeometry {
  // Shape coordinates (u, v) = (-z, y): after turning a quarter about Y, the extrusion runs along +X.
  const s = new Shape();
  const hz = ROOM.halfZ;
  s.moveTo(-hz, 0);
  s.lineTo(hz, 0);
  s.lineTo(hz, ROOM.height);
  s.lineTo(-hz, ROOM.height);
  s.closePath();
  s.holes.push(new Shape(roundedRect(WINDOW.w, WINDOW.h, WINDOW.r, 8).map((p) => new Vector2(p.x - WINDOW.z, p.y + WINDOW.y))));
  const g = new ExtrudeGeometry(s, { depth: WALL_T, bevelEnabled: false, curveSegments: 8 });
  g.rotateY(Math.PI / 2);
  g.translate(ROOM.halfX, 0, 0);
  return g;
}

/** A ring between two rounded rectangles (the window frame), `depth` deep, facing the room. */
function frameRing(w: number, h: number, r: number, width: number, depth: number): BufferGeometry {
  const outer = new Shape(roundedRect(w + width * 2, h + width * 2, r + width, 8));
  outer.holes.push(new Shape(roundedRect(w, h, r, 8)));
  const g = new ExtrudeGeometry(outer, { depth, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 8 });
  return g;
}

/** A pleated curtain panel: `w` wide at the top, gathered to `waist` at height `tieY`, hanging from `top` to `bottom`. */
function curtain(w: number, top: number, bottom: number, tieY: number, waist: number, pleats: number): BufferGeometry {
  const cols = pleats * 4;
  const rows = 18;
  const g = new PlaneGeometry(1, 1, cols, rows);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5; // 0..1 across
    const v = p.getY(i) + 0.5; // 0..1 up
    const y = bottom + v * (top - bottom);
    // Width narrows toward the tieback and flares a little below it.
    const k = y > tieY ? (y - tieY) / (top - tieY) : (tieY - y) / (tieY - bottom);
    const width = waist + (y > tieY ? (w - waist) * Math.pow(k, 0.8) : (w * 0.55 - waist) * Math.pow(k, 1.3));
    const pleat = Math.sin(u * pleats * Math.PI * 2) * (0.012 + 0.03 * (width / w));
    p.setXYZ(i, pleat, y, (u - 0.5) * width);
  }
  g.computeVertexNormals();
  return g;
}

/** The arched ceiling between the side walls, its crown along the middle. */
function ceiling(): BufferGeometry {
  const g = new PlaneGeometry(ROOM.halfX * 2, ROOM.halfZ * 2, 16, 2);
  g.rotateX(Math.PI / 2); // facing down
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / ROOM.halfX;
    p.setY(i, ROOM.height + ROOM.crown * (1 - x * x));
  }
  g.computeVertexNormals();
  return g;
}

export interface Carriage {
  scene: Scene;
  /** Moves along the train's path (world space). */
  group: Group;
  materials: Material[];
  /** The table lamp's spot and spill, at LAMP_POWER and LAMP_POWER * SPILL (flickered by the journey). */
  lamps: [SpotLight, PointLight];
  dispose(): void;
}

/** Builds the compartment into its own scene. */
export function createCarriage(renderer: WebGLRenderer): Carriage {
  const scene = new Scene();
  const group = new Group();
  group.name = 'intro-carriage';
  scene.add(group);

  const tex = { wood: woodTexture(), uph: upholsteryTexture(), carpet: carpetTexture(), frost: frostTexture() };
  tex.uph.repeat.set(5, 5); // buta a hand's width tall
  const mats = materials(tex);
  const kit = new Kit(0.9, shade);
  const P = PALETTE;
  const hx = ROOM.halfX;
  const hz = ROOM.halfZ;
  const H = ROOM.height;

  // --- The window wall: panelling round the opening, a lighter frame with a brass bead, a sill.
  kit.add('wood', wallWithWindow(), P.mahogany);
  const frame = frameRing(WINDOW.w, WINDOW.h, WINDOW.r, 0.055, 0.035);
  kit.add('wood', frame, P.frame, { at: [hx, WINDOW.y, WINDOW.z], rot: [0, -Math.PI / 2, 0] });
  const bead = frameRing(WINDOW.w - 0.004, WINDOW.h - 0.004, WINDOW.r, 0.008, 0.045);
  kit.add('brass', bead, P.brass, { at: [hx + 0.004, WINDOW.y, WINDOW.z], rot: [0, -Math.PI / 2, 0] });
  kit.box('wood', 0.07, 0.035, WINDOW.w + 0.2, P.frame, { at: [hx - 0.035, WINDOW.y - WINDOW.h / 2 - 0.06, WINDOW.z] });
  // Raised panels below the sill and in the corners beside the window, with inlay lines.
  for (const [z0, z1, y0, y1] of [
    [-hz + 0.08, WINDOW.z - WINDOW.w / 2 - 0.14, 0.12, 0.62],
    [WINDOW.z + WINDOW.w / 2 + 0.14, hz - 0.08, 0.12, 0.62],
    [-hz + 0.08, WINDOW.z - WINDOW.w / 2 - 0.14, 0.78, 1.86],
    [WINDOW.z + WINDOW.w / 2 + 0.14, hz - 0.08, 0.78, 1.86],
  ]) {
    const w = z1 - z0;
    const h = y1 - y0;
    if (w < 0.05) continue;
    kit.box('wood', 0.018, h, w, P.mahoganyDark, { at: [hx - 0.009, (y0 + y1) / 2, (z0 + z1) / 2] });
    for (const [dy, dz, ww, hh] of [
      [h / 2 - 0.02, 0, w, 0.012],
      [-h / 2 + 0.02, 0, w, 0.012],
      [0, w / 2 - 0.02, 0.012, h],
      [0, -w / 2 + 0.02, 0.012, h],
    ]) kit.box('wood', 0.024, hh, ww, P.inlay, { at: [hx - 0.012, (y0 + y1) / 2 + dy, (z0 + z1) / 2 + dz] });
  }
  // Under the window, below the table: two long panels.
  for (const dz of [-0.36, 0.36]) {
    kit.box('wood', 0.016, 0.42, 0.6, P.mahoganyDark, { at: [hx - 0.008, 0.38, WINDOW.z + dz] });
    kit.box('wood', 0.02, 0.44, 0.012, P.inlay, { at: [hx - 0.01, 0.38, WINDOW.z + dz - 0.3] });
    kit.box('wood', 0.02, 0.44, 0.012, P.inlay, { at: [hx - 0.01, 0.38, WINDOW.z + dz + 0.3] });
  }
  // A rail along the top of the panelling, under the luggage rack.
  kit.box('wood', 0.05, 0.05, hz * 2, P.frame, { at: [hx - 0.025, 1.93, 0] });

  // --- The other walls: panelled, with the sliding door in the front wall.
  kit.box('wood', WALL_T, H, hz * 2, P.mahogany, { at: [-hx - WALL_T / 2, H / 2, 0] }, [1, 6, 8]);
  kit.box('wood', hx * 2 + WALL_T * 2, H, WALL_T, P.mahogany, { at: [0, H / 2, -hz - WALL_T / 2] }, [8, 6, 1]);
  // Front wall, round the door opening (x from DOOR.x0 to DOOR.x1, up to 1.95).
  const DOOR = { x0: -0.62, x1: 0.08, top: 1.95 };
  kit.box('wood', DOOR.x0 + hx + WALL_T, H, WALL_T, P.mahogany, { at: [(-hx - WALL_T + DOOR.x0) / 2, H / 2, hz + WALL_T / 2] }, [2, 6, 1]);
  kit.box('wood', hx - DOOR.x1 + WALL_T, H, WALL_T, P.mahogany, { at: [(DOOR.x1 + hx + WALL_T) / 2, H / 2, hz + WALL_T / 2] }, [4, 6, 1]);
  kit.box('wood', DOOR.x1 - DOOR.x0, H - DOOR.top, WALL_T, P.mahogany, { at: [(DOOR.x0 + DOOR.x1) / 2, (H + DOOR.top) / 2, hz + WALL_T / 2] });
  // The door itself, a hand's width into its track: a panel with a frosted light, a brass pull and its frame.
  const doorW = DOOR.x1 - DOOR.x0;
  const doorX = (DOOR.x0 + DOOR.x1) / 2;
  kit.box('wood', doorW, 0.9, 0.035, P.frame, { at: [doorX, 0.45, hz + 0.012] });
  kit.box('wood', doorW, 0.2, 0.035, P.frame, { at: [doorX, DOOR.top - 0.1, hz + 0.012] });
  kit.box('wood', 0.09, DOOR.top - 1.1, 0.035, P.frame, { at: [DOOR.x0 + 0.045, (DOOR.top + 0.9) / 2 - 0.05, hz + 0.012] });
  kit.box('wood', 0.09, DOOR.top - 1.1, 0.035, P.frame, { at: [DOOR.x1 - 0.045, (DOOR.top + 0.9) / 2 - 0.05, hz + 0.012] });
  kit.add('frost', new PlaneGeometry(doorW - 0.18, DOOR.top - 1.1 - 0.1), '#7a644a', { at: [doorX, (DOOR.top + 0.9) / 2 - 0.05, hz + 0.02], rot: [0, Math.PI, 0] }, true);
  kit.box('brass', 0.02, 0.22, 0.03, P.brass, { at: [DOOR.x1 - 0.12, 1.05, hz - 0.01] });
  kit.box('wood', 0.04, DOOR.top, 0.07, P.mahoganyDark, { at: [DOOR.x0 - 0.02, DOOR.top / 2, hz - 0.005] });
  kit.box('wood', 0.04, DOOR.top, 0.07, P.mahoganyDark, { at: [DOOR.x1 + 0.02, DOOR.top / 2, hz - 0.005] });
  kit.box('wood', doorW + 0.08, 0.05, 0.07, P.mahoganyDark, { at: [doorX, DOOR.top + 0.025, hz - 0.005] });
  // Raised panels on the front wall beside the door (toward the window).
  kit.box('wood', hx - DOOR.x1 - 0.2, 0.9, 0.016, P.mahoganyDark, { at: [(DOOR.x1 + hx) / 2 + 0.02, 1.35, hz - 0.008] });
  kit.box('wood', hx - DOOR.x1 - 0.2, 0.5, 0.016, P.mahoganyDark, { at: [(DOOR.x1 + hx) / 2 + 0.02, 0.4, hz - 0.008] });
  kit.box('wood', hx - DOOR.x1 - 0.18, 0.012, 0.022, P.inlay, { at: [(DOOR.x1 + hx) / 2 + 0.02, 1.8, hz - 0.011] });
  kit.box('wood', hx - DOOR.x1 - 0.18, 0.012, 0.022, P.inlay, { at: [(DOOR.x1 + hx) / 2 + 0.02, 0.9, hz - 0.011] });

  // --- Floor and carpet runner, ceiling with ribs and the lamp bowl.
  kit.box('wood', hx * 2, 0.04, hz * 2, P.floor, { at: [0, -0.02, 0] }, [6, 1, 6]);
  const runner = new PlaneGeometry(hz * 2 - 0.1, 1.2, 1, 1);
  runner.rotateX(-Math.PI / 2);
  runner.rotateY(Math.PI / 2);
  const uv = runner.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.5, uv.getY(i));
  kit.add('carpet', runner, '#ffffff', { at: [-0.32, 0.004, 0] }, true);
  kit.add('paint', ceiling(), P.ceiling);
  // The end walls' arched tops, up to the ceiling.
  for (const z of [-hz, hz]) {
    const lun = new Shape();
    lun.moveTo(-hx, H - 0.02);
    for (let i = 0; i <= 16; i++) {
      const x = -hx + (i / 16) * hx * 2;
      lun.lineTo(x, H + ROOM.crown * (1 - (x / hx) ** 2) + 0.005);
    }
    lun.lineTo(hx, H - 0.02);
    lun.closePath();
    kit.add('wood', new ShapeGeometry(lun), P.mahogany, { at: [0, 0, z], rot: [0, z > 0 ? Math.PI : 0, 0] });
  }
  for (const z of [-0.75, 0, 0.75]) {
    const rib = ceiling();
    rib.scale(1, 1, 0.03 / (hz * 2));
    rib.translate(0, -0.012, z);
    kit.add('paint', rib, P.ceilingRib);
  }
  kit.box('wood', 0.06, 0.08, hz * 2, P.frame, { at: [hx - 0.03, H - 0.02, 0] });
  kit.box('wood', 0.06, 0.08, hz * 2, P.frame, { at: [-hx + 0.03, H - 0.02, 0] });
  kit.lathe('glow', [[0.0, 0], [0.13, 0.0], [0.15, 0.03], [0.12, 0.07], [0.0, 0.085]], '#9a7a58', { at: [0, H + ROOM.crown - 0.1, 0.0], rot: [Math.PI, 0, 0] }, 24);
  kit.lathe('brass', [[0.15, 0], [0.165, 0.012], [0.15, 0.024]], P.brass, { at: [0, H + ROOM.crown - 0.1, 0] }, 24);

  // --- The bench facing the window: wooden plinth, a buta-upholstered seat and back, carved ends.
  const bw = BENCH.x1 - BENCH.x0;
  const bz = (BENCH.z0 + BENCH.z1) / 2;
  const bl = BENCH.z1 - BENCH.z0;
  kit.box('wood', bw - 0.04, BENCH.seat - 0.1, bl, P.seatWood, { at: [(BENCH.x0 + BENCH.x1) / 2, (BENCH.seat - 0.1) / 2, bz] }, [1, 1, 3]);
  kit.box('fabric', bw, 0.11, bl - 0.02, '#ffffff', { at: [(BENCH.x0 + BENCH.x1) / 2, BENCH.seat - 0.05, bz] }, [2, 1, 4]);
  kit.box('fabric', 0.06, 0.03, bl - 0.02, '#c9a7a0', { at: [BENCH.x1 - 0.02, BENCH.seat - 0.01, bz] });
  kit.box('fabric', 0.14, 0.62, bl - 0.02, '#ffffff', { at: [BENCH.x0 + 0.06, BENCH.seat + 0.32, bz], rot: [0, 0, 0.12] }, [1, 3, 4]);
  for (const z of [BENCH.z0 - 0.03, BENCH.z1 + 0.03]) {
    kit.box('wood', bw + 0.02, 0.62, 0.05, P.seatWood, { at: [(BENCH.x0 + BENCH.x1) / 2 - 0.02, 0.31, z] });
    kit.box('wood', bw + 0.06, 0.05, 0.08, P.frame, { at: [(BENCH.x0 + BENCH.x1) / 2 - 0.02, 0.64, z] });
  }

  // --- The table under the window on a brass bracket, with a brass rail on its edge.
  const tz = TABLE.z;
  const td = hx - TABLE.x0;
  kit.box('wood', td, 0.035, TABLE.halfZ * 2, P.frame, { at: [TABLE.x0 + td / 2, TABLE.top - 0.0175, tz] });
  kit.box('wood', 0.03, 0.05, TABLE.halfZ * 2, P.mahoganyDark, { at: [TABLE.x0 + 0.015, TABLE.top - 0.05, tz] });
  kit.rod('brass', [TABLE.x0 + 0.01, TABLE.top + 0.018, tz - TABLE.halfZ + 0.02], [TABLE.x0 + 0.01, TABLE.top + 0.018, tz + TABLE.halfZ - 0.02], 0.006, P.brass);
  for (const dz of [-TABLE.halfZ + 0.02, TABLE.halfZ - 0.02]) {
    kit.rod('brass', [TABLE.x0 + 0.01, TABLE.top, tz + dz], [TABLE.x0 + 0.01, TABLE.top + 0.018, tz + dz], 0.006, P.brass);
    kit.rod('brass', [TABLE.x0 + 0.12, TABLE.top - 0.035, tz + dz * 0.8], [hx - 0.01, TABLE.top - 0.3, tz + dz * 0.8], 0.012, P.brass);
  }

  // --- Curtains tied back either side of the window, a pelmet above.
  for (const side of [-1, 1]) {
    const z = WINDOW.z + side * (WINDOW.w / 2 + 0.06);
    kit.add('velvet', curtain(0.3, 1.97, 0.86, 1.28, 0.08, 4), P.curtain, { at: [hx - 0.07, 0, z] });
    kit.rod('brass', [hx - 0.04, 1.28, z - 0.06], [hx - 0.12, 1.28, z], 0.007, P.brass);
  }
  kit.box('wood', 0.09, 0.1, WINDOW.w + 0.62, P.frame, { at: [hx - 0.06, 1.99, WINDOW.z] });
  kit.box('brass', 0.095, 0.01, WINDOW.w + 0.62, P.brass, { at: [hx - 0.06, 1.94, WINDOW.z] });

  addProps(kit);

  // --- Meshes, one per material.
  const order: (keyof CarriageMaterials)[] = ['wood', 'paint', 'fabric', 'velvet', 'carpet', 'brass', 'misc', 'leather', 'tea', 'glow', 'frost', 'glass'];
  for (const key of order) {
    if (!kit.has(key)) continue;
    const mesh = new Mesh(kit.build(key), mats[key]);
    mesh.name = `carriage-${key}`;
    if (key === 'glass') mesh.renderOrder = 2;
    group.add(mesh);
  }

  // --- Light: the table lamp, the ceiling bowl, the night through the window, a little fill.
  // The shade sends most of the lamp's light down onto the table; a little spills round the room.
  const lamp = new SpotLight('#ffb064', LAMP_POWER, 0, 1.15, 0.75, 2);
  lamp.position.set(LAMP.x, LAMP.y + 0.08, LAMP.z);
  lamp.target.position.set(LAMP.x - 0.25, TABLE.top, LAMP.z - 0.25);
  const spill = new PointLight('#ffa65a', LAMP_POWER * SPILL, 0, 2);
  spill.position.set(LAMP.x - 0.05, LAMP.y + 0.1, LAMP.z);
  const sconce = new PointLight('#ffb36b', 0.06, 0, 2);
  sconce.position.set(SCONCE.x - 0.12, SCONCE.y + 0.05, SCONCE.z);
  // The sconce's glow catching the traveller's cheek, ear and shoulder (a narrow spot, so the walls by it stay dark).
  const kicker = new SpotLight('#ffb46a', 0.8, 0, 0.3, 0.7, 2);
  kicker.position.copy(sconce.position);
  kicker.target.position.set(SEAT.x, SEAT.y + 0.78, SEAT.z);
  const bowl = new PointLight('#ffcf94', 0.12, 0, 2);
  bowl.position.set(0, H + ROOM.crown - 0.2, 0);
  // The night through the window on the traveller's face and the table: a spot from outside, so it
  // never glints off the varnish by the camera.
  const night = new SpotLight('#7d9ad6', 2.4, 0, 0.5, 0.8, 2);
  night.position.set(hx + 1.4, WINDOW.y + 0.25, WINDOW.z - 0.15);
  night.target.position.set(SEAT.x + 0.1, SEAT.y + 0.6, SEAT.z);
  const fill = new HemisphereLight('#3b3550', '#2b170e', 0.1);
  group.add(lamp, lamp.target, spill, sconce, kicker, kicker.target, bowl, night, night.target, fill);

  // Reflections in brass, glass and varnish: the little painted room.
  const pmrem = new PMREMGenerator(renderer);
  const room = roomTexture();
  const env = pmrem.fromEquirectangular(room).texture;
  room.dispose();
  pmrem.dispose();
  scene.environment = env;
  scene.environmentIntensity = 0.35;

  const all: Material[] = Object.values(mats);
  return {
    scene,
    group,
    materials: all,
    lamps: [lamp, spill],
    dispose() {
      group.traverse((o) => (o as Mesh).geometry?.dispose());
      for (const m of all) m.dispose();
      for (const t of Object.values(tex)) t.dispose();
      env.dispose();
    },
  };
}

/** Helper for props: a bent copy of a geometry's positions (unused attributes stripped). */
export function withColor(g: BufferGeometry, color: Color): BufferGeometry {
  const n = g.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
  g.setAttribute('color', new Float32BufferAttribute(c, 3));
  return g;
}
