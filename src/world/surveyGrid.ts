import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments } from 'three';
import { AREA_A, bboxToWorld } from '../data/geo';

const CELL = 100; // meters
// Lift the lines slightly; together with the ground's polygon offset this avoids
// z-fighting both up close and at grazing angles far away.
const Y = 0.05;

/**
 * Temporary orientation aid: a 100 m grid over Area A and its outline.
 * Lines are aligned to the world origin (the Maiden Tower).
 */
export function createSurveyGrid(): Group {
  const { minX, maxX, minZ, maxZ } = bboxToWorld(AREA_A);
  const grid: number[] = [];
  const outline: number[] = [];

  for (let x = Math.ceil(minX / CELL) * CELL; x <= maxX; x += CELL) {
    addLine(grid, x, minZ, x, maxZ);
  }
  for (let z = Math.ceil(minZ / CELL) * CELL; z <= maxZ; z += CELL) {
    addLine(grid, minX, z, maxX, z);
  }

  addLine(outline, minX, minZ, maxX, minZ);
  addLine(outline, maxX, minZ, maxX, maxZ);
  addLine(outline, maxX, maxZ, minX, maxZ);
  addLine(outline, minX, maxZ, minX, minZ);

  const group = new Group();
  group.name = 'survey-grid';
  group.add(lines(grid, 0xc9c3b8, 0.35));
  group.add(lines(outline, 0xffffff, 0.8));
  return group;
}

/**
 * Appends a ground line from (ax, az) to (bx, bz), split into pieces no longer
 * than one cell. Long segments that pass behind the camera are clipped
 * incorrectly by some WebGL implementations and vanish; short ones don't.
 */
function addLine(out: number[], ax: number, az: number, bx: number, bz: number): void {
  const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / CELL));
  for (let i = 0; i < pieces; i++) {
    const t0 = i / pieces;
    const t1 = (i + 1) / pieces;
    out.push(ax + (bx - ax) * t0, Y, az + (bz - az) * t0, ax + (bx - ax) * t1, Y, az + (bz - az) * t1);
  }
}

function lines(positions: number[], color: number, opacity: number): LineSegments {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  // Skip tone mapping so the lines keep their exact color against the lit ground.
  const material = new LineBasicMaterial({ color, transparent: opacity < 1, opacity, toneMapped: false });
  return new LineSegments(geometry, material);
}
