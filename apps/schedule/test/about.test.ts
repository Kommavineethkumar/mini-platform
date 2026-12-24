// What an event was set aside for (`about`): what may be kept, what keeps it, who may set it and take it back, and what
// another app can open Schedule with.
import { describe, expect, it, vi } from "vitest";
import { CollabConflictError } from "@mini/sdk";
import { aboutThing, aboutSaid, dayAsked, mayAskAbout, mayAskToday, planAsked, planDraft, plannedFor, plannedToday, taskPlace } from "../src/about";
import { aboutRefused, bindUndoer, createAsked, eventFromAsk, runUndo, undoAsked, type AskDeps, type UndoRoom } from "../src/askedEvent";
import { draftOf, eventOf } from "../src/form";
import { parseIcs, planImport, toIcs } from "../src/ics";
import { addDays, dayKey, eventProblem, isAbout, moved, resized, shiftSeries, skipDay, withoutAbout, type ScheduleEvent } from "../src/model";
import { boardOverlays } from "../src/overlays";
import { PLANNED_NOTE, riverTasks, taskBlock } from "../src/river";
import { boardTasks, fitBlock, refOf } from "../src/taskBlocks";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const me = { id: "u1", name: "Rico" };
const BOARD = "dev.mini.teamboard";
const about = { app: BOARD, task: "t1", title: "Write the launch post" };
const block: ScheduleEvent = { title: "Write the launch post", kind: "build", start: at(6, 14), end: at(6, 15), host: me, attendees: [], about };

describe("the field", () => {
  it("is a small, checked record; an event without it is as before", () => {
    expect(eventProblem(block)).toBeNull();
    expect(eventProblem(withoutAbout(block))).toBeNull();
    expect(withoutAbout(block)).not.toHaveProperty("about");
    for (const bad of [null, "t1", {}, { ...about, app: "board" }, { ...about, app: "../x.y" }, { ...about, task: "" }, { ...about, task: "a b" }, { ...about, task: "x".repeat(201) }, { ...about, title: " " }, { ...about, title: "x".repeat(121) }]) {
      expect(isAbout(bad), JSON.stringify(bad)).toBe(false);
      expect(eventProblem({ ...block, about: bad })).toBe("What this event is for is not valid.");
    }
  });

  it("stays through an edit, a move, a new length, a repeat and a skipped day", () => {
    const edited = eventOf({ ...draftOf(block, "me"), title: "Launch post, second half", start: "15:00", end: "16:30" }, me, [], block);
    expect(edited).toMatchObject({ title: "Launch post, second half", start: at(6, 15), about });
    expect(moved(block, at(7, 0), 9 * 60).about).toEqual(about);
    expect(resized(block, 16 * 60).about).toEqual(about);
    const weekly = { ...block, repeat: "weekly" as const };
    expect(shiftSeries(weekly, block, { start: at(7, 9), end: at(7, 10) }).about).toEqual(about);
    expect(skipDay(weekly, "2024-02-13")?.about).toEqual(about);
  });

  it("is not in a calendar file, and reading that file back leaves the event as it is", () => {
    const text = toIcs([{ id: "e1", value: block }], { now: at(5, 9) });
    expect(text).not.toMatch(/teamboard|t1\b/);
    const read = parseIcs(text, { host: me });
    if ("problem" in read) throw new Error(read.problem);
    expect(planImport(read.events, () => block)).toMatchObject({ add: [], same: 1, changed: [] });
  });

  it("is on the block the River plans from a Board task", () => {
    const span = { from: 9 * 60, to: 10 * 60 };
    expect(taskBlock({ title: " Write the launch post ", open: { app: BOARD, view: "main", params: { task: "t1" } } }, me, at(6, 0), span)).toMatchObject({ about, notes: PLANNED_NOTE });
    expect(taskBlock({ title: "Other" }, me, at(6, 0), span)).not.toHaveProperty("about");
  });
});

