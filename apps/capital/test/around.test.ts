// The day's events around the hours: what a day says of them, how free time is cut, what folds away, and where hours are laid.
import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { type Busy, countWords, dayTaken, eventsOn, folded, keptClear, lengthWords, spanWords, startIn, takenMinutes } from "../src/day/around";
import { readEvents } from "../src/day/read";
import { freeGaps, freeWords, rangeWords, timeline, toMinutes } from "../src/dayTime";
import { type Idea, layOut, openStarts, shiftChoices } from "../src/planDay";

const DAY = "2026-12-24", at = (time: string, day = DAY) => new Date(`${day}T${time}:00`).getTime(), m = (t: string) => toMinutes(t) as number;
const plain = (s: string) => s.replace(/\u00a0/g, " ");
const event = (from: string, to: string, title = "Design review", meeting: true | undefined = true) => ({ title, start: at(from), end: at(to), ...(meeting ? { meeting } : {}) });
const busy = (from: string, to: string, title = "Design review"): Busy => ({ start: m(from), end: m(to), title, meeting: true });
const hour = (id: string, startTime: string): Row => ({ id, date: DAY, startTime, intention: id, status: "planned" });

describe("a day's events", () => {
  it("are held to the day they touch", () => {
    const night = { title: "Night train", start: at("22:00", "2026-12-23"), end: at("02:30") };
    expect(eventsOn([event("15:00", "15:45"), night], DAY)).toEqual([{ start: 0, end: 150, title: "Night train" }, busy("15:00", "15:45")]);
    expect(eventsOn([night], "2026-12-23")).toEqual([{ start: 1320, end: 1440, title: "Night train" }]);
    expect(eventsOn([night], "2026-12-25")).toEqual([]);
  });
  it("are counted as meetings only when Schedule says all of them are", () => {
    const read = readEvents({ events: [{ title: "Standup", kind: "meeting", start: `${DAY}T09:00`, end: `${DAY}T09:15` }, { title: "A private event", busy: true, start: `${DAY}T11:00`, end: `${DAY}T12:00` }] });
    expect(countWords(eventsOn(read, DAY))).toBe("2 events");
    expect(countWords(eventsOn(read.slice(0, 1), DAY))).toBe("1 meeting");
    // One of the person's own ("Dentist") has nobody else in it.
    expect(countWords(eventsOn(readEvents({ events: [{ title: "Dentist", kind: "meeting", private: true, start: `${DAY}T09:00`, end: `${DAY}T09:15` }] }), DAY))).toBe("1 event");
  });
  it("take the time two of them share once", () => {
    const day = [event("09:00", "10:00"), event("09:30", "10:30"), event("13:00", "14:00")];
    expect(takenMinutes(eventsOn(day, DAY))).toBe(150);
    expect(dayTaken(day, DAY)).toEqual({ count: "3 meetings", long: "2\u00a0h\u00a030\u00a0min" });
    expect(dayTaken(day, "2026-12-25")).toBeNull();
    expect([45, 120, 61].map((n) => plain(lengthWords(n)))).toEqual(["45 min", "2 h", "1 h 1 min"]);
  });
  it("say their time as one range", () => {
    expect(plain(spanWords(m("15:00"), m("15:45")))).toBe("3:00 – 3:45 PM");
    expect(plain(spanWords(m("11:30"), m("12:15")))).toBe("11:30 AM – 12:15 PM");
    expect(plain(spanWords(m("22:00"), 1440))).toBe("10:00 PM – 12:00 AM");
  });
  it("fold past the first five: what is still to come stays, then what was last", () => {
    const seven = ["08", "09", "10", "11", "13", "15", "16"].map((h) => busy(`${h}:00`, `${h}:30`, h));
    expect(folded(seven.slice(0, 5), 0)).toMatchObject({ more: 0 });
    expect(folded(seven, m("10:10"))).toMatchObject({ more: 2, shown: ["10", "11", "13", "15", "16"].map((title) => ({ title })) });
    expect(folded(seven, m("14:00")).shown.map((e) => e.title)).toEqual(["10", "11", "13", "15", "16"]);
    expect(folded(seven, m("07:00")).shown.map((e) => e.title)).toEqual(["08", "09", "10", "11", "13"]);
  });
});

