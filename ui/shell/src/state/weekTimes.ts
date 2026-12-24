// Times of the week: a range of time on some weekdays, past midnight when it ends before it starts. Pure and on its own, so a
// schedule can be read without the rest of what it schedules. Used by Seasons (state/seasons.ts) and by sets of sidebar widgets
// (state/mySets.ts).

/** Minutes in a day: a slot's `to` of 1440 is midnight at the end of the day. */
export const DAY_MIN = 1440;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/**
 * One time on a season's schedule: on these weekdays (0 is Sunday), from `from` to `to` (minutes of the day). `to` at or
 * before `from` runs past midnight into the next day ("Fridays 22:00 to 2:00"). 0 to 1440 is the whole day.
 */
export interface SeasonSlot { days: number[]; from: number; to: number }

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/** A valid slot, or null. */
export function cleanSlot(raw: unknown): SeasonSlot | null {
  const o = raw as Partial<SeasonSlot> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.days)) return null;
  const days = [...new Set(o.days.filter((d): d is number => isInt(d, 0, 6)))].sort((a, b) => a - b);
  if (!days.length || !isInt(o.from, 0, DAY_MIN - 1) || !isInt(o.to, 1, DAY_MIN) || o.from === o.to) return null;
  return { days, from: o.from, to: o.to };
}

/** `min` minutes into the day that starts at `day` (local time). */
const atMin = (day: number, min: number) => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime(); };

/** A slot's stretch of time that begins on the day starting at `day`, or null when the slot is not on that weekday. */
export function slotSpan(slot: SeasonSlot, day: number): { from: number; until: number } | null {
  if (!slot.days.includes(new Date(day).getDay())) return null;
  return { from: atMin(day, slot.from), until: slot.to > slot.from ? atMin(day, slot.to) : atMin(day, DAY_MIN + slot.to) };
}

/** "weekdays", "weekends", "every day", "Fridays", "Mondays and Thursdays". */
export function daysText(days: readonly number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "every day";
  if (d.join() === "1,2,3,4,5") return "weekdays";
  if (d.join() === "0,6") return "weekends";
  const names = d.map((x) => `${WEEKDAYS[x]}s`);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** "HH:MM" to minutes of the day, or null. "24:00" is midnight at the end of the day. */
export function parseClock(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && n >= 0 && n <= DAY_MIN ? n : null;
}

/** Minutes of the day to "HH:MM" (for a time field). */
export const clockValue = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
