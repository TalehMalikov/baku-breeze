import { CanvasTexture, LinearMipmapLinearFilter, NoColorSpace, type Texture } from 'three';
import { QUALITY } from '../render/quality';

/** Phones get no junction paint (crossroads.ts), so the roads' shader leaves it out too. */
export const JUNCTIONS_ON = !QUALITY.low;

/**
 * How the junctions are painted on the roads: extra surface kinds the road
 * shader (groundDetail.ts) draws with the roads' own asphalt, kerb and paint
 * colors. The surface attribute's y and z are meters in the marking's own
 * frame (u across the road, v along it); w depends on the kind.
 */
export const JUNCTION_KIND = {
  /** The junction box: plain asphalt, no lane markings. */
  box: 9,
  /** Kerb stones round a corner. */
  kerb: 10,
  /** A zebra 4 m wide (w: the road's half width; its kerbs are lowered at the ends). */
  zebra: 11,
  /** A zebra 3 m wide, on the side streets. */
  zebraNarrow: 12,
  /** A stop line (v: meters from its middle). */
  stop: 13,
  /** Lane arrows: straight, left, right, straight or left, straight or right (u: -1..1 m, v: 0..5 m from the head). */
  arrow: 14,
  /** Yellow tactile paving at a crossing's ends. */
  tactile: 19,
} as const;

/** Arrow shapes, in their atlas cells. */
export const ARROW = { straight: 0, left: 1, right: 2, straightLeft: 3, straightRight: 4 } as const;

const CELL_W = 128; // pixels across a cell: 2 m
const CELL_H = 512; // pixels along: 5 m
const PX_X = CELL_W / 2;
const PX_Y = CELL_H / 5;

let atlas: CanvasTexture | null = null;

/**
 * Lane arrows as Baku paints them (GOST-style, the shapes of the Vienna
 * convention): a long thin shaft with a broad head, the turning ones bending
 * out with their own head. White on black, heads at the top.
 */
export function arrowAtlas(): Texture {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = CELL_W * 8;
  c.height = CELL_H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  const X = (cell: number, m: number) => cell * CELL_W + CELL_W / 2 + m * PX_X; // meters across from the cell's middle
  const Y = (m: number) => m * PX_Y; // meters from the head end
  const shaft = 0.075; // half widths, meters
  const head = 0.27;
  const headLen = 1.25;
  const poly = (pts: [number, number][]) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) g.lineTo(x, y);
    g.closePath();
    g.fill();
  };
  const straight = (cell: number, from = 4.9) => {
    poly([[X(cell, 0), Y(0)], [X(cell, head), Y(headLen)], [X(cell, shaft), Y(headLen - 0.1)], [X(cell, shaft), Y(from)], [X(cell, -shaft), Y(from)], [X(cell, -shaft), Y(headLen - 0.1)], [X(cell, -head), Y(headLen)]]);
  };
  // A turn: the shaft rises, bends out sideways (side -1 left, +1 right) and ends in a head pointing that way.
  const turn = (cell: number, side: number, from = 4.9) => {
    const y0 = 2.4; // where the bend starts
    const r = 0.4;
    g.beginPath();
    g.moveTo(X(cell, -shaft), Y(from));
    g.lineTo(X(cell, -shaft), Y(y0));
    g.lineTo(X(cell, shaft), Y(y0));
    g.lineTo(X(cell, shaft), Y(from));
    g.closePath();
    g.fill();
    // The bend: a quarter ring.
    g.lineWidth = shaft * 2 * PX_X;
    g.strokeStyle = '#fff';
    g.beginPath();
    const cx = X(cell, side * r);
    const cy = Y(y0);
    g.ellipse(cx, cy, r * PX_X, r * PX_Y, 0, side < 0 ? 0 : Math.PI, side < 0 ? -Math.PI / 2 : -Math.PI / 2, side < 0);
    g.stroke();
    // The head, pointing sideways from the top of the bend.
    const hx = side * r;
    const hy = y0 - r;
    poly([
      [X(cell, hx + side * 0.05), Y(hy - head * 0.9)],
      [X(cell, hx + side * 0.05), Y(hy + head * 0.9)],
      [X(cell, hx + side * 0.58), Y(hy)],
    ]);
  };
  straight(ARROW.straight);
  turn(ARROW.left, -1);
  turn(ARROW.right, 1);
  straight(ARROW.straightLeft);
  turn(ARROW.straightLeft, -1, 3.2);
  straight(ARROW.straightRight);
  turn(ARROW.straightRight, 1, 3.2);
  atlas = new CanvasTexture(c);
  atlas.colorSpace = NoColorSpace;
  atlas.minFilter = LinearMipmapLinearFilter;
  atlas.anisotropy = 4;
  return atlas;
}

