import type { PerspectiveCamera } from 'three';
import { mediaPlayback } from './session';
import { renderMedley } from './synth';

/**
 * The New Year music in the city: the medley (synth.ts) plays in a loop from
 * a few spots (the tree at Azneft, Fountain Square, Tarqovu), all in step, as
 * from the squares' loudspeakers. Each spot's loudness falls with the
 * camera's distance and is silent past about 190 m; it pans with the way the
 * camera faces. Browsers only allow sound after a click, tap or key, so
 * nothing starts before one; the medley is rendered after the first one, in
 * the season (in the background, about 10 MB), and the audio is suspended
 * whenever every spot is out of earshot. A speaker button mutes it, and the
 * choice is remembered.
 */

const KEY = 'baku-music';
const REF = 14; // meters: full loudness this close
const FADE_FROM = 115; // meters: fading out from here...
const SILENT = 190; // ...to nothing here
const VOLUME = 0.55;

export interface MusicSpot {
  x: number;
  y: number;
  z: number;
}

/** Loudness of a spot `d` meters away: about 1/d past REF, faded to zero by SILENT. */
function loudness(d: number): number {
  if (d >= SILENT) return 0;
  const near = (REF / Math.max(d, REF)) ** 0.85;
  const t = Math.min(Math.max((d - FADE_FROM) / (SILENT - FADE_FROM), 0), 1);
  return near * (1 - t * t * (3 - 2 * t));
}

interface Voice {
  spot: MusicSpot;
  gain: GainNode;
  panner: PannerNode;
  source: AudioBufferSourceNode | null;
  level: number;
  /** The level last sent to the gain. */
  sent: number;
}

export class FestiveMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices: Voice[] = [];
  private buffer: AudioBuffer | null = null;
  private rendering = false;
  private playing = false;
  private quietFor = 0;
  private wantOn: boolean;
  private season = false;
  private readonly listeners: ((on: boolean) => void)[] = [];

  constructor(private readonly spots: readonly MusicSpot[]) {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(KEY);
    } catch {
      /* private mode */
    }
    this.wantOn = stored !== '0';
    // The first gesture anywhere unlocks the audio (on phones only a touch's end or the click counts).
    const unlock = () => this.unlock();
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click'] as const) window.addEventListener(type, unlock, { capture: true, passive: true });
  }

  /** Whether the music is switched on (it may still be silent: out of earshot or out of season). */
  get on(): boolean {
    return this.wantOn;
  }

  /** Calls `fn` with the on/off state whenever it changes. */
  onChange(fn: (on: boolean) => void): void {
    this.listeners.push(fn);
  }

  /** Switches the music on or off and remembers the choice. Call from a click or tap (it unlocks the audio). */
  setOn(on: boolean): void {
    this.wantOn = on;
    try {
      localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      /* private mode */
    }
    this.unlock();
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? VOLUME : 0, this.ctx.currentTime, 0.15);
    for (const fn of this.listeners) fn(on);
  }

  /** The New Year season on the app's clock: no music outside it. */
  setSeason(on: boolean): void {
    this.season = on;
  }

  private unlock(): void {
    if (!this.wantOn) return;
    mediaPlayback();
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx({ latencyHint: 'playback' });
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);
      for (const spot of this.spots) {
        const panner = ctx.createPanner();
        panner.panningModel = 'equalpower';
        // Loudness is ours (loudness()); the panner only places the sound left and right.
        panner.distanceModel = 'linear';
        panner.rolloffFactor = 0;
        if (panner.positionX) {
          panner.positionX.value = spot.x;
          panner.positionY.value = spot.y;
          panner.positionZ.value = spot.z;
        } else panner.setPosition(spot.x, spot.y, spot.z);
        const gain = ctx.createGain();
        gain.gain.value = 0;
        gain.connect(panner).connect(this.master);
        this.voices.push({ spot, gain, panner, source: null, level: 0, sent: 0 });
      }
    }
    // Inside the gesture: wake it (a later wake-up outside one may be refused; the next tap retries).
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => undefined);
  }

  private start(): void {
    const ctx = this.ctx;
    const buffer = this.buffer;
    if (!ctx || !buffer || !this.master) return;
    const when = ctx.currentTime + 0.1;
    for (const v of this.voices) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(v.gain);
      src.start(when);
      v.source = src;
    }
    this.master.gain.setValueAtTime(0, ctx.currentTime);
    this.master.gain.setTargetAtTime(this.wantOn ? VOLUME : 0, when, 0.6);
    this.playing = true;
  }

  /** Per frame: loudness and panning from the camera; renders, starts, suspends and resumes as needed. */
  update(dt: number, camera: PerspectiveCamera): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const p = camera.position;
    let loudest = 0;
    for (const v of this.voices) {
      const d = Math.hypot(v.spot.x - p.x, v.spot.y - p.y, v.spot.z - p.z);
      v.level = this.season ? loudness(d) : 0;
      loudest = Math.max(loudest, v.level);
    }
    if (!this.buffer && !this.rendering && this.wantOn && this.season) {
      this.rendering = true;
      renderMedley().then(
        (buffer) => {
          this.buffer = buffer;
          this.start();
        },
        (err: unknown) => console.warn('New Year music unavailable:', err),
      );
    }
    // Asleep while there's nothing to hear (saves the battery); awake again on the way back.
    const audible = this.playing && this.wantOn && loudest > 0;
    this.quietFor = audible ? 0 : this.quietFor + dt;
    if (audible && ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    else if (this.quietFor > 3 && ctx.state === 'running') ctx.suspend().catch(() => undefined);
    if (!this.playing || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    for (const v of this.voices) {
      if (Math.abs(v.level - v.sent) < 0.002) continue;
      v.gain.gain.setTargetAtTime(v.level, now, 0.12);
      v.sent = v.level;
    }
    // The listener is the camera: where it is and which way it faces.
    const l = ctx.listener;
    const e = camera.matrixWorld.elements;
    // Camera looks down its -Z; up is its +Y (columns of the world matrix).
    const fx = -e[8];
    const fy = -e[9];
    const fz = -e[10];
    if (l.positionX) {
      l.positionX.value = p.x;
      l.positionY.value = p.y;
      l.positionZ.value = p.z;
      l.forwardX.value = fx;
      l.forwardY.value = fy;
      l.forwardZ.value = fz;
      l.upX.value = e[4];
      l.upY.value = e[5];
      l.upZ.value = e[6];
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(fx, fy, fz, e[4], e[5], e[6]);
    }
  }
}
