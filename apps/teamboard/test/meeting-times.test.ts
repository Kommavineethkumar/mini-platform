// When the meetings on a task are: how Schedule's answer is read, when an event is called gone, and the words.
import { describe, expect, it } from "vitest";
import { linkOf, type Work, type WorkLink } from "../src/linkedWork";
import { dueSaid, linkNow, meetingIds, readMeetings, whenSaid, whenWords, type Meeting } from "../src/meetingTimes";
import { privateLinkOf } from "../src/privateWork";

/** December 2026: the 23rd is a Wednesday. */
const TODAY = "2026-12-23", NOW = new Date(2026, 11, 23, 9, 30).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const slot = (start: number, end: number): Meeting => { const d = new Date(start); return { title: "Design review", repeats: false, stamp: "", start, end, day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }; };
const link = (eventId: string, added = 1000): WorkLink => {
  const work: Work = { from: "schedule", title: "Old title", back: { eventId, day: "2026-12-01" } }, l = linkOf("t1", work, added);
  if (!l) throw new Error("no link");
  return l;
};
const note = linkOf("t1", { from: "notes", title: "Launch notes", back: { noteId: "n1" } }, 1);
const said = (l: WorkLink, event: Record<string, unknown>, asOf: unknown = 2000) => readMeetings({ events: [{ id: "e1", ...event }], asOf }, [l]).get(l.key);
const TIME = { title: "Design review", start: "2026-12-24T14:00", end: "2026-12-24T15:00", repeats: true };

describe("reading the answer", () => {
  it("asks about events only, once each", () => {
    expect(meetingIds([link("e1"), ...(note ? [note] : []), link("e2"), { ...link("e1"), key: "other" }])).toEqual(["e1", "e2"]);
  });
  it("takes the time and the title of now, and opens on that day; what is kept stays", () => {
    const l = link("e1"), times = readMeetings({ events: [{ id: "e1", ...TIME }], asOf: 0 }, [l]);
    expect(times.get(l.key)).toMatchObject({ title: "Design review", day: "2026-12-24", start: at(24, 14), end: at(24, 15), repeats: true });
    expect(linkNow(l, times)).toMatchObject({ key: l.key, title: "Design review", back: { eventId: "e1", day: "2026-12-24" } });
    expect([l.title, l.back]).toEqual(["Old title", { eventId: "e1", day: "2026-12-01" }]);
    if (note) expect(linkNow(note, times)).toBe(note);
  });
  it("calls an event gone only when this device's schedule goes on to after it was linked", () => {
    expect(said(link("e1"), { gone: true })).toBe("gone");
    for (const asOf of [999, 0, null, "2000"]) expect(said(link("e1"), { gone: true }, asOf)).toBeUndefined();
  });
  it("gives a link only this person sees its time too, but never says that its event is gone: it may be an Only me event", () => {
    const l = privateLinkOf("t1", { app: "dev.mini.schedule", title: "Dentist", back: { view: "main", params: { eventId: "e1", day: "2026-12-01" } } }, 1000);
    const file = privateLinkOf("t1", { app: "dev.mini.files", title: "plan.md", back: { view: "main", params: { path: "e1" } } }, 1000);
    if (!l || !file) throw new Error("no link");
    expect(meetingIds([l, file, link("e1")])).toEqual(["e1"]);
    const times = readMeetings({ events: [{ id: "e1", ...TIME }], asOf: 0 }, [l, file]);
    expect([...times.keys()]).toEqual([l.key]);
    expect(linkNow(l, times)).toMatchObject({ key: l.key, title: "Design review", back: { view: "main", params: { eventId: "e1", day: "2026-12-24" } } });
    expect(readMeetings({ events: [{ id: "e1", gone: true }], asOf: 2000 }, [l]).size).toBe(0);
  });
  it("says nothing for an answer it cannot read, or one about something else", () => {
    for (const e of [{}, { start: "tomorrow", end: "2026-12-24T15:00" }, { ...TIME, end: TIME.start }, { ...TIME, id: "e2" }]) expect(said(link("e1"), e)).toBeUndefined();
    for (const out of [null, {}, { events: "x" }, { events: [null, 4] }]) expect(readMeetings(out, [link("e1")]).size).toBe(0);
  });
});

describe("the words", () => {
  const words = (start: number, end: number) => whenWords(slot(start, end), TODAY, NOW);
  it("say when it is next, as a person would", () => {
    expect(words(at(23, 14), at(23, 15))).toBe("Today 2 – 3 PM");
    expect(words(at(23, 9), at(23, 10))).toBe("Today 9 – 10 AM");
    expect(words(at(24, 9, 30), at(24, 10))).toBe("Tomorrow 9:30 – 10 AM");
    expect(words(at(25, 11), at(25, 12, 30))).toBe("Fri 11 AM – 12:30 PM");
    expect(words(at(31, 14), at(31, 15))).toBe("Thu, Dec 31, 2 – 3 PM");
  });
  it("say whole days without a clock, and only the start of one that ends on another day", () => {
    expect(words(at(25, 0), at(26, 0))).toBe("Fri");
    expect(words(at(25, 0), at(28, 0))).toBe("Fri – Sun");
    expect(words(at(30, 0), at(31, 0))).toBe("Wed, Dec 30");
    expect(words(at(25, 22), at(26, 2))).toBe("Fri 10 PM");
    expect(words(at(22, 0), at(25, 0))).toBe("On now");
  });
  it("say when it was, once it is over", () => {
    expect(words(at(23, 8), at(23, 9))).toBe("Was today");
    expect(words(at(22, 14), at(22, 15))).toBe("Was yesterday");
    expect(words(at(15, 14), at(15, 15))).toBe("Was Tue, Dec 15");
    expect(whenWords(slot(at(15, 14), at(15, 15)), "2027-01-04", new Date(2027, 0, 4).getTime())).toBe("Was Tue, Dec 15, 2026");
  });
  it("stand beside the title: the time, that it is gone, or the app alone", () => {
    expect(whenSaid({ ...slot(at(23, 14), at(23, 15)), repeats: true }, "Schedule", TODAY, NOW)).toBe("Today 2 – 3 PM · repeats");
    expect(whenSaid("gone", "Schedule", TODAY, NOW)).toBe("No longer on the schedule");
    expect(whenSaid(undefined, "Schedule", TODAY, NOW)).toBe("Schedule");
  });
});

describe("the line about the due date", () => {
  const review = slot(at(24, 14), at(24, 15)), demo = { ...slot(at(29, 14), at(29, 15)), title: "Demo" }, over = { ...slot(at(22, 14), at(22, 15)), title: "Kickoff" };
  const line = (due: string, ...all: (Meeting | "gone")[]) => dueSaid(new Map(all.map((m, i) => [String(i), m] as const)), due, TODAY, NOW);
  it("goes by the soonest meeting still ahead", () => {
    expect(line("2026-12-23", demo, review, "gone")).toEqual({ title: "Design review", said: "is after the due date" });
    expect(line("2026-12-24", demo, review)).toEqual({ title: "Design review", said: "is on the day it is due" });
    expect(line("2026-12-25", demo, review)).toBeNull();
    expect(line("2026-12-20", over, demo)).toMatchObject({ title: "Demo" });
  });
  it("is not there without a due date, a meeting ahead, or a time", () => {
    for (const due of ["", "soon"]) expect(line(due, review)).toBeNull();
    expect([line("2026-12-20", over), line("2026-12-20", "gone"), line("2026-12-20")]).toEqual([null, null, null]);
  });
});