/** GLSL, at the top of the ground's color code (uniform control flow): the marking frame's derivatives. */
export const JUNCTION_GLSL_TOP = !JUNCTIONS_ON ? '' : /* glsl */ `
vec2 gJdx = dFdx( vSurface.yz );
vec2 gJdy = dFdy( vSurface.yz );`;

/**
 * GLSL inside the asphalt branch, after the lane markings: the junction kinds,
 * over the asphalt `gc`, with the roads' paint `gPaint` and kerb `gKerb`.
 */
export const JUNCTION_GLSL = !JUNCTIONS_ON ? '' : /* glsl */ `
if ( gKind > 8.5 ) {
	vec2 jq = vSurface.yz;
	vec2 jw = max( abs( gJdx ) + abs( gJdy ), vec2( 1e-4 ) );
	float jPaint = 0.0;
	// Worn paint: thinner in blotches and where tyres run (two tracks a lane), never fresh white.
	float jWear = smoothstep( 0.42, 0.85, gNoiseAA( gp * 1.4 + 7.3, gw * 1.4 ) ) * 0.5 + smoothstep( 0.55, 0.95, gFine ) * 0.22;
	if ( gKind < ${(JUNCTION_KIND.box + 0.5).toFixed(1)} ) {
		// The box: the asphalt as it is.
	} else if ( gKind == ${JUNCTION_KIND.kerb.toFixed(1)} ) {
		gc = gKerb;
	} else if ( gKind < ${(JUNCTION_KIND.zebraNarrow + 0.5).toFixed(1)} ) {
		// Zebra: bars along the traffic, 0.5 m wide every meter, from kerb to kerb less half a meter.
		float hw = vSurface.w;
		float wd = gKind == ${JUNCTION_KIND.zebra.toFixed(1)} ? 2.0 : 1.5;
		float f = abs( fract( jq.x + 0.5 ) - 0.5 );
		float bar = 1.0 - smoothstep( 0.25 - jw.x, 0.25 + jw.x, f );
		bar = mix( bar, 0.5, clamp( jw.x * 2.0 - 0.5, 0.0, 1.0 ) );
		bar *= ( 1.0 - smoothstep( wd - 0.1 - jw.y, wd - 0.1 + jw.y, abs( jq.y ) ) ) * ( 1.0 - smoothstep( hw - 0.6 - jw.x, hw - 0.6 + jw.x, abs( jq.x ) ) );
		float tyre = abs( abs( fract( ( jq.x + hw ) / 3.3 ) - 0.5 ) * 3.3 - 0.85 );
		jWear = min( jWear + ( 1.0 - smoothstep( 0.1, 0.4, tyre ) ) * 0.3, 0.85 );
		jPaint = bar;
		// The kerb is lowered at each end: flush, paler stones.
		float lowered = smoothstep( hw - ${'0.22'} - jw.x, hw - ${'0.22'} + jw.x, abs( jq.x ) );
		gc = mix( gc, gKerb * vec3( 1.18, 1.17, 1.14 ), lowered );
	} else if ( gKind == ${JUNCTION_KIND.stop.toFixed(1)} ) {
		jPaint = 1.0 - smoothstep( 0.2 - jw.y, 0.2 + jw.y, abs( jq.y ) );
		jWear *= 0.8;
	} else if ( gKind < ${(JUNCTION_KIND.tactile - 0.5).toFixed(1)} ) {
		vec2 uv = vec2( ( gKind - ${JUNCTION_KIND.arrow.toFixed(1)} + 0.5 + jq.x / 2.0 ) / 8.0, 1.0 - jq.y / 5.0 );
		vec2 sc = vec2( 1.0 / 16.0, -1.0 / 5.0 );
		jPaint = textureGrad( junctionArrows, uv, gJdx * sc, gJdy * sc ).r;
	} else {
		// Tactile paving: yellow concrete tiles studded with rows of domes.
		vec2 d = fract( jq * 16.6 ) - 0.5;
		float dome = 1.0 - smoothstep( 0.22, 0.34, length( d ) );
		dome = mix( dome, 0.3, clamp( max( jw.x, jw.y ) * 30.0 - 0.5, 0.0, 1.0 ) );
		vec2 tile = abs( fract( jq / 0.3 ) - 0.5 );
		float joint = smoothstep( 0.47, 0.5, max( tile.x, tile.y ) ) * ( 1.0 - clamp( max( jw.x, jw.y ) * 10.0, 0.0, 1.0 ) );
		gc = vec3( 0.5, 0.36, 0.05 ) * ( 0.82 + 0.18 * gFine ) * ( 1.0 - 0.18 * dome ) * ( 1.0 - 0.35 * joint );
	}
	gc = mix( gc, gPaint, jPaint * 0.85 * ( 1.0 - jWear ) );
}`;
