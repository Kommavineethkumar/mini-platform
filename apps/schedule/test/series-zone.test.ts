// A series everyone sees keeps the clock of whoever made it: it is at the same instants for people in every time zone, and each of its
// times has one name everywhere, so answers, points and deleted dates are about the same one.
import { describe, expect, it } from "vitest";
import { parseIcs, toIcs } from "../src/ics";
import { endBefore, fromDate } from "../src/laterDates";
import { dayToOpen } from "../src/dayToOpen";
import { liveParams } from "../src/live";
import { oneOf } from "../src/oneDate";
import { nearestTime } from "../src/elsewhere";
import { dayFromKey, dayKey, dayKeyOn, eventProblem, expandEvents, occurrenceNamed, shiftSeries, skipDay, startOnDay, type Occurrence, type Repeat, type ScheduleEvent, type Span } from "../src/model";
import { asOne, changeDays, changeLater, laterAsOne } from "../src/weekdays";
import { draftOf, eventOf } from "../src/form";
import { eventWhen } from "../src/eventWhen";
import { findEvent } from "../src/oneEvent";
import { occurrenceAt } from "../src/openAt";
import { lookOf } from "../src/quickLookWords";
import { dayOfReply } from "../src/replies";

const PLACES = ["Asia/Kolkata", "Europe/London", "America/New_York", "Australia/Lord_Howe", "Pacific/Apia", "America/Sao_Paulo"];
function inZone<T>(zone: string, run: () => T): T {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
}
const HOUR = 3_600_000, DAY = 24 * HOUR;
const host = { id: "u1", name: "Asha" };
/** An event made at `zone`: the times are of its clock. */
const made = (zone: string, start: string, end: string, over: Partial<ScheduleEvent> = {}): ScheduleEvent =>
  inZone(zone, () => ({ title: "Stand-up", kind: "meeting", start: new Date(start).getTime(), end: new Date(end).getTime(), host, attendees: [], zone, ...over }));
const times = (e: ScheduleEvent, range: Span) => expandEvents([{ id: "e", value: e, private: false, readOnly: false }], range)
  .sort((a, b) => a.value.start - b.value.start).map((o) => ({ day: o.day, start: o.value.start, end: o.value.end }));
const year = (y: number): Span => ({ start: Date.UTC(y, 0, 1), end: Date.UTC(y + 1, 0, 1) });
const iso = (ts: number) => new Date(ts).toISOString().slice(0, 16);

// ------------------------------------------------------------------ worked out another way, day by day

const formats = new Map<string, Intl.DateTimeFormat>();
/** What the clocks in a zone read: "2027-03-28 10:00". */
function reads(zone: string, ts: number): string {
  let f = formats.get(zone);
  if (!f) { f = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); formats.set(zone, f); }
  return f.format(ts);
}
/** Every offset there is, tried one by one: the first instant that reads so, or the one as long after the jump when clocks skip it. */
function instant(zone: string, day: string, minute: number): number {
  const wall = Date.parse(`${day}T00:00Z`) + minute * 60_000, want = new Date(wall).toISOString().slice(0, 16).replace("T", " ");
  for (let off = 14 * HOUR; off >= -12 * HOUR; off -= HOUR / 4) if (reads(zone, wall - off) === want) return wall - off;
  const before = wall - DAY;
  for (let off = 14 * HOUR; off >= -12 * HOUR; off -= HOUR / 4) if (reads(zone, before - off) === new Date(before).toISOString().slice(0, 16).replace("T", " ")) return wall - off;
  throw new Error("no such time");
}
interface Rule { first: string; from: number; to: number; nights: number; repeat: Repeat; every: number; until?: string; count?: number; skipped: string[] }
/** The days of a rule, by looking at every day from its first on. */
function daysOf(r: Rule, last: string): string[] {
  const at = (key: string) => new Date(`${key}T12:00Z`), first = at(r.first), out: string[] = [];
  let n = 0;
  for (let d = first; d <= at(last); d = new Date(d.getTime() + DAY)) {
    const key = d.toISOString().slice(0, 10), i = Math.round((d.getTime() - first.getTime()) / DAY), months = (d.getUTCFullYear() - first.getUTCFullYear()) * 12 + d.getUTCMonth() - first.getUTCMonth();
    const endOfMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(), falls = d.getUTCDate() === Math.min(first.getUTCDate(), endOfMonth);
    const is = r.repeat === "daily" ? i % r.every === 0 : r.repeat === "weekly" ? i % (7 * r.every) === 0 : r.repeat === "weekdays" ? d.getUTCDay() % 6 !== 0
      : r.repeat === "monthly" ? falls && months % r.every === 0 : falls && d.getUTCMonth() === first.getUTCMonth() && months / 12 % r.every === 0;
    if (!is) continue;
    if (++n > (r.count ?? Infinity) || key > (r.until ?? "9999")) break;
    if (!r.skipped.includes(key)) out.push(key);
  }
  return out;
}
/** The same numbers every run. */
function numbers(seed: number) { return (below: number): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * below); }; }
const ROUNDS = Number(process.env.SERIES_ROUNDS ?? 40);

