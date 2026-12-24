// A calendar file (.ics) to save, that Schedule and other calendars read. Whole days and timed events, repeats by a plain rule.
// Reading one is Schedule's work (apps/schedule/src/ics.ts). Pure.

export interface IcsEvent {
  /** Stays the same each time the thing is exported, so a calendar updates it and does not add it twice. */
  uid: string;
  title: string;
  /** "2026-12-24" for a whole day, or "2026-12-24T18:30" in the person's own time. */
  start: string;
  /** Same form as `start`. For whole days it is the last day, included. Without it: that one day, or one hour. */
  end?: string;
  place?: string;
  note?: string;
  url?: string;
  /** What comes after "RRULE:", such as "FREQ=MONTHLY". */
  repeat?: string;
}

const text = (s: string): string => s.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/([;,])/g, "\\$1");

/** Lines are at most 75 bytes; a longer one goes on after a line break and a space. */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let now = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) {
      out.push(now);
      now = "";
      size = 0;
    }
    now += ch;
    size += n;
  }
  out.push(now);
  return out.join("\r\n ");
}

const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const bare = (s: string): string => s.replace(/[-:]/g, "");

const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const nextHour = (time: string): string => new Date(Date.parse(`${time}:00Z`) + 3_600_000).toISOString().slice(0, 16);

/** The file. Times are written without a zone, so they show at the same clock time wherever the file is opened. */
export function icsFile(events: readonly IcsEvent[], made: Date = new Date()): string {
  const stamp = `${made.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mini//Mini//EN", "CALSCALE:GREGORIAN"];
  for (const e of events) {
    const whole = DAY.test(e.start);
    if (!whole && !TIME.test(e.start)) continue;
    const end = e.end && (whole ? DAY : TIME).test(e.end) && e.end >= e.start ? e.end : undefined;
    lines.push("BEGIN:VEVENT", `UID:${text(e.uid)}`, `DTSTAMP:${stamp}`);
    if (whole) lines.push(`DTSTART;VALUE=DATE:${bare(e.start)}`, `DTEND;VALUE=DATE:${bare(nextDay(end ?? e.start))}`);
    else lines.push(`DTSTART:${bare(e.start)}00`, `DTEND:${bare(end ?? nextHour(e.start))}00`);
    if (e.repeat && /^[A-Z0-9=;,:+-]+$/.test(e.repeat)) lines.push(`RRULE:${e.repeat}`);
    lines.push(`SUMMARY:${text(e.title)}`);
    if (e.place) lines.push(`LOCATION:${text(e.place)}`);
    if (e.note) lines.push(`DESCRIPTION:${text(e.note)}`);
    if (e.url && /^https?:\/\//i.test(e.url)) lines.push(`URL:${e.url.replace(/\s/g, "")}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
