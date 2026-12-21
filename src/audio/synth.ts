import { parseChords, parseMelody, TUNES, type Tune } from './score';

/**
 * Renders the New Year medley once into an audio buffer, in an offline audio
 * context (off the main thread, faster than real time), so playing it costs
 * nothing but a looping buffer. Mono at 22.05 kHz: the players position it in
 * the city, and that keeps the two minutes to about 10 MB.
 *
 * The sound: a celesta for the tunes (a sine carrier whose FM sidebands ring
 * bright at the strike and die away into a pure tone), a music box rippling
 * the chords in eighths an octave above in the second time through, a pad of
 * detuned triangles under a low-pass filter, a soft plucked bass on the
 * downbeats, sleigh bells in Jingle Bells, and a short room reverb over all.
 */

export const SAMPLE_RATE = 22050;
const GAP = 1.6; // seconds between tunes
const TAIL = 2.5; // seconds of reverb tail at the very end (overlapping the loop's start is avoided by the gap)

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

interface Voices {
  ctx: OfflineAudioContext;
  dry: GainNode;
  noise: AudioBuffer;
}

/** A struck celesta (or, brighter and shorter, a music box tine) at `t` seconds. */
function bell(v: Voices, m: number, t: number, dur: number, vel: number, box: boolean): void {
  const { ctx, dry } = v;
  const f = hz(m);
  const carrier = ctx.createOscillator();
  carrier.frequency.value = f;
  const mod = ctx.createOscillator();
  mod.frequency.value = f * (box ? 3.5 : 4);
  const depth = ctx.createGain();
  // The strike: wide FM sidebands for a few hundredths of a second, then nearly pure.
  const index = box ? 1.6 : 1.1;
  depth.gain.setValueAtTime(f * index, t);
  depth.gain.exponentialRampToValueAtTime(f * index * 0.06, t + (box ? 0.09 : 0.16));
  depth.gain.exponentialRampToValueAtTime(0.01, t + 1.2);
  mod.connect(depth).connect(carrier.frequency);
  const amp = ctx.createGain();
  // Higher notes ring shorter, as on the real instruments.
  const decay = (box ? 0.42 : 0.85) * (523 / f) ** 0.35;
  const ring = Math.max(dur * 1.4, box ? 0.6 : 1.4);
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(vel, t + 0.004);
  amp.gain.setTargetAtTime(0, t + 0.004, decay);
  carrier.connect(amp).connect(dry);
  const end = t + Math.min(ring + decay * 4, 4.5);
  carrier.start(t);
  mod.start(t);
  carrier.stop(end);
  mod.stop(end);
}

/** A soft pad chord from `t` for `dur` seconds. */
function pad(v: Voices, notes: number[], t: number, dur: number, vel: number): void {
  const { ctx, dry } = v;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 950;
  filter.Q.value = 0.4;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(vel, t + Math.min(0.35, dur * 0.4));
  amp.gain.setValueAtTime(vel, t + dur * 0.85);
  amp.gain.linearRampToValueAtTime(0, t + dur + 0.45);
  filter.connect(amp).connect(dry);
  for (const m of notes) {
    for (const cents of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = hz(m);
      o.detune.value = cents;
      o.connect(filter);
      o.start(t);
      o.stop(t + dur + 0.5);
    }
  }
}

/** A plucked bass note. */
function bass(v: Voices, m: number, t: number, vel: number): void {
  const { ctx, dry } = v;
  const o = ctx.createOscillator();
  o.frequency.value = hz(m);
  const o2 = ctx.createOscillator();
  o2.type = 'triangle';
  o2.frequency.value = hz(m);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(vel, t + 0.012);
  amp.gain.setTargetAtTime(0, t + 0.012, 0.42);
  const soft = ctx.createGain();
  soft.gain.value = 0.35;
  o.connect(amp);
  o2.connect(soft).connect(amp);
  amp.connect(dry);
  o.start(t);
  o2.start(t);
  o.stop(t + 2.4);
  o2.stop(t + 2.4);
}

/** A shake of sleigh bells: a burst of band-passed noise. */
function sleigh(v: Voices, t: number, vel: number): void {
  const { ctx, dry, noise } = v;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 6200;
  band.Q.value = 2.2;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(vel, t + 0.006);
  amp.gain.setTargetAtTime(0, t + 0.01, 0.06);
  src.connect(band).connect(amp).connect(dry);
  src.start(t, Math.random() * 0.5);
  src.stop(t + 0.45);
}

/** The chord's notes near `center` (MIDI), root first. */
function voicing(root: number, intervals: number[], center: number): number[] {
  const base = center - ((center - root) % 12 + 12) % 12;
  return intervals.map((i) => {
    let m = base + i;
    if (m > center + 6) m -= 12;
    return m;
  });
}