describe("plannedFor", () => {
  const events = [
    { id: "later", value: { ...block, start: at(8, 9), end: at(8, 10) }, private: true, readOnly: false },
    { id: "on-now", value: { ...block, start: at(5, 9), end: at(5, 10) }, private: true, readOnly: false },
    { id: "over", value: { ...block, start: at(5, 8), end: at(5, 9) }, private: true, readOnly: false },
    { id: "other-app", value: { ...block, about: { ...about, app: "dev.mini.notes" } }, private: true, readOnly: false },
    { id: "plain", value: withoutAbout(block), private: true, readOnly: false },
    { id: "shared", value: block, private: false, readOnly: false },
  ];
  it("lists what is on now or still to come, soonest first, for the tasks named", () => {
    expect(plannedFor(events, { app: BOARD, tasks: ["t1"] }, at(5, 9, 30)).events.map((e) => e.eventId)).toEqual(["on-now", "later"]);
    expect(plannedFor(events, { app: BOARD, tasks: ["t9"] }, at(5, 9, 30))).toEqual({ events: [] });
    expect(plannedFor(events, { app: BOARD, tasks: "t1" }, at(5, 9, 30))).toEqual({ events: [] });
  });
  it("answers Board for the to-dos in Notes it names, by the ids Board gave them, and nobody else", () => {
    const NOTES = "dev.mini.notes", todo = (id: string, title: string, also?: { task: string; title: string }[]) => ({ id, value: { ...block, about: { app: NOTES, task: "n1", title, ...(also ? { also } : {}) } }, private: true, readOnly: false });
    const list = [todo("one", "Call the bank"), todo("quick", "Book a table", [{ task: "n2", title: "Send the form" }]), { ...todo("theirs", "Call the bank"), private: false }];
    const todos = [{ id: "notes:n1:a", noteId: "n1", text: "Call the bank" }, { id: "notes:n2:b", noteId: "n2", text: " Send  the form" }, { id: "notes:n3:c", noteId: "n3", text: "Call the bank" }];
    const ask = (app: string, more: unknown) => plannedFor(list, { app, tasks: ["n1"], todos: more }, at(5, 9)).events.map((e) => [e.task, e.eventId]);
    expect(ask(BOARD, todos)).toEqual([["notes:n1:a", "one"], ["notes:n2:b", "quick"]]);
    expect(ask("dev.mini.canvas", todos)).toEqual([]);
    for (const bad of ["x", [null, 4, { id: "a b", noteId: "n1", text: "Call the bank" }, { id: "a", noteId: "n1" }]]) expect(ask(BOARD, bad)).toEqual([]);
  });
  it("gives a few times of a repeating event, not a year of them", () => {
    const daily = [{ id: "d", value: { ...block, repeat: "daily" as const }, private: true, readOnly: false }];
    expect(plannedFor(daily, { app: BOARD, tasks: ["t1"] }, at(5, 9)).events).toHaveLength(10);
  });
  it("is for the app itself and the person", () => {
    expect(mayAskAbout({ kind: "app", appId: BOARD }, BOARD)).toBe(true);
    expect(mayAskAbout({ kind: "user" }, BOARD)).toBe(true);
    expect(mayAskAbout({ kind: "app", appId: "dev.mini.agent" }, BOARD)).toBe(false);
    expect(mayAskAbout({ kind: "user" }, BOARD, "run_1")).toBe(false);
    expect(mayAskAbout(undefined, BOARD)).toBe(false);
    expect(mayAskAbout({ kind: "app" }, undefined)).toBe(false);
  });
});

describe("plannedToday", () => {
  const own = (id: string, task: string, start: number, end: number, more: Partial<ScheduleEvent> = {}) => ({ id, value: { ...block, about: { ...about, task }, start, end, ...more }, private: true, readOnly: false });
  it("names the Board tasks whose time today is over, with the last such time", () => {
    const events = [own("a", "t1", at(5, 9), at(5, 10)), own("b", "t1", at(5, 11), at(5, 11, 30)), own("c", "t2", at(5, 8), at(5, 9))];
    expect(plannedToday(events, at(5, 17))).toEqual({ tasks: [{ task: "t2", start: "2024-02-05T08:00", end: "2024-02-05T09:00" }, { task: "t1", start: "2024-02-05T11:00", end: "2024-02-05T11:30" }] });
    expect(plannedToday(events, at(5, 17), true).incomplete).toBe(true);
  });
  it("leaves out a task with a time still on or to come, other days, other apps and a shared schedule", () => {
    const over = own("a", "t1", at(5, 9), at(5, 10));
    expect(plannedToday([over, own("b", "t1", at(7, 9), at(7, 10))], at(5, 17)).tasks).toEqual([]);
    expect(plannedToday([over], at(5, 9, 30)).tasks).toEqual([]);
    expect(plannedToday([own("y", "t1", at(4, 9), at(4, 10)), own("d", "t2", at(1, 9), at(1, 10), { repeat: "daily" })], at(5, 17)).tasks).toEqual([]);
    expect(plannedToday([own("n", "t1", at(5, 9), at(5, 10), { about: { ...about, app: "dev.mini.notes" } }), { ...over, private: false }], at(5, 17)).tasks).toEqual([]);
  });
  it("is for the Dashboard and the person", () => {
    expect(mayAskToday({ kind: "app", appId: "dev.mini.dashboard" })).toBe(true);
    expect(mayAskToday({ kind: "user" })).toBe(true);
    for (const [who, task] of [[{ kind: "app", appId: BOARD }], [{ kind: "app", appId: "dev.mini.agent" }], [{ kind: "agent" }], [{ kind: "user" }, "run_1"], [{ kind: "app", appId: "dev.mini.dashboard" }, "run_1"], [undefined]] as const) expect(mayAskToday(who, task)).toBe(false);
  });
});

