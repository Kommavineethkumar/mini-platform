// When you focus best (Labs, Focus's own `labsBestHours` setting, off by default). The person's own finished blocks, added up
// by the hour of the day and the day of the week. Pure: BestHoursView.tsx asks Focus's own digest and draws. It says when blocks
// ran, never how well they went, and nothing here is a score.

const MIN = 60_000;
export const DAYS_BACK = 60;
/** The most blocks one read answers (`focus.digest.list.v1`), so a busy person sees fewer days than `DAYS_BACK`. */
export const MOST_BLOCKS = 100;
/** Below this there is too little to say anything about. */
export const ENOUGH_BLOCKS = 8, ENOUGH_DAYS = 4;
/** "Most of it was between" is only said of a stretch this short. */
const LONGEST_STRETCH = 4;

/** A finished block: when it began, and for how many minutes it was focused. */
export interface Block { start: number; minutes: number }

/**
 * The blocks in what `focus.digest.list.v1` answers, or null when it is not a list. A digest knows when the block began, when
 * it was settled and how long was focused, but not when it was paused. So its minutes are laid from the start: that is exact
 * without a pause, and unlike the end it is right even when Focus was closed and settled the block hours later. A record with
 * no usable start is laid back from its end.
 */
export function blocksOf(answer: unknown): Block[] | null {
  const list = typeof answer === "object" && answer !== null ? (answer as { digests?: unknown }).digests : undefined;
  if (!Array.isArray(list)) return null;
  return list.flatMap((x): Block[] => {
    const d = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
    const minutes = typeof d.focusedMin === "number" && Number.isFinite(d.focusedMin) ? Math.min(180, d.focusedMin) : 0;
    const began = Date.parse(String(d.startedAt)), ended = Date.parse(String(d.completedAt));
    if (minutes <= 0 || !Number.isFinite(ended)) return [];
    // Focused minutes are rounded, so they may reach a little past the end.
    return [{ start: began + minutes * MIN <= ended + MIN ? began : ended - minutes * MIN, minutes }];
  });
}

export interface Pattern {
  /** Focused minutes in each hour of the day, 0 to 23, local time. */
  hours: number[];
  /** Focused minutes on each day of the week, Monday first. */
  days: number[];
}

/** Each block's minutes shared over the hours it ran in, by the clock on the wall, so a clock change or midnight falls where it did. */
export function patternOf(blocks: readonly Block[]): Pattern {
  const hours = new Array<number>(24).fill(0), days = new Array<number>(7).fill(0);
  for (const b of blocks) {
    const end = b.start + b.minutes * MIN;
    for (let at = b.start; at < end; ) {
      const d = new Date(at);
      const next = Math.min(end, at + (60 - d.getMinutes()) * MIN - d.getSeconds() * 1000 - d.getMilliseconds());
      const hour = d.getHours(), day = (d.getDay() + 6) % 7, minutes = (next - at) / MIN;
      hours[hour] = (hours[hour] ?? 0) + minutes;
      days[day] = (days[day] ?? 0) + minutes;
      at = next;
    }
  }
  return { hours, days };
}

/** How many more blocks, and on how many more days, before there is enough to show; null when there is. */
export function stillNeeded(blocks: readonly Block[]): { blocks: number; days: number } | null {
  const seen = new Set(blocks.map((b) => { const d = new Date(b.start); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }));
  const days = Math.max(0, ENOUGH_DAYS - seen.size);
  const more = Math.max(0, ENOUGH_BLOCKS - blocks.length, days);
  return more ? { blocks: more, days } : null;
}

/** The value that clearly leads: at least a tenth above every other. */
export function leader(values: readonly number[]): number | undefined {
  const top = Math.max(...values), at = values.indexOf(top);
  return top > 0 && values.every((v, i) => i === at || top >= v * 1.1) ? at : undefined;
}

/**
 * The shortest stretch of the day, at most four hours and round midnight if need be, that holds more than half of the focus;
 * of several, the one that holds the most. `to` is the hour it ends at (24 for midnight). Undefined when focus is spread wider.
 */
export function mostlyBetween(hours: readonly number[]): { from: number; to: number } | undefined {
  const total = hours.reduce((n, h) => n + h, 0);
  for (let length = 1; length <= LONGEST_STRETCH; length++) {
    let best = { from: 0, held: 0 };
    for (let from = 0; from < 24; from++) {
      let held = 0;
      for (let i = 0; i < length; i++) held += hours[(from + i) % 24] ?? 0;
      if (held > best.held + 1e-6) best = { from, held };
    }
    if (best.held > total / 2 + 1e-6) return { from: best.from, to: (best.from + length - 1) % 24 + 1 };
  }
  return undefined;
}

/** The hours of the stretch, to mark them. */
export function inStretch(hour: number, s: { from: number; to: number } | undefined): boolean {
  if (!s) return false;
  return s.from < s.to ? hour >= s.from && hour < s.to : hour >= s.from || hour < s.to;
}

/** The pattern in plain words. `hourOf` and `dayOf` say an hour and a day as the person reads them. */
export function patternWords(p: Pattern, hourOf: (hour: number) => string, dayOf: (day: number) => string): string {
  const stretch = mostlyBetween(p.hours), hour = leader(p.hours), day = leader(p.days);
  const when = stretch ? `Most of your focus was between ${hourOf(stretch.from)} and ${hourOf(stretch.to % 24)}.`
    : hour === undefined ? "Your focus was spread over the day, and no one hour stands out."
    : `Your focus was spread over the day, with the most in the hour from ${hourOf(hour)}.`;
  return `${when} ${day === undefined ? "No one day of the week stands out." : `The day with the most was ${dayOf(day)}.`}`;
}
