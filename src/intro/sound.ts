/*
 * The journey's sound, synthesized in the browser (no recordings): the rhythm of the rails and the
 * carriage's low rumble, the khazri wind, and the score.
 *
 * The score is one slow piece in D minor, 48 s round, in layers that loop together in step: a warm
 * pad with a moving bass and a few bell notes (from Begin), a bowed voice singing the melody (it
 * comes in with the first line and grows with the second), and strings that open as the mist lifts.
 * "See Baku through my eyes" plays a cue written to the finale's timing: a rising shimmer over a
 * swelling dominant, the peak as the glass burns away and we fly out over the bay (a deceptive turn
 * to B flat, the melody in octaves), easing down the glide to a soft D major as we land.
 *
 * The pieces are rendered ahead into buffers in offline audio contexts (off the main thread), then
 * played as loops and one-shots scheduled ahead, so they keep going while the city is being built.
 */

import { JOINT_SECONDS } from './overlay';
import { mediaPlayback } from '../audio/session';

const KEY = 'baku-music'; // the city's sound switch (FestiveMusic) is remembered under the same key
const RATE = 22050;
const VOLUME = 0.8;

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** A note: start (s), length (s), MIDI note, and its loudness (1 when left out). */
type Note = readonly [number, number, number, number?];
/** A chord: start (s), length (s), bass, and the upper voices (each holds or moves by step). */
type Chord = readonly [number, number, number, readonly number[]];

/** The finale's moments, in seconds after the click: the chime starts, we pass through the glass, we land. */
export interface CueTiming {
  chime: number;
  glass: number;
  landing: number;
}

/** When the story's first two lines appear, in seconds after Begin. */
export interface StoryTiming {
  line1: number;
  line2: number;
}

// --- The piece.

const BEAT = 1.5;
const BAR = 4 * BEAT;
/** Eight bars: the loop's length. */
const LOOP = 8 * BAR;

const beats = (notes: readonly Note[]): Note[] => notes.map(([t, d, m, v]) => [t * BEAT, d * BEAT, m, v] as const);

const HARMONY: readonly Chord[] = [
  [0, BAR, 50, [57, 62, 65, 69]], // Dm
  [BAR, BAR, 46, [58, 62, 65, 69]], // Bbmaj7
  [2 * BAR, BAR, 43, [58, 62, 65, 67]], // Gm7, the minor iv
  [3 * BAR, BAR, 41, [57, 62, 65, 69]], // Dm/F, home again
  [4 * BAR, BAR, 46, [58, 62, 65, 72]], // Bb(add9)
  [5 * BAR, BAR, 45, [57, 60, 65, 69]], // F/A
  [6 * BAR, BAR, 43, [58, 62, 65, 69]], // Gm(add9)
  [7 * BAR, BAR / 2, 45, [57, 62, 64, 69]], // Asus4
  [7.5 * BAR, BAR / 2, 45, [57, 61, 64, 69]], // A
];

/** The bass line, walking into each chord (D C Bb, F A Bb, A C# D). */
const BASS = beats([
  [0, 3, 50], [3, 1, 48], [4, 4, 46], [8, 4, 43], [12, 3, 41], [15, 1, 45],
  [16, 4, 46], [20, 4, 45], [24, 4, 43], [28, 3, 45], [31, 1, 49],
]);

/**
 * The melody: a rising sixth that falls back step by step, a suspension into the first half's close;
 * the second half climbs to the high B flat over the minor iv and settles on the suspended dominant.
 */
const MELODY = beats([
  [0, 2, 69], [2, 2, 77], [4, 2, 74], [6, 1, 72], [7, 1, 74],
  [8, 2, 70], [10, 1, 69], [11, 3, 67], [14, 1.6, 65],
  [16, 1, 74], [17, 1, 77], [18, 2, 79], [20, 2, 81], [22, 1, 79], [23, 1, 77],
  [24, 1.5, 82], [25.5, 0.5, 81], [26, 1, 79], [27, 1, 77], [28, 2, 74], [30, 1.6, 73],
]);

/** One voice's notes from a run of chords, a note held on while the voice's pitch doesn't change. */
function voice(chords: readonly Chord[], i: number): Note[] {
  const out: [number, number, number][] = [];
  for (const [t, d, , upper] of chords) {
    const m = upper[i];
    const last = out[out.length - 1];
    if (last && last[2] === m && Math.abs(last[0] + last[1] - t) < 1e-6) last[1] += d;
    else out.push([t, d, m]);
  }
  return out;
}

