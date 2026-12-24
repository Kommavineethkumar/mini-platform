import { describe, expect, it, vi } from "vitest";
import { bringSaid, comesAlong, findNotes, lastSaid, meetingFacts, meetingId, occurrenceOn, othersOn, readFound, refusedSaid, startNotes, timesSaid, type NotesClient } from "../src/meetingNotes";
import { atMinute, startOfDay, type ScheduleEvent } from "../src/model";

const at = (day: string, time = "10:00") => new Date(`${day}T${time}:00`).getTime();
const me = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "review", start: at("2026-12-17"), end: at("2026-12-17", "10:45"), host: { id: "u2", name: "Asha" }, attendees: [me, { id: "u3", name: "Ben" }, { id: "name:ben", name: "ben " }], ...o });
const weekly = (o: Partial<ScheduleEvent> = {}) => event({ repeat: "weekly", ...o });

describe("which meeting it is", () => {
  it("is the event itself, or the event and the day for one that repeats, and Only me keeps its own mark", () => {
    expect(meetingId("e1", false, event(), "2026-12-17")).toEqual({ key: "e1", start: at("2026-12-17") });
    expect(meetingId("e1", false, weekly(), "2026-12-24")).toEqual({ key: "e1@2026-12-24", series: "e1", start: at("2026-12-24") });
    expect(meetingId("e1", true, weekly(), "2026-12-24")).toEqual({ key: "me:e1@2026-12-24", series: "me:e1", start: at("2026-12-24") });
  });
  it("is none on a day a repeating event skips or no longer falls on", () => {
    expect(meetingId("e1", false, weekly({ skipped: ["2026-12-24"] }), "2026-12-24")).toBeNull();
    expect(occurrenceOn(weekly(), "2026-12-25")).toBeNull();
    expect(occurrenceOn(weekly(), "nope")).toBeNull();
  });
  it("keeps the day it starts on for a meeting past midnight", () => {
    const late = weekly({ start: at("2026-12-17", "23:30"), end: at("2026-12-18", "00:30") });
    expect(meetingId("e1", false, late, "2026-12-24")).toEqual({ key: "e1@2026-12-24", series: "e1", start: at("2026-12-24", "23:30") });
    expect(occurrenceOn(late, "2026-12-24")?.end).toBe(at("2026-12-25", "00:30"));
    // The day after also shows its tail, but no meeting starts then.
    expect(occurrenceOn(late, "2026-12-25")).toBeNull();
  });
});

