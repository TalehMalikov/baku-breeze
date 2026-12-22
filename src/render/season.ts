/**
 * The season on show: summer (the city as it always was) or winter (a snowfall, after photos of
 * Baku's snowy days in February 2012, January 2014, February 2017, January 2023 and 2024).
 *
 * It isn't tied to the date on the clock: every visit opens in summer unless a view link says
 * otherwise (`#mode/x/y/z/yaw/pitch/time/winter`, or `?season=winter`). Everything winter changes
 * is a blend driven by one number, 0 in summer and 1 in winter, which eases across in about a
 * second when the season is switched: the snow lying on every upward face (snowCover.ts), the
 * falling snow (world/snowfall.ts), the overcast sky and its soft light (lighting.ts, sky.ts), the
 * colder sea and the bare trees. Nothing is built or compiled at the switch: winter's shaders are
 * the same programs as summer's, prepared at startup.
 *
 * Spring and autumn can join as more entries in SEASONS, each with its own blend.
 */

export const SEASONS = [
  { id: 'summer', label: 'Summer', title: 'Summer: the city as it is' },
  { id: 'winter', label: 'Winter', title: 'Winter: a snowy day in Baku' },
] as const;

export type Season = (typeof SEASONS)[number]['id'];

export const DEFAULT_SEASON: Season = 'summer';

const isSeason = (s: string | null | undefined): s is Season => SEASONS.some((e) => e.id === s);

/**
 * Shared by every shader that changes with the season. `winter` is the eased blend toward winter
 * (0 to 1); shaders read it as is, so switching costs no compile.
 */
export const seasonUniforms = {
  winter: { value: 0 },
};

/** Seconds the blend takes to swing from one season to the other. */
const EASE_SECONDS = 1.2;

type Listener = (season: Season, blend: number) => void;

/** The season and its blend, eased toward the chosen season every frame. */
class SeasonState {
  private chosen: Season = DEFAULT_SEASON;
  private blend = 0;
  private readonly listeners: Listener[] = [];

  get season(): Season {
    return this.chosen;
  }

  /** 0 in summer, 1 in winter, in between while switching. */
  get winter(): number {
    return this.blend;
  }

  /** Picks the season; with `instant`, skips the easing (at startup). */
  set(season: Season, instant = false): void {
    this.chosen = season;
    if (instant) this.apply(season === 'winter' ? 1 : 0);
    else this.emit();
  }

  /** Calls `fn` whenever the season or its blend changes (and once now). */
  listen(fn: Listener): void {
    this.listeners.push(fn);
    fn(this.chosen, this.blend);
  }

  /** Eases the blend toward the chosen season. */
  update(dt: number): void {
    const target = this.chosen === 'winter' ? 1 : 0;
    if (this.blend === target) return;
    const step = dt / EASE_SECONDS;
    this.apply(target > this.blend ? Math.min(this.blend + step, target) : Math.max(this.blend - step, target));
  }

  private apply(blend: number): void {
    this.blend = blend;
    // Smoothed, so the snow settles in and melts away gently at both ends.
    seasonUniforms.winter.value = blend * blend * (3 - 2 * blend);
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.chosen, seasonUniforms.winter.value);
  }
}

export const season = new SeasonState();

/** The season a link asks for: the view link's eighth part, or `?season=`. */
export function readSeasonFromLocation(): Season | null {
  // After the time, or in its place in a link without one.
  const parts = location.hash.replace(/^#/, '').split('/');
  const fromHash = [parts[7], parts[6]].find(isSeason);
  if (fromHash) return fromHash;
  const fromQuery = new URLSearchParams(location.search).get('season');
  return isSeason(fromQuery) ? fromQuery : null;
}