/** The chords' bass notes, held while the bass doesn't change, shifted by `shift` semitones. */
function roots(chords: readonly Chord[], shift: number): Note[] {
  return voice(
    chords.map(([t, d, b]) => [t, d, b, [b + shift]] as const),
    0,
  );
}

// --- Instruments.

function noiseBuffer(ctx: BaseAudioContext, seconds: number, seed = 1): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  const d = b.getChannelData(0);
  let s = seed;
  for (let i = 0; i < d.length; i++) {
    s = (s * 16807) % 2147483647;
    d[i] = (s / 2147483647) * 2 - 1;
  }
  return b;
}

/** A room reverb's impulse: decaying noise, a little darker as it fades. */
function reverbImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const n = Math.floor(seconds * ctx.sampleRate);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let s = 7 + c * 101;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      s = (s * 16807) % 2147483647;
      const t = i / ctx.sampleRate;
      const white = (s / 2147483647) * 2 - 1;
      const k = Math.min(0.9, 0.25 + t * 0.4);
      lp = lp * k + white * (1 - k);
      d[i] = lp * Math.exp(-t / decay) * 1.6;
    }
  }
  return b;
}

/** A dry path and a reverb into `dest`; returns the input. */
function room(ctx: BaseAudioContext, dest: AudioNode, seconds: number, decay: number, dry: number, wet: number): GainNode {
  const input = ctx.createGain();
  const d = ctx.createGain();
  d.gain.value = dry;
  const verb = ctx.createConvolver();
  verb.buffer = reverbImpulse(ctx, seconds, decay);
  const w = ctx.createGain();
  w.gain.value = wet;
  input.connect(d).connect(dest);
  input.connect(verb).connect(w).connect(dest);
  return input;
}

/** Cuts a rendered buffer to `seconds` and folds the tail past it back over the start, so it loops seamlessly. */
function trim(b: AudioBuffer, seconds: number): AudioBuffer {
  const n = Math.floor(seconds * b.sampleRate);
  const out = new AudioBuffer({ length: n, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate });
  for (let c = 0; c < b.numberOfChannels; c++) {
    const src = b.getChannelData(c);
    const dst = out.getChannelData(c);
    dst.set(src.subarray(0, n));
    for (let i = n; i < src.length && i - n < dst.length; i++) dst[i - n] += src[i];
  }
  return out;
}

/** A note's envelope: rising over `attack`, held, dying away over `release` after its end. */
function swell(g: AudioParam, t: number, d: number, level: number, attack: number, release: number): void {
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(level, t + Math.min(attack, d * 0.6));
  g.setValueAtTime(level, t + d);
  g.linearRampToValueAtTime(0, t + d + release);
}

/** The pad: each note on a pair of slightly detuned triangles, one to each side, swelling in and out. */
function pad(ctx: BaseAudioContext, out: AudioNode, notes: readonly Note[], pan: number, level: number): void {
  const sides = [-pan, pan].map((p) => {
    const s = ctx.createStereoPanner();
    s.pan.value = p;
    s.connect(out);
    return s;
  });
  for (const [t, d, m] of notes) {
    [-6, 5].forEach((cents, k) => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = hz(m);
      o.detune.value = cents;
      const g = ctx.createGain();
      swell(g.gain, t, d, level, 2.2, 1.8);
      o.connect(g).connect(sides[k]);
      o.start(t);
      o.stop(t + d + 1.9);
    });
  }
}

/** Plain tones (sine or triangle) with a gentle envelope: the drone, the bass, the low end. */
function tones(ctx: BaseAudioContext, out: AudioNode, notes: readonly Note[], type: OscillatorType, level: number, attack: number, release: number): void {
  for (const [t, d, m, v = 1] of notes) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz(m);
    const g = ctx.createGain();
    swell(g.gain, t, d, level * v, attack, release);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + d + release + 0.05);
  }
}

/** A soft FM bell. */
function bell(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, vel: number, ratio = 3, ring = 0.9): void {
  const f = hz(m);
  const car = ctx.createOscillator();
  car.frequency.value = f;
  const mod = ctx.createOscillator();
  mod.frequency.value = f * ratio;
  const depth = ctx.createGain();
  depth.gain.setValueAtTime(f * 0.9, t);
  depth.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.25);
  mod.connect(depth).connect(car.frequency);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.006);
  g.gain.setTargetAtTime(0, t + 0.006, ring);
  const p = ctx.createStereoPanner();
  p.pan.value = ((m % 7) / 7 - 0.5) * 0.6;
  car.connect(g).connect(p).connect(out);
  car.start(t);
  mod.start(t);
  car.stop(t + ring * 5.5);
  mod.stop(t + ring * 5.5);
}

