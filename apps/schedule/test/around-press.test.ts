// Presses on Notes and Review on Schedule's card. The listener answers at once, as Join's does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindNoter, watchCardNotes, type Noter } from "../src/aroundPress";
import { notesOf, type MeetingFacts } from "../src/meetingNotes";
import { REMINDER_ACTIVITY_ID } from "../src/reminders";

const NOTES = "notes.me.ev1.2024-02-05";
function fake() {
  let hear: (e: { id: string; action: string }) => unknown = () => undefined;
  const openView = vi.fn(), end = vi.fn(async () => {}), say = vi.fn();
  watchCardNotes({ activities: { onAction: (fn: typeof hear) => { hear = fn; return () => {}; }, end }, ui: { openView } } as never, say, 30, 5);
  return { openView, end, say, press: (action: string, id: string = REMINDER_ACTIVITY_ID) => hear({ id, action }) };
}
const settle = () => new Promise((r) => setTimeout(r, 60));
afterEach(() => { bindNoter(null); });

describe("Review", () => {
  it("opens the note with Board's sheet and takes the card down", () => {
    const f = fake();
    expect(f.press("review.n_1")).toBeUndefined();
    expect(f.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1", board: true, at: expect.any(Number) } });
    expect(f.end).toHaveBeenCalledWith(REMINDER_ACTIVITY_ID, { dismissAfterMs: 0 });
  });
  it("ignores another card and anything that is not a note's id", () => {
    const f = fake();
    f.press("review.n_1", "other"); f.press("review.../x"); f.press("join.ev1");
    expect(f.openView).not.toHaveBeenCalled();
  });
});

describe("Notes", () => {
  it("waits for the schedule to be ready, then opens the note once for two presses, and leaves the card up", async () => {
    const f = fake();
    let ready = false;
    const noter = vi.fn<Noter>(async () => (ready ? { open: "n_9" } : null));
    bindNoter(noter);
    expect(f.press(NOTES)).toBeUndefined();
    f.press(NOTES);
    setTimeout(() => { ready = true; }, 8);
    await settle();
    expect(noter).toHaveBeenCalledWith({ id: "ev1", onlyMe: true, day: "2024-02-05" });
    expect(f.openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "main", params: { noteId: "n_9", write: true } }]]);
    expect(f.end).not.toHaveBeenCalled();
    expect(f.say).not.toHaveBeenCalled();
  });
  it("says why in one sentence, and never the error's own words", async () => {
    const f = fake();
    f.press(NOTES); await settle();
    expect(f.say).toHaveBeenLastCalledWith("Schedule is still opening. Try again in a moment.");
    bindNoter(async () => ({ message: "This event is not on your schedule any more." }));
    f.press(NOTES); await settle();
    expect(f.say).toHaveBeenLastCalledWith("This event is not on your schedule any more.");
    bindNoter(async () => { throw new Error("ENOENT secret"); });
    f.press(NOTES); await settle();
    expect(f.say).toHaveBeenLastCalledWith("Could not open the notes. Try again.");
    expect(f.openView).not.toHaveBeenCalled();
  });
});

describe("the note behind the button", () => {
  const m = { key: "ev1@2024-02-05", series: "ev1", start: 5 }, facts: MeetingFacts = { ...m, title: "Review", end: 9, people: [], dayText: "", timeText: "" };
  const notes = (find: unknown, start: () => unknown = () => ({ noteId: "n_2", moved: 0 })) => {
    const sent: [string, unknown][] = [];
    return { sent, actions: async () => ({ actions: [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }] }), invoke: async (a: string, i: unknown) => { sent.push([a, i]); return a === "notes.meeting.find.v1" ? find : start(); } };
  };
  it("is made as Take notes makes it: last time's to-dos come along only where they can", async () => {
    const some = notes({ last: { noteId: "n_1", day: "2024-01-29", openTodos: 2 } }), fixed = notes({ last: { noteId: "n_1", day: "2024-01-29", openTodos: 2, stays: true } });
    expect(await notesOf(some, m, () => facts, "ws")).toEqual({ open: "n_2" });
    await notesOf(fixed, m, () => facts, "ws");
    expect(some.sent[1]).toEqual(["notes.meeting.start.v1", { ...facts, carry: true, expectedWorkspace: "ws" }]);
    expect(fixed.sent[1]?.[1]).toMatchObject({ carry: false });
  });
  it("makes nothing for an event that is gone, and says so when Notes is gone or refuses", async () => {
    const n = notes({});
    expect(await notesOf(n, m, () => null, "ws")).toHaveProperty("message");
    expect(n.sent.map(([a]) => a)).toEqual(["notes.meeting.find.v1"]);
    expect(await notesOf({ ...n, actions: async () => ({ actions: [] }) }, m, () => facts, "ws")).toEqual({ message: "Notes did not answer. Check that it is installed, then try again." });
    expect(await notesOf(notes({}, () => { throw new Error("busy"); }), m, () => facts, "ws")).toMatchObject({ message: expect.stringContaining("Try again") });
  });
});