describe("the timeline with events in it", () => {
  const words = (rows: ReturnType<typeof timeline>) => rows.map((r) => plain(r.kind === "hour" ? `hour ${r.hour.id}` : r.kind === "gap" ? `${rangeWords(r.gap)} ${freeWords(r.gap)}` : r.kind === "event" ? `event ${r.event.title}${r.over ? " over" : ""}` : r.kind === "more" ? `more ${r.count}` : "now"));
  it("cuts the free time around them, and an event is never an hour", () => {
    expect(words(timeline([hour("mail", "13:00")], DAY, m("12:40"), [busy("15:00", "15:45"), busy("10:00", "10:30", "Standup")]))).toEqual([
      "event Standup over", "now", "hour mail", "2:00 PM – 3:00 PM 1 free hour", "event Design review", "3:45 PM – 6:00 PM 2 free hours",
    ]);
  });
  it("shows them on a day with no hour yet, and is as before without any", () => {
    expect(words(timeline([], DAY, m("08:30"), [busy("09:00", "17:30")]))).toEqual(["event Design review"]);
    expect(timeline([], DAY, m("08:30"))).toEqual([]);
    expect(words(timeline([hour("a", "09:00")], DAY, m("08:00")))).toEqual(["8:00 AM – 9:00 AM 1 free hour", "hour a", "10:00 AM – 6:00 PM 8 free hours"]);
  });
  it("counts the ones that are folded away when it cuts the free time", () => {
    const six = ["08", "09", "10", "11", "12", "14"].map((h) => busy(`${h}:00`, `${h}:50`, h));
    const rows = words(timeline([], DAY, m("07:00"), six));
    expect(rows.at(-1)).toBe("more 1");
    expect(rows).not.toContain("event 14");
    expect(rows).toContain("2:50 PM – 6:00 PM 3 free hours");
    expect(words(timeline([], DAY, m("07:00"), six, true))).toContain("event 14");
  });
  it("starts an hour after an event at a round time when the hour still fits", () => {
    const events = [busy("15:00", "15:45")];
    expect(startIn({ start: m("15:45"), end: m("18:00") }, events)).toBe(m("16:00"));
    expect(startIn({ start: m("15:45"), end: m("16:50") }, events)).toBe(m("15:45"));
    expect(startIn({ start: m("10:15"), end: m("12:00") }, events)).toBe(m("10:15"));
    expect(freeGaps([], m("14:30"), m("18:00"), events)).toEqual([{ start: m("15:45"), end: m("18:00") }]);
  });
});

describe("laying the day out around them", () => {
  const events = [busy("10:00", "11:00"), busy("14:00", "14:45"), busy("19:00", "20:00", "Dinner")];
  const put = (key: string, prefer?: number) => ({ idea: { key, title: key, ...(prefer === undefined ? {} : { prefer }) } satisfies Idea, category: "Learning", start: null });
  it("uses only hours that are free on both", () => {
    expect(openStarts([hour("a", "12:00")], DAY, m("08:30"), events)).toEqual(["09:00", "11:00", "13:00", "15:00", "16:00", "17:00"].map(m));
    // An old hour that is taken by an event today goes to the first free one.
    expect(layOut([put("x", m("14:00")), put("y")], [], DAY, m("08:30"), events).map((p) => p.start)).toEqual([m("09:00"), m("11:00")]);
  });
  it("lays one again when an event lands on it, and never offers a time that is taken", () => {
    const placed = [{ ...put("x"), start: m("14:00") }];
    expect(layOut(placed, [], DAY, m("08:30"), events)[0]?.start).toBe(m("09:00"));
    expect(shiftChoices(placed, "x", [], DAY, m("08:30"), events)).not.toContain(m("10:00"));
  });
  it("says what it keeps clear in the hours that are left", () => {
    expect(keptClear(events, m("09:00"), m("18:00"))).toBe("Keeps 2 meetings clear.");
    expect(keptClear(events, m("12:00"), m("18:00"))).toBe("Keeps 1 meeting clear.");
    expect(keptClear(events, m("15:00"), m("18:00"))).toBe("");
  });
});
