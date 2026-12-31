// One event on several weekdays: which weekly events it is kept as, and what a change of one, of all or of the later ones writes.
import { describe, expect, it } from "vitest";
import { draftOf, eventOf, newDraft, onDate, weekdaysOf, withWeekday } from "../src/form";
import { parseIcs, planImport, toIcs } from "../src/ics";
import { eventProblem, expandEvents, skipDay, startOfDay, addDays, minuteOfDay, type ScheduleEvent } from "../src/model";
import { asOne, changeDays, changeLater, daysOfEvent, deleteLater, hasBefore, idsFor, laterAsOne, onOfDays, perWeekday, timesLeft, type DayKept } from "../src/weekdays";
import type { Change } from "../src/fitWrites";

const at = (m: number, d: number, h: number, min = 0) => new Date(2024, m - 1, d, h, min).getTime();
/** Tue, Feb 6, 5 to 6 PM. */
const base: ScheduleEvent = { title: "Study", kind: "review", start: at(2, 6, 17), end: at(2, 6, 18), host: { id: "u1", name: "Rico" }, attendees: [], repeat: "weekly" };
const ID = "0b8f7a52-1111-4222-8333-123456789abc";
const keep = (values: ScheduleEvent[], id = ID): DayKept[] => { const ids = idsFor(id, values, () => false); return values.map((value, i) => ({ id: ids[i] as string, seq: i + 1, value })); };
const dates = (values: ScheduleEvent[], until = at(3, 1, 0)) => expandEvents(values.map((value, i) => ({ id: `e${i}`, value, private: false, readOnly: false })), { start: at(1, 1, 0), end: until }).map((o) => o.day).sort();
const applied = (days: DayKept[], changes: Change[]): DayKept[] => {
  const rows = new Map(days.map((d) => [d.id, d]));
  for (const c of changes) { if (c.after) rows.set(c.id, { id: c.id, seq: 9, value: c.after }); else rows.delete(c.id); }
  return [...rows.values()];
};
const values = (days: DayKept[]) => days.map((d) => d.value);
const none = () => false;
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};