/** Strings: each note on three detuned saws (the section's players, beating gently against each other), bowed in and out. */
function strings(ctx: BaseAudioContext, out: AudioNode, notes: readonly Note[], pan: number, level: number, attack: number, release: number): void {
  for (const [t, d, m, v = 1] of notes) {
    const g = ctx.createGain();
    swell(g.gain, t, d, level * v, attack, release);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(out);
    for (const cents of [-11, 1, 10]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz(m);
      o.detune.value = cents;
      o.connect(g);
      o.start(t);
      o.stop(t + d + release + 0.05);
    }
  }
}

interface Bowing {
  level: number;
  /** Octaves up (or down) from the written notes. */
  octave?: number;
  /** Grace notes: a note's index in the phrase, and the note it slides in from. */
  graces?: Readonly<Record<number, number>>;
  noise: AudioBuffer;
}

/**
 * A bowed voice singing one phrase legato, like a kamancha or a cello: two saws through a body's
 * resonances, a little bow noise, gliding from note to note, the vibrato blooming on each note,
 * leaning into the long ones.
 */
function bow(ctx: BaseAudioContext, out: AudioNode, phrase: readonly Note[], o: Bowing): void {
  const shift = 12 * (o.octave ?? 0);
  const t0 = phrase[0][0];
  const [lt, ld] = phrase[phrase.length - 1];
  const t1 = lt + ld;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0, t0);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.5;
  lp.frequency.setValueAtTime(1800, t0);
  const body = ctx.createBiquadFilter();
  body.type = 'peaking';
  body.frequency.value = 1050;
  body.Q.value = 1.1;
  body.gain.value = 5;
  const air = ctx.createBiquadFilter();
  air.type = 'peaking';
  air.frequency.value = 2700;
  air.Q.value = 1.4;
  air.gain.value = 2;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 190;
  hp.Q.value = 0.6;
  lp.connect(body).connect(air).connect(hp).connect(amp).connect(out);
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 5.2;
  const vib = ctx.createGain();
  vib.gain.setValueAtTime(0, t0);
  lfo.connect(vib);
  const saws = [-5, 6].map((cents) => {
    const s = ctx.createOscillator();
    s.type = 'sawtooth';
    s.detune.value = cents;
    vib.connect(s.detune);
    s.connect(lp);
    return s;
  });
  const hiss = ctx.createBufferSource();
  hiss.buffer = o.noise;
  hiss.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2800;
  band.Q.value = 0.8;
  const hg = ctx.createGain();
  hg.gain.value = 0.06;
  hiss.connect(band).connect(hg).connect(amp);
  phrase.forEach(([t, d, m, v = 1], i) => {
    const f = hz(m + shift);
    const grace = o.graces?.[i];
    const from = grace === undefined ? f : hz(grace + shift);
    for (const s of saws) {
      if (i === 0) s.frequency.setValueAtTime(from, t);
      else s.frequency.setTargetAtTime(from, t - 0.02, 0.03);
      if (grace !== undefined) s.frequency.setTargetAtTime(f, t + 0.09, 0.025);
    }
    const level = o.level * v;
    if (i === 0) amp.gain.setTargetAtTime(level, t, 0.1);
    else {
      amp.gain.setTargetAtTime(level * 0.8, t - 0.04, 0.03);
      amp.gain.setTargetAtTime(level, t + 0.05, 0.12);
    }
    if (d > 1.2) amp.gain.setTargetAtTime(level * 1.12, t + d * 0.4, d * 0.25);
    lp.frequency.setTargetAtTime(1400 + 1400 * v, t, 0.2);
    vib.gain.setTargetAtTime(1.5, t, 0.04);
    vib.gain.setTargetAtTime(12, t + 0.3, 0.25);
  });
  amp.gain.setTargetAtTime(0, t1 - 0.12, 0.14);
  const stop = t1 + 1.3;
  for (const s of saws) {
    s.start(t0);
    s.stop(stop);
  }
  lfo.start(t0);
  lfo.stop(stop);
  hiss.start(t0);
  hiss.stop(stop);
}

// --- The rendered pieces.

