// What a day leaves for a check-in: which meetings, focus blocks and to-dos become lines, and what is never told.
import { describe, expect, it } from "vitest";
import { dueCandidates, focusCandidates, lengthWords, lookFrom, meetingCandidates, meetingDays, nextWorkingDay, tickedCandidates } from "../src/yourDay";

const at = (day: number, h = 0, m = 0) => new Date(2026, 11, day, h, m).getTime();
/** Thursday 24 December 2026, half past ten. */
const NOW = at(24, 10, 30), OFF = [6, 7];
const p2 = (n: number) => String(n).padStart(2, "0");
const stamp = (day: number, h: number, m = 0) => `2026-12-${p2(day)}T${p2(h)}:${p2(m)}`;
const event = (title: string, day: number, h: number, minutes = 30, more: object = {}) =>
  ({ title, start: stamp(day, h), end: stamp(day, h + Math.floor(minutes / 60), minutes % 60), day: `2026-12-${p2(day)}`, ...more });
const clock = (h: number, m = 0) => new Date(2026, 11, 24, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
const rows = (events: unknown[], o: { since?: number; shared?: boolean; now?: number; answer?: object } = {}) =>
  meetingCandidates({ events, ...(o.shared ? { own: true } : {}), ...o.answer }, { now: o.now ?? NOW, since: o.since ?? at(17), shared: o.shared ?? false, off: OFF });
const lines = (...a: Parameters<typeof rows>) => rows(...a)?.map(c => [c.bucket, c.title]);

describe("meetings", () => {
  it("puts finished ones under Done, and the rest of today and the next working day's first under Today", () => {
    expect(lines([event("Design review", 24, 9), event("Budget check", 24, 11), event("Standup", 25, 9), event("Supplier call", 25, 14), event("Yoga", 26, 9)])).toEqual([
      ["done", "Met: Design review"], ["today", `Budget check at ${clock(11)}`], ["today", `Standup tomorrow at ${clock(9)}`], ["today", `Supplier call tomorrow at ${clock(14)}`]]);
  });
  it("goes over the days off to the next working day, and names it", () => {
    const friday = at(25, 16), monday = new Date(2026, 11, 28).toLocaleDateString(undefined, { weekday: "long" });
    expect(new Date(nextWorkingDay(friday, OFF)).getDate()).toBe(28);
    expect(lines([event("Party", 26, 9), event("Standup", 28, 9)], { now: friday })).toEqual([["today", `Standup on ${monday} at ${clock(9)}`]]);
  });
  it("goes back to the last check-in and says which day, and is asked for no more than two weeks", () => {
    const list = [event("Before it", 23, 9), event("After it", 23, 16), event("This morning", 24, 9)];
    expect(rows(list, { since: at(23, 12) })?.map(c => [c.title, c.detail])).toEqual([["Met: After it", "Yesterday"], ["Met: This morning", "Today"]]);
    expect(lines(list, { since: at(24, 10) })).toEqual([]); // told, or left out, in the check-in from this morning
    expect(rows([event("Long ago", 12, 9)], { since: at(10) })?.[0]?.detail).toBe(new Date(at(12)).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
    expect(meetingDays(at(23, 12), NOW)).toEqual({ from: "2026-12-23", to: "2026-12-25" });
    expect(meetingDays(at(1), NOW).from).toBe("2026-12-10");
  });
  it("folds one title into one line", () => {
    const got = rows([event("Standup", 22, 9), event("standup", 23, 9), event("Interview", 24, 11), event("Interview", 24, 15), event("Interview", 25, 9)], { since: at(21, 18) });
    expect(got?.map(c => [c.title, c.detail])).toEqual([["Met: Standup", "2 times"], [`Interview at ${clock(11)} and ${clock(15)}`, "Later today"]]);
  });
  it("gives no hour to something that runs for days, and says what is on now", () => {
    expect(rows([{ title: "Offsite", start: stamp(23, 9), end: stamp(25, 17) }, event("Call", 24, 10, 45)])?.map(c => [c.title, c.detail])).toEqual([["Offsite", "On now"], [`Call at ${clock(10)}`, "On now"]]);
  });
  it("leaves out busy and untitled events without a trace", () => {
    const got = rows([event("A private event", 24, 9, 30, { busy: true }), event("Therapy", 24, 8, 30, { busy: true }), event("An event", 24, 11), event("  ", 24, 12), event("Design review", 24, 9)]);
    expect(got?.map(c => c.title)).toEqual(["Met: Design review"]);
    expect(JSON.stringify(got)).not.toMatch(/Therapy|private|event/i);
  });
  it("never tells an Only me event in a team workspace, even when Schedule may give its title", () => {
    const secret = event("Therapy", 24, 9, 30, { private: true });
    expect(lines([secret, event("Design review", 24, 9)], { shared: true, answer: { private: true } })).toEqual([["done", "Met: Design review"]]);
    expect(lines([secret])).toEqual([["done", "Met: Therapy"]]); // the person's own workspace, where nobody else reads it
  });
  it("in a team workspace takes only an answer that is about this person's events", () => {
    expect(rows([event("Board prep", 24, 9)], { shared: true, answer: { own: undefined } })).toBeNull();
  });
  it("keeps only the title and the time", () => {
    const got = rows([event("Design review", 24, 9, 30, { id: "e1", people: ["Sam"], host: "Rico", notes: "Bring it", link: "https://meet.example.com" })]);
    expect(got).toEqual([{ key: "schedule:met:design review", source: "schedule", bucket: "done", title: "Met: Design review", detail: "Today" }]);
  });
  it("takes odd answers as no answer", () => {
    for (const bad of [null, "x", [], {}, { events: "x" }, { events: [], problem: "Mini is locked." }]) expect(meetingCandidates(bad, { now: NOW, since: 0, shared: false })).toBeNull();
    expect(lines([null, 3, { title: 4 }, { title: "No time" }, { title: "Ends first", start: stamp(24, 9), end: stamp(24, 8) }])).toEqual([]);
  });
});

describe("time focused", () => {
  const block = (title: string, focusedMin: unknown, completedAt = new Date(NOW).toISOString()) => ({ id: `${title}${String(focusedMin)}`, title, focusedMin, completedAt });
  it("puts blocks of one title together with the total", () => {
    expect(focusCandidates({ digests: [block("Launch plan", 50), block("Email", 25), block("launch plan ", 50.4)] }, at(17), NOW)?.map(c => [c.title, c.detail]))
      .toEqual([["Launch plan, 1 h 40 min focused", "2 focus blocks"], ["Email, 25 min focused", "1 focus block"]]);
  });
  it("counts only the time since the last check-in, and says when it goes back past today", () => {
    const list = { digests: [block("Plan", 30), block("Plan", 40, new Date(at(23, 15)).toISOString()), block("Plan", 99, new Date(at(22)).toISOString())] };
    expect(focusCandidates(list, at(23, 12), NOW)?.map(c => [c.title, c.detail])).toEqual([["Plan, 1 h 10 min focused", "2 focus blocks, since yesterday"]]);
  });
  it("says no time it was not told", () => {
    expect(focusCandidates({ digests: [block("Plan", "long")] }, at(17), NOW)?.[0]?.title).toBe("Plan");
    expect([0, 45, 60, 100, 120].map(lengthWords)).toEqual(["0 min", "45 min", "1 h", "1 h 40 min", "2 h"]);
  });
});

describe("to-dos from Notes", () => {
  const todo = (text: string, due?: string) => ({ id: text, noteId: "n1", note: "Launch plan", text, due, open: "2:x" });
  it("offers ticked ones under Done and due ones under Today, today's first", () => {
    expect(tickedCandidates({ todos: [todo("Book the room"), todo("book the room")] })).toEqual([{ key: "todo:done:n1:book the room", source: "notes", bucket: "done", title: "Book the room", detail: "Ticked, from “Launch plan”" }]);
    const due = dueCandidates({ todos: [todo("Order badges", "2026-12-22"), todo("Send slides", "2026-12-24"), todo("Later", "2026-12-30"), todo("No date")] }, NOW);
    expect(due?.map(c => [c.bucket, c.title])).toEqual([["today", "Send slides"], ["today", "Order badges"]]);
    expect(due?.[0]?.detail).toBe("Due today, from “Launch plan”");
    expect(due?.[1]?.detail).toMatch(/^Was due .*22.*, from “Launch plan”$/);
  });
  it("takes odd answers as no answer", () => {
    for (const bad of [null, [], { todos: 3 }]) { expect(tickedCandidates(bad)).toBeNull(); expect(dueCandidates(bad, NOW)).toBeNull(); }
    expect(tickedCandidates({ todos: [null, 3, { text: "x" }, { noteId: "n" }] })).toEqual([]);
  });
  it("asks for ticks since the last check-in, at most two weeks back, and never from later than now", () => {
    expect(lookFrom(at(20, 9), NOW)).toBe(at(20, 9));
    expect(lookFrom(at(1), NOW)).toBe(at(10));
    expect(lookFrom(at(30), NOW)).toBe(NOW);
  });
});
