import { describe, expect, it } from "vitest";
import { dayNote, finishedText, focusTimes, heldOf, lengthWords, tickedOf } from "../src/core/finished";
import { TASKS_ASKED, buildWrap, dayAfter, dayOf, emptyRecord, firstTomorrow, notesDue, parseRecord, phaseOf, withNote, type WrapInput } from "../src/core/wrapup";

const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m).getTime();
const NOW = at(17);
const off = { installed: false };
const input = (over: Partial<WrapInput> = {}): WrapInput => ({ requests: { ok: true, requests: [] }, runs: off, focus: off, notes: off, board: off, schedule: off, ...over });
const said = (l: { text: string; note?: string }) => [l.text, l.note].filter(Boolean).join(" | ");
const finished = (i: WrapInput) => buildWrap(i, NOW).finished.map(said);
const tomorrow = (i: WrapInput) => buildWrap(i, NOW).tomorrow?.lines.map(said);
const task = (id: string, o: Record<string, unknown>) => ({ id, title: `Task ${id}`, columnId: "todo", due: null, updatedAt: at(9), ...o });
const board = (tasks: unknown[], doneColumn?: string) => ({ installed: true, out: { board: { columns: [{ id: "todo", name: "To do" }, { id: "ok", name: "Shipped" }, { id: "old", name: "Archive" }], ...(doneColumn ? { doneColumn } : {}) }, tasks } });
const block = (title: string, focusedMin: number, o: Record<string, unknown> = {}) => ({ id: `${title}${focusedMin}`, title, focusedMin, completedAt: new Date(at(10)).toISOString(), ...o });
const focus = (...digests: unknown[]) => ({ installed: true, out: { digests } });

describe("what got done", () => {
  it("leaves out apps that are not installed, tomorrow with them, and has a kind word for a day without a record", () => {
    const w = buildWrap(input(), NOW);
    expect([w.finished, w.settle, w.waits, w.tomorrow, w.notes]).toEqual([[], [], [], null, []]);
    expect(w.finishedEmpty).toBe("Nothing is recorded as finished today. A lot of good work leaves no record here.");
    expect(w.openEmpty).toBe("Nothing was left open for today.");
  });

  it("calls a task finished today only when it was open earlier today, and says no more than changed of any other", () => {
    const b = board([task("a", { columnId: "ok" }), task("b", { columnId: "ok", updatedAt: at(9, 0, 13) }), task("p", { columnId: "ok" }), task("s", { columnId: "ok" }), task("c", { columnId: "old" })], "ok");
    const picks = { day: "2026-01-14", tasks: [{ id: "p", done: true }] };
    expect(finished(input({ board: b, picks, seenOpen: new Set(["s"]) }))).toEqual(["Task p", "Task s", "Task a | in Shipped, changed today"]);
    // Yesterday's picks say nothing about today. With no configured column the last one is the done column, as the Board says.
    expect(finished(input({ board: board([task("p", { columnId: "old" })]), picks: { ...picks, day: "2026-01-13" } }))).toEqual(["Task p | in Archive, changed today"]);
  });

  it("adds focus time up by task, beside the task when that is done and on its own when it is not", () => {
    const b = board([task("t", { columnId: "ok", title: "Launch plan" })], "ok");
    const f = focus(block("Launch plan, draft", 50, { linkedTaskId: "t" }), block("Other words", 50, { linkedTaskId: "t" }), block("Read", 25), block("read", 20), block("", 10), block("Yesterday", 25, { completedAt: new Date(at(23, 0, 13)).toISOString() }), null, { completedAt: "x" });
    expect(finished(input({ board: b, focus: f, seenOpen: new Set(["t"]) }))).toEqual(["Launch plan | 1 h 40 min of focus", "Read | 45 min of focus", "Focus block | 10 min of focus"]);
    expect([lengthWords(45), lengthWords(120), lengthWords(61)]).toEqual(["45 min", "2 h", "1 h 1 min"]);
    expect(focusTimes({ digests: 4 }, "2026-01-14")).toBeNull();
  });

  it("lists to-dos ticked today with their note, and agent runs that ended today, at least when the list may be cut", () => {
    const run = (status: string, endedAt?: number, startedAt = at(9)) => ({ status, startedAt, endedAt });
    const notes = { installed: true, out: { todos: [{ noteId: "n1", note: "Groceries", text: "Buy stamps" }, { noteId: "n2", text: "Call Dana" }, 7], more: false } };
    expect(finished(input({ notes, runs: { installed: true, out: { runs: [run("done", at(10)), run("done", at(23, 0, 13)), run("error", at(11)), run("waiting")] } } }))).toEqual(["Buy stamps | to-do in Groceries", "Call Dana | to-do", "1 agent run finished"]);
    expect(finished(input({ runs: { installed: true, out: { runs: Array.from({ length: 20 }, () => run("done", at(10))) } } }))).toEqual(["At least 20 agent runs finished"]);
    expect(tickedOf({})).toBeNull();
  });

  it("copies as plain text, every line, with no mark of a title turning into a heading or a to-do", () => {
    const b = board([task("a", { columnId: "ok", title: "# Send [the] invoice" }), task("b", { columnId: "ok", title: "- [ ] Tidy up" })], "ok");
    const text = finishedText(buildWrap(input({ board: b, seenOpen: new Set(["a"]) }), NOW).finished, NOW);
    expect(text).toBe("Finished today, Wednesday, January 14\n- Send [the] invoice\n- Tidy up (in Shipped, changed today)");
  });
});