describe("the project of a Board task", () => {
  it("is on a block set aside in Schedule itself, from the River and from Fit my tasks, when the Board says whose board it answered for", () => {
    const span = { from: 9 * 60, to: 10 * 60 }, tasks = [{ id: "t1", title: about.title, columnId: "todo", column: "To do", due: "2024-02-06" }];
    const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
    const river = (board: object) => { const [t] = riverTasks(boardOverlays({ board: { columns, ...board }, tasks }) ?? [], at(6, 0)); return t && taskBlock(t, me, at(6, 0), span).about; };
    const fit = (board: object) => { const [t] = boardTasks({ board: { columns, ...board }, tasks }, null) ?? []; return t && fitBlock({ of: [refOf(t)], me, at: { start: at(6, 9), end: at(6, 10) } })?.about; };
    for (const made of [river, fit]) {
      expect(made({ projectId: "prj_2" })).toEqual({ ...about, project: "prj_2" });
      expect(made({ projectId: "" })).toEqual({ ...about, project: "" });
      // A personal board, or a Board from before it said so; and what cannot be a project.
      for (const board of [{}, { projectId: 4 }, { projectId: "a b/c" }]) expect(made(board)).toEqual(about);
    }
  });
  const here = { account: "acc", org: "acc/org", workspace: "acc/ws", project: "acc/prj_1" };
  it("says where to open the task only when that is another board than the one open here", () => {
    expect(taskPlace({ ...about, project: "prj_2" }, here)).toEqual({ ...here, project: "prj_2" });
    expect(taskPlace({ ...about, project: "" }, here)).toEqual({ account: "acc", org: "acc/org", workspace: "acc/ws" });
    for (const same of [{ ...about, project: "prj_1" }, about, { ...about, project: "a b" }, { ...about, project: 4 as never }, { ...about, app: "dev.mini.canvas", project: "prj_2" }]) expect(taskPlace(same, here)).toBeNull();
    expect(taskPlace({ ...about, project: "" }, { ...here, project: undefined } as never)).toBeNull();
    expect(taskPlace({ ...about, project: "prj_2" }, { workspace: "local:ws_1" })).toBeNull();
  });
  it("is kept from Board's ask and from the form it opens, and left out when it cannot be one", () => {
    const from = (project: unknown) => { const e = eventFromAsk({ title: "x", date: "2024-02-06", time: "14:00", about: { ...about, project } }, at(5, 9), me); return "value" in e ? e.value.about : null; };
    expect(from("prj_2")).toEqual({ ...about, project: "prj_2" });
    expect(from("")).toEqual({ ...about, project: "" });
    for (const odd of [undefined, null, 7, "a b", "x".repeat(101)]) expect(from(odd)).toEqual(about);
    expect(planAsked({ planFor: { ...about, minutes: 60, project: "prj_2" }, at: at(5, 9) }, at(5, 9))?.about).toEqual({ ...about, project: "prj_2" });
    expect(eventProblem({ ...block, about: { ...about, project: "prj_2" } })).toBeNull();
  });
});

