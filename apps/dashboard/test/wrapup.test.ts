import { describe, expect, it } from "vitest";
import { finishedText, focusTimes, lengthWords, tickedOf } from "../src/core/finished";
import { TASKS_ASKED, buildWrap, dayAfter, dayOf, emptyRecord, firstTomorrow, notesDue, parseRecord, phaseOf, withNote, type WrapInput } from "../src/core/wrapup";

const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m).getTime();
const NOW = at(17);
const off = { installed: false };
const input = (over: Partial<WrapInput> = {}): WrapInput => ({ requests: { ok: true, requests: [] }, runs: off, focus: off, notes: off, board: off, schedule: off, ...over });
const said = (l: { text: string; note?: string }) => [l.text, l.note].filter(Boolean).join(" | ");
const finished = (i: WrapInput) => buildWrap(i, NOW).finished.map(said);
const focused = (i: WrapInput) => buildWrap(i, NOW).focused.map(said);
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

  it("calls a task finished that was marked done from this card today, also after a restart", () => {
    const b = board([task("a", { columnId: "ok" })], "ok"), moved = [{ id: "a", title: "Task a", kind: "done" as const, was: "2026-01-14", to: "", stamp: 1 }];
    expect(finished(input({ board: b, carried: [{ day: "2026-01-14", moved, left: [] }] }))).toEqual(["Task a"]);
    expect(finished(input({ board: b, carried: [{ day: "2026-01-13", moved, left: [] }] }))).toEqual(["Task a | in Shipped, changed today"]);
  });

  it("adds focus time up by task, beside the task when that is done and apart from what is finished when it is not", () => {
    const b = board([task("t", { columnId: "ok", title: "Launch plan" })], "ok");
    const f = focus(block("Launch plan, draft", 50, { linkedTaskId: "t" }), block("Other words", 50, { linkedTaskId: "t" }), block("Read", 25), block("read", 20), block("", 10), block("Yesterday", 25, { completedAt: new Date(at(23, 0, 13)).toISOString() }), null, { completedAt: "x" });
    const i = input({ board: b, focus: f, seenOpen: new Set(["t"]) });
    expect([finished(i), focused(i)]).toEqual([["Launch plan | 1 h 40 min of focus"], ["Read | 45 min", "Focus block | 10 min"]]);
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

  it("puts the time focused on a to-do beside it, not on a line of its own", () => {
    const notes = { installed: true, out: { todos: [{ noteId: "n1", note: "Volunteers", text: "Phone Rosa" }, { noteId: "n2", text: "Call Dana" }], more: false } };
    const i = input({ notes, focus: focus(block("Phone Rosa", 27), block("Call Dana", 25, { linkedTaskId: "t" })) });
    expect([finished(i), focused(i)]).toEqual([["Phone Rosa | to-do in Volunteers, 27 min of focus", "Call Dana | to-do"], ["Call Dana | 25 min"]]);
  });

  it("never calls a block for several quick things finished: it is time, and its to-dos say themselves which are ticked", () => {
    const notes = { installed: true, out: { todos: [{ noteId: "n1", note: "Errands", text: "Buy stamps" }], more: false } };
    const i = input({ notes, focus: focus(block("3 quick things", 45)) });
    expect([finished(i), focused(i)]).toEqual([["Buy stamps | to-do in Errands"], ["3 quick things | 45 min"]]);
    expect(finishedText(buildWrap(i, NOW), NOW)).toBe("Finished today, Wednesday, January 14\n- Buy stamps (to-do in Errands)\n\nFocus time\n- 3 quick things (45 min)");
    expect(finishedText(buildWrap(input({ focus: focus(block("3 quick things", 45)) }), NOW), NOW)).toBe("Focus time, Wednesday, January 14\n- 3 quick things (45 min)");
  });

  it("copies as plain text, every line, with no mark of a title turning into a heading or a to-do", () => {
    const b = board([task("a", { columnId: "ok", title: "# Send [the] invoice" }), task("b", { columnId: "ok", title: "- [ ] Tidy up" })], "ok");
    const text = finishedText(buildWrap(input({ board: b, seenOpen: new Set(["a"]) }), NOW), NOW);
    expect(text).toBe("Finished today, Wednesday, January 14\n- Send [the] invoice\n- Tidy up (in Shipped, changed today)");
  });
});