describe("the whole day", () => {
  const day = { events: [
    { title: "Stand-up", start: "2026-01-14T09:30", end: "2026-01-14T09:45", day: "2026-01-14" },
    { title: "Doctor", start: "2026-01-14T12:00", end: "2026-01-14T12:30", day: "2026-01-14", private: true },
    { title: "Busy", start: "2026-01-14T13:00", end: "2026-01-14T14:00", day: "2026-01-14", busy: true },
    { title: "Somebody else's", start: "2026-01-14T13:00", end: "2026-01-14T14:00", day: "2026-01-14", mine: false },
    { title: "Later", start: "2026-01-14T18:00", end: "2026-01-14T19:00", day: "2026-01-14" },
    { title: "Review", start: "2026-01-15T10:00", end: "2026-01-15T11:00", day: "2026-01-15" },
  ], now: "2026-01-14T17:00", truncated: false };
  const all = input({
    board: board([task("a", { columnId: "ok" }), task("t1", { due: "2026-01-14", title: "Order proofs" })], "ok"), seenOpen: new Set(["a"]), schedule: { installed: true, out: day }, focus: focus(block("Poster", 25)),
    notes: { installed: true, out: { todos: [{ noteId: "n1", note: "Groceries", text: "Buy stamps" }] } }, written: { items: [{ id: "n1", title: "Groceries", time: at(11) }, { id: "n2", title: "Autumn fair", time: at(12) }, { id: "n3", title: "Old", time: at(12, 0, 13) }] },
  });
  it("has the events that are over and the notes written in, each once, and counts them in one line", () => {
    const w = buildWrap(all, NOW);
    expect(w.finished.map((l) => l.text)).toEqual(["Task a", "Buy stamps", "Stand-up", "Doctor", "Poster", "Autumn fair"]);
    expect(w.sum).toBe("2 tasks, 2 events, 25 min of focus and 1 note");
    expect(buildWrap(input(), NOW).sum).toBe("");
    expect(heldOf({ events: [{ title: "Whole day", start: "2026-01-14T00:00", end: "2026-01-15T00:00" }, 4, null] }, at(23))).toEqual([]);
  });
  it("leaves an Only me event out of what is copied or kept", () => {
    const w = buildWrap(all, NOW);
    expect(finishedText(w.finished, NOW)).not.toContain("Doctor");
    const n = dayNote({ finished: w.finished, left: w.settle.map((i) => i.title), next: ["10:00 AM: Review"], one: "Call Dana" }, NOW);
    expect(n.title).toBe("Wednesday, January 14");
    expect(n.text).not.toContain("Doctor");
    expect(n.text).toMatch(/^# Wednesday, January 14\n\n## Done\n- Task a\n- Buy stamps \(to-do in Groceries\)\n- Stand-up \(.*15 min\)\n[\s\S]*\n\n## Goes on\n- Order proofs\n\n## Tomorrow\n- \[ \] Call Dana\n- 10:00 AM: Review$/);
    expect(dayNote({ finished: [], left: [], next: [], one: " " }, NOW).text).toBe("# Wednesday, January 14");
  });
});

describe("what is open, and tomorrow", () => {
  it("has the person's tasks for today to settle, and what waits for them beside it", () => {
    const b = board([task("t1", { due: "2026-01-14" }), task("t2", { due: "2026-01-10" }), task("t5", { due: "2026-01-15" }), task("t6", { due: "2026-01-14", columnId: "ok" })], "ok");
    const w = buildWrap(input({ board: b, runs: { installed: true, out: { runs: [{ status: "waiting" }] } }, requests: { ok: true, requests: [{ id: "r", kind: "action", summary: "x", risk: "low", createdAt: 1 }] } }), NOW);
    expect(w.settle.map((i) => i.id)).toEqual(["t1", "t2"]);
    expect(w.settle[0]?.open).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    expect(w.waits.map(said)).toEqual(["1 request waiting for your decision", "1 agent run waiting for you"]);
    expect(w.tomorrow?.lines.map(said)).toEqual(["1 task due tomorrow"]);
  });

  it("says when the board holds more than was read", () => {
    const many = board(Array.from({ length: TASKS_ASKED }, (_, i) => task(`x${i}`, { due: i ? "2026-01-14" : "2026-01-15" })), "ok");
    const w = buildWrap(input({ board: many }), NOW);
    expect(w.settle).toHaveLength(TASKS_ASKED - 1);
    expect(w.tomorrow?.lines.map(said)).toEqual(["At least 1 task due tomorrow"]);
    expect(w.notes).toEqual(["The board holds more tasks than could be read, so some may be missing here."]);
  });

  it("names the first event that starts tomorrow, not one that is still running", () => {
    const out = { events: [{ title: "Conference", start: "2026-01-13T09:00" }, { title: "Late", start: "2026-01-15T15:00" }, { title: "A private event", busy: true, start: "2026-01-15T09:30" }] };
    expect(firstTomorrow(out, NOW)).toMatchObject({ at: at(9, 30, 15), title: "A private event", busy: true, more: 1 });
    const schedule = { installed: true, out };
    expect(tomorrow(input({ schedule }))?.[0]).toMatch(/A private event \| 1 more after it$/);
    const next = { kind: "timeline" as const, items: [{ title: "Dentist", time: at(9, 30, 15) }] };
    expect(tomorrow(input({ schedule, next }))?.[0]).toMatch(/Dentist/);
    expect(buildWrap(input({ schedule: { installed: true, out: { events: [] } } }), NOW).tomorrow).toEqual({ lines: [], empty: "Nothing on your schedule tomorrow." });
  });

  it("opens the one thing a line is about, and the app when it is about several", () => {
    const opens = (i: WrapInput) => { const w = buildWrap(i, NOW); return Object.fromEntries([...w.waits, ...(w.tomorrow?.lines ?? [])].map((l) => [l.id, l.open])); };
    const run = (id: string) => ({ id, status: "waiting", startedAt: at(9) }), ask = (id: string) => ({ id, kind: "action", summary: "x", risk: "low" as const, createdAt: at(9) });
    const events = [{ id: "e1", title: "Dentist", start: "2026-01-15T09:30" }];
    const one = opens(input({ requests: { ok: true, requests: [ask("q1")] }, runs: { installed: true, out: { runs: [run("r1")] } }, board: board([task("t5", { due: "2026-01-15" })], "ok"), schedule: { installed: true, out: { events } } }));
    expect(one).toEqual({
      requests: { app: "core", view: "requests", params: { request: "q1" } }, waiting: { app: "dev.mini.agent", view: "run", params: { runId: "r1" } },
      "due-tomorrow": { app: "dev.mini.teamboard", view: "main", params: { task: "t5" } }, first: { app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2026-01-15" } },
    });
    const two = opens(input({ requests: { ok: true, requests: [ask("q1"), ask("q2")] }, runs: { installed: true, out: { runs: [run("r1"), run("r2")] } } }));
    expect(two).toEqual({ requests: { app: "core", view: "requests" }, waiting: { app: "dev.mini.agent", view: "main" } });
  });

  it("does not call tomorrow empty when Schedule says it could not read all its events", () => {
    const w = buildWrap(input({ schedule: { installed: true, out: { events: [], incomplete: true } } }), NOW);
    expect(w.tomorrow?.empty).toBe("No event found for tomorrow.");
    expect(w.notes).toEqual(["Schedule holds more events than could be read, so one may be missing here."]);
  });

  it("says what could not be read, or has not answered yet, instead of calling it nothing", () => {
    const bad = { installed: true, error: "Stopped." };
    const w = buildWrap(input({ focus: bad, runs: bad, board: { installed: true, out: "?" }, notes: { installed: true, waiting: true }, schedule: { installed: true, out: { events: [], problem: "Mini is locked. Unlock it, then ask again." } } }), NOW);
    expect(w.tomorrow).toBeNull();
    expect(w.notes).toEqual(["Couldn't read Board: Its answer could not be read.", "Couldn't read Focus and Agent: Stopped.", "Couldn't read Schedule: Mini is locked. Unlock it, then ask again.", "Still waiting for Notes."]);
    expect([w.finishedEmpty, w.openEmpty]).toEqual(["Nothing to list yet. Not every app could be read.", "Nothing to list. Not every app could be read."]);
    expect(buildWrap(input({ focus: { ...focus(block("Secret", 25)), hidden: true } }), NOW)).toMatchObject({ finished: [], notes: ["Hidden while someone else may be looking: Focus."] });
  });

  it("survives answers of the wrong shape", () => {
    for (const out of [null, 1, [], {}, { runs: [null, 3], tasks: [null], board: {}, digests: [null], todos: [3], events: [null, { start: "soon" }] }]) {
      const s = { installed: true, out };
      expect(() => buildWrap(input({ focus: s, runs: s, notes: s, board: s, schedule: s, picks: out }), NOW)).not.toThrow();
    }
  });
});

describe("when it shows and what is kept", () => {
  it("counts days on the calendar, across clock changes and month ends", () => {
    for (const [y, m, d] of [[2026, 2, 28], [2026, 9, 24], [2026, 11, 31], [2028, 1, 28]]) {
      const t = new Date(y, m, d, 23, 59).getTime();
      expect(dayAfter(t)).toBe(dayOf(new Date(y, m, d + 1, 0, 1).getTime()));
    }
  });

  it("opens at its hour, ends at midnight, folds for the day only", () => {
    const r = emptyRecord();
    expect([at(15, 59), at(16), at(23, 59), at(0, 0, 15)].map((t) => phaseOf(r, t))).toEqual(["not-yet", "open", "open", "not-yet"]);
    const done = { ...r, doneOn: dayOf(NOW) };
    expect([phaseOf(done, NOW), phaseOf(done, at(17, 0, 15))]).toEqual(["folded", "open"]);
    expect(phaseOf({ ...r, from: 18 }, NOW)).toBe("not-yet");
  });

  it("keeps the line until ticked, shows it from the next day, and reads storage strictly", () => {
    let r = { ...emptyRecord(), notes: withNote([], dayOf(NOW), "  Call   Dana ") };
    expect(notesDue(r, NOW)).toEqual([]);
    expect(notesDue(r, at(8, 0, 15))).toEqual([{ day: "2026-01-14", text: "Call Dana" }]);
    r = { ...r, notes: withNote(r.notes, "2026-01-14", "") };
    expect(r.notes).toEqual([]);
    expect(parseRecord({ from: 3, doneOn: "today", notes: [null, { day: "x", text: "a" }, { day: "2026-01-02", text: "b" }, { day: "2026-01-01", text: 4 }] })).toEqual({ from: 16, doneOn: "", notes: [{ day: "2026-01-02", text: "b" }] });
    expect(parseRecord("junk")).toEqual(emptyRecord());
  });
});
