// "Copy a week's plan": one week of a person's own events as words for a message to someone who does not have this schedule: what is
// on each day, and when. No notes, no links and nobody's name but what a title holds. Pure: WeekTextDialog.tsx ticks and copies.
import { addDays, rangeLabel, type Occurrence } from "./model";
import { weekWords } from "./repeatWeek";
import { isWholeDays, lastDayOf } from "./wholeDays";

/** One thing to tick: an event, or a repeating one with every time it is on that week. */
export interface WeekLine { key: string; title: string; onlyMe: boolean; /** A whole day that comes back every year: a birthday keeps nobody busy. */ birthday: boolean; times: Occurrence[] }

const byStart = (a: Occurrence, b: Occurrence): number => a.value.start - b.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1);

export function linesOf(mine: readonly Occurrence[]): WeekLine[] {
  const lines = new Map<string, WeekLine>();
  for (const o of [...mine].sort(byStart)) {
    const key = `${o.private ? "me" : "all"}/${o.eventId}`, line = lines.get(key);
    if (line) line.times.push(o); else lines.set(key, { key, title: o.value.title, onlyMe: o.private, birthday: o.value.repeat === "yearly" && isWholeDays(o.value), times: [o] });
  }
  return [...lines.values()];
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });

/** "Tue, 10 AM – 12 PM", "Mon, Tue, Wed, 9:30 – 9:45 AM", "Tue – Fri, all day". */
export function lineWhen({ times }: WeekLine, hour12: boolean): string {
  const [first] = times;
  if (!first) return "";
  const v = first.value;
  if (isWholeDays(v)) {
    const last = lastDayOf(v);
    return `${last > v.start ? `${weekday.format(v.start)} – ${weekday.format(last)}` : weekday.format(v.start)}, all day`;
  }
  const days = times.length === 7 ? "Every day" : times.map((o) => weekday.format(o.value.start)).join(", ");
  return `${days}, ${rangeLabel(v.start, v.end, hour12)}`;
}

/** The text. `busyOnly`: when, and not what. Overlapping times are then one, so that nothing is told by how many there are. */
export function weekText(o: { lines: readonly WeekLine[]; first: number; now: number; hour12: boolean; busyOnly: boolean }): string {
  const all = o.lines.flatMap((l) => l.times).sort(byStart);
  if (all.length === 0) return "";
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    const day = addDays(o.first, i), next = addDays(day, 1);
    const on = all.filter((x) => x.value.start < next && x.value.end > day);
    if (on.length === 0) continue;
    const rows: string[] = [], whole = on.filter((x) => isWholeDays(x.value)), timed = on.filter((x) => !isWholeDays(x.value));
    if (o.busyOnly) {
      if (whole.length > 0) rows.push("- Busy all day");
      else {
        const spans: { start: number; end: number }[] = [];
        for (const { value } of timed) {
          const at = { start: Math.max(value.start, day), end: Math.min(value.end, next) }, last = spans.at(-1);
          if (last && at.start <= last.end) last.end = Math.max(last.end, at.end); else spans.push(at);
        }
        rows.push(...spans.map((s) => `- Busy ${said(s.start, s.end, day, next, o.hour12)}`));
      }
    } else rows.push(...whole.map((x) => `- All day: ${x.value.title}`), ...timed.map((x) => `- ${said(x.value.start, x.value.end, day, next, o.hour12)}: ${x.value.title}`));
    out.push(`${dayFmt.format(day)}\n${rows.join("\n")}`);
  }
  // The browser puts thin spaces round the dash of a range; in a message they are ordinary ones.
  return `${o.busyOnly ? "When I am busy" : "My week"}, ${weekWords(o.first, o.now).replace(/[\u2009\u202f]/g, " ")}\n\n${out.join("\n\n")}`;
}

/** A time that runs over midnight is said on both days, up to where each of them ends. */
function said(start: number, end: number, day: number, next: number, hour12: boolean): string {
  if (start <= day && end >= next) return "all day";
  return rangeLabel(Math.max(start, day), Math.min(end, next), hour12);
}