describe("what is sent", () => {
  it("is this occurrence, the others' names, the event's notes and the day and times in the reader's words, and nothing else", () => {
    const e = weekly({ notes: "Colours", link: "https://meet.example.com/x" });
    const id = meetingId("e1", false, e, "2026-12-24");
    if (!id) throw new Error("no meeting");
    const day = new Date(2026, 11, 24).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    expect(meetingFacts(id, e, "2026-12-24", me, false)).toEqual({
      key: "e1@2026-12-24", series: "e1", title: "Design review", start: at("2026-12-24"), end: at("2026-12-24", "10:45"),
      people: ["Asha", "Ben"], agenda: "Colours", dayText: day, timeText: "10:00 – 10:45",
    });
    expect(Object.keys(meetingFacts({ key: "e1", start: 0 }, event(), "2026-12-17", me, true) ?? {}).sort()).toEqual(["dayText", "end", "key", "people", "start", "timeText", "title"]);
  });
  it("names everyone but the person taking the notes, once", () => {
    expect(othersOn(event({ host: me, attendees: [{ id: "name:rico", name: "Rico" }] }), me)).toEqual([]);
    expect(othersOn(event({ attendees: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` })) }), me)).toHaveLength(31);
  });
  it("says a day as a day, and something longer with both ends", () => {
    const d = startOfDay(at("2026-12-24"));
    expect(timesSaid(at("2026-12-24"), at("2026-12-24", "13:00"), true)).toBe("10 AM – 1 PM");
    expect(timesSaid(d, atMinute(d, 1440), false)).toBe("All day");
    expect(timesSaid(at("2026-12-24"), at("2026-12-26", "12:00"), false)).toMatch(/24.*10:00.*26.*12:00/);
  });
});

describe("what Notes answers", () => {
  it("is read only when it is an answer", () => {
    expect(readFound({ note: { noteId: "n_a", openTodos: 2, text: "secret" }, last: { noteId: "n_b", day: "2026-12-17", openTodos: 1, stays: true } }))
      .toEqual({ note: { noteId: "n_a", openTodos: 2 }, last: { noteId: "n_b", day: "2026-12-17", openTodos: 1, stays: true } });
    expect(readFound({ note: { noteId: "../x" }, last: { noteId: "n_b", day: "2026-02-31", openTodos: -4 } })).toEqual({});
    for (const bad of [null, undefined, "x", []]) expect(readFound(bad)).toBeNull();
    expect(readFound({ bring: 2, lines: ["secret"] })).toEqual({ bring: 2 });
    for (const bring of [0, -1, "2", 1.5]) expect(readFound({ bring })).toEqual({});
  });
  it("says how many things to bring up until the meeting is over", () => {
    expect(bringSaid({ bring: 2 }, 10, 5)).toBe("2 things to bring up");
    expect(bringSaid({ bring: 1 }, 10, 5)).toBe("1 thing to bring up");
    expect([bringSaid({ bring: 2 }, 10, 10), bringSaid({}, 10, 5)]).toEqual(["", ""]);
  });
  const both = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
  const client = (actions: unknown, answer: unknown = {}): NotesClient => ({ actions: async () => (Array.isArray(actions) ? { actions } : actions), invoke: vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; }) });
  const id = { key: "e1", start: 5 };
  it("is not asked when Notes is not here or is an older one", async () => {
    for (const actions of [[], [{ id: "notes.create.v1" }], null, "x"]) {
      const c = client(actions);
      expect(await findNotes(c, id)).toBeNull();
      expect(c.invoke).not.toHaveBeenCalled();
    }
    expect(await findNotes(client(both, new Error("locked")), id)).toBeNull();
    const c = client(both);
    expect(await findNotes(c, id)).toEqual({});
    expect(c.invoke).toHaveBeenCalledWith("notes.meeting.find.v1", { key: "e1", before: 5 });
  });
  it("must name a note when one was made", async () => {
    const facts = { ...id, title: "t", end: 9, people: [], dayText: "d", timeText: "t" };
    await expect(startNotes(client(both, {}), facts, true, "ws")).rejects.toThrow();
    const c = client(both, { noteId: "n_a", created: true, moved: 2 });
    expect(await startNotes(c, facts, true, "ws")).toEqual({ noteId: "n_a", moved: 2 });
    expect(c.invoke).toHaveBeenCalledWith("notes.meeting.start.v1", { ...facts, carry: true, expectedWorkspace: "ws" });
  });
});

describe("the words", () => {
  const last = { noteId: "n_b", day: "2026-12-17", stays: false };
  const day = new Date(2026, 11, 17).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  it("say what last time left open and what a press does about it", () => {
    expect(lastSaid({ last: { ...last, openTodos: 2 } }, "2026-12-24")).toBe(`Last time, ${day}: 2 to-dos still open. They move to the new notes.`);
    expect(lastSaid({ last: { ...last, openTodos: 1 } }, "2026-12-24")).toBe(`Last time, ${day}: 1 to-do still open. It moves to the new notes.`);
    expect(lastSaid({ last: { ...last, openTodos: 0 } }, "2026-12-24")).toBe(`Last time, ${day}`);
    expect(lastSaid({ last: { ...last, openTodos: 0 } }, "2027-01-07")).toContain("2026");
    expect(lastSaid({}, "2026-12-24")).toBe("");
  });
  it("promise nothing when there are notes already or the to-dos stay where they are", () => {
    const note = { noteId: "n_a", openTodos: 0 };
    expect(lastSaid({ note, last: { ...last, openTodos: 2 } }, "2026-12-24")).toBe(`Last time, ${day}: 2 to-dos still open.`);
    expect(comesAlong({ last: { ...last, openTodos: 2, stays: true } })).toBe(false);
    expect(comesAlong({ last: { ...last, openTodos: 2 } })).toBe(true);
  });
  it("say why nothing opened", () => {
    expect(refusedSaid({ code: "request_denied" })).toBe("Schedule was not allowed to make a note in Notes.");
    expect(refusedSaid(new Error("x"))).toMatch(/Try again/);
  });
});
