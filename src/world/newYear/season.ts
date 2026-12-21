import type { LocalTime } from '../../render/solar';

/**
 * Baku's New Year season: the trees go up round the middle of December (the
 * main one at Azneft was finished on 15 December 2025 and 20 December 2024)
 * and come down after the Old New Year, 13 to 14 January. Here: from
 * 10 December to 14 January inclusive, by the date on the app's clock.
 */
export const SEASON = { from: { month: 12, day: 10 }, to: { month: 1, day: 14 } } as const;

/** `?ny=0` leaves the New Year out altogether (to compare what it costs). */
export const NEW_YEAR_ON = new URLSearchParams(location.search).get('ny') !== '0';

/** Whether the date is in the New Year season. */
export function inNewYearSeason(t: Pick<LocalTime, 'month' | 'day'>): boolean {
  const { from, to } = SEASON;
  if (!NEW_YEAR_ON) return false;
  return (t.month === from.month && t.day >= from.day) || (t.month === to.month && t.day <= to.day);
}

type Listener = (on: boolean) => void;
let current: boolean | null = null;
const listeners: Listener[] = [];

/** Calls `fn` now (if the season is known yet) and whenever the season starts or ends on the app's clock. */
export function onSeason(fn: Listener): void {
  listeners.push(fn);
  if (current !== null) fn(current);
}

/** Feeds the app's clock in; cheap enough to call on every change of the time. */
export function setSeasonDate(t: Pick<LocalTime, 'month' | 'day'>): void {
  const on = inNewYearSeason(t);
  if (on === current) return;
  current = on;
  for (const fn of listeners) fn(on);
}

/** Whether it's the season now (false before the clock is first set). */
export const seasonOn = (): boolean => current === true;