describe("adding one for a task", () => {
  const NOW = at(5, 9, 30);
  const ask = { title: "Write the launch post", date: "2024-02-06", time: "14:00", minutes: 60, about };
  const rooms = (rows: { id: string; value: ScheduleEvent; seq: number }[] = []) => {
    const room = { entries: () => rows.map((r) => ({ ...r, by: "u1", at: 0 })), update: vi.fn(async (id: string, value: ScheduleEvent) => { rows.push({ id, value, seq: 7 }); return { id, value, seq: 7, by: "u1", at: 0 }; }) };
    const d: AskDeps = { me, now: NOW, remindersOn: true, inScope: () => true, newId: () => "new-1", plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false }, roomFor: (own) => (own ? room : null) };
    return { room, d };
  };

  it("keeps what it is for on a build session, and answers with the version an undo needs", async () => {
    const { room, d } = rooms();
    expect(await createAsked(ask, d)).toMatchObject({ created: true, id: "new-1", version: 7, where: "Only me" });
    expect(room.update).toHaveBeenCalledExactlyOnceWith("new-1", block, { ifSeq: 0 });
    // The same press again adds nothing.
    expect(await createAsked(ask, d)).toMatchObject({ created: false, id: "new-1" });
    expect(room.update).toHaveBeenCalledTimes(1);
  });

  it("does not take an event the person made themselves for the planned one", async () => {
    const { room, d } = rooms([{ id: "own", value: withoutAbout(block), seq: 1 }]);
    expect(await createAsked(ask, d)).toMatchObject({ created: true });
    expect(room.update).toHaveBeenCalledTimes(1);
  });

  it("lets an app speak only for itself, and nobody else at all", () => {
    expect(aboutRefused(ask, { kind: "app", appId: BOARD })).toBeNull();
    for (const actor of [{ kind: "app", appId: "dev.mini.notes" }, { kind: "user" }, { kind: "agent" }, undefined]) expect(aboutRefused(ask, actor)).toContain("Only an app");
    expect(aboutRefused({ ...ask, about: { app: BOARD } }, { kind: "app", appId: BOARD })).toContain("Only an app");
    expect(aboutRefused({ ...ask, about: undefined }, { kind: "agent" })).toBeNull();
    expect(eventFromAsk({ ...ask, about: { ...about, title: "x".repeat(300) } }, NOW, me)).toMatchObject({ value: { about: { title: "x".repeat(120) } } });
  });
});

describe("taking it back", () => {
  const room = (seq = 7, over: Partial<{ value: ScheduleEvent; pending: true }> = {}) => {
    const remove = vi.fn(async () => {});
    return { remove, entries: () => [{ id: "e1", value: block, seq, by: "u1", at: 0, ...over }] } satisfies UndoRoom;
  };
  it("removes the event only while it is as it was added", async () => {
    const same = room();
    expect(await undoAsked({ id: "e1", version: 7 }, BOARD, same)).toEqual({ removed: true });
    expect(same.remove).toHaveBeenCalledExactlyOnceWith("e1", { ifSeq: 7 });
    const changed = room(8);
    expect(await undoAsked({ id: "e1", version: 7 }, BOARD, changed)).toMatchObject({ removed: false, message: expect.stringContaining("changed after it was added") });
    expect(changed.remove).not.toHaveBeenCalled();
  });
  it("cannot reach another app's event, one the person made, or one that is gone", async () => {
    for (const [r, app, id] of [[room(), "dev.mini.notes", "e1"], [room(7, { value: withoutAbout(block) }), BOARD, "e1"], [room(), BOARD, "e2"]] as const) {
      expect(await undoAsked({ id, version: 7 }, app, r)).toEqual({ removed: false, message: "That event is no longer on your schedule." });
      expect(r.remove).not.toHaveBeenCalled();
    }
    expect((await undoAsked({ id: "e1", version: 7 }, BOARD, null)).removed).toBe(false);
  });
  it("says so in words when the change is refused, and never the error's own text", async () => {
    const late = { ...room(), remove: vi.fn(async () => { throw new CollabConflictError({ id: "e1", value: block, seq: 8, by: "u1", at: 0 }); }) };
    expect((await undoAsked({ id: "e1", version: 7 }, BOARD, late)).message).toContain("changed after it was added");
    const off = { ...room(), remove: vi.fn(async () => { throw new Error("secret /Users/me"); }) };
    expect((await undoAsked({ id: "e1", version: 7 }, BOARD, off)).message).toBe("Could not take that event off your schedule. Try again.");
  });
  it("the person takes back one that is for nobody's task, and none that an app keeps", async () => {
    const mine = room(7, { value: withoutAbout(block) });
    expect(await undoAsked({ id: "e1", version: 6 }, null, mine)).toMatchObject({ removed: false, message: expect.stringContaining("changed after it was added") });
    expect(await undoAsked({ id: "e1", version: 7 }, null, mine)).toEqual({ removed: true });
    expect(await undoAsked({ id: "e1", version: 7 }, null, room())).toMatchObject({ removed: false });
  });
  it("is answered to an app and to the person once the screen is ready, and an assistant is neither", async () => {
    expect((await runUndo({ id: "e1", version: 7 }, { kind: "user" }, 5, 1)).message).toContain("still opening");
    expect((await runUndo({ id: "e1", version: 7 }, { kind: "app", appId: BOARD }, 5, 1)).message).toContain("still opening");
    bindUndoer(async (_input, app) => ({ removed: app === BOARD }));
    expect(await runUndo({ id: "e1", version: 7 }, { kind: "app", appId: BOARD }, 5, 1)).toEqual({ removed: true });
    bindUndoer(async (_input, app) => ({ removed: app === null }));
    expect(await runUndo({ id: "e1", version: 7 }, { kind: "user" }, 5, 1)).toEqual({ removed: true });
    // What was just added is not an assistant's to take back; only a change it was told how to undo is (asked-change.test.ts).
    expect(await runUndo({ id: "e1", version: 7 }, { kind: "agent" }, 5, 1)).toEqual({ removed: false });
    expect(await runUndo({ id: "e1", version: 7 }, { kind: "user" }, 5, 1, "t1")).toEqual({ removed: false });
    bindUndoer(null);
  });
});

