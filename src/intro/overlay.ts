import { STORY } from './story';

/*
 * Runs the overlay that card.ts put on screen: the Begin button, the story
 * lines (scheduled ahead as compositor animations, so they keep their timing
 * while the city is being built and the page can't run scripts), the
 * invitation, Skip and the sound switch, and the train's sway, which moves the
 * whole picture gently (again on the compositor, so the carriage keeps
 * swaying even in the seconds the 3D view can't be redrawn).
 */

const ON = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 7.5h3l4-3.5v12l-4-3.5H3z" fill="currentColor"/><path d="M13 7a4 4 0 0 1 0 6M15 5a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const OFF = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 7.5h3l4-3.5v12l-4-3.5H3z" fill="currentColor"/><path d="M13 7.5l5 5M18 7.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

const need = <T extends Element>(root: ParentNode, selector: string): T => {
  const e = root.querySelector<T>(selector);
  if (!e) throw new Error(`Intro overlay: ${selector} missing`);
  return e;
};

/** The train's roll (slow) and the jolts of the rail joints (a pair every rail length), in pixels and degrees. */
const ROLL: Keyframe[] = [
  { transform: 'translate3d(-1.6px, 0, 0) rotate(-0.12deg) scale(1.018)' },
  { transform: 'translate3d(1.6px, 0.6px, 0) rotate(0.12deg) scale(1.018)' },
];
const JOLT: Keyframe[] = [
  { transform: 'translate3d(0, 0, 0)', offset: 0 },
  { transform: 'translate3d(0, 1.4px, 0)', offset: 0.035 },
  { transform: 'translate3d(0, -0.4px, 0)', offset: 0.085 },
  { transform: 'translate3d(0, 1.1px, 0)', offset: 0.13 },
  { transform: 'translate3d(0, -0.3px, 0)', offset: 0.18 },
  { transform: 'translate3d(0, 0, 0)', offset: 0.26 },
  { transform: 'translate3d(0, 0, 0)', offset: 1 },
];
/** Seconds between rail joints: the sound's rhythm (sound.ts) uses the same. */
export const JOINT_SECONDS = 2.2;

export class Overlay {
  readonly root: HTMLElement;
  private readonly begin: HTMLButtonElement;
  private readonly lines: HTMLElement[];
  private readonly through: HTMLButtonElement;
  private readonly mute: HTMLButtonElement;
  private readonly skip: HTMLButtonElement;
  private readonly lineIn: (Animation | null)[] = [];
  private sway: Animation[] = [];
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    this.root = need<HTMLElement>(document, '.intro');
    this.begin = need(this.root, '.intro-begin');
    this.lines = [...this.root.querySelectorAll<HTMLElement>('.intro-line')];
    this.through = need(this.root, '.intro-through');
    this.mute = need(this.root, '.intro-mute');
    this.skip = need(this.root, '.intro-skip');
    for (const b of [this.mute, this.skip, this.through, this.begin]) {
      // Keep the keys for the city once it's there.
      b.addEventListener('click', () => b.blur());
    }
  }

  get reducedMotion(): boolean {
    return this.calm;
  }

  /** The carriage is ready: Begin can be pressed. */
  enableBegin(onBegin: () => void): void {
    this.begin.disabled = false;
    this.root.classList.add('ready-to-begin');
    this.begin.addEventListener('click', onBegin, { once: true });
    this.begin.focus({ preventScroll: true });
  }

  onSkip(fn: () => void): void {
    this.skip.addEventListener('click', fn);
  }

  onMute(fn: () => void): void {
    this.mute.addEventListener('click', fn);
  }

  setMuted(muted: boolean): void {
    this.mute.innerHTML = muted ? OFF : ON;
    const label = muted ? STORY.sound.off : STORY.sound.on;
    this.mute.title = label;
    this.mute.setAttribute('aria-label', label);
  }

  /** The title card fades, the carriage appears, the sway starts. */
  begun(): void {
    this.root.classList.add('begun');
    this.begin.disabled = true;
    if (!this.calm) this.startSway();
  }

  /** Story line `i` fades in `delay` seconds from now (and out `hold` seconds after that, if given). */
  line(i: number, delay: number, hold?: number): void {
    const el = this.lines[i];
    if (!el) return;
    const rise = this.calm ? 'none' : 'translateY(10px)';
    this.lineIn[i] = el.animate(
      [
        { opacity: 0, transform: rise },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 2000, delay: delay * 1000, fill: 'both', easing: 'cubic-bezier(0.2, 0.6, 0.2, 1)' },
    );
    if (hold !== undefined) this.lineOut(i, delay + hold);
  }

  /** Story line `i` fades out `delay` seconds from now. */
  lineOut(i: number, delay = 0): void {
    const el = this.lines[i];
    if (!el) return;
    el.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: this.calm ? 'none' : 'translateY(-6px)' },
      ],
      { duration: 1500, delay: delay * 1000, fill: 'forwards', easing: 'ease-in-out' },
    );
  }

  /** Whether line `i` has been scheduled and its fade-in has started. */
  lineShown(i: number): boolean {
    const a = this.lineIn[i];
    return !!a && (a.currentTime as number | null ?? 0) > (((a.effect?.getTiming().delay as number) ?? 0));
  }

  /** The invitation appears; `fn` runs on its click (or Enter). */
  invite(fn: () => void): void {
    this.root.classList.add('invite');
    this.through.tabIndex = 0;
    this.through.addEventListener('click', fn, { once: true });
    this.through.focus({ preventScroll: true });
  }

  chosen(): void {
    this.root.classList.remove('invite');
    this.root.classList.add('chosen');
    this.through.tabIndex = -1;
    for (const el of this.lines) el.getAnimations().forEach((a) => a.cancel());
    for (const el of this.lines) el.style.opacity = '0';
  }

  /** Out through the window: the frame stops swaying and the vignette lifts. */
  flying(): void {
    this.root.classList.add('flying');
    this.stopSway(2.4);
  }

  waiting(on: boolean): void {
    this.root.classList.toggle('waiting', on);
  }

  dark(on: boolean): void {
    this.root.classList.toggle('dark', on);
  }

  /** In the city: the overlay goes, the city's own controls come back. */
  land(): void {
    this.stopSway(0.8);
    this.root.classList.add('landed');
    document.documentElement.classList.remove('intro-playing');
    window.setTimeout(() => this.root.classList.add('gone'), 2600);
  }

  private startSway(): void {
    const app = document.getElementById('app');
    const canvas = app?.querySelector('canvas');
    if (!app || !canvas) return;
    app.style.transformOrigin = '50% 58%';
    this.sway = [
      app.animate(ROLL, { duration: 5600, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }),
      canvas.animate(JOLT, { duration: JOINT_SECONDS * 1000, iterations: Infinity, easing: 'linear' }),
    ];
  }

  /** Settles the picture smoothly from wherever the sway is. */
  private stopSway(seconds: number): void {
    for (const a of this.sway) {
      const target = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
      if (!target) continue;
      const now = getComputedStyle(target).transform;
      a.cancel();
      target.animate([{ transform: now === 'none' ? 'none' : now }, { transform: 'none' }], { duration: seconds * 1000, easing: 'ease-in-out' });
    }
    this.sway = [];
  }
}
