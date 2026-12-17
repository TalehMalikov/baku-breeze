import { bakuNow, eveningTime, type LocalTime } from '../render/solar';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STEP_MINUTES = 10; // [ and ] nudge the time by this much

/** Sun elevations that define each preset, on the evening of the chosen day. */
const PRESETS: [label: string, elevation: number][] = [
  ['Golden hour', 4],
  ['Blue hour', -5],
  ['Night', -20],
];

const pad = (n: number) => String(n).padStart(2, '0');

export function formatClock(hours: number): string {
  const minutes = Math.round(hours * 60) % (24 * 60);
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/**
 * Time-of-day control (top right): a clock slider for Baku local time, the
 * date, and presets. [ and ] step the clock.
 */
export class TimePanel {
  private readonly slider: HTMLInputElement;
  private readonly date: HTMLInputElement;
  private readonly clock: HTMLElement;
  private time: LocalTime;

  constructor(initial: LocalTime, private readonly onChange: (t: LocalTime) => void) {
    this.time = { ...initial };
    const root = document.createElement('div');
    root.className = 'time-panel';
    root.title = 'Baku local time (UTC+4). [ and ] step the clock.';

    const top = document.createElement('div');
    top.className = 'time-row';
    this.clock = document.createElement('span');
    this.clock.className = 'time-clock';
    this.date = document.createElement('input');
    this.date.type = 'date';
    this.date.className = 'time-date';
    this.date.addEventListener('change', () => {
      const [y, m, d] = this.date.value.split('-').map(Number);
      if (y && m && d) this.set({ ...this.time, year: y, month: m, day: d }, true);
    });
    top.append(this.clock, this.date);
    // On a phone the panel folds down to the clock; tapping it opens the rest.
    this.clock.addEventListener('click', () => root.classList.toggle('open'));

    this.slider = document.createElement('input');
    this.slider.type = 'range';
    this.slider.min = '0';
    this.slider.max = String(24 * 60 - 1);
    this.slider.step = '1';
    this.slider.className = 'time-slider';
    this.slider.setAttribute('aria-label', 'Time of day');
    this.slider.addEventListener('input', () => this.set({ ...this.time, hours: Number(this.slider.value) / 60 }, true));

    const presets = document.createElement('div');
    presets.className = 'time-row time-presets';
    const button = (label: string, pick: () => LocalTime) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => {
        this.set(pick(), true);
        b.blur(); // keep keyboard focus for moving around
      });
      presets.append(b);
    };
    button('Now', bakuNow);
    for (const [label, elevation] of PRESETS) button(label, () => ({ ...this.time, hours: eveningTime(this.time, elevation) }));

    root.append(top, this.slider, presets);
    document.body.append(root);

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      if (e.code !== 'BracketLeft' && e.code !== 'BracketRight') return;
      const step = (e.code === 'BracketRight' ? STEP_MINUTES : -STEP_MINUTES) / 60;
      this.set({ ...this.time, hours: (this.time.hours + step + 24) % 24 }, true);
    });

    this.set(this.time, false);
  }

  get value(): LocalTime {
    return { ...this.time };
  }

  /** Shows a time; with notify, also tells the scene. */
  set(t: LocalTime, notify: boolean): void {
    this.time = { ...t, hours: Math.min(Math.max(t.hours, 0), 24 - 1 / 60) };
    this.slider.value = String(Math.round(this.time.hours * 60));
    this.date.value = `${this.time.year}-${pad(this.time.month)}-${pad(this.time.day)}`;
    this.clock.textContent = formatClock(this.time.hours);
    this.clock.title = `${this.time.day} ${MONTHS[this.time.month - 1]} ${this.time.year}, Baku time`;
    if (notify) this.onChange(this.value);
  }
}