describe("what Schedule is opened with", () => {
  const now = at(5, 9, 10);
  it("shows a day that was just asked for, and not one from a restored window", () => {
    expect(dayAsked({ day: "2024-02-14", at: now }, now)).toBe(at(14, 0));
    for (const p of [{ day: "2024-02-14" }, { day: "2024-02-14", at: now - 10 * 60_000 }, { day: "2024-02-31", at: now }, { day: 5, at: now }, null]) expect(dayAsked(p, now)).toBeNull();
  });
  it("fills in the form for a task: its title, the time and the length, as an Only me build session", () => {
    const got = planAsked({ planFor: { ...about, minutes: 120, start: "2024-02-06T14:00" }, at: now }, now);
    expect(got).toEqual({ about, minutes: 120, start: at(6, 14) });
    if (!got) throw new Error("no plan");
    expect(planDraft(got, now, "me")).toMatchObject({ title: about.title, kind: "build", date: "2024-02-06", start: "14:00", end: "16:00", visibility: "me" });
  });
  it("starts at the next half hour without a usable time, and refuses what is not a task", () => {
    expect(planAsked({ planFor: about, at: now }, now)).toMatchObject({ start: at(5, 9, 30), minutes: 60 });
    expect(planAsked({ planFor: { ...about, start: "2024-02-01T09:00", minutes: 9000 }, at: now }, now)).toMatchObject({ start: at(5, 9, 30), minutes: 60 });
    for (const p of [{ planFor: about }, { planFor: { ...about, task: 4 }, at: now }, { planFor: "t1", at: now }, { plan: { title: "Jam" }, at: now }]) expect(planAsked(p, now)).toBeNull();
  });
  it("names the app only when it knows it", () => {
    expect(aboutSaid(about)).toBe("For a task on Board:");
    expect(aboutSaid({ ...about, app: "dev.mini.terminal" })).toBe("For a command in Terminal:");
    expect(aboutSaid({ ...about, app: "dev.mini.canvas" })).toBe("For a note on Canvas:");
    expect(aboutSaid({ ...about, app: "dev.other.app" })).toBeNull();
    expect(aboutSaid(undefined)).toBeNull();
    // Reader's are told apart by how their id begins.
    expect(aboutSaid({ ...about, app: "dev.mini.flashcards", task: "review:d_1" })).toBe("For a review in Flashcards:");
    expect(aboutSaid({ ...about, app: "dev.mini.reader", task: "pass:p0123456789" })).toBe("For words in Reader:");
    expect(aboutSaid({ ...about, app: "dev.mini.reader", task: "sit:abcdefghij12" })).toBe("For reading in Reader:");
    expect([aboutThing({ app: "dev.mini.reader" }), aboutThing(about), aboutThing(undefined)]).toEqual(["PDF", "task", "task"]);
    for (const task of ["t1", "other:1", ":p1", "toString:1"]) expect(aboutSaid({ ...about, app: "dev.mini.reader", task }), task).toBeNull();
    expect(dayKey(addDays(at(5, 0), 1))).toBe("2024-02-06");
  });
});