/** The rails: two bogies over each joint ("ta-dum ... ta-dum"), muffled through the floor, over a low rumble. */
async function renderRails(): Promise<AudioBuffer> {
  const seconds = JOINT_SECONDS * 2;
  const ctx = new OfflineAudioContext(1, Math.floor((seconds + 0.6) * RATE), RATE);
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);
  // The rumble: noise through a low band. Periodic over the loop, so it joins up.
  const noise = ctx.createBufferSource();
  const nb = noiseBuffer(ctx, seconds, 3);
  noise.buffer = nb;
  noise.loop = true;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 150;
  low.Q.value = 0.7;
  const rumble = ctx.createGain();
  rumble.gain.value = 0.6;
  noise.connect(low).connect(rumble).connect(out);
  noise.start(0);
  // The clacks: a thump and a little metallic tick per wheel, wheels in pairs.
  const click = (t: number, vel: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, 0.12, Math.floor(t * 1000) + 11);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 850;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.4, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(bp).connect(g).connect(out);
    src.start(t);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(92, t);
    thump.frequency.exponentialRampToValueAtTime(46, t + 0.12);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0, t);
    tg.gain.linearRampToValueAtTime(vel * 0.9, t + 0.004);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    thump.connect(tg).connect(out);
    thump.start(t);
    thump.stop(t + 0.2);
  };
  for (const j of [0, JOINT_SECONDS]) {
    click(j + 0.0, 0.8);
    click(j + 0.13, 0.62);
    click(j + 0.42, 0.72);
    click(j + 0.55, 0.58);
  }
  return trim(await ctx.startRendering(), seconds);
}

/** The first layer, from Begin: the pad, a low drone, the moving bass, and the melody's outline on soft bells. */
async function renderPad(): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.floor((LOOP + 6) * RATE), RATE);
  const hall = room(ctx, ctx.destination, 4, 1.3, 0.5, 0.6);
  // The pad breathes: its filter opens and closes over each bar.
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.Q.value = 0.3;
  for (let t = 0; t < LOOP + 6; t += BAR) {
    f.frequency.setValueAtTime(520, t);
    f.frequency.linearRampToValueAtTime(900, t + BAR * 0.5);
    f.frequency.linearRampToValueAtTime(520, t + BAR);
  }
  f.connect(hall);
  [-0.35, -0.12, 0.12, 0.35].forEach((pan, i) => pad(ctx, f, voice(HARMONY, i), pan, 0.06));
  tones(ctx, hall, roots(HARMONY, -12), 'sine', 0.07, 2, 1.5);
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 340;
  low.connect(hall);
  tones(ctx, low, BASS, 'triangle', 0.05, 0.35, 0.8);
  // The bells ring the melody's long notes.
  MELODY.forEach(([t, d, m], i) => {
    if (d >= BEAT) bell(ctx, hall, m, t + 0.02, i % 3 === 1 ? 0.035 : 0.045);
  });
  return trim(await ctx.startRendering(), LOOP);
}

/** The second layer: the bowed voice with the melody, in its own longer room. */
async function renderVoice(): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.floor((LOOP + 6) * RATE), RATE);
  const hall = room(ctx, ctx.destination, 4.5, 1.5, 0.55, 0.65);
  const noise = noiseBuffer(ctx, 1.5, 23);
  const half = MELODY.findIndex(([t]) => t >= 4 * BAR);
  bow(ctx, hall, MELODY.slice(0, half), { level: 0.08, noise, graces: { 1: 79 } });
  bow(ctx, hall, MELODY.slice(half), { level: 0.08, noise, graces: { 6: 84 } });
  return trim(await ctx.startRendering(), LOOP);
}

/** The third layer, opening as the mist lifts: strings on the harmony, cellos on the moving bass. */
async function renderStrings(): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.floor((LOOP + 6) * RATE), RATE);
  const hall = room(ctx, ctx.destination, 4.5, 1.6, 0.5, 0.65);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2600;
  lp.Q.value = 0.4;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 60;
  lp.connect(hp).connect(hall);
  [-0.45, -0.15, 0.15, 0.45].forEach((pan, i) => strings(ctx, lp, voice(HARMONY, i), pan, 0.045, 1.4, 1.6));
  strings(ctx, lp, BASS, 0, 0.055, 0.5, 1.0);
  return trim(await ctx.startRendering(), LOOP);
}

