// Short, plain words for how long an event lasts and how long until it starts, for the Agenda's quiet lines and chips.
const MINUTE = 60_000;

/** "15 min", "1 hr", "1 hr 30 min". Rounds to the nearest minute, never below one. */
export function shortLength(ms: number): string {
  const total = Math.max(1, Math.round(ms / MINUTE));
  const h = Math.floor(total / 60), m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

/** "In 25 min", "In 2 hr 5 min": rounds up, so an event a few seconds away still reads "In 1 min". */
export function startsIn(ms: number): string {
  return `In ${shortLength(Math.max(MINUTE, Math.ceil(ms / MINUTE) * MINUTE))}`;
}

/** How far ahead the Agenda counts down to the next event: further away, the time on the row says enough. */
export const COUNTDOWN_AHEAD = 12 * 60 * MINUTE;

/** "20 min left", "1 hr 5 min left": rounds up, so the last seconds still read "1 min left". */
export function timeLeft(ms: number): string {
  return `${shortLength(Math.max(MINUTE, Math.ceil(ms / MINUTE) * MINUTE))} left`;
}
