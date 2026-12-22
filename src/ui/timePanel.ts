import { season, SEASONS } from '../render/season';
import { bakuNow, eveningTime, sunPosition, toDate, type LocalTime } from '../render/solar';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const STEP_MINUTES = 10; // [ and ] nudge the time by this much

/** Sun elevations that define each preset, on the evening of the chosen day. */
const PRESETS: [label: string, title: string, elevation: number][] = [
  ['Golden', 'Golden hour', 4],
  ['Blue', 'Blue hour', -5],
  ['Night', 'Night', -20],
];

/** Sky colors by sun elevation (degrees), for the slider's track. */
const SKY: [elevation: number, rgb: [number, number, number]][] = [
  [-18, [10, 16, 36]],
  [-8, [33, 48, 102]],
  [-3, [96, 82, 140]],
  [0, [228, 128, 84]],
  [6, [246, 190, 104]],
  [16, [150, 198, 236]],
  [40, [100, 168, 230]],
];

const pad = (n: number) => String(n).padStart(2, '0');

export function formatClock(hours: number): string {
  const minutes = Math.round(hours * 60) % (24 * 60);
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function skyColor(elevation: number): string {
  let i = 0;
  while (i < SKY.length - 1 && elevation > SKY[i + 1][0]) i++;
  const [e0, c0] = SKY[i];
  const [e1, c1] = SKY[Math.min(i + 1, SKY.length - 1)];
  const t = e1 === e0 ? 0 : Math.min(Math.max((elevation - e0) / (e1 - e0), 0), 1);
  return `rgb(${c0.map((c, k) => Math.round(c + (c1[k] - c) * t)).join(',')})`;
}

/**
 * Time-of-day control (top right): Baku local time with a sun or moon, the date, a slider whose
 * track shows that day's sky from midnight to midnight, presets, and the season (summer or
 * winter, render/season.ts). [ and ] step the clock.
 */
export class TimePanel {
  private readonly slider: HTMLInputElement;
  private readonly date: HTMLInputElement;
  private readonly dateLabel: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly icon: HTMLElement;
  private time: LocalTime;
  private skyFor = '';

  constructor(initial: LocalTime, private readonly onChange: (t: LocalTime) => void) {
    this.time = { ...initial };
    const root = document.createElement('div');
    root.className = 'time-panel';
    root.title = 'Baku local time (UTC+4). [ and ] step the clock.';

    const head = document.createElement('div');
    head.className = 'time-head';
    this.icon = document.createElement('span');
    this.icon.className = 'time-icon';
    this.clock = document.createElement('span');
    this.clock.className = 'time-clock';
    // On a phone the panel folds down to the clock; tapping it opens the rest.
    for (const e of [this.icon, this.clock]) e.addEventListener('click', () => root.classList.toggle('open'));

    const dateWrap = document.createElement('label');
    dateWrap.className = 'time-date-wrap';
    this.dateLabel = document.createElement('span');
    this.date = document.createElement('input');
    this.date.type = 'date';
    this.date.className = 'time-date';
    this.date.setAttribute('aria-label', 'Date');
    this.date.addEventListener('click', () => {
      try {
        this.date.showPicker?.();
      } catch {
        /* older browsers open their own picker */
      }
    });
    this.date.addEventListener('change', () => {
      const [y, m, d] = this.date.value.split('-').map(Number);
      if (y && m && d) this.set({ ...this.time, year: y, month: m, day: d }, true);
      this.date.blur();
    });
    dateWrap.append(this.dateLabel, this.date);
    head.append(this.icon, this.clock, dateWrap);

    this.slider = document.createElement('input');
    this.slider.type = 'range';
    this.slider.min = '0';
    this.slider.max = String(24 * 60 - 1);
    this.slider.step = '1';
    this.slider.className = 'time-slider';
    this.slider.setAttribute('aria-label', 'Time of day');
    this.slider.addEventListener('input', () => this.set({ ...this.time, hours: Number(this.slider.value) / 60 }, true));

    const ticks = document.createElement('div');
    ticks.className = 'time-ticks';
    for (const h of ['00', '06', '12', '18', '24']) ticks.append(Object.assign(document.createElement('span'), { textContent: h }));

    const presets = document.createElement('div');
    presets.className = 'time-presets';
    const button = (label: string, title: string, pick: () => LocalTime) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', () => {
        this.set(pick(), true);
        b.blur(); // keep keyboard focus for moving around
      });
      presets.append(b);
    };
    button('Now', 'The time in Baku right now', bakuNow);
    for (const [label, title, elevation] of PRESETS) button(label, title, () => ({ ...this.time, hours: eveningTime(this.time, elevation) }));

    // The season, in the presets' style: one button per season, the one on show lit.
    const seasons = document.createElement('div');
    seasons.className = 'time-presets time-seasons';
    seasons.setAttribute('role', 'radiogroup');
    seasons.setAttribute('aria-label', 'Season');
    const seasonButtons = SEASONS.map(({ id, label, title }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        season.set(id);
        b.blur(); // keep keyboard focus for moving around
      });
      seasons.append(b);
      return { id, b };
    });
    season.listen((chosen) => {
      for (const { id, b } of seasonButtons) {
        b.classList.toggle('on', id === chosen);
        b.setAttribute('aria-checked', String(id === chosen));
      }
    });

    root.append(head, this.slider, ticks, presets, seasons);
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
    const { year, month, day, hours } = this.time;
    this.slider.value = String(Math.round(hours * 60));
    this.date.value = `${year}-${pad(month)}-${pad(day)}`;
    this.dateLabel.textContent = `${DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${day} ${MONTHS[month - 1]}`;
    this.clock.textContent = formatClock(hours);
    this.clock.title = `${day} ${MONTHS[month - 1]} ${year}, Baku time`;
    const up = sunPosition(toDate(this.time)).elevation > -0.83;
    this.icon.textContent = up ? '☀\uFE0E' : '☾\uFE0E';
    this.icon.className = `time-icon ${up ? 'sun' : 'moon'}`;
    this.paintSky();
    if (notify) this.onChange(this.value);
  }

  /** The slider's track: the sky's color through the chosen day, every half hour. */
  private paintSky(): void {
    const key = this.date.value;
    if (key === this.skyFor) return;
    this.skyFor = key;
    const stops: string[] = [];
    for (let m = 0; m <= 24 * 60; m += 30) {
      const elevation = sunPosition(toDate({ ...this.time, hours: Math.min(m, 24 * 60 - 1) / 60 })).elevation;
      stops.push(`${skyColor(elevation)} ${((m / (24 * 60)) * 100).toFixed(1)}%`);
    }
    this.slider.style.setProperty('--sky', `linear-gradient(90deg, ${stops.join(', ')})`);
  }
}
