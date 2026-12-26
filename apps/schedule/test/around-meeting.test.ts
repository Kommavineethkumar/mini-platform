// Around a meeting, minute by minute on a clock the test sets: the Notes button and last time's to-dos on the reminder card, and
// the one card after a meeting. The worker's own tick runs against a stand-in for the host and for Notes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { collabScopeKey } from "@mini/types";
import worker from "../src/worker";
import { AFTER_SHOWN_MS, afterCard, asksAfter, meetingOf, noteOfReview, notesActionId, notesOfAction, reviewView, withAsked } from "../src/aroundMeeting";
import { meetingId } from "../src/meetingNotes";
import { expandEvents, type ScheduleEvent } from "../src/model";
import manifest from "../manifest.json";

const MIN = 60_000;
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const me = { id: "me-1", name: "Mia" }, rico = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "meeting", start: on(5, 10), end: on(5, 10, 45), host: rico, attendees: [me], ...o });
const TEAM = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule/e/`;
const ONLY_ME = "collab/v1/p/schedule-private/e/", PERSONAL = "collab/v1/p/schedule/e/";
const STORE = "schedule.reminders.sent.v1";
const FIND = "notes.meeting.find.v1", START = "notes.meeting.start.v1";

type Said = { note?: { noteId: string; openTodos: number; decisions?: number }; last?: { noteId: string; day: string; openTodos: number; stays?: boolean } };
type Card = { op: string; id: string; title?: string; subtitle?: string; actions?: { id: string; label: string }[]; expanded?: { body: string } };
function desk(events: Record<string, ScheduleEvent>, o: { settings?: Record<string, unknown>; notes?: Record<string, Said>; actions?: string[]; personal?: boolean } = {}) {
  const kv = new Map<string, unknown>([["schedule.reminders.me.v1", [me.id]], ...Object.entries(events).map(([k, value]) => [k, { value, seq: 1 }] as [string, unknown])]);
  const cards: Card[] = [], asked: unknown[] = [];
  const state = { settings: o.settings ?? { meetingReminders: true }, notes: o.notes ?? {}, actions: o.actions ?? [FIND, START], refuse: false, fail: false, lists: 0 };
  const ctx = {
    context: o.personal ? { workspace: "local:home" } : { account: "acc", org: "org", workspace: "ws1" },
    get settings() { return state.settings; }, log: vi.fn(),
    cap: async (cap: string, op: string, a: Record<string, unknown>) => {
      if (cap === "actions.invoke") { state.lists++; return { actions: state.actions.map((id) => ({ id })) }; }
      if (cap === "notify") { if (state.refuse) throw new Error("no"); if (op === "activity") cards.push(a as unknown as Card); return {}; }
      if (cap !== "storage.kv") return {};
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
      if (op === "set") { kv.set(String(a.key), structuredClone(a.value)); return {}; }
      return { value: structuredClone(kv.get(String(a.key))) };
    },
    invoke: async (action: string, input: { key: string }) => {
      expect(action).toBe(FIND);
      asked.push(input);
      if (state.fail) throw new Error("busy");
      return state.notes[input.key] ?? {};
    },
  } as never;
  const tick = async (now: number) => { vi.spyOn(Date, "now").mockReturnValue(now); await worker["schedule.reminder.tick.v1"](undefined, ctx); };
  /** Every minute from one time to another, as the host does. */
  const run = async (from: number, to: number) => { for (let t = from; t <= to; t += MIN) await tick(t); };
  return { kv, cards, asked, state, tick, run, started: () => cards.filter((c) => c.op === "start"), put: (k: string, value: ScheduleEvent) => kv.set(k, { value, seq: 2 }) };
}
const LEFT = { note: { noteId: "n_1", openTodos: 3 } };
const review = [{ id: "review.n_1", label: "Review" }];
const inZone = async (zone: string, run: () => Promise<void>) => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { await run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
afterEach(() => { vi.restoreAllMocks(); });

describe("before a meeting", () => {
  it("offers Join first, then Notes, and asks Notes once with the event's id and nothing else", async () => {
    const d = desk({ [`${TEAM}ev1`]: event({ link: "https://meet.example/x" }) });
    await d.run(on(5, 9, 50), on(5, 9, 59));
    expect(d.asked).toEqual([{ key: "ev1", before: on(5, 10) }]);
    expect(d.started()).toMatchObject([{ title: "Design review", subtitle: "With Rico", actions: [{ id: "join.ev1", label: "Join" }, { id: "notes.ev1.2024-02-05", label: "Notes" }] }]);
  });

  it("keeps Notes beside Join while the event is on", async () => {
    const d = desk({ [`${TEAM}ev1`]: event({ link: "https://meet.example/x" }) });
    await d.run(on(5, 9, 56), on(5, 10, 1));
    expect(d.cards.filter((c) => c.op === "update")).toMatchObject([{ title: "Your meeting is on", actions: [{ id: "join.ev1", label: "Join" }, { id: "notes.ev1.2024-02-05", label: "Notes" }] }]);
    const none = desk({ [`${TEAM}ev1`]: event() }, { actions: [] });
    await none.run(on(5, 9, 56), on(5, 10, 1));
    expect(none.cards.filter((c) => c.op === "update")).toMatchObject([{ actions: null }]);
  });

  // The host runs the worker where there is no `URL`: an event with a call was dropped there, with its reminder.
  it("reminds of an event with a call where the worker has no URL, and still drops one with a bad link", async () => {
    vi.stubGlobal("URL", undefined);
    try {
      const d = desk({ [`${TEAM}ev1`]: event({ link: "https://meet.example/x?pwd=1#a" }), [`${TEAM}bad`]: event({ title: "Bad", link: "http://meet.example/x" }), [`${TEAM}none`]: event({ title: "None", link: "https://" }) });
      await d.tick(on(5, 9, 56));
      expect(d.started()).toMatchObject([{ title: "Design review", subtitle: "With Rico", actions: [{ label: "Join" }, { label: "Notes" }] }]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("says what last time left open on the second line, and who is coming and what Notes does in the details", async () => {
    const d = desk({ [`${TEAM}ev1`]: event({ repeat: "weekly" }) }, { notes: { "ev1@2024-02-12": { last: { noteId: "n_0", day: "2024-02-05", openTodos: 2 } } } });
    await d.tick(on(12, 9, 56));
    expect(d.asked).toEqual([{ key: "ev1@2024-02-12", series: "ev1", before: on(12, 10) }]);
    expect(d.started()).toMatchObject([{ subtitle: "2 to-dos still open from last time", expanded: { body: "With Rico. Notes brings the to-dos along." }, actions: [{ id: "notes.ev1.2024-02-12", label: "Notes" }] }]);
  });

  it("does not say to-dos come along when they can't, says one as one, and counts other events", async () => {
    const d = desk({ [`${TEAM}ev1`]: event({ repeat: "weekly" }), [`${TEAM}ev2`]: event({ title: "Other", start: on(12, 10), end: on(12, 11) }) },
      { notes: { "ev1@2024-02-12": { last: { noteId: "n_0", day: "2024-02-05", openTodos: 1, stays: true } } } });
    await d.tick(on(12, 9, 56));
    expect(d.started()).toMatchObject([{ subtitle: "1 to-do still open from last time · +1 more", expanded: { body: "With Rico." } }]);
  });

  it("keeps the card as it was without Notes, with a Notes that fails, and for time set aside for a task", async () => {
    const before = { [`${TEAM}ev1`]: event() };
    const none = desk(before, { actions: [] }), broken = desk(before);
    broken.state.fail = true;
    for (const d of [none, broken]) {
      await d.tick(on(5, 9, 56));
      expect(d.started()).toHaveLength(1);
      expect(d.started()[0]).toMatchObject({ title: "Design review", subtitle: "With Rico" });
      expect(d.started()[0]).not.toHaveProperty("actions");
    }
    expect(none.asked).toEqual([]);
    const block = desk({ [`${ONLY_ME}b`]: event({ about: { app: "dev.mini.teamboard", task: "t1", title: "Write" } }) });
    await block.tick(on(5, 9, 56));
    expect(block.started()[0]).not.toHaveProperty("actions");
    expect(block.asked).toEqual([]);
  });

  it("shows the reminder without waiting for a Notes that hangs", async () => {
    const d = desk({ [`${TEAM}ev1`]: event() });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      d.state.notes = new Proxy({}, { get: () => new Promise(() => {}) });
      const done = d.tick(on(5, 9, 56));
      await vi.advanceTimersByTimeAsync(3000);
      await done;
    } finally { vi.useRealTimers(); }
    expect(d.started()).toMatchObject([{ title: "Design review" }]);
  });

  it("PRIVACY: an Only me event and a personal one get the button, still without a title, and each names its note as the screen does", async () => {
    const secret = event({ title: "Hidden diagnosis", host: { id: "u7", name: "Dr Quill" }, link: "https://meet.example/x" });
    const mine = desk({ [`${ONLY_ME}ev1`]: secret }), home = desk({ [`${PERSONAL}ev1`]: secret }, { personal: true });
    await mine.tick(on(5, 9, 56)); await home.tick(on(5, 9, 56));
    expect(mine.asked).toEqual([{ key: "me:ev1", before: on(5, 10) }]);
    expect(home.asked).toEqual([{ key: "ev1", before: on(5, 10) }]);
    expect(mine.started()).toMatchObject([{ title: "A private event", subtitle: "Starting soon", actions: [{ id: "notes.me.ev1.2024-02-05", label: "Notes" }] }]);
    expect(home.started()).toMatchObject([{ title: "A private event", actions: [{ id: "notes.ev1.2024-02-05", label: "Notes" }] }]);
    for (const word of ["Hidden", "Quill", "meet.example"]) expect(JSON.stringify([mine.cards, home.cards, mine.kv.get(STORE)])).not.toContain(word);
  });
});

describe("after a meeting", () => {
  it("shows one calm card when its notes have open to-dos, once, and takes it down by itself", async () => {
    const d = desk({ [`${TEAM}ev1`]: event() }, { notes: { ev1: LEFT } });
    await d.run(on(5, 10, 1), on(5, 10, 44));
    expect(d.asked).toEqual([]);
    await d.run(on(5, 10, 45), on(5, 12, 50));
    expect(d.asked).toHaveLength(1);
    expect(d.started()).toMatchObject([{ id: "meeting-reminder", title: "Design review has ended", subtitle: "3 to-dos in its notes", actions: review }]);
    expect(d.cards.map((c) => c.op)).toEqual(["start", "end"]);
    expect(d.kv.get(STORE)).toEqual({ sent: {}, asked: { ev1: on(5, 10, 45) } });
  });

  it("says decisions when no to-do is open, and nothing for a note with neither, no note, or no Notes", () => {
    const [o] = expandEvents([{ id: "ev1", value: event(), private: false, readOnly: true }], { start: on(5, 0), end: on(6, 0) });
    if (!o) throw new Error("no event");
    const said = (openTodos: number, decisions: number) => afterCard(o, { note: { noteId: "n_1", openTodos, decisions } })?.subtitle;
    expect(said(1, 2)).toBe("1 to-do in its notes");
    expect(said(0, 1)).toBe("1 decision in its notes");
    expect(said(0, 0)).toBeUndefined();
    expect(afterCard(o, {})).toBeNull();
    expect(afterCard(o, null)).toBeNull();
    const long = afterCard({ ...o, value: event({ title: "x".repeat(120) }) }, LEFT);
    expect(long?.title).toMatch(/x has ended$/);
    expect(long?.title.length).toBe(80);
  });

  it("asks once and stays quiet when nothing was left, when Notes is not here and when Notes fails", async () => {
    const quiet = desk({ [`${TEAM}ev1`]: event() }), none = desk({ [`${TEAM}ev1`]: event() }, { actions: [] }), broken = desk({ [`${TEAM}ev1`]: event() });
    broken.state.fail = true;
    for (const d of [quiet, none, broken]) { await d.run(on(5, 10, 45), on(5, 11, 45)); expect(d.cards).toEqual([]); expect(d.state.lists).toBe(1); }
    expect(quiet.asked).toHaveLength(1);
    expect(none.asked).toEqual([]);
  });

  it("asks only about the person's own events, and never about time set aside for a task", async () => {
    const d = desk({ [`${TEAM}other`]: event({ attendees: [] }), [`${ONLY_ME}b`]: event({ about: { app: "dev.mini.teamboard", task: "t1", title: "Write" } }) }, { notes: { other: LEFT, "me:b": LEFT } });
    await d.run(on(5, 10, 45), on(5, 11));
    expect(d.asked).toEqual([]);
    expect(d.cards).toEqual([]);
  });

  it("PRIVACY: an Only me event is not named", async () => {
    const d = desk({ [`${ONLY_ME}ev1`]: event({ title: "Hidden diagnosis" }) }, { notes: { "me:ev1": LEFT } });
    await d.tick(on(5, 10, 45));
    expect(d.started()).toMatchObject([{ title: "A private event has ended", subtitle: "3 to-dos in its notes" }]);
    expect(JSON.stringify([d.cards, d.kv.get(STORE)])).not.toContain("Hidden");
  });

  it("waits while another event is about to start, and never has two cards", async () => {
    const d = desk({ [`${TEAM}ev1`]: event(), [`${TEAM}ev2`]: event({ title: "Standup", start: on(5, 10, 52), end: on(5, 11, 10) }) }, { notes: { ev1: LEFT } });
    await d.run(on(5, 10, 45), on(5, 10, 51));
    expect(d.started().map((c) => c.title)).toEqual(["Standup"]);
    expect(d.asked).toEqual([expect.objectContaining({ key: "ev2" })]);
    // The card of the event that began stays with the time left; the one about the first meeting waits until that is over.
    await d.run(on(5, 10, 52), on(5, 11, 9));
    expect(d.started().map((c) => c.title)).toEqual(["Standup"]);
    await d.run(on(5, 11, 10), on(5, 11, 11));
    expect(d.started().map((c) => c.title)).toEqual(["Standup", "Design review has ended"]);
    expect(d.cards.map((c) => c.op).filter((op) => op !== "update")).toEqual(["start", "end", "start"]);
    expect(new Set(d.cards.map((c) => c.id)).size).toBe(1);
  });

  it("gives its place to the reminder of an event added since", async () => {
    const d = desk({ [`${TEAM}ev1`]: event() }, { notes: { ev1: LEFT } });
    await d.tick(on(5, 10, 45));
    d.put(`${TEAM}ev2`, event({ title: "Call", start: on(5, 10, 50), end: on(5, 11) }));
    await d.run(on(5, 10, 46), on(5, 10, 49));
    expect(d.started().map((c) => c.title)).toEqual(["Design review has ended", "Call"]);
    expect(d.kv.get(STORE)).toMatchObject({ asked: { ev1: on(5, 10, 45) }, shown: on(5, 10, 50) });
    expect(d.kv.get(STORE)).not.toHaveProperty("after");
  });

  it("shows two that ended together one after the other", async () => {
    const d = desk({ [`${TEAM}a`]: event({ title: "One" }), [`${TEAM}b`]: event({ title: "Two" }) }, { notes: { a: LEFT, b: { note: { noteId: "n_2", openTodos: 1 } } } });
    await d.run(on(5, 10, 45), on(5, 10, 45) + AFTER_SHOWN_MS - MIN);
    expect(d.started().map((c) => c.title)).toEqual(["One has ended"]);
    await d.tick(on(5, 10, 45) + AFTER_SHOWN_MS);
    expect(d.started().map((c) => c.title)).toEqual(["One has ended", "Two has ended"]);
  });

  it("still asks when Mini slept over the end, for two hours, and the latest first", async () => {
    const events = { [`${TEAM}ev1`]: event(), [`${TEAM}ev0`]: event({ title: "Earlier", start: on(5, 9), end: on(5, 10) }) };
    const woke = desk(events, { notes: { ev1: LEFT, ev0: LEFT } });
    await woke.tick(on(5, 11, 50));
    expect(woke.started().map((c) => c.title)).toEqual(["Design review has ended"]);
    const late = desk(events, { notes: { ev1: LEFT } });
    await late.tick(on(5, 12, 45));
    expect(late.asked).toEqual([]);
  });

  it("knows a repeating event's own evening, over midnight", async () => {
    const d = desk({ [`${TEAM}late`]: event({ repeat: "daily", start: on(1, 23), end: on(2, 0, 30) }) }, { notes: { "late@2024-02-05": LEFT } });
    await d.tick(on(6, 0, 29));
    expect(d.asked).toEqual([]);
    await d.run(on(6, 0, 30), on(6, 3));
    expect(d.asked).toEqual([{ key: "late@2024-02-05", series: "late", before: on(5, 23) }]);
    expect(d.started()).toHaveLength(1);
    // The next evening is another meeting.
    await d.tick(on(7, 0, 31));
    expect(d.asked).toHaveLength(2);
  });

  it("holds when clocks go forward and back", async () => {
    // New York: 2024-03-10 has no 2:00 to 3:00, 2024-11-03 has 1:00 to 2:00 twice.
    await inZone("America/New_York", async () => {
      for (const [m, day] of [[2, 10], [10, 3]] as const) {
        const start = new Date(2024, m, day - 7, 1, 30).getTime(), end = new Date(2024, m, day - 7, 3, 15).getTime(), key = `ev1@2024-${m === 2 ? "03" : "11"}-${String(day).padStart(2, "0")}`;
        const d = desk({ [`${TEAM}ev1`]: event({ repeat: "weekly", start, end }) }, { notes: { [key]: LEFT } });
        const ends = new Date(2024, m, day, 3, 15).getTime();
        await d.tick(ends - MIN);
        expect(d.asked).toEqual([]);
        await d.run(ends, ends + 130 * MIN);
        expect(d.asked).toEqual([{ key, series: "ev1", before: new Date(2024, m, day, 1, 30).getTime() }]);
        expect(d.started()).toHaveLength(1);
      }
    });
  });

  it("does not ask again when the event is made longer after the card", async () => {
    const d = desk({ [`${TEAM}ev1`]: event() }, { notes: { ev1: LEFT } });
    await d.tick(on(5, 10, 45));
    d.put(`${TEAM}ev1`, event({ end: on(5, 11, 30) }));
    await d.run(on(5, 11), on(5, 13, 40));
    expect(d.asked).toHaveLength(1);
    expect(withAsked({ ev1: on(5, 10) }, ["b"], on(6, 10, 1))).toEqual({ b: on(6, 10, 1) });
  });

  it("does not try again every minute when the card is refused", async () => {
    const d = desk({ [`${TEAM}ev1`]: event() }, { notes: { ev1: LEFT } });
    d.state.refuse = true;
    await d.run(on(5, 10, 45), on(5, 10, 55));
    expect(d.asked).toHaveLength(1);
  });

  it("can be turned off alone, which also takes down the card that is up", async () => {
    const d = desk({ [`${TEAM}ev1`]: event(), [`${TEAM}ev2`]: event({ title: "Lunch", start: on(5, 13), end: on(5, 14) }) }, { notes: { ev1: LEFT } });
    await d.tick(on(5, 10, 45));
    d.state.settings = { meetingReminders: true, meetingNotesAfter: false };
    await d.tick(on(5, 10, 46));
    expect(d.cards.map((c) => c.op)).toEqual(["start", "end"]);
    await d.tick(on(5, 12, 56));
    expect(d.started().map((c) => c.title)).toEqual(["Design review has ended", "Lunch"]);
    await d.run(on(5, 14), on(5, 14, 5));
    expect(d.started()).toHaveLength(2);
    const off = desk({ [`${TEAM}ev1`]: event() }, { settings: { meetingReminders: false }, notes: { ev1: LEFT } });
    await off.tick(on(5, 10, 45));
    expect(off.cards).toEqual([]);
  });
});

describe("the names it goes by", () => {
  const occ = (value: ScheduleEvent, isPrivate: boolean, id = "ev1") => {
    const [o] = expandEvents([{ id, value, private: isPrivate, readOnly: true }], { start: on(5, 0), end: on(6, 0) });
    if (!o) throw new Error("no event");
    return o;
  };
  it("is the key the event's dialog gives, for an event of either kind", () => {
    for (const value of [event(), event({ repeat: "weekly", count: 9 })]) for (const onlyMe of [true, false]) expect(meetingOf(occ(value, onlyMe), onlyMe)).toEqual(meetingId("ev1", onlyMe, value, "2024-02-05"));
  });
  it("fits an action id, comes back from it, and nothing else does", () => {
    const uuid = "123e4567-e89b-42d3-a456-426614174000", id = notesActionId(occ(event(), true, uuid), true);
    expect(id?.length).toBeLessThanOrEqual(64);
    expect(notesOfAction(id)).toEqual({ id: uuid, onlyMe: true, day: "2024-02-05" });
    expect(notesOfAction("notes.me.2024-02-05")).toEqual({ id: "me", onlyMe: false, day: "2024-02-05" });
    expect(notesActionId(occ(event(), false, "x".repeat(60)), false)).toBeNull();
    expect(notesActionId(occ(event(), false, "A_B"), false)).toBeNull();
    for (const bad of ["notes.ev1", "join.ev1", "notes..2024-02-05", "review.n_1", 5, undefined]) expect(notesOfAction(bad)).toBeNull();
    expect(noteOfReview("review.n_1")).toBe("n_1");
    for (const bad of ["review.x", "review.n_1/..", "notes.ev1.2024-02-05", null]) expect(noteOfReview(bad)).toBeNull();
    expect(reviewView("n_1", 5)).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1", board: true, at: 5 } });
  });
  it("is a setting that is on until it is turned off", () => {
    const setting = manifest.settings.find((s) => s.key === "meetingNotesAfter");
    expect(setting).toMatchObject({ type: "boolean", default: true, title: "Ask about notes after a meeting" });
    expect([asksAfter({}), asksAfter(undefined), asksAfter({ [setting?.key ?? ""]: false })]).toEqual([true, true, false]);
  });
});