describe("the weekly events of one on several weekdays", () => {
  it("is an ordinary weekly event for each day, with nothing in it that an older copy of Mini does not know", () => {
    const days = perWeekday({ ...base, until: "2024-02-29" }, "24", 1);
    expect(dates(days)).toEqual(["2024-02-06", "2024-02-08", "2024-02-13", "2024-02-15", "2024-02-20", "2024-02-22", "2024-02-27", "2024-02-29"]);
    for (const e of days) {
      expect(eventProblem(e)).toBeNull();
      expect(Object.keys(e).sort()).toEqual(["attendees", "end", "host", "kind", "repeat", "start", "title", "until"]);
      expect(e.repeat).toBe("weekly");
    }
  });

  it("shares a number of times out in the order the dates come, and leaves out a day that never comes round", () => {
    const five = perWeekday({ ...base, count: 5 }, "24", 1);
    expect(five.map((e) => e.count)).toEqual([3, 2]);
    expect(dates(five)).toEqual(["2024-02-06", "2024-02-08", "2024-02-13", "2024-02-15", "2024-02-20"]);
    expect(perWeekday({ ...base, count: 1 }, "24", 1).map((e) => e.count)).toEqual([1]);
    expect(perWeekday({ ...base, until: "2024-02-07" }, "24", 1)).toHaveLength(1);
    expect(perWeekday({ ...base, until: "2024-02-08" }, "24", 1)).toHaveLength(2);
  });

  it("counts whole weeks for every other week, from the day the week starts on", () => {
    // Monday and Tuesday, from a Tuesday: that week's Monday has gone, so the first one is two weeks on.
    const days = perWeekday({ ...base, every: 2 }, "12", 1);
    expect(dates(days, at(3, 15, 0))).toEqual(["2024-02-06", "2024-02-19", "2024-02-20", "2024-03-04", "2024-03-05"]);
    // Sunday is the end of that week where weeks start on Monday, and the start of the next one elsewhere.
    expect(dates(perWeekday({ ...base, every: 2 }, "02", 1), at(2, 28, 0))).toEqual(["2024-02-06", "2024-02-11", "2024-02-20", "2024-02-25"]);
    expect(dates(perWeekday({ ...base, every: 2 }, "02", 0), at(2, 28, 0))).toEqual(["2024-02-06", "2024-02-18", "2024-02-20"]);
  });

  it("keeps Monday to Friday and all seven days as the repeats they are", () => {
    expect(perWeekday(base, "12345", 1)).toEqual([{ ...base, repeat: "weekdays" }]);
    expect(perWeekday({ ...base, count: 4 }, "0123456", 1)).toEqual([{ ...base, repeat: "daily", count: 4 }]);
    expect(perWeekday({ ...base, every: 2 }, "12345", 1)).toHaveLength(5);
    expect(perWeekday(base, "2", 1)).toEqual([base]);
    expect(perWeekday({ ...base, repeat: "monthly" }, "24", 1)).toHaveLength(1);
  });

  it("keeps its deleted dates when a new time makes one repeat of Monday to Friday", () => inZone("America/New_York", () => {
    // At 10:30 PM it is on Tuesday to Saturday in Kolkata, and at 7:30 AM on the same days as here.
    const late = { ...base, start: at(2, 5, 22, 30), end: at(2, 5, 23), zone: "Asia/Kolkata" }, days = keep(perWeekday(late, "12345", 1)).map((d, i) => (i === 2 ? { ...d, value: { ...d.value, skipped: ["2024-02-15"] } } : d));
    const seen = (list: DayKept[]) => list.flatMap((d) => expandEvents([{ id: d.id, value: d.value, private: false, readOnly: false }], { start: at(2, 12, 0), end: at(2, 17, 0) })).map((o) => new Date(o.value.start).getDate()).sort((a, b) => a - b);
    expect(seen(days)).toEqual([12, 13, 15, 16]);
    const early = { ...asOne(days, late), start: at(2, 5, 7, 30), end: at(2, 5, 8) };
    const all = applied(days, changeDays(days, early, "12345", 1, none));
    expect(all.map((d) => d.value.repeat)).toEqual(["weekdays"]);
    expect(seen(all)).toEqual([12, 13, 15, 16]);
    const later = changeLater(days, "2024-02-13", { ...early, start: at(2, 12, 7, 30), end: at(2, 12, 8) }, "12345", 1, "0b8f7a52-2222-4222-8333-123456789abc").changes;
    expect(seen(applied(days, later))).toEqual([12, 13, 15, 16]);
  }));

  it("stays on Monday to Friday here when those are other days where the event keeps its clock", () => inZone("America/New_York", () => {
    // 10:30 PM on Friday in New York is Saturday in Auckland: every weekday there would be Sunday to Thursday here.
    const late = { ...base, start: at(2, 9, 22, 30), end: at(2, 9, 23), zone: "Pacific/Auckland" };
    const starts = perWeekday(late, "12345", 1).flatMap((value) => expandEvents([{ id: "e", value, private: false, readOnly: false }], { start: at(2, 1, 0), end: at(2, 17, 0) })).map((o) => new Date(o.value.start).getDate()).sort((a, b) => a - b);
    expect(starts).toEqual([9, 12, 13, 14, 15, 16]);
    expect(perWeekday({ ...late, start: at(2, 9, 1), end: at(2, 9, 2) }, "12345", 1)).toEqual([{ ...late, start: at(2, 9, 1), end: at(2, 9, 2), repeat: "weekdays" }]);
  }));

  it("stays at the same clock time when clocks change, over midnight too", () => {
    for (const zone of ["America/New_York", "Europe/London", "Australia/Sydney", "Asia/Calcutta"]) inZone(zone, () => {
      const night = { ...base, start: at(2, 6, 23), end: at(2, 7, 1) };
      for (const e of [base, night]) {
        const found = expandEvents(perWeekday(e, "04", 1).concat(perWeekday(e, "24", 1)).map((value, i) => ({ id: `e${i}`, value, private: false, readOnly: false })), { start: at(2, 1, 0), end: at(11, 30, 0) });
        expect(found.length, zone).toBeGreaterThan(100);
        expect(new Set(found.map((o) => minuteOfDay(o.value.start))), zone).toEqual(new Set([minuteOfDay(e.start)]));
        expect(new Set(found.map((o) => minuteOfDay(o.value.end))), zone).toEqual(new Set([minuteOfDay(e.end)]));
      }
      // From the week clocks go forward: the later day of it starts after the change.
      const spring = perWeekday({ ...base, start: at(3, 9, 9), end: at(3, 9, 10) }, "06", 0);
      expect(spring.map((e) => [new Date(e.start).getDay(), minuteOfDay(e.start), minuteOfDay(e.end)]), zone).toEqual([[6, 540, 600], [0, 540, 600]]);
    });
  });
});

