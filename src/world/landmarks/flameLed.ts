/**
 * The Flame Towers' LED show, as GLSL for the towers' glass material.
 *
 * The real facades carry a line of LED fixtures along every floor slab, behind
 * the glass, so after dark each tower is a stack of glowing horizontal lines
 * with dark glass between them: an image only one floor tall per line, but
 * finely divided along it. Each line here shows the show's picture at its own
 * floor, sampled once per mullion bay, so up close the towers are striped and
 * from across the bay the lines merge into the picture.
 *
 * The show runs the same on all three towers (one clock), in a loop of
 * {@link LED_LOOP} seconds: flames rising up the towers; the flame colors
 * glowing steady, white at the foot to red at the top; the flag of Azerbaijan
 * waving, with its crescent and star; a figure waving the flag on each tower;
 * the towers filling with water; and blue light sweeping up them.
 *
 * Positions on the facade come in meters: `arc` around the tower from the
 * point facing the bay (signed, so pictures are centered on that side), `ring`
 * as a point on a circle with the tower's girth there (so noise wraps around
 * without a seam), and meters up from the foot.
 */
export const LED_LOOP = 128;

/** Meters per floor of the LED lines. */
export const LED_FLOOR = 4.2;

export const LED_GLSL = /* glsl */ `
uniform float ledTime;

float ledHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
float ledNoise( vec3 p ) {
	vec3 i = floor( p );
	vec3 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( mix( ledHash( i ), ledHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( ledHash( i + vec3( 0, 1, 0 ) ), ledHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( ledHash( i + vec3( 0, 0, 1 ) ), ledHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( ledHash( i + vec3( 0, 1, 1 ) ), ledHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
		f.z );
}

// Fire colors by heat: dark, deep red, red-orange, orange, yellow, white.
vec3 ledHeat( float heat ) {
	vec3 c = vec3( 0.55, 0.015, 0.0 ) * smoothstep( 0.12, 0.3, heat );
	c = mix( c, vec3( 1.0, 0.13, 0.0 ), smoothstep( 0.3, 0.5, heat ) );
	c = mix( c, vec3( 1.0, 0.42, 0.03 ), smoothstep( 0.5, 0.7, heat ) );
	c = mix( c, vec3( 1.0, 0.75, 0.3 ), smoothstep( 0.7, 0.88, heat ) );
	return mix( c, vec3( 1.0, 0.93, 0.8 ), smoothstep( 0.88, 1.0, heat ) );
}

// Flames licking up the towers: tall tongues of heat rising faster than they
// fade, bright at the foot, thin and red where they reach the top.
vec3 ledFire( vec2 ring, float hm, float h, float t ) {
	vec3 p = vec3( ring * 0.075, hm * 0.017 - t * 0.42 );
	float warp = ledNoise( vec3( p.xy * 0.5, p.z * 0.6 - t * 0.15 ) + 9.1 );
	float n = ledNoise( p + vec3( warp * 1.4, 0.0, 0.0 ) ) * 0.62 + ledNoise( vec3( p.xy * 2.1, p.z * 1.7 - t * 0.35 ) + 4.7 ) * 0.38;
	float heat = ( n - 0.5 ) * 2.4 + 0.62 - 0.7 * h + 0.14 * ( 1.0 - h ) * ( 1.0 - h );
	return ledHeat( clamp( heat, 0.0, 1.0 ) );
}

// The flame colors held steady: white-hot at the foot through orange to red at
// the top, with a slow glow rising through them.
vec3 ledEmber( float h, float t ) {
	float pulse = 0.85 + 0.15 * sin( h * 9.0 - t * 1.6 );
	return ledHeat( clamp( 1.02 - h * 0.78, 0.0, 1.0 ) ) * pulse;
}

// The flag of Azerbaijan waving across each tower: blue, red and green bands
// with the white crescent and eight-pointed star on the side facing the bay.
vec3 ledFlag( float arc, float h, float height, float t ) {
	float ph = arc * 0.11 - t * 2.3 + h * 3.0;
	float hw = h + 0.028 * sin( ph ) + 0.01 * sin( arc * 0.29 + t * 3.1 );
	// The flag's colors (#00B5E2, #EF3340, #509E2F) in linear light.
	vec3 c = hw > 0.62 ? vec3( 0.0, 0.46, 0.76 ) : hw > 0.33 ? vec3( 0.86, 0.034, 0.05 ) : vec3( 0.08, 0.34, 0.028 );
	// Crescent and star in meters, centered in the red band.
	float band = 0.29 * height;
	vec2 m = vec2( arc, ( hw - 0.475 ) * height );
	float outer = length( m - vec2( -0.03 * band, 0.0 ) ) - 0.3 * band;
	float inner = length( m - vec2( 0.045 * band, 0.0 ) ) - 0.25 * band;
	float crescent = step( outer, 0.0 ) * step( 0.0, inner );
	vec2 q = m - vec2( 0.3 * band, 0.0 );
	// cos( 4 * angle ) without atan(), which is undefined at the star's center.
	vec2 qn = q * inversesqrt( max( dot( q, q ), 1e-8 ) );
	float c2 = qn.x * qn.x - qn.y * qn.y;
	float c4 = abs( 2.0 * c2 * c2 - 1.0 );
	float star = step( length( q ), 0.13 * band * ( 0.55 + 0.45 * c4 * c4 * c4 * c4 ) );
	c = mix( c, vec3( 1.0 ), max( crescent, star ) * step( 0.33, hw ) * step( hw, 0.62 ) );
	// The cloth catches the light on its crests.
	return c * ( 0.78 + 0.22 * sin( ph + 1.2 ) );
}

float ledSeg( vec2 p, vec2 a, vec2 b ) {
	vec2 pa = p - a;
	vec2 ba = b - a;
	return length( pa - ba * clamp( dot( pa, ba ) / dot( ba, ba ), 0.0, 1.0 ) );
}

// A giant figure on each tower, facing the city, waving the flag on a long
// pole raised in its right hand. Sizes in units of a head (an eighth of it).
vec3 ledBearer( float arc, float hm, float height, float t ) {
	float s = height * 0.072;
	vec2 p = vec2( arc, hm - height * 0.04 ) / s;
	float swing = sin( t * 1.3 );
	// Body: legs apart, torso, neck and head, left hand on the hip.
	float d = ledSeg( p, vec2( -0.4, 3.8 ), vec2( -1.1, 0.1 ) ) - 0.45;
	d = min( d, ledSeg( p, vec2( 0.4, 3.8 ), vec2( 1.1, 0.1 ) ) - 0.45 );
	d = min( d, ledSeg( p, vec2( 0.0, 4.0 ), vec2( 0.0, 6.2 ) ) - 0.85 );
	d = min( d, ledSeg( p, vec2( 0.0, 6.4 ), vec2( 0.0, 6.9 ) ) - 0.28 );
	d = min( d, length( p - vec2( 0.0, 7.45 ) ) - 0.62 );
	d = min( d, ledSeg( p, vec2( -0.9, 6.3 ), vec2( -1.5, 5.0 ) ) - 0.3 );
	d = min( d, ledSeg( p, vec2( -1.5, 5.0 ), vec2( -0.8, 4.2 ) ) - 0.28 );
	// Right arm up, the hand swinging the pole from side to side.
	vec2 elbow = vec2( 1.65 + 0.2 * swing, 7.5 );
	vec2 hand = vec2( 1.35 + 0.5 * swing, 8.8 );
	d = min( d, ledSeg( p, vec2( 0.9, 6.3 ), elbow ) - 0.3 );
	d = min( d, ledSeg( p, elbow, hand ) - 0.28 );
	vec2 dir = normalize( vec2( 0.22 * swing - 0.12, 1.0 ) );
	vec2 top = hand + dir * 3.0;
	d = min( d, ledSeg( p, hand - dir * 2.6, top ) - 0.14 );
	float body = step( d, 0.0 );
	// The flag streams out over the figure's head from the top of the pole, rippling.
	vec2 fp = p - top;
	float along = dot( fp, vec2( -dir.y, dir.x ) );
	float wave = sin( along * 1.5 - t * 4.5 );
	float fy = ( -dot( fp, dir ) - 0.35 * wave * smoothstep( 0.0, 1.5, along ) ) / 2.5;
	vec3 c = vec3( 0.11, 0.012, 0.0 );
	if ( along > 0.0 && along < 4.4 && fy > 0.0 && fy < 1.0 ) {
		c = fy < 0.333 ? vec3( 0.0, 0.46, 0.76 ) : fy < 0.667 ? vec3( 0.86, 0.034, 0.05 ) : vec3( 0.08, 0.34, 0.028 );
		c *= 0.8 + 0.2 * sin( along * 1.5 - t * 4.5 + 1.0 );
	}
	return mix( c, vec3( 1.0, 0.92, 0.78 ), body );
}

// The towers filling with water like huge tanks.
vec3 ledWater( float arc, float h, float level, float t ) {
	float surface = level + 0.012 * sin( arc * 0.21 + t * 3.0 ) + 0.008 * sin( arc * 0.53 - t * 4.3 );
	float below = step( h, surface );
	float crest = exp( -abs( h - surface ) * 60.0 );
	float bubbles = step( 0.965, ledHash( vec3( floor( arc / 1.5 ), floor( h * 40.0 - t * 2.0 ), 7.0 ) ) );
	vec3 water = mix( vec3( 0.0, 0.16, 0.7 ), vec3( 0.08, 0.5, 1.0 ), h / max( surface, 0.05 ) );
	return below * ( water + bubbles * 0.5 ) + crest * vec3( 0.55, 0.85, 1.0 ) + ( 1.0 - below ) * vec3( 0.0, 0.01, 0.04 );
}

// Blue light sweeping up the towers in waves.
vec3 ledSweep( float h, float t ) {
	float w = fract( h * 1.6 - t * 0.45 );
	float k = smoothstep( 0.0, 0.35, w ) * ( 1.0 - smoothstep( 0.35, 1.0, w ) );
	return mix( vec3( 0.0, 0.04, 0.3 ), vec3( 0.35, 0.7, 1.0 ), k * k );
}

/*
 * The show at one LED: arc and ring as above, hm meters up, height the
 * tower's, time the show clock. Returns the LED's color before brightness.
 */
vec3 ledShow( float arc, vec2 ring, float hm, float height, float time ) {
	float h = hm / height;
	float cycle = mod( time, ${LED_LOOP.toFixed(1)} );
	// Cross-fades between the acts.
	#define LED_ACT( a, b ) ( smoothstep( a - 1.5, a + 1.5, cycle ) * ( 1.0 - smoothstep( b - 1.5, b + 1.5, cycle ) ) )
	float ember = LED_ACT( 34.0, 46.0 );
	float flag = LED_ACT( 46.0, 66.0 );
	float bearer = LED_ACT( 66.0, 88.0 );
	float water = LED_ACT( 88.0, 108.0 );
	float sweep = LED_ACT( 108.0, 124.0 );
	float fire = 1.0 - ember - flag - bearer - water - sweep;
	vec3 c = vec3( 0.0 );
	if ( fire > 0.0 ) c += ledFire( ring, hm, h, time ) * fire;
	if ( ember > 0.0 ) c += ledEmber( h, time ) * ember;
	if ( flag > 0.0 ) c += ledFlag( arc, h, height, time ) * flag;
	if ( bearer > 0.0 ) c += ledBearer( arc, hm, height, time ) * bearer;
	if ( water > 0.0 ) c += ledWater( arc, h, clamp( ( cycle - 89.0 ) / 16.0, 0.0, 1.0 ) * 1.02, time ) * water;
	if ( sweep > 0.0 ) c += ledSweep( h, time ) * sweep;
	return c;
}
`;
