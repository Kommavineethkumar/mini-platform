import { describe, expect, it } from "vitest";
import { TASKS_ASKED, buildWrap, dayAfter, dayOf, emptyRecord, firstTomorrow, notesDue, parseRecord, phaseOf, withNote, type WrapInput } from "../src/core/wrapup";

const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m).getTime();
const NOW = at(17);
const off = { installed: false };
const input = (over: Partial<WrapInput> = {}): WrapInput => ({ requests: { ok: true, requests: [] }, runs: off, focus: off, board: off, schedule: off, ...over });
const words = (i: WrapInput, id: string) => buildWrap(i, NOW).sections.find((s) => s.id === id)?.lines.map((l) => [l.text, l.note].filter(Boolean).join(" | "));
const task = (id: string, o: Record<string, unknown>) => ({ id, title: `Task ${id}`, columnId: "todo", due: null, updatedAt: at(9), ...o });
const board = (tasks: unknown[], doneColumn?: string) => ({ installed: true, out: { board: { columns: [{ id: "todo", name: "To do" }, { id: "ok", name: "Shipped" }, { id: "old", name: "Archive" }], ...(doneColumn ? { doneColumn } : {}) }, tasks } });

describe("what the wrap-up says", () => {
  it("leaves out apps that are not installed, tomorrow with them", () => {
    const w = buildWrap(input(), NOW);
    expect(w.sections.map((s) => [s.id, s.lines.length])).toEqual([["done", 0], ["open", 0]]);
    expect(w.notes).toEqual([]);
  });

  it("counts focus blocks and runs that ended today, and says at least when the list may be cut", () => {
    const run = (status: string, endedAt?: number, startedAt = at(9)) => ({ status, startedAt, endedAt });
    const focus = { installed: true, out: { totals: { completed: 3, focusedMinutes: 75 } } };
    expect(words(input({ focus, runs: { installed: true, out: { runs: [run("done", at(10)), run("done", at(23, 0, 13)), run("error", at(11)), run("waiting")] } } }), "done"))
      .toEqual(["3 focus blocks finished | 75 minutes", "1 agent run finished"]);
    expect(words(input({ runs: { installed: true, out: { runs: Array.from({ length: 20 }, () => run("done", at(10))) } } }), "done")).toEqual(["At least 20 agent runs finished"]);
  });

  it("claims only that a task in the done column changed today", () => {
    const b = board([task("a", { columnId: "ok" }), task("b", { columnId: "ok", updatedAt: at(9, 0, 13) }), task("c", { columnId: "old" })], "ok");
    expect(words(input({ board: b }), "done")).toEqual(["1 task in Shipped, changed today"]);
    // With no configured column the last one is the done column, as the Board says.
    expect(words(input({ board: board([task("c", { columnId: "old" })]) }), "done")).toEqual(["1 task in Archive, changed today"]);
  });

  it("lists what is due or overdue, oldest first, three and then a count, each opening its task", () => {
    const b = board([task("t1", { due: "2026-01-14" }), task("t2", { due: "2026-01-10" }), task("t3", { due: "2026-01-14" }), task("t4", { due: "2026-01-14" }), task("t5", { due: "2026-01-15" }), task("t6", { due: "2026-01-14", columnId: "ok" })], "ok");
    expect(words(input({ board: b }), "open")).toEqual(["Task t2 | Overdue", "Task t1 | Due today", "Task t3 | Due today", "1 more task due"]);
    expect(words(input({ board: b }), "tomorrow")).toEqual(["1 task due tomorrow"]);
    expect(buildWrap(input({ board: b }), NOW).sections[1].lines[0].open).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "t2" } });
    const many = board(Array.from({ length: TASKS_ASKED }, (_, i) => task(`x${i}`, { due: "2026-01-14" })), "ok");
    expect(words(input({ board: many }), "open")?.at(-1)).toBe("At least 497 more tasks due");
  });

  it("names the first event that starts tomorrow, not one that is still running", () => {
    const out = { events: [{ title: "Conference", start: "2026-01-13T09:00" }, { title: "Late", start: "2026-01-15T15:00" }, { title: "A private event", busy: true, start: "2026-01-15T09:30" }] };
    expect(firstTomorrow(out, NOW)).toMatchObject({ at: at(9, 30, 15), title: "A private event", busy: true, more: 1 });
    const schedule = { installed: true, out };
    expect(words(input({ schedule }), "tomorrow")?.[0]).toMatch(/A private event \| 1 more after it$/);
    const next = { kind: "timeline" as const, items: [{ title: "Dentist", time: at(9, 30, 15) }] };
    expect(words(input({ schedule, next }), "tomorrow")?.[0]).toMatch(/Dentist/);
    const none = buildWrap(input({ schedule: { installed: true, out: { events: [] } } }), NOW).sections[2];
    expect([none.lines.length, none.empty]).toEqual([0, "Nothing on your schedule tomorrow."]);
  });

  it("opens the one thing a line is about, and the app when it is about several", () => {
    const opens = (i: WrapInput) => Object.fromEntries(buildWrap(i, NOW).sections.flatMap((s) => s.lines.map((l) => [l.id, l.open])));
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
    expect(w.sections[2].empty).toBe("No event found for tomorrow.");
    expect(w.notes).toEqual(["Schedule holds more events than could be read, so one may be missing here."]);
  });

  it("says what could not be read instead of calling it nothing", () => {
    const bad = { installed: true, error: "Stopped." };
    const w = buildWrap(input({ focus: bad, runs: bad, board: { installed: true, out: "?" }, schedule: { installed: true, out: { events: [], problem: "Mini is locked. Unlock it, then ask again." } } }), NOW);
    expect(w.sections.map((s) => s.id)).toEqual(["done", "open"]);
    expect(w.notes).toEqual(["Couldn't read Focus and Agent: Stopped.", "Couldn't read Board: Its answer could not be read.", "Couldn't read Schedule: Mini is locked. Unlock it, then ask again."]);
    expect(buildWrap(input({ focus: { installed: true, hidden: true, out: { totals: { completed: 2 } } } }), NOW).notes).toEqual(["Hidden while someone else may be looking: Focus."]);
  });

  it("survives answers of the wrong shape", () => {
    for (const out of [null, 1, [], {}, { runs: [null, 3], tasks: [null], board: {}, events: [null, { start: "soon" }], totals: 4 }])
      expect(() => buildWrap(input({ focus: { installed: true, out }, runs: { installed: true, out }, board: { installed: true, out }, schedule: { installed: true, out } }), NOW)).not.toThrow();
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