/** The khazri: noise through a slowly sweeping band, gusting. 8 s loop. */
async function renderWind(): Promise<AudioBuffer> {
  const seconds = 8;
  const ctx = new OfflineAudioContext(2, Math.floor((seconds + 1) * RATE), RATE);
  for (let c = 0; c < 2; c++) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, seconds + 1, 17 + c * 5);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    const p = ctx.createStereoPanner();
    p.pan.value = c ? 0.5 : -0.5;
    // Gusts periodic over the loop (whole cycles in 8 s), so the loop joins up.
    for (let t = 0; t <= seconds + 1; t += 0.25) {
      const w = (t / seconds) * Math.PI * 2;
      const k = Math.sin(w * 2 + c * 2) * 0.5 + Math.sin(w * 5 + c) * 0.2;
      bp.frequency.linearRampToValueAtTime(520 + 380 * k, t);
      g.gain.linearRampToValueAtTime(0.32 + 0.18 * Math.sin(w * 3 + c * 1.7), t);
    }
    src.connect(bp).connect(g).connect(p).connect(ctx.destination);
    src.start(0);
  }
  return trim(await ctx.startRendering(), seconds);
}

/** The landing's chord at `t`: D major with an added ninth, strings, cellos and low D, and three bells. */
function landing(ctx: BaseAudioContext, out: AudioNode, t: number, level: number, attack: number): void {
  const hold = 2.6;
  [-0.45, -0.2, 0, 0.2, 0.45].forEach((pan, i) => strings(ctx, out, [[t, hold, [57, 62, 66, 69, 76][i]]], pan, 0.026 * level, attack, 4.5));
  strings(ctx, out, [[t, hold, 50]], 0, 0.03 * level, attack * 0.7, 4.5);
  tones(ctx, out, [[t, hold, 38]], 'sine', 0.09 * level, attack, 4.5);
  bell(ctx, out, 86, t + 0.15, 0.04 * level, 3, 1.1);
  bell(ctx, out, 81, t + 1.7, 0.032 * level, 3, 1.1);
  bell(ctx, out, 78, t + 3.4, 0.028 * level, 3, 1.3);
}

/**
 * The finale, from the click: a rising shimmer of bells over strings swelling from the minor iv to a
 * suspended dominant, a low roll into the moment we pass through the glass, then the peak: the
 * window's rush of air, a deceptive turn to B flat with everything open and the melody in octaves,
 * flying out and up over the bay; easing down through F, G minor and the dominant on the glide, to
 * land on D major.
 */