/** Schedules one tune from `start` seconds; returns where it ends. */
function playTune(v: Voices, tune: Tune, start: number): number {
  const beat = 60 / tune.bpm;
  const melody = parseMelody(tune.melody);
  const chords = parseChords(tune.chords);
  const barBeats = chords.reduce((a, c) => a + c[2], 0);
  for (let pass = 0; pass < tune.repeat; pass++) {
    const t0 = start + pass * barBeats * beat;
    const second = pass > 0 || tune.repeat === 1;
    // The tune on the celesta, the odd note accented on the downbeat.
    let b = 0;
    for (const [m, d] of melody) {
      const at = b - tune.pickup;
      if (m >= 0) {
        const down = Math.abs(((at % tune.beatsPerBar) + tune.beatsPerBar) % tune.beatsPerBar) < 0.01;
        bell(v, m + 12 * tune.octave, t0 + (b) * beat, d * beat, down ? 0.3 : 0.24, false);
      }
      b += d;
    }
    // The harmony: pad, bass and (from the second time through) the music box's arpeggios.
    let cb = tune.pickup;
    for (const [root, intervals, d] of chords) {
      const t = t0 + cb * beat;
      pad(v, voicing(root, intervals, 62), t, d * beat, 0.028);
      const low = voicing(root, [0], 43)[0];
      bass(v, low, t, 0.22);
      if (tune.beatsPerBar === 4 && d >= 4) bass(v, low + 7 > 50 ? low - 5 : low + 7, t + 2 * beat, 0.16);
      if (second) {
        const arp = voicing(root, intervals, 79);
        const order = [arp[0], arp[1 % arp.length], arp[2 % arp.length], arp[1 % arp.length] + 12, arp[2 % arp.length], arp[1 % arp.length]];
        for (let e = 0; e < d * 2; e++) bell(v, order[e % order.length], t + e * 0.5 * beat, 0.5 * beat, e % 2 ? 0.055 : 0.075, true);
      }
      if (tune.bells) for (let e = 0; e < d * 2; e++) sleigh(v, t + e * 0.5 * beat, e % 2 ? 0.05 : 0.09);
      cb += d;
    }
  }
  return start + ((tune.repeat - 1) * barBeats + tune.pickup + barBeats) * beat;
}

/** The medley's length in seconds. */
export function medleyLength(): number {
  let t = 0.3;
  for (const tune of TUNES) {
    const barBeats = parseChords(tune.chords).reduce((a, c) => a + c[2], 0);
    t += ((tune.repeat - 1) * barBeats + tune.pickup + barBeats) * (60 / tune.bpm) + GAP;
  }
  return t + TAIL - GAP;
}

/** A short, warm room: two seconds of decaying noise, a little darker as it fades. */
function impulse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.round(ctx.sampleRate * 2.0);
  const ir = ctx.createBuffer(1, length, ctx.sampleRate);
  const d = ir.getChannelData(0);
  let lp = 0;
  for (let i = 0; i < length; i++) {
    const t = i / ctx.sampleRate;
    const k = 0.35 + 0.6 * Math.exp(-t * 2.5); // brighter early, darker late
    lp += (Math.random() * 2 - 1 - lp) * k;
    d[i] = lp * Math.exp(-t * 3.2);
  }
  return ir;
}

/** Renders the medley (a promise of a mono buffer, peak-normalized to 0.8). */
export async function renderMedley(): Promise<AudioBuffer> {
  const length = Math.ceil(medleyLength() * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(1, length, SAMPLE_RATE);
  const dry = ctx.createGain();
  dry.gain.value = 1;
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse(ctx);
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  dry.connect(ctx.destination);
  dry.connect(reverb).connect(wet).connect(ctx.destination);
  const noise = ctx.createBuffer(1, SAMPLE_RATE, SAMPLE_RATE);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const v: Voices = { ctx, dry, noise };
  // A tune per frame, so laying out the graph (some 90 ms in all) doesn't stall the city.
  let t = 0.3;
  for (const tune of TUNES) {
    t = playTune(v, tune, t) + GAP;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  const out = await ctx.startRendering();
  const data = out.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak > 0) {
    const k = 0.8 / peak;
    for (let i = 0; i < data.length; i++) data[i] *= k;
  }
  // Fade the very ends so the loop never clicks.
  const fade = Math.round(SAMPLE_RATE * 0.02);
  for (let i = 0; i < fade; i++) {
    data[i] *= i / fade;
    data[data.length - 1 - i] *= i / fade;
  }
  return out;
}
