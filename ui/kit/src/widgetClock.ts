// A row that is a clock (`WidgetItem.clock`, CONTRACT § 3.7 "World clock"). The app says which time zone; the time there, how far it is
// from the reader's own and whether it is day are kept right here, from the reader's clock, so no app runs for a minute that passed.
export interface ClockItem { title: string; clock?: string; badge?: string; subtitle?: string; icon?: string }
export interface Clocks { value?: string | number; unit?: string; items?: ClockItem[]; glance?: { text?: string } }

/** A whole minute far ahead: counting down to it draws again at the start of every minute. */
export const EACH_MINUTE = 4_102_444_800_000;
const MIN = 60_000, DAY_MIN = 1440;

/** The wall clock in `zone` as minutes since 1970 there, or null for a zone this runtime does not know. No zone: the reader's own. */
export function wallMinutes(now: number, zone?: string): number | null {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(now);
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Math.round(Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute")) / MIN);
  } catch { return null; }
}

/** "4:12 PM" in `zone`, as the reader writes a time. */
export const clockIn = (zone: string, now: number): string => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(now);

/** "Same time", "3 h 30 min behind", "9 h ahead, tomorrow": the day last, where a narrow card may cut it. */
export function apartWords(there: number, here: number): string {
  const by = there - here, n = Math.abs(by), h = Math.floor(n / 60), m = n % 60;
  const day = Math.floor(there / DAY_MIN) - Math.floor(here / DAY_MIN);
  const far = by === 0 ? "Same time" : `${[h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ")} ${by > 0 ? "ahead" : "behind"}`;
  return day ? `${far}, ${day > 0 ? "tomorrow" : "yesterday"}` : far;
}

/** Whether `d` has a row that is a clock. */
export const hasClocks = (d: unknown): boolean => Array.isArray((d as Clocks | null | undefined)?.items) && (d as Clocks).items!.some((it) => typeof it?.clock === "string");

/** `d` with its clocks as they read at `now`: the time in each badge, and the first one's as the figure and the glance. */
export function clocked<T>(d: T, now: number): T {
  if (!hasClocks(d)) return d;
  const c = d as Clocks, here = wallMinutes(now);
  const items = c.items!.map((it) => {
    const there = it.clock ? wallMinutes(now, it.clock) : null;
    if (there === null || here === null) return it;
    const hour = Math.floor((there % DAY_MIN) / 60);
    return { ...it, badge: clockIn(it.clock!, now), subtitle: apartWords(there, here), icon: it.icon ?? (hour >= 6 && hour < 18 ? "sun" : "moon") };
  });
  const first = items[0]!;
  if (!first.clock || !first.badge) return { ...c, items } as T;
  return {
    ...c, items,
    ...(typeof c.value === "string" ? { value: first.badge, unit: first.title } : {}),
    ...(c.glance ? { glance: { ...c.glance, text: `${[...first.title].slice(0, 14).join("")} ${first.badge}` } } : {}),
  } as T;
}