async function renderFinale(cue: CueTiming): Promise<AudioBuffer> {
  const { chime: c, glass: g, landing: L } = cue;
  const P = (L - g) / 4; // the flight's four bars
  const seconds = L + 9;
  const ctx = new OfflineAudioContext(2, Math.floor(seconds * RATE), RATE);
  const hall = room(ctx, ctx.destination, 4.8, 1.9, 0.5, 0.7);
  const noise = noiseBuffer(ctx, 2, 41);
  // The dynamics of the strings, the voice and the low end: building to the glass, full over the flight out, easing down the glide.
  const dyn = ctx.createGain();
  dyn.gain.setValueAtTime(0.6, 0);
  dyn.gain.exponentialRampToValueAtTime(1, g);
  dyn.gain.setValueAtTime(1, g + 2 * P);
  dyn.gain.linearRampToValueAtTime(0.6, L);
  dyn.connect(hall);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.4;
  lp.frequency.setValueAtTime(900, 0);
  lp.frequency.exponentialRampToValueAtTime(4200, g + 0.2);
  lp.frequency.setValueAtTime(4200, g + 2 * P);
  lp.frequency.exponentialRampToValueAtTime(2200, L);
  lp.connect(dyn);
  const chords: Chord[] = [
    [c - 0.4, 1.9, 43, [55, 58, 62, 69, 74]], // Gm(add9)
    [c + 1.5, g - c - 2.5, 45, [57, 62, 64, 69, 74]], // Asus4
    [g - 1, 1, 45, [57, 61, 64, 69, 73]], // A
    [g, P, 46, [58, 62, 65, 70, 72]], // Bb(add9): the glass burns away
    [g + P, P, 45, [57, 60, 65, 69, 72]], // F/A
    [g + 2 * P, P, 43, [58, 62, 65, 67, 70]], // Gm7
    [g + 3 * P, P * 0.6, 45, [57, 62, 64, 69, 74]], // Asus4
    [g + 3.6 * P, P * 0.4, 45, [57, 61, 64, 69, 73]], // A
  ];
  [-0.5, -0.25, 0, 0.25, 0.5].forEach((pan, i) => strings(ctx, lp, voice(chords, i), pan, 0.055, 0.8, 1.3));
  strings(ctx, lp, roots(chords, 0), 0, 0.065, 0.6, 1.2);
  // High strings, an octave over the top, opening with the glass.
  strings(ctx, lp, [[g, 2 * P, 84, 0.8]], 0.3, 0.026, 1.2, 2);
  // The low end from the glass: the bass an octave down.
  tones(ctx, dyn, roots(chords.slice(3), -12), 'sine', 0.1, 0.25, 1);
  // A low roll into the glass, and a soft boom as we pass through.
  const roll = ctx.createBufferSource();
  roll.buffer = noise;
  roll.loop = true;
  const rl = ctx.createBiquadFilter();
  rl.type = 'lowpass';
  rl.frequency.value = 120;
  const rg = ctx.createGain();
  rg.gain.setValueAtTime(0, c + 1.5);
  rg.gain.linearRampToValueAtTime(0.5, g - 0.05);
  rg.gain.linearRampToValueAtTime(0, g + 0.4);
  roll.connect(rl).connect(rg).connect(hall);
  roll.start(c + 1.5);
  roll.stop(g + 0.5);
  const boom = ctx.createOscillator();
  boom.frequency.setValueAtTime(72, g);
  boom.frequency.exponentialRampToValueAtTime(38, g + 1.2);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0, g);
  bg.gain.linearRampToValueAtTime(0.22, g + 0.015);
  bg.gain.setTargetAtTime(0, g + 0.015, 0.45);
  boom.connect(bg).connect(hall);
  boom.start(g);
  boom.stop(g + 3);
  // The melody, in octaves over the flight.
  const phrase1: Note[] = [
    [g - 0.8, 0.8, 73, 0.75],
    [g, 0.36 * P, 74],
    [g + 0.36 * P, 0.64 * P, 82],
    [g + P, 0.5 * P, 81],
    [g + 1.5 * P, 0.24 * P, 79],
    [g + 1.74 * P, 0.26 * P, 81],
  ];
  const phrase2: Note[] = [
    [g + 2 * P, 0.4 * P, 82, 0.95],
    [g + 2.4 * P, 0.24 * P, 81, 0.9],
    [g + 2.64 * P, 0.16 * P, 79, 0.85],
    [g + 2.8 * P, 0.2 * P, 77, 0.8],
    [g + 3 * P, 0.24 * P, 76, 0.75],
    [g + 3.24 * P, 0.36 * P, 74, 0.7],
    [g + 3.6 * P, 0.4 * P, 73, 0.62],
    [L, 3.4, 74, 0.5],
  ];
  bow(ctx, dyn, phrase1, { level: 0.11, noise, graces: { 2: 84 } });
  bow(ctx, dyn, phrase2, { level: 0.11, noise, graces: { 7: 76 } });
  bow(ctx, dyn, phrase1.slice(1), { level: 0.065, noise, octave: -1 });
  bow(ctx, dyn, phrase2.slice(0, 6), { level: 0.065, noise, octave: -1 });
  // The shimmer: bells rising, quickening, through the dominant's scale (A B flat C sharp D E F G).
  const scale = [69, 70, 73, 74, 76, 77, 79, 81, 82, 85, 86, 88, 89, 91, 93];
  let t = c + 0.1;
  scale.forEach((m, i) => {
    bell(ctx, hall, m, t, 0.05 + i * 0.002, 3.5, 0.7);
    t += Math.max(0.07, 0.24 - i * 0.012);
  });
  // Bells on the melody's high notes over the flight.
  bell(ctx, hall, 82, g + 0.36 * P, 0.045);
  bell(ctx, hall, 81, g + P, 0.035);
  bell(ctx, hall, 82, g + 2 * P, 0.035);
  // The rush of air as we pass through the glass.
  const air = ctx.createBufferSource();
  air.buffer = noiseBuffer(ctx, 5, 29);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 0.6;
  bp.frequency.setValueAtTime(300, g - 0.8);
  bp.frequency.exponentialRampToValueAtTime(2400, g + 0.4);
  bp.frequency.exponentialRampToValueAtTime(500, g + 3.5);
  const ag = ctx.createGain();
  ag.gain.setValueAtTime(0, g - 0.8);
  ag.gain.linearRampToValueAtTime(0.3, g + 0.3);
  ag.gain.exponentialRampToValueAtTime(0.001, g + 3.8);
  air.connect(bp).connect(ag).connect(ctx.destination);
  air.start(g - 0.8);
  // Home.
  landing(ctx, hall, L, 0.75, 1.0);
  return ctx.startRendering();
}

/** The landing on its own, for a landing that comes early (Skip, or reduced motion). */
async function renderLanding(): Promise<AudioBuffer> {
  const seconds = 10;
  const ctx = new OfflineAudioContext(2, Math.floor(seconds * RATE), RATE);
  const hall = room(ctx, ctx.destination, 4.8, 1.9, 0.5, 0.7);
  landing(ctx, hall, 0.2, 0.7, 1.8);
  return ctx.startRendering();
}