describe("a series that keeps the clock of a time zone", () => {
  it("is at the instants a count of every day gives, wherever it is read", () => {
    const n = numbers(Number(process.env.SERIES_SEED ?? 7)), key = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
    for (let round = 0; round < ROUNDS; round++) {
      const zone = PLACES[n(PLACES.length)] as string, repeat = (["daily", "weekly", "weekdays", "monthly", "yearly"] as const)[n(5)] as Repeat;
      let first = key(2023 + n(4), n(12), n(3) === 0 ? 28 + n(4) : 1 + n(28));
      while (repeat === "weekdays" && new Date(`${first}T12:00Z`).getUTCDay() % 6 === 0) first = key(2025, 0, 1 + n(300));
      const from = n(96) * 15, length = 15 * (1 + n(40)), to = (from + length) % 1440, nights = from + length >= 1440 ? 1 : 0;
      const ends = n(3), year0 = Number(first.slice(0, 4));
      const rule: Rule = { first, from, to, nights, repeat, every: repeat === "weekdays" ? 1 : 1 + n(4), ...(ends === 1 ? { count: 1 + n(40) } : {}), ...(ends === 2 ? { until: key(year0 + 1 + n(2), n(12), 1 + n(28)) } : {}), skipped: [] };
      const last = `${year0 + 3}-12-31`, all = daysOf(rule, last);
      rule.skipped = all.filter(() => n(8) === 0).slice(0, 30);
      const next = (day: string) => new Date(Date.parse(`${day}T00:00Z`) + nights * DAY).toISOString().slice(0, 10);
      const expected = daysOf(rule, last).map((day) => {
        const start = instant(zone, day, from), end = instant(zone, next(day), to);
        // Clocks that skip its start put it at its end or after it: then it is as long as it always is.
        return { day, start, end: end > start ? end : start + instant(zone, next(first), to) - instant(zone, first, from) };
      });
      const e: ScheduleEvent = {
        title: "x", kind: "meeting", host, attendees: [], start: instant(zone, first, from), end: instant(zone, next(first), to), repeat,
        ...(rule.every > 1 ? { every: rule.every } : {}), ...(rule.count ? { count: rule.count } : {}), ...(rule.until ? { until: rule.until } : {}), ...(rule.skipped.length ? { skipped: rule.skipped } : {}),
      };
      // A first time that clocks skip is written an hour on, which is another clock time.
      if (e.end <= e.start || reads(zone, e.start).slice(11) !== `${String(Math.floor(from / 60)).padStart(2, "0")}:${String(from % 60).padStart(2, "0")}`) continue;
      if (reads(zone, e.end).slice(11) !== `${String(Math.floor(to / 60)).padStart(2, "0")}:${String(to % 60).padStart(2, "0")}`) continue;
      // One without a zone is as it always was: right for whoever reads it where it was made.
      const plain = n(3) === 0, reader = plain ? zone : PLACES[n(PLACES.length)] as string, what = `${JSON.stringify(rule)} made in ${zone}, read in ${reader}`;
      if (!plain) e.zone = zone;
      inZone(reader, () => {
        expect(eventProblem(e), what).toBeNull();
        for (let y = year0; y < year0 + 3; y++) {
          const range = year(y);
          expect(times(e, range), what).toEqual(expected.filter((t) => t.end > range.start && t.start < range.end));
        }
        const one = expected[n(expected.length)];
        if (one) expect(startOnDay(e, one.day), what).toBe(one.start);
      });
    }
  }, 60_000);

  it("stays at ten in the morning in Kolkata for a teammate whose clocks change", () => {
    const e = made("Asia/Kolkata", "2027-03-01T10:00", "2027-03-01T10:30", { repeat: "weekly" });
    const april = inZone("Asia/Kolkata", () => times(e, { start: Date.UTC(2027, 3, 5), end: Date.UTC(2027, 3, 6) }));
    expect(april.map((t) => iso(t.start))).toEqual(["2027-04-05T04:30"]);
    for (const zone of PLACES) expect(inZone(zone, () => times(e, { start: Date.UTC(2027, 3, 5), end: Date.UTC(2027, 3, 6) })), zone).toEqual(april);
  });

  it("is a weekday event for someone for whom it is still Sunday", () => {
    // Monday 08:00 in Sydney is Sunday afternoon in New York.
    const e = made("Australia/Sydney", "2027-02-01T08:00", "2027-02-01T08:15", { repeat: "weekdays" });
    inZone("America/New_York", () => {
      expect(eventProblem(e)).toBeNull();
      expect(times(e, { start: Date.UTC(2027, 1, 7), end: Date.UTC(2027, 1, 14) }).map((t) => new Date(t.start).getDay())).toEqual([0, 1, 2, 3, 4]);
    });
  });

  it("keeps one name for each of its times, so a date deleted by one person is gone for everyone", () => {
    const e = made("Asia/Kolkata", "2027-03-01T08:00", "2027-03-01T08:30", { repeat: "daily" });
    inZone("America/New_York", () => {
      // 8 AM on the 10th in Kolkata is 9:30 PM on the 9th there.
      const o = occurrenceNamed({ id: "e", value: e, private: false, readOnly: false }, "2027-03-10");
      expect(o && iso(o.value.start)).toBe("2027-03-10T02:30");
      const without = skipDay(e, o?.day ?? "") as ScheduleEvent;
      for (const zone of PLACES) inZone(zone, () => expect(times(without, { start: Date.UTC(2027, 2, 9), end: Date.UTC(2027, 2, 12) }).map((t) => iso(t.start)), zone).toEqual(["2027-03-09T02:30", "2027-03-11T02:30"]));
    });
  });

  it("is moved by as much for everyone, also over midnight there, and its deleted dates stay deleted", () => {
    const e = made("Asia/Kolkata", "2027-01-04T10:00", "2027-01-04T11:00", { repeat: "weekly", skipped: ["2027-04-12"] });
    // Someone in London drags the one on 5 April (05:30 there by then) to three hours later on Tuesday.
    const next = inZone("Europe/London", () => { const from = new Date("2027-04-05T05:30").getTime(), to = new Date("2027-04-06T08:30").getTime(); return shiftSeries(e, { start: from, end: from + HOUR }, { start: to, end: to + HOUR }); });
    for (const zone of PLACES) inZone(zone, () => {
      expect(times(next, { start: Date.UTC(2027, 3, 1), end: Date.UTC(2027, 3, 30) }).map((t) => iso(t.start)), zone).toEqual(["2027-04-06T07:30", "2027-04-20T07:30", "2027-04-27T07:30"]);
      expect(iso(next.start)).toBe("2027-01-05T07:30");
    });
  });

  it("keeps its dates here, its deleted ones and its end when a new time is past midnight where it keeps its clock", () => inZone("America/New_York", () => {
    const at = (day: string, clock: string) => new Date(`${day}T${clock}`).getTime(), all = (...list: ScheduleEvent[]) => list.flatMap((e) => times(e, year(2027))).map((t) => t.start).sort((a, b) => a - b);
    for (const repeat of ["daily", "weekly"] as const) {
      // 1 PM in New York is 11:30 PM of the same day in Kolkata, and 2 PM is half past midnight of the next. The third date was deleted.
      const days = repeat === "daily" ? ["2027-01-04", "2027-01-05", "2027-01-07"] : ["2027-01-04", "2027-01-11", "2027-01-25"], [first = "", , last = ""] = days;
      const e = made("Asia/Kolkata", `${first}T23:30`, "2027-01-05T00:00", { repeat, until: last, skipped: [repeat === "daily" ? "2027-01-06" : "2027-01-18"] });
      expect(all(e)).toEqual(days.map((d) => at(d, "13:00")));
      const form = eventOf({ ...draftOf(e), start: "14:00", end: "14:30" }, host, [], e) as ScheduleEvent;
      expect(all(form), `${repeat}, in the form`).toEqual(days.map((d) => at(d, "14:00")));
      const second = days[1] ?? "", drag = shiftSeries(e, { start: at(second, "13:00"), end: at(second, "13:30") }, { start: at(second, "14:00"), end: at(second, "14:30") });
      expect(all(drag), `${repeat}, dragged`).toEqual(days.map((d) => at(d, "14:00")));
      // And back again.
      expect(all(eventOf({ ...draftOf(form), start: "13:00", end: "13:30" }, host, [], form) as ScheduleEvent)).toEqual(days.map((d) => at(d, "13:00")));
      // An end that was typed is the one that was typed.
      expect(eventOf({ ...draftOf(e), start: "14:00", end: "14:30", until: "2027-02-20" }, host, [], e)?.until).toBe("2027-02-20");
    }
  }));

  it("keeps the deleted dates of an event on several weekdays then too", () => inZone("America/New_York", () => {
    const e = made("Asia/Kolkata", "2027-01-05T23:30", "2027-01-06T00:00", { repeat: "weekly", count: 3 });
    const days = [{ id: "event-id-1", seq: 1, value: { ...e, skipped: ["2027-01-12"] } }, { id: "event-id-1-th", seq: 1, value: { ...e, start: e.start + 2 * DAY, end: e.end + 2 * DAY, skipped: ["2027-01-21"] } }];
    const at = (day: number, hour: number) => new Date(2027, 0, day, hour).getTime(), to = { start: at(5, 14), end: at(5, 14) + HOUR / 2 };
    const after = (changes: ReturnType<typeof changeDays>) => {
      const rows = new Map(days.map((d): [string, ScheduleEvent | null] => [d.id, d.value]));
      for (const c of changes) rows.set(c.id, c.after);
      return [...rows.values()].flatMap((v) => (v ? times(v, year(2027)) : [])).map((t) => t.start).sort((a, b) => a - b);
    };
    expect(after(changeDays(days, { ...asOne(days, days[0]?.value as ScheduleEvent), ...to }, "24", 1, () => false))).toEqual([5, 7, 14, 19].map((d) => at(d, 14)));
    const opened = { start: at(7, 13), end: at(7, 13) + HOUR / 2 }, from = laterAsOne(days, days[1]?.value as ScheduleEvent, opened) as ScheduleEvent;
    const later = changeLater(days, "2027-01-07", { ...from, start: at(7, 14), end: at(7, 14) + HOUR / 2 }, "24", 1, "event-id-2");
    expect(after(later.changes)).toEqual([at(5, 13), ...[7, 14, 19].map((d) => at(d, 14))]);
  }));

  it("is cut at the same date for everyone by This and later", () => {
    const e = made("Asia/Kolkata", "2027-01-31T06:00", "2027-01-31T07:00", { repeat: "monthly", count: 6 });
    inZone("America/New_York", () => {
      const at = times(e, { start: Date.UTC(2027, 2, 30), end: Date.UTC(2027, 3, 1) })[0] as Span;
      const day = dayKeyOn(e, at.start), before = endBefore(e, day) as ScheduleEvent, after = fromDate(e, at) as ScheduleEvent;
      expect(day).toBe("2027-03-31");
      expect(times(before, year(2027)).map((t) => t.day)).toEqual(["2027-01-31", "2027-02-28"]);
      expect(times(after, year(2027)).map((t) => t.day)).toEqual(["2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]);
      // One date by itself is an instant and keeps no clock.
      expect(oneOf(e, at)).not.toHaveProperty("zone");
    });
  });

  it("has the same live session, answers and next date for everyone", () => {
    const e = made("Asia/Kolkata", "2027-03-01T08:00", "2027-03-01T08:30", { repeat: "weekdays" }), now = Date.UTC(2027, 2, 9, 20);
    const seen = PLACES.map((zone) => inZone(zone, () => {
      const o = times(e, { start: now, end: now + 12 * HOUR })[0] as Span & { day: string };
      return { session: liveParams("e1", true, { ...e, start: o.start, end: o.end }).session, answered: dayOfReply(e, { start: o.start, of: e.start }), next: dayToOpen(e, now) };
    }));
    for (const s of seen) expect(s).toEqual({ session: "e1.20270310", answered: "2027-03-10", next: "2027-03-10" });
  });

  it("says the hour it keeps to somebody whose clock reads another", () => {
    const e = made("Asia/Kolkata", "2027-03-01T10:00", "2027-03-01T10:30", { repeat: "weekly" }), look = (zone: string) => inZone(zone, () => lookOf(occurrenceNamed({ id: "e", value: e, private: false, readOnly: false }, "2027-04-05") as Occurrence, { now: 0, hour12: true }).repeat);
    expect(look("Europe/London")).toBe("Repeats every week, at 10 AM in Kolkata");
    expect(look("Asia/Kolkata")).toBe("Repeats every week");
  });

  it("goes by the reader's clock while it names no zone, or one nobody here knows", () => {
    const { zone: _zone, ...plain } = made("Asia/Kolkata", "2027-03-01T10:00", "2027-03-01T10:30", { repeat: "weekly" });
    inZone("Europe/London", () => {
      const range = { start: Date.UTC(2027, 3, 5), end: Date.UTC(2027, 3, 6) };
      expect(times(plain, range).map((t) => iso(t.start))).toEqual(["2027-04-05T03:30"]);
      expect(times({ ...plain, zone: "Mars/Olympus" }, range)).toEqual(times(plain, range));
      expect(eventProblem({ ...plain, zone: "Mars/Olympus" })).toBeNull();
    });
  });
});

describe("calendar files with a series from another zone", () => {
  const file = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:a", "SUMMARY:Call", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const read = (text: string) => { const r = parseIcs(text, { host }); if ("problem" in r) throw new Error(r.problem); return r; };

  it("keep it at its own hour after clocks changed there", () => inZone("Asia/Kolkata", () => {
    const r = read(file("DTSTART;TZID=America/New_York:20270104T090000", "DTEND;TZID=America/New_York:20270104T093000", "RRULE:FREQ=WEEKLY"));
    expect(times(r.events[0]?.value as ScheduleEvent, { start: Date.UTC(2027, 6, 5), end: Date.UTC(2027, 6, 6) }).map((t) => iso(t.start))).toEqual(["2027-07-05T13:00"]);
  }));

  it("read weekdays and month ends that fall on other days here", () => inZone("Asia/Kolkata", () => {
    const evening = ["DTSTART;TZID=America/New_York:20270129T200000", "DTEND;TZID=America/New_York:20270129T210000"];
    const days = read(file(...evening, "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "EXDATE;TZID=America/New_York:20270202T200000"));
    expect(days.skipped).toEqual([]);
    expect(days.events).toHaveLength(1);
    expect(times(days.events[0]?.value as ScheduleEvent, { start: Date.UTC(2027, 0, 29), end: Date.UTC(2027, 1, 7) }).map((t) => iso(t.start)))
      .toEqual(["2027-01-30T01:00", "2027-02-02T01:00", "2027-02-04T01:00", "2027-02-05T01:00", "2027-02-06T01:00"]);
    const month = read(file("DTSTART;TZID=America/New_York:20270131T200000", "DTEND;TZID=America/New_York:20270131T210000", "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270501T000000Z"));
    expect(times(month.events[0]?.value as ScheduleEvent, year(2027)).map((t) => t.day)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  }));

  it("are written with its zone, and read the same anywhere", () => {
    const e = made("America/New_York", "2027-01-31T20:00", "2027-01-31T21:00", { repeat: "monthly", until: "2027-06-30", skipped: ["2027-04-30"] });
    const text = inZone("Asia/Kolkata", () => toIcs([{ id: "event-1", value: e }], { now: 0 }));
    expect(text).toContain("DTSTART;TZID=America/New_York:20270131T200000");
    expect(text).toContain("EXDATE;TZID=America/New_York:20270430T200000");
    for (const zone of PLACES) inZone(zone, () => expect(times(read(text).events[0]?.value as ScheduleEvent, year(2027)), zone).toEqual(times(e, year(2027))));
  });
});

it("names days the same way everywhere", () => {
  for (const zone of PLACES) inZone(zone, () => { const e = made("Pacific/Apia", "2027-01-01T00:30", "2027-01-01T01:00"); expect(dayKeyOn(e, e.start)).toBe("2027-01-01"); expect(dayFromKey("2027-01-01")).not.toBeNull(); });
});

it("is found again at its next time from today on, not at one of yesterday evening", () => {
  // Mornings in Lord Howe are the evening before in New York.
  const e = made("Australia/Lord_Howe", "2026-12-01T09:15", "2026-12-01T12:45", { repeat: "weekdays" });
  inZone("America/New_York", () => {
    const o = nearestTime({ id: "e", value: e, private: false, readOnly: false }, new Date("2026-12-22T06:15").getTime());
    expect(o && dayKey(o.value.start)).toBe("2026-12-22");
  });
});

describe("a time of a series that another app names", () => {
  // Every Wednesday at 9:00 in Sydney, which is Tuesday afternoon in New York.
  const weekly = made("Australia/Sydney", "2027-03-03T09:00", "2027-03-03T10:00", { repeat: "weekly", skipped: ["2027-03-17"] }), stored = [{ id: "e", value: weekly, private: false, readOnly: false }];
  const time = iso(expandEvents(stored, { start: Date.UTC(2027, 2, 9), end: Date.UTC(2027, 2, 11) })[0]!.value.start);
  it("is found by the day it has on its own clock, and by the day it is on for the reader", () => {
    inZone("America/New_York", () => {
      const now = Date.UTC(2027, 2, 8), may = { includePrivate: true, me: [], onlyMe: new Set<never>() };
      for (const day of ["2027-03-10", "2027-03-09"]) {
        const at = occurrenceAt(stored, { eventId: "e", day });
        expect([at?.occurrence?.day, iso(at?.occurrence?.value.start ?? 0), dayKey(at?.dayStart ?? 0)], day).toEqual(["2027-03-10", time, "2027-03-09"]);
        expect(findEvent(stored, `e@${day}`, now, may).key, day).toBe("e@2027-03-10");
        expect(iso(eventWhen(stored, { id: "e", day }, now, { includePrivate: true }).start ?? 0), day).toBe(time);
      }
    });
  });
  it("is not another one when that time was deleted, or none is near", () => {
    inZone("America/New_York", () => {
      for (const day of ["2027-03-17", "2027-03-16", "2027-03-12"]) expect(occurrenceAt(stored, { eventId: "e", day })?.occurrence, day).toBeUndefined();
      const daily = [{ ...stored[0]!, value: { ...weekly, repeat: "daily" as const } }];
      expect(occurrenceAt(daily, { eventId: "e", day: "2027-03-17" })?.occurrence).toBeUndefined();
      expect(occurrenceAt(daily, { eventId: "e", day: "2027-03-16" })?.occurrence?.day).toBe("2027-03-16");
    });
  });
});
