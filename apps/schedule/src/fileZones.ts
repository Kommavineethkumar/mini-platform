// The time zones a calendar file describes itself (VTIMEZONE) under a name nobody else knows: "Customized Time Zone" and
// "(UTC-05:00) Eastern Time (US & Canada)" come out of Outlook. Each becomes a zone this device knows, whose clocks read the same
// all through the year the event is in. One that is like no zone stays unknown, and its events are left out with that said. Pure.
import { ianaZone, zonesPeopleUse } from "./zoneNames";
import { knowsZone, wallIn } from "./zoneTime";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
interface Change { /** Its first time, on the clock before it, as if that were UTC. */ start: number; from: number; to: number; rule: Record<string, string> | null }

/** "+0530" in milliseconds. */
function offsetOf(text: string | undefined): number | null {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(text?.trim() ?? "");
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * HOUR + Number(m[3]) * 60_000 + Number(m[4] ?? 0) * 1000) : null;
}
/** The instants a change happens at in a year: once at its start, or every year by its rule ("the second Sunday of March"). */
function happens(c: Change, year: number): number[] {
  if (!c.rule) return [c.start - c.from];
  const first = new Date(c.start), month = Number(c.rule.BYMONTH ?? first.getUTCMonth() + 1) - 1, by = /^([+-]?\d)?([A-Z]{2})$/.exec(c.rule.BYDAY ?? "");
  const until = c.rule.UNTIL ? Number(c.rule.UNTIL.slice(0, 4)) : 9999;
  if (c.rule.FREQ !== "YEARLY" || year < first.getUTCFullYear() || year > until) return [];
  let day = Date.UTC(year, month, first.getUTCDate());
  if (by) {
    const n = Number(by[1] ?? 1), weekday = WEEKDAYS.indexOf(by[2] ?? "");
    const edge = new Date(n < 0 ? Date.UTC(year, month + 1, 0) : Date.UTC(year, month, 1)), on = edge.getUTCDay();
    day = n < 0 ? edge.getTime() - ((on - weekday + 7) % 7) * DAY + (n + 1) * 7 * DAY : edge.getTime() + ((weekday - on + 7) % 7) * DAY + (n - 1) * 7 * DAY;
  }
  // The start is often in 1601, before the count of milliseconds begins.
  return [day + (((c.start % DAY) + DAY) % DAY) - c.from];
}
/** How far its clocks are from UTC at an instant. */
function offsetAt(changes: readonly Change[], ts: number): number {
  const year = new Date(ts).getUTCFullYear();
  const past = changes.flatMap((c) => [year - 1, year].flatMap((y) => happens(c, y)).map((at) => ({ at, to: c.to }))).filter((x) => x.at <= ts).sort((a, b) => a.at - b.at);
  return past.at(-1)?.to ?? changes[0]?.from ?? 0;
}

/** The zones of a file that need the file to be known: each name with the zone it is. `lines` are unfolded; `year` is the one compared. */
export function zonesOf(lines: readonly string[], year: number): Map<string, string> {
  const out = new Map<string, string>();
  let at: { name: string; place: string; changes: Change[] } | null = null, part: Record<string, string> | null = null;
  for (const raw of lines) {
    const line = raw.trim(), cut = line.indexOf(":"), name = line.slice(0, cut).split(";")[0]?.toUpperCase() ?? "", value = line.slice(cut + 1);
    if (/^BEGIN:VTIMEZONE$/i.test(line)) at = { name: "", place: "", changes: [] };
    else if (!at) continue;
    else if (/^BEGIN:(?:STANDARD|DAYLIGHT)$/i.test(line)) part = {};
    else if (/^END:(?:STANDARD|DAYLIGHT)$/i.test(line) && part) {
      const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(part.DTSTART ?? ""), [from, to] = [offsetOf(part.TZOFFSETFROM), offsetOf(part.TZOFFSETTO)];
      if (m && from !== null && to !== null) {
        const [y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0] = m.slice(1).map(Number);
        at.changes.push({ start: Date.UTC(y, mo - 1, d, h, mi, s), from, to, rule: part.RRULE ? Object.fromEntries(part.RRULE.toUpperCase().split(";").map((x) => x.split("="))) : null });
      }
      part = null;
    } else if (/^END:VTIMEZONE$/i.test(line)) {
      const { name: called, place, changes } = at;
      at = null;
      if (!called || knowsZone(ianaZone(called))) continue;
      if (knowsZone(place)) { out.set(called, place); continue; }
      if (changes.length === 0) continue;
      const days = Array.from({ length: 365 }, (_, i) => Date.UTC(year, 0, 1 + i, 12)), wants = days.map((ts) => offsetAt(changes, ts));
      const like = zonesPeopleUse().find((zone) => knowsZone(zone) && days.every((ts, i) => wallIn(zone, ts) - ts === wants[i]));
      if (like) out.set(called, like);
    } else if (part) part[name] = value;
    else if (name === "TZID") at.name = value.replace(/\\([\\;,])/g, "$1");
    else if (name === "X-LIC-LOCATION") at.place = value;
  }
  return out;
}

