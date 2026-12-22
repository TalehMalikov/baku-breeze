import { TREE_BEDS, TREE_SPECIES, type PropsData, type TreeBed, type TreeSpecies } from './propsData.ts';

/**
 * Trees for Sheikh Shamil Street and the Academy of Public Administration's
 * gardens, which OpenStreetMap doesn't map: pagoda trees in pits along the
 * sidewalks (the street's photos show them on both sides where the sidewalk
 * is wide enough: in front of the Academy and its annex), and small conifers in the Academy's raised beds
 * behind the garden wall on Lermontov Street.
 */

/** Sheikh Shamil Street's centerline, from Lermontov Street down to Istiqlaliyyat Street. */
const STREET: [[number, number], [number, number]] = [[-662, -41.7], [-532, -2.6]];

/** Along the street (m from its top) and out from its centerline (m, + south). */
const STREET_TREES: [number, number][] = [
  // South side, before the Academy and its annex. (The north side's sidewalk before the school has
  // none: the photos show only its iron fence along the curb.)
  [14, 7.4], [23, 7.4], [32, 7.4], [41, 7.4], [50, 7.4], [59, 7.4], [84, 7.3],
  // North side, in front of Şeyx Şamil 5 (its photos show them at the curb, between its doors and gate).
  [16, -6.55], [24.5, -6.55], [37.5, -6.55], [46, -6.55],
];

/**
 * Street lights before Şeyx Şamil 5 that its photos show as the center's black
 * cast-iron lanterns (the map has every light on the street as a plain pole);
 * the pole by its yard stays.
 */
const LANTERNS: [number, number][] = [[-648.7, -44.4], [-619.9, -35.8]];

/** The Academy's garden line on Lermontov Street (south block corner to north block corner) and the forecourt's span along it. */
const GARDEN: [[number, number], [number, number]] = [[-679.2, 54.1], [-659.4, -16.9]];
const FORECOURT: [number, number] = [32.4, 43.0];

/**
 * Phones: the same test as QUALITY.low in render/quality.ts, which this file can't import,
 * since the data scripts type-check it without the DOM.
 */
function phone(): boolean {
  const g = globalThis as { location?: { search: string }; matchMedia?: (query: string) => { matches: boolean } };
  const param = g.location ? new URLSearchParams(g.location.search).get('quality') : null;
  return param === 'low' || (param !== 'high' && !!g.matchMedia?.('(pointer: coarse)').matches);
}

export function withShamilProps(props: PropsData): PropsData {
  // Phones keep the trees they had: the extra species and pits would cost draw calls there.
  if (phone()) return props;
  const P = props.precision;
  const trees = [...props.trees];
  const count = trees.length / 4;
  let beds = props.treeBeds ?? '0'.repeat(count);
  const add = (x: number, z: number, species: TreeSpecies, scale: number, bed: TreeBed, turn: number) => {
    trees.push(Math.round(x * P), Math.round(z * P), TREE_SPECIES.indexOf(species), Math.round(scale));
    beds += (TREE_BEDS.indexOf(bed) * 9 + turn).toString(36);
  };
  const [a, b] = STREET;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const south = [-d[1], d[0]];
  // The pits line up with the street: its heading about +Y, in 10 degree steps.
  const turn = Math.round((((-Math.atan2(d[1], d[0]) * 180) / Math.PI + 360) % 90) / 10) % 9;
  STREET_TREES.forEach(([u, o], i) => {
    // The north side's sidewalk is narrow: smaller trees there, their crowns clear of the wall.
    add(a[0] + d[0] * u + south[0] * o, a[1] + d[1] * u + south[1] * o, 'acacia', o < 0 ? 70 + ((i * 5) % 9) : 78 + ((i * 7) % 15), 'pit', turn);
  });

  // Small conifers behind the garden wall, a row along it and a few by the building.
  const [g0, g1] = GARDEN;
  const gl = Math.hypot(g1[0] - g0[0], g1[1] - g0[1]);
  const gd = [(g1[0] - g0[0]) / gl, (g1[1] - g0[1]) / gl];
  const inward = [-gd[1], gd[0]];
  // inward points east, into the gardens (the line runs north).
  const into = inward[0] > 0 ? inward : [-inward[0], -inward[1]];
  let k = 0;
  for (let u = 2.2; u < gl - 1.5; u += 3.3) {
    if (u > FORECOURT[0] - 1.2 && u < FORECOURT[1] + 1.2) continue;
    // Room for the two flagpoles south of the forecourt.
    if (u > FORECOURT[0] - 6 && u < FORECOURT[0]) continue;
    const o = 1.3;
    const conifer: TreeSpecies = k % 3 === 1 ? 'pine' : 'cypress';
    add(g0[0] + gd[0] * u + into[0] * o, g0[1] + gd[1] * u + into[1] * o, conifer, conifer === 'pine' ? 17 + (k % 2) * 3 : 21 + (k % 3) * 2, 'ground', 0);
    k++;
  }
  const lamps = [...props.lamps];
  for (let i = 0; i < lamps.length; i += 4) {
    const x = lamps[i] / P;
    const z = lamps[i + 1] / P;
    if (LANTERNS.some(([lx, lz]) => Math.hypot(x - lx, z - lz) < 1)) lamps[i + 2] = 0;
  }
  return { ...props, trees, treeBeds: beds, lamps };
}