describe("what is open, and tomorrow", () => {
  it("says a task once when the first thing tomorrow is the time set aside for it", () => {
    const day = (...events: object[]) => ({ installed: true, out: { events } }), ferry = { title: "Task a", start: "2026-01-15T08:00", private: true }, due = (id: string) => task(id, { due: "2026-01-15" });
    const lines = (tasks: unknown[], ...events: object[]) => tomorrow(input({ board: board(tasks), schedule: day(...events) }))?.map((l) => l.replace(/^\S*8:00\S*(?: AM)?: /, ""));
    expect(lines([due("a")], ferry)).toEqual(["Task a | Due tomorrow"]);
    expect(lines([due("a"), due("b"), due("c")], ferry, { title: "Standup", start: "2026-01-15T09:00" })).toEqual(["Task a | Due tomorrow, 1 more after it", "2 more tasks due tomorrow"]);
    // Somebody else's event of that name is not the person's time for it.
    expect(lines([due("a")], { ...ferry, private: undefined })).toEqual(["Task a", "1 task due tomorrow"]);
    expect(lines([due("b")], ferry)).toEqual(["Task a", "1 task due tomorrow"]);
  });

  it("opens the first event of tomorrow by the day Schedule names it by, which can be another one where its clock is kept", () => {
    const first = (day?: string) => buildWrap(input({ schedule: { installed: true, out: { events: [{ id: "e1", title: "Standup", start: "2026-01-15T21:00", end: "2026-01-15T21:30", ...(day ? { day } : {}) }] } } }), NOW).tomorrow?.lines[0]?.open;
    expect(first("2026-01-16")).toMatchObject({ params: { eventId: "e1", day: "2026-01-16" } });
    expect(first()).toMatchObject({ params: { eventId: "e1", day: "2026-01-15" } });
  });

  it("names the to-dos in Notes that were for today in one line, and none that are for later or may not be shown", () => {
    const notes = { installed: true, out: { todos: [], more: false } };
    const todo = (text: string, due: string, noteId = "n1") => ({ noteId, note: "Errands", text, due, open: `3:${text}` });
    const waits = (todos: unknown[], n: object = notes) => buildWrap(input({ notes: n as typeof notes, dated: { todos } }), NOW).waits;
    expect(waits([todo("Pay the deposit", "2026-01-13"), todo("Call the baker", "2026-01-14"), todo("Buy tape", "2026-01-15")]))
      .toEqual([{ id: "todos", icon: "note", text: "2 to-dos due in Notes", note: "Pay the deposit, Call the baker", open: { app: "dev.mini.notes", view: "main", params: { noteId: "n1" } } }]);
    expect(waits([todo("Call the baker", "2026-01-14")])[0]).toMatchObject({ text: "1 to-do due in Notes", open: { params: { noteId: "n1", todo: "3:Call the baker" } } });
    expect(waits([todo("A", "2026-01-14"), todo("B", "2026-01-14", "n2")])[0]?.open).toEqual({ app: "dev.mini.notes", view: "main" });
    expect([waits([todo("A", "2026-01-15")]), waits([todo("A", "2026-01-14")], { ...notes, hidden: true }), waits([todo("A", "2026-01-14")], off), buildWrap(input({ notes, dated: null }), NOW).waits]).toEqual([[], [], [], []]);
  });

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

  it("starts tomorrow with the first event that has a time, and says a whole day as one", () => {
    const whole = (title: string) => ({ title, start: "2026-01-15T00:00", end: "2026-01-16T00:00" }), sync = { title: "Sync", start: "2026-01-15T09:30", end: "2026-01-15T10:00" };
    const lines = (...events: object[]) => tomorrow(input({ schedule: { installed: true, out: { events } } }));
    expect(lines(whole("Diwali"), sync, { ...sync, title: "Review", start: "2026-01-15T11:00", end: "2026-01-15T12:00" })?.[0]).toMatch(/^9:30\sAM: Sync \| 1 more after it, all day: Diwali$/);
    expect(lines(whole("Diwali"))).toEqual(["All day: Diwali"]);
    expect(lines(whole("Diwali"), whole("Leave"))).toEqual(["All day: Diwali | 1 more all day"]);
    // Midnight itself is a time like any other when the event does not last the day.
    expect(lines({ title: "Launch", start: "2026-01-15T00:00", end: "2026-01-15T01:00" })?.[0]).toMatch(/^12:00\sAM: Launch$/);
  });

  it("leaves an event of other people out of the person's tomorrow", () => {
    const theirs = { title: "Interview", start: "2026-01-15T08:00", end: "2026-01-15T09:00", mine: false }, mine = { title: "Sync", start: "2026-01-15T09:30", end: "2026-01-15T10:00", mine: true };
    const of = (...events: object[]) => buildWrap(input({ schedule: { installed: true, out: { events } } }), NOW).tomorrow;
    expect(of(theirs, mine)?.lines.map(said)).toEqual([expect.stringMatching(/^9:30\sAM: Sync$/)]);
    expect(of(theirs)).toEqual({ lines: [], empty: "Nothing on your schedule tomorrow." });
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
    // Written on a Friday for Monday: the weekend does not see it, Monday and every day after does.
    const friday = { ...emptyRecord(), notes: withNote([], "2026-01-16", "Call Dana", "2026-01-19") };
    expect([17, 18, 19, 20].map((d) => notesDue(friday, at(9, 0, d)).length)).toEqual([0, 0, 1, 1]);
    expect(parseRecord(friday)).toEqual(friday);
    expect(withNote([], "2026-01-14", "a", "2026-01-15")).toEqual([{ day: "2026-01-14", text: "a" }]); // simply the next day
    expect(parseRecord({ notes: [{ day: "2026-01-14", text: "a", from: "soon" }, { day: "2026-01-13", text: "b", from: "2026-01-02" }] }).notes).toEqual([{ day: "2026-01-13", text: "b" }, { day: "2026-01-14", text: "a" }]);
    r = { ...r, notes: withNote(r.notes, "2026-01-14", "") };
    expect(r.notes).toEqual([]);
    expect(parseRecord({ from: 3, doneOn: "today", notes: [null, { day: "x", text: "a" }, { day: "2026-01-02", text: "b" }, { day: "2026-01-01", text: 4 }] })).toEqual({ from: 16, doneOn: "", notes: [{ day: "2026-01-02", text: "b" }] });
    expect(parseRecord("junk")).toEqual(emptyRecord());
  });
});