describe("which events are one", () => {
  const stored = (days: DayKept[]) => days.map((d) => ({ id: d.id, value: d.value, private: false }));

  it("knows its days by their ids, and shows the first date with all its times", () => {
    const days = keep(perWeekday({ ...base, count: 5 }, "24", 1));
    expect(days.map((d) => d.id)).toEqual([ID, `${ID}-th`]);
    const all = [...stored(days), { id: "9c8f7a52-1111-4222-8333-123456789abc", value: { ...base, start: at(2, 9, 17), end: at(2, 9, 18) }, private: false }];
    const of = daysOfEvent(all, all[1] as (typeof all)[number]);
    expect(of.map((d) => d.id)).toEqual([ID, `${ID}-th`]);
    expect(onOfDays(of)).toBe("24");
    expect(asOne(days, (days[0] as DayKept).value)).toEqual({ ...base, count: 5 });
  });

  it("leaves a day by itself once somebody changed it alone, here or in an older copy", () => {
    const [tue, thu] = stored(keep(perWeekday(base, "24", 1)));
    if (!tue || !thu) throw new Error("two days");
    const other = (o: Partial<ScheduleEvent>) => daysOfEvent([tue, { ...thu, value: { ...thu.value, ...o } }], tue);
    expect(other({})).toHaveLength(2);
    // A date taken out of one day is still the same event.
    expect(other({ skipped: ["2024-02-15"] })).toHaveLength(2);
    for (const o of [{ title: "Lab" }, { start: at(2, 8, 18), end: at(2, 8, 19) }, { end: at(2, 8, 19) }, { until: "2024-03-01" }, { every: 2 }, { notes: "Room 4" }, { count: 3 }, { repeat: "daily" as const }]) expect(other(o), JSON.stringify(o)).toHaveLength(1);
    // Moved onto the same weekday: they are two events there.
    expect(other({ start: at(2, 13, 17), end: at(2, 13, 18) })).toHaveLength(1);
    expect(daysOfEvent([tue, { ...thu, private: true }], tue)).toHaveLength(1);
  });

  it("comes back whole from a calendar file, and reads the days of an imported one as one event", () => {
    const days = keep(perWeekday({ ...base, until: "2024-02-29" }, "24", 1));
    const read = (text: string) => { const r = parseIcs(text, { host: base.host }); if ("problem" in r) throw new Error(r.problem); return r.events; };
    const back = read(toIcs(days.map((d) => ({ id: d.id, value: d.value })), { now: at(2, 1, 9) }));
    expect(back.map((e) => e.id).sort()).toEqual(days.map((d) => d.id).sort());
    expect(planImport(back, (id) => days.find((d) => d.id === id)?.value)).toMatchObject({ add: [], same: 2, changed: [] });
    const other = read(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a@b", "DTSTART:20240206T170000", "DTEND:20240206T180000", "RRULE:FREQ=WEEKLY;BYDAY=TU,TH", "SUMMARY:Class", "END:VEVENT", "END:VCALENDAR"].join("\r\n")).map((e) => ({ ...e, private: false }));
    expect(other).toHaveLength(2);
    expect(onOfDays(daysOfEvent(other, other[1] as (typeof other)[number]))).toBe("24");
  });
});

describe("a calendar file of an event on several weekdays", () => {
  const read = (text: string) => { const r = parseIcs(text, { host: base.host }); if ("problem" in r) throw new Error(r.problem); return r.events; };
  const moments = (events: { value: ScheduleEvent }[]) => expandEvents(events.map(({ value }, i) => ({ id: `e${i}`, value, private: false, readOnly: false })), { start: Date.UTC(2024, 1, 1), end: Date.UTC(2024, 11, 1) }).map((o) => o.value.start).sort();

  it("has every date at its time across a clock change, there and back, and again adds nothing", () => {
    for (const zone of ["America/New_York", "Europe/London", "Asia/Calcutta", "UTC"]) for (const over of [{ until: "2024-11-20" }, { count: 41 }, { every: 2, until: "2024-11-20" }]) inZone(zone, () => {
      const days = keep(perWeekday({ ...base, ...over }, "04", 1)).map((d, i) => (i === 1 ? { ...d, value: skipDay(d.value, "2024-02-22") ?? d.value } : d));
      const back = read(toIcs(days.map((d) => ({ id: d.id, value: d.value })), { now: at(2, 1, 9) }));
      expect(moments(back), zone).toEqual(moments(days));
      expect(planImport(back, (id) => days.find((d) => d.id === id)?.value), zone).toMatchObject({ add: [], same: days.length, changed: [] });
      expect(daysOfEvent(back.map((e) => ({ ...e, private: false })), { ...(back[0] as (typeof back)[number]), private: false }), zone).toHaveLength(days.length);
    });
  });

  it("has every date once for somebody in another time zone, where one can be on another weekday", () => {
    const [file, there] = inZone("America/New_York", () => {
      const days = keep(perWeekday({ ...base, start: at(2, 6, 20), end: at(2, 6, 21), until: "2024-03-01" }, "24", 1));
      return [toIcs(days.map((d) => ({ id: d.id, value: d.value })), { now: at(2, 1, 9) }), moments(days)];
    });
    inZone("Asia/Calcutta", () => {
      const here = read(file);
      expect(moments(here)).toEqual(there);
      expect(onOfDays(here)).toBe("35");
      const all = here.map((e) => ({ ...e, private: false }));
      expect(daysOfEvent(all, all[0] as (typeof all)[number])).toHaveLength(2);
    });
  });
});

describe("every time", () => {
  const days = keep(perWeekday({ ...base, count: 8 }, "24", 1));
  const edited = (o: Partial<ScheduleEvent> = {}) => ({ ...base, count: 8, ...o });

  it("writes nothing when nothing was changed", () => {
    expect(changeDays(days, edited(), "24", 1, none)).toEqual([]);
  });

  it("changes the title and the time on both days, each from its own first date", () => {
    const now = applied(days, changeDays(days, edited({ title: "Lab", start: at(2, 6, 19), end: at(2, 6, 20, 30) }), "24", 1, none));
    expect(now.map((d) => [d.id, d.value.title, d.value.start, d.value.end, d.value.count])).toEqual([[ID, "Lab", at(2, 6, 19), at(2, 6, 20, 30), 4], [`${ID}-th`, "Lab", at(2, 8, 19), at(2, 8, 20, 30), 4]]);
    expect(daysOfEvent(now.map((d) => ({ ...d, private: false })), { ...(now[0] as DayKept), private: false })).toHaveLength(2);
  });

  it("keeps the dates that were taken out of a day, and one that was moved by itself stays out", () => {
    const [tue, thu] = days as [DayKept, DayKept];
    const cut = [tue, { ...thu, value: skipDay(thu.value, "2024-02-15") as ScheduleEvent }];
    const now = values(applied(cut, changeDays(cut, edited({ title: "Lab" }), "24", 1, none)));
    expect(dates(now)).toEqual(["2024-02-06", "2024-02-08", "2024-02-13", "2024-02-20", "2024-02-22", "2024-02-27", "2024-02-29"]);
  });

  it("adds a day, takes one out, and shares the times out again", () => {
    const more = applied(days, changeDays(days, edited(), "245", 1, none));
    expect(more.map((d) => [d.id, d.value.count])).toEqual([[ID, 3], [`${ID}-th`, 3], [`${ID}-fr`, 2]]);
    expect(dates(values(more))).toHaveLength(8);
    // Without Thursday; then without Tuesday, where the form has put the date on Thursday.
    expect(applied(days, changeDays(days, edited(), "2", 1, none)).map((d) => [d.id, d.value.count])).toEqual([[ID, 8]]);
    const thu = applied(days, changeDays(days, edited({ start: at(2, 8, 17), end: at(2, 8, 18) }), "4", 1, none));
    expect(thu.map((d) => [d.id, d.value.start, d.value.count])).toEqual([[`${ID}-th`, at(2, 8, 17), 8]]);
  });

  it("moves the event of a day when another comes in its place, so what is kept beside it goes along", () => {
    const now = applied(days, changeDays(days, edited({ start: at(2, 7, 17), end: at(2, 7, 18) }), "34", 1, none));
    expect(now.map((d) => [d.id, d.value.start])).toEqual([[ID, at(2, 7, 17)], [`${ID}-th`, at(2, 8, 17)]]);
    // What stands on that id already is somebody's, so a new day gets another one.
    const added = changeDays(days, edited(), "245", 1, (id) => id === `${ID}-fr`).find((c) => !c.before);
    expect(added?.id).toBe(`${ID}-fr0`);
    expect(daysOfEvent([...days, { id: `${ID}-fr0`, value: (added as Change).after as ScheduleEvent }].map((d) => ({ id: d.id, value: d.value, private: false })), { id: ID, value: (days[0] as DayKept).value, private: false })).toHaveLength(3);
  });

  it("makes one event of several, and several of one", () => {
    const once = applied(days, changeDays(days, { ...base, repeat: undefined }, "", 1, none));
    expect(once).toHaveLength(1);
    expect(dates(values(once))).toEqual(["2024-02-06"]);
    const [tue, thu] = days as [DayKept, DayKept];
    const cut = [tue, { ...thu, value: skipDay(thu.value, "2024-02-15") as ScheduleEvent }];
    const daily = applied(cut, changeDays(cut, { ...base, repeat: "daily" }, "", 1, none));
    expect(daily.map((d) => [d.id, d.value.repeat, d.value.skipped])).toEqual([[ID, "daily", ["2024-02-15"]]]);
    const alone = keep([{ ...base, skipped: ["2024-02-13"] }]);
    const two = applied(alone, changeDays(alone, { ...base, skipped: ["2024-02-13"] }, "24", 1, none));
    expect(two.map((d) => [d.id, d.value.skipped])).toEqual([[ID, ["2024-02-13"]], [`${ID}-th`, undefined]]);
  });

  it("deletes a day that would begin after the new last one", () => {
    const { count: _count, ...rest } = edited();
    const open = keep(perWeekday(base, "24", 1));
    expect(applied(open, changeDays(open, { ...rest, until: "2024-02-07" }, "24", 1, none)).map((d) => d.id)).toEqual([ID]);
    const ends = applied(open, changeDays(open, { ...rest, until: "2024-02-15" }, "24", 1, none));
    expect(dates(values(ends))).toEqual(["2024-02-06", "2024-02-08", "2024-02-13", "2024-02-15"]);
  });
});

describe("one date and every later one", () => {
  const days = keep(perWeekday({ ...base, count: 9 }, "24", 1));
  const before = ["2024-02-06", "2024-02-08", "2024-02-13"];

  it("deletes from that date on, whichever of its days it is", () => {
    expect(dates(values(applied(days, deleteLater(days, "2024-02-15"))))).toEqual(before);
    expect(dates(values(applied(days, deleteLater(days, "2024-02-13"))))).toEqual(before.slice(0, 2));
    // Before the first Thursday nothing of Thursday is left, so that one goes.
    expect(applied(days, deleteLater(days, "2024-02-08")).map((d) => d.id)).toEqual([ID]);
    expect([hasBefore(days, "2024-02-06"), hasBefore(days, "2024-02-08")]).toEqual([false, true]);
  });

  it("goes on from that date as an event of its own, with every date in one half", () => {
    const all = dates(values(days), at(4, 1, 0));
    const opened = (days[1] as DayKept).value, span = { start: at(2, 15, 17), end: at(2, 15, 18) };
    const from = laterAsOne(days, opened, span);
    expect(from).toMatchObject({ start: span.start, count: 6 });
    expect(timesLeft(days, "2024-02-15")).toBe(6);
    const { changes, moved } = changeLater(days, "2024-02-15", { ...(from as ScheduleEvent), title: "Lab" }, "24", 1, "new-event-id");
    const now = applied(days, changes);
    expect(dates(values(now), at(4, 1, 0))).toEqual(all);
    expect(now.filter((d) => d.value.title === "Lab").map((d) => [d.id, d.value.start, d.value.count])).toEqual([["new-event-id", at(2, 15, 17), 3], ["new-event-id-tu", at(2, 20, 17), 3]]);
    expect(moved.map((m) => [m.from.id, m.at, m.to])).toEqual([[ID, at(2, 20, 17), "new-event-id-tu"], [`${ID}-th`, at(2, 15, 17), "new-event-id"]]);
  });

  it("keeps the dates that were taken out later on, and leaves a day that is over alone", () => {
    const [tue, thu] = days as [DayKept, DayKept];
    const cut = [{ ...tue, value: skipDay(tue.value, "2024-02-27") as ScheduleEvent }, thu];
    const from = laterAsOne(cut, thu.value, { start: at(2, 15, 17), end: at(2, 15, 18) }) as ScheduleEvent;
    const now = applied(cut, changeLater(cut, "2024-02-15", from, "24", 1, "new-event-id").changes);
    expect(dates(values(now), at(4, 1, 0))).toEqual(dates(values(cut), at(4, 1, 0)));
    const over = [{ ...tue, value: { ...tue.value, count: 1 } }, thu];
    expect(deleteLater(over, "2024-02-15").map((c) => c.id)).toEqual([thu.id]);
  });
});

describe("the form's weekdays", () => {
  const tue = { ...newDraft(at(2, 6, 9)), date: "2024-02-06", repeat: "weekly" as const };

  it("has that of its date, and puts the date on the next one when that is taken out", () => {
    expect(weekdaysOf(tue)).toBe("2");
    const both = { ...tue, ...withWeekday(tue, 4) };
    expect([weekdaysOf(both), both.date]).toEqual(["24", "2024-02-06"]);
    expect(withWeekday(both, 2)).toEqual({ date: "2024-02-08", on: "" });
    // The last one stays.
    expect(withWeekday(tue, 2)).toEqual({ date: "2024-02-06", on: undefined });
    expect(weekdaysOf({ ...both, repeat: "monthly" })).toBe("");
  });

  it("puts another weekday in place of the old one when the date moves", () => {
    const both = { ...tue, on: "24" };
    expect(onDate(both, "2024-02-07")).toEqual({ date: "2024-02-07", lastDay: undefined, on: "34" });
    expect(onDate(both, "2024-02-08").on).toBe("24");
    expect(onDate(tue, "2024-02-07")).toEqual({ date: "2024-02-07", lastDay: undefined });
  });

  it("makes the same event whatever stands in it", () => {
    expect(eventOf({ ...draftOf(base), on: "24" }, base.host, [])).toEqual(base);
    expect(addDays(startOfDay(base.start), 2)).toBe(at(2, 8, 0));
  });
});
