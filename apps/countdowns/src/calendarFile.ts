// The days that are to come as a calendar file (iCalendar, RFC 5545), which any calendar takes in: each with how it comes round, and the
// steps on the way as days of their own. Pure, but for the handing over.
import type { Row } from "./core";
import { addDays, parts } from "./days";

const text = (s: string): string => s.replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r\n?|\n/g, "\\n");
const flat = (day: string): string => day.replace(/-/g, "");
/** A line holds at most 75 bytes; what is longer goes on in the next one, after a space. No letter is cut in two. */
function folded(line: string): string {
  const bytes = new TextEncoder(), out: string[] = [];
  let now = "", size = 0;
  for (const c of line) { const n = bytes.encode(c).length; if (size + n > 74) { out.push(now); now = " "; size = 1; } now += c; size += n; }
  return [...out, now].join("\r\n");
}
/** How it comes round. The 31st is the last day of a shorter month here, which a plain rule would leave out. */
function ruleOf(r: Row): string[] {
  const [, month, day] = parts(r.date);
  // The day it was counted from, for this app: the file itself begins with the next one, so a birthday would lose its year.
  const said = (r.yearly || r.every === "month") && r.date !== r.day ? [`X-MINI-DATE:${flat(r.date)}`] : [];
  if (r.yearly) return [...said, month === 2 && day === 29 ? "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" : "RRULE:FREQ=YEARLY"];
  if (r.every === "week") return ["RRULE:FREQ=WEEKLY"];
  if (r.every !== "month") return [];
  return [...said, day > 28 ? `RRULE:FREQ=MONTHLY;BYMONTHDAY=${Array.from({ length: day - 27 }, (_, i) => 28 + i).join(",")};BYSETPOS=-1` : "RRULE:FREQ=MONTHLY"];
}

/** How many days would be in it: the countdowns to come and their open steps with a day. */
export const daysIn = (rows: readonly Row[]): number => rows.filter((r) => r.group === "coming").reduce((n, r) => n + 1 + (r.steps ?? []).filter((s) => s.date && !s.done).length, 0);

export function calendarFile(rows: readonly Row[], now: number): string {
  const stamp = `${new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  // A day without a time lasts the whole day. One with a time is at that hour wherever the calendar is.
  const event = (id: string, name: string, day: string, time: string | undefined, more: string[]) => ["BEGIN:VEVENT", `UID:${id}@countdowns.mini`, `DTSTAMP:${stamp}`,
    ...(time ? [`DTSTART:${flat(day)}T${time.replace(":", "")}00`, "DURATION:PT1H"] : [`DTSTART;VALUE=DATE:${flat(day)}`, `DTEND;VALUE=DATE:${flat(addDays(day, 1))}`, "TRANSP:TRANSPARENT"]), `SUMMARY:${text(name)}`, ...more, "END:VEVENT"];
  const lines = rows.filter((r) => r.group === "coming").flatMap((r) => [
    ...event(r.id, r.name, r.day, r.time, [...ruleOf(r), ...(r.note ? [`DESCRIPTION:${text(r.note)}`] : [])]),
    ...(r.steps ?? []).filter((s) => s.date && !s.done).flatMap((s) => event(`${r.id}.${s.id}`, `${s.text} (${r.name})`, s.date as string, undefined, [])),
  ]);
  return `${["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mini//Countdowns//EN", "CALSCALE:GREGORIAN", ...lines, "END:VCALENDAR"].map(folded).join("\r\n")}\r\n`;
}

/** Hands the person the file to save. */
export function saveCalendar(rows: readonly Row[], name: string): void {
  const url = URL.createObjectURL(new Blob([calendarFile(rows, Date.now())], { type: "text/calendar;charset=utf-8" })), a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