// ------------------------------------------------------------------ writing one

const two = (n: number): string => String(n).padStart(2, "0");
const offsetText = (ms: number): string => { const m = Math.round(Math.abs(ms) / 60_000); return `${ms < 0 ? "-" : "+"}${two(Math.floor(m / 60))}${two(m % 60)}`; };
/** The moments a zone's clocks change in a year, each with how far they were from UTC before. */
function changesIn(zone: string, year: number): { at: number; from: number; to: number }[] {
  const off = (ts: number) => wallIn(zone, ts) - ts, out: { at: number; from: number; to: number }[] = [];
  for (let day = Date.UTC(year, 0, 1); day < Date.UTC(year + 1, 0, 1); day += DAY) {
    const from = off(day), to = off(day + DAY);
    if (from === to) continue;
    let lo = day, hi = day + DAY;
    while (hi - lo > 60_000) { const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000; if (off(mid) === from) lo = mid; else hi = mid; }
    out.push({ at: hi, from, to });
  }
  return out;
}
/** "The second Sunday of March" or "the last Sunday of October", as a rule says it. */
function ruleOf(at: number, from: number): string {
  const d = new Date(at + from), n = Math.ceil(d.getUTCDate() / 7), last = new Date(at + from + 7 * DAY).getUTCMonth() !== d.getUTCMonth();
  return `BYMONTH=${d.getUTCMonth() + 1};BYDAY=${last ? -1 : n}${WEEKDAYS[d.getUTCDay()]}`;
}
/**
 * How the clocks of a zone go, from the year before `year` on, for the calendars that go by the file and not by the zone's name. A
 * yearly rule where one holds for the years to come, else each change by itself.
 */
export function zoneLines(zone: string, year: number): string[] {
  const years = Array.from({ length: 8 }, (_, i) => changesIn(zone, year - 1 + i)), first = years[0] ?? [];
  const yearly = first.length > 0 && years.every((y) => y.length === first.length && y.every((c, i) => { const f = first[i]; return !!f && ruleOf(c.at, c.from) === ruleOf(f.at, f.from) && c.from === f.from && (c.at + c.from) % DAY === (f.at + f.from) % DAY; }));
  const start = Date.UTC(year - 1, 0, 1), still = wallIn(zone, start) - start;
  const all = [...(yearly ? [] : [{ at: start - still, from: still, to: still }]), ...(yearly ? first : years.flat())];
  return ["BEGIN:VTIMEZONE", `TZID:${zone}`, ...all.flatMap((c) => {
    const kind = c.to > c.from ? "DAYLIGHT" : "STANDARD", on = new Date(c.at + c.from).toISOString().replace(/[-:]|\.\d+Z/g, "");
    return [`BEGIN:${kind}`, `DTSTART:${on}`, ...(yearly ? [`RRULE:FREQ=YEARLY;${ruleOf(c.at, c.from)}`] : []), `TZOFFSETFROM:${offsetText(c.from)}`, `TZOFFSETTO:${offsetText(c.to)}`, `END:${kind}`];
  }), "END:VTIMEZONE"];
}