type Stem = 'rails' | 'wind' | 'pad' | 'voice' | 'strings' | 'finale' | 'landing';
type Bus = 'rails' | 'wind' | 'pad' | 'voice' | 'strings' | 'cue';
const LOOPED = ['rails', 'wind', 'pad', 'voice', 'strings'] as const;
/** The score's layers, which loop together in step. */
const LAYERS = ['pad', 'voice', 'strings'] as const;

export class Soundtrack {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buses: Partial<Record<Bus, GainNode>> = {};
  /** The strings' filter, opening as the mist lifts. */
  private opening: BiquadFilterNode | null = null;
  private readonly buffers: Partial<Record<Stem, AudioBuffer>> = {};
  private readonly playing = new Set<Stem>();
  private readonly ready: Promise<void>;
  private readonly rest: Promise<void>;
  private wantMuted: boolean;
  private started = false;
  /** Context time of the score's bar 1, and of the finale's click. */
  private layersAt = 0;
  private cueAt = -1;
  private readonly listeners: ((muted: boolean) => void)[] = [];

  constructor(private readonly cue: CueTiming) {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(KEY);
    } catch {
      /* private mode */
    }
    this.wantMuted = stored === '0';
    const keep = (name: Stem) => (b: AudioBuffer) => {
      this.buffers[name] = b;
      if (this.started) this.play(name);
    };
    const warn = (err: unknown) => console.warn('Intro sound unavailable:', err);
    if (typeof OfflineAudioContext === 'undefined') {
      this.ready = this.rest = Promise.resolve();
      return;
    }
    // One after another, in the order they're needed (renders side by side only slowed each other):
    // Begin waits for the rails, the wind and the pad; the voice comes in with the first line (and
    // joins in step whenever it's ready), the strings at the reveal, the finale at the click.
    this.ready = Promise.all([renderRails().then(keep('rails')), renderWind().then(keep('wind')), renderPad().then(keep('pad'))]).then(() => undefined, warn);
    this.rest = this.ready
      .then(() => renderVoice().then(keep('voice')))
      .then(() => renderStrings().then(keep('strings')))
      .then(() => renderFinale(this.cue).then(keep('finale')))
      .then(() => renderLanding().then(keep('landing')))
      .then(() => undefined, warn);
  }

  /** Resolves when what plays from Begin is rendered (or failed). */
  get prepared(): Promise<void> {
    return this.ready;
  }

  /** Resolves when everything is rendered (or failed). */
  get complete(): Promise<void> {
    return this.rest;
  }

  get muted(): boolean {
    return this.wantMuted;
  }

  onChange(fn: (muted: boolean) => void): void {
    this.listeners.push(fn);
  }

  setMuted(muted: boolean): void {
    this.wantMuted = muted;
    try {
      localStorage.setItem(KEY, muted ? '0' : '1');
    } catch {
      /* private mode */
    }
    if (this.ctx && this.master) {
      if (!muted) mediaPlayback();
      if (!muted && this.ctx.state !== 'running') void this.ctx.resume();
      this.master.gain.setTargetAtTime(muted ? 0 : VOLUME, this.ctx.currentTime, 0.2);
    }
    for (const fn of this.listeners) fn(muted);
  }

  /**
   * Starts the journey's sound. Call from the Begin click (browsers allow sound only after one).
   * Everything up to the reveal is scheduled now, so it keeps time while the page is busy building.
   */
  start(story: StoryTiming): void {
    if (this.started) return;
    this.started = true;
    mediaPlayback();
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx({ latencyHint: 'playback' });
    this.ctx = ctx;
    if (ctx.state !== 'running') ctx.resume().catch(() => undefined);
    const master = ctx.createGain();
    master.gain.value = this.wantMuted ? 0 : VOLUME;
    master.connect(ctx.destination);
    this.master = master;
    for (const name of ['rails', 'wind', 'pad', 'voice', 'strings', 'cue'] as const) {
      const g = ctx.createGain();
      g.gain.value = 0;
      this.buses[name] = g;
    }
    const { rails, wind, pad, voice, strings, cue } = this.buses as Record<Bus, GainNode>;
    const opening = ctx.createBiquadFilter();
    opening.type = 'lowpass';
    opening.frequency.value = 500;
    opening.Q.value = 0.5;
    this.opening = opening;
    rails.connect(master);
    wind.connect(master);
    pad.connect(master);
    voice.connect(master);
    strings.connect(opening).connect(master);
    cue.gain.value = 1;
    cue.connect(master);
    const now = ctx.currentTime;
    this.layersAt = now + 0.05;
    rails.gain.setValueAtTime(0, now);
    rails.gain.linearRampToValueAtTime(0.55, now + 3);
    // Quiet at first: the pad and the bells.
    pad.gain.setValueAtTime(0, now);
    pad.gain.linearRampToValueAtTime(0.55, now + 6);
    // The voice comes in with the first line, and grows with the second.
    voice.gain.setValueAtTime(0, now + story.line1 + 0.5);
    voice.gain.linearRampToValueAtTime(0.47, now + story.line1 + 6);
    voice.gain.setValueAtTime(0.47, now + story.line2);
    voice.gain.linearRampToValueAtTime(0.63, now + story.line2 + 5);
    // The khazri, when its line comes: a gust that settles to a breath.
    wind.gain.setValueAtTime(0, now);
    wind.gain.setValueAtTime(0, now + story.line2);
    wind.gain.linearRampToValueAtTime(0.5, now + story.line2 + 2.5);
    wind.gain.linearRampToValueAtTime(0.16, now + story.line2 + 8);
    for (const name of LOOPED) if (this.buffers[name]) this.play(name);
  }

  /** Starts a rendered loop, in step with the others (the score's layers keep to bar 1 at `layersAt`). */
  private play(name: Stem): void {
    const b = this.buffers[name];
    const ctx = this.ctx;
    const into = this.buses[name as Bus];
    if (!b || !ctx || !into || this.playing.has(name) || !(LOOPED as readonly string[]).includes(name)) return;
    this.playing.add(name);
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    src.connect(into);
    const when = Math.max(ctx.currentTime + 0.05, this.layersAt);
    const offset = (LAYERS as readonly string[]).includes(name) ? (when - this.layersAt) % b.duration : 0;
    src.start(when, offset);
  }

  /** Ramps a bus to `level` over `over` seconds, starting `at` seconds from now. */
  private ramp(name: Bus, level: number, at: number, over: number): void {
    const bus = this.buses[name];
    if (!bus || !this.ctx) return;
    const now = this.ctx.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.setValueAtTime(bus.gain.value, now + at);
    bus.gain.linearRampToValueAtTime(level, now + at + over);
  }

  /** The mist clears: the wind rises again and settles, the strings swell and open, the voice comes forward. */
  khazri(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.ramp('wind', 0.55, 0, 2.5);
    this.buses.wind?.gain.linearRampToValueAtTime(0.14, ctx.currentTime + 9);
    this.ramp('strings', 0.9, 0, 7);
    this.ramp('voice', 0.72, 0, 6);
    this.ramp('pad', 0.47, 2, 6);
    const f = this.opening?.frequency;
    if (f) {
      f.cancelScheduledValues(ctx.currentTime);
      f.setValueAtTime(500, ctx.currentTime);
      f.exponentialRampToValueAtTime(5000, ctx.currentTime + 9);
    }
  }

  /** The invitation: the music settles back a little, leaving room for the finale. */
  invite(): void {
    this.ramp('voice', 0.56, 0, 10);
    this.ramp('strings', 0.75, 0, 10);
  }

  /** Through my eyes: the finale's cue from now; the score's loops give way to it, the rails fall away. */
  magic(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const b = this.buffers.finale;
    this.cueAt = ctx.currentTime;
    if (b && this.buses.cue) {
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(this.buses.cue);
      src.start(this.cueAt);
    }
    for (const name of LAYERS) this.ramp(name, 0, 0, 4.5);
    this.ramp('rails', 0, this.cue.glass - 1, 2.5);
    this.ramp('wind', 0.3, this.cue.glass - 0.8, 2);
  }

  /** Landed: everything fades out, and the audio is let go. A landing before the finale's own gets its chord here. */
  land(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const early = this.cueAt < 0 || ctx.currentTime < this.cueAt + this.cue.landing - 1.2;
    const fade = early ? 3 : 7;
    for (const name of LOOPED) this.ramp(name, 0, 0, fade);
    let tail = 8;
    if (early) {
      this.ramp('cue', 0, 0, 2.5);
      const b = this.buffers.landing;
      if (b && this.master) {
        const src = ctx.createBufferSource();
        src.buffer = b;
        src.connect(this.master);
        src.start(ctx.currentTime + 0.05);
        tail = b.duration + 0.5;
      }
    } else tail = Math.max(tail, this.cueAt + this.cue.landing + 9 - ctx.currentTime);
    window.setTimeout(() => void ctx.close(), tail * 1000);
  }
}
