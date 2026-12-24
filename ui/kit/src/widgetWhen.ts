// A time in the words of a widget's one-line box (`WidgetAdd.when`, `WidgetAdd.minutes`): what a line like "Call mum at 6", "Water plants
// every Thursday" or "Pasta 9 min" means, and how the box says it before anything is sent. The reading is quickAdd.ts's, the one the
// command bar and the Reminders page use; here it only gets the shape an app's action takes (@mini/types/widgetWhen).
import { repeatSaid } from "@mini/types/reminderDays";
import type { WidgetWhen } from "@mini/types/widgetWhen";
import { clockSaid, dateOrder, lengthInLine, parseQuickAdd, startOfDay, type DateOrder, type QuickReminder } from "./quickAdd";
import { dayLabel, dayOfTime } from "./widgetTyped";

export interface TypedWhen { title: string; /** What will happen, in words: "Tomorrow, Fri 25 Dec, 6:00 PM". */ label: string; when: WidgetWhen; /** The words say no time: this is the box's own guess. */ guess: boolean }
export interface TypedLength { title: string; label: string; minutes: number }

let order: DateOrder | undefined;
const two = (n: number): string => String(Math.abs(n)).padStart(2, "0");
/** That moment with this device's own offset then, so that the clock time can be read back from it. */
export function withOffset(t: number): string {
  const off = -new Date(t).getTimezoneOffset();
  return `${new Date(t + off * 60_000).toISOString().slice(0, -1)}${off < 0 ? "-" : "+"}${two(Math.trunc(off / 60))}:${two(off % 60)}`;
}
const zoneHere = (): { timeZone?: string } => { try { return { timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone }; } catch { return {}; } };

const UNIT: Record<string, string> = { m: "minute", h: "hour", d: "day" };
const everySaid = (every: string): string => { const n = parseInt(every, 10), u = UNIT[every.slice(-1)] ?? "day"; return n === 1 ? `Every ${u}` : `Every ${n} ${u}s`; };
/** "Today, 6:00 PM", "Tomorrow, Fri 25 Dec, 9:00 AM", "Thu 31 Dec, 9:00 AM". */
const momentLabel = (at: number, now: number): string => `${startOfDay(at) === startOfDay(now) ? "Today" : dayLabel(dayOfTime(at), now)}, ${clockSaid(at)}`;

function labelOf(q: QuickReminder, now: number): string {
  const r = q.repeat;
  if (q.minutes) return `${lengthSaid(q.minutes)}, until ${clockSaid(q.at)}`;
  if (!r) return momentLabel(q.at, now);
  return "every" in r ? everySaid(r.every) : repeatSaid(r, q.at, clockSaid) ?? momentLabel(q.at, now);
}
const lengthSaid = (n: number): string => [n >= 60 ? `${Math.floor(n / 60)} h` : "", n % 60 ? `${n % 60} min` : ""].filter(Boolean).join(" ");

/** What the words are to remember and when, or null while they name nothing. Words with no time get the next full hour. */
export function typedWhen(words: string, now = Date.now()): TypedWhen | null {
  order ??= dateOrder();
  const line = words.trim();
  if (line.length < 2) return null;
  const said = parseQuickAdd(line, { now, order }), q = said?.kind === "reminder" ? said : parseQuickAdd(`remind me to ${line}`, { now, order });
  if (q?.kind !== "reminder") return null;
  const r = q.repeat;
  return {
    title: q.title, label: labelOf(q, now), guess: q.needsTime,
    when: { at: withOffset(q.at), ...zoneHere(), ...(q.minutes ? { minutes: q.minutes } : {}), ...(r ?? {}) },
  };
}
/** The words left as they are, for a time the person took off: the next full hour. */
export function plainWhen(words: string, now = Date.now()): TypedWhen {
  const at = Math.ceil((now + 60_000) / 3_600_000) * 3_600_000;
  return { title: words.trim(), label: momentLabel(at, now), guess: true, when: { at: withOffset(at), ...zoneHere() } };
}
/** "Pasta 9 min", "25 min", "1 h 30 min for the roast". Null when the words say no length. */
export function typedLength(words: string, now = Date.now()): TypedLength | null {
  const l = lengthInLine(words);
  return l && { ...l, label: `${lengthSaid(l.minutes)}, until ${clockSaid(now + l.minutes * 60_000)}` };
}
/** A label after another sentence: "Reminder set: tomorrow, Fri 25 Dec, 9:00 AM". */
export const afterColon = (label: string): string => (/^(?:Today|Tomorrow|Every)\b/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);
