// `teamboard.today.list.v1` and the Today's tasks widget: what a person picked on this device, joined with the board they can see.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { todoId } from "../src/noteTodos";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { fakePortal } from "./fake-portal";

const list = worker["teamboard.today.list.v1"], widget = worker["teamboard.widget.today.v1"], pick = worker["teamboard.today.pick.v1"], tickTodo = worker["teamboard.today.todo.tick.v1"], create = worker["teamboard.task.create.v1"];
const DAY = "2026-12-24";
const on = { labsPlanToday: true };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 9) }); });
afterEach(() => { vi.useRealTimers(); });

/** A worker's context with storage of its own beside whatever else it reaches. */
function withStore(base: WorkerCtx, kv: Map<string, unknown>, settings: Record<string, unknown> = on): WorkerCtx {
  return { ...base, settings, cap: (async (capability: string, op: string, args: { key: string; value?: unknown }) => {
    if (capability !== "storage.kv") return base.cap(capability, op, args);
    if (op === "get") return { value: structuredClone(kv.get(args.key)) };
    if (op === "set") { kv.set(args.key, structuredClone(args.value)); return {}; }
    throw new Error(`unknown op ${op}`);
  }) as WorkerCtx["cap"] };
}
const personal = (kv: Map<string, unknown>, settings?: Record<string, unknown>) => withStore({ actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => ({}), cap: async () => { throw new Error("no portal here"); } } as unknown as WorkerCtx, kv, settings);
const picks = (...ids: string[]) => ({ v: 1, days: { [DAY]: { picks: ids.map((id, n) => ({ id, minutes: n ? 60 : 30 })) } } });

describe("teamboard.today.list.v1", () => {
  it("lists the picks of a personal board in order, and leaves out what is no longer on it", async () => {
    const kv = new Map<string, unknown>(), ctx = personal(kv);
    const a = (await create({ title: "Write the plan", due: DAY }, ctx)).task, b = (await create({ title: "Send it", column: "Done" }, ctx)).task;
    kv.set("teamboard.today.workspace", picks(b.id, "tsk_gone", a.id));
    expect(await list({}, ctx)).toEqual({ day: DAY, tasks: [
      { id: b.id, title: "Send it", minutes: 30, column: "Done", columnId: "done", due: null, done: true },
      { id: a.id, title: "Write the plan", minutes: 60, column: "To do", columnId: "todo", due: DAY, done: false },
    ] });
  });

  it("is empty, and does not open the board, when nothing is picked, the switch is off or the list is from another day", async () => {
    const kv = new Map<string, unknown>();
    expect(await list(undefined, personal(kv))).toEqual({ day: DAY, tasks: [] });
    kv.set("teamboard.today.workspace", picks("tsk_1"));
    expect(await list({}, personal(kv, {}))).toEqual({ day: DAY, tasks: [] });
    vi.setSystemTime(new Date(2026, 11, 25, 0, 5));
    expect(await list({}, personal(kv))).toEqual({ day: "2026-12-25", tasks: [] });
    expect([...kv.keys()]).toEqual(["teamboard.today.workspace"]); // looking never made a board
  });

  it("reads bad stored data as nothing picked", async () => {
    for (const bad of ["x", 7, null, [], { v: 9 }, { v: 1, days: "no" }, { v: 1, days: { [DAY]: { picks: [{ id: 4 }, null, "a"] } } }])
      expect(await list({}, personal(new Map([["teamboard.today.workspace", bad]])))).toEqual({ day: DAY, tasks: [] });
  });

  it("on an organisation's board joins this device's picks for that project with the portal's board, and writes nothing there", async () => {
    const p = fakePortal(), kv = new Map<string, unknown>(), ctx = withStore(p.ctxFor(), kv);
    const t = (await create({ title: "Ship it", due: DAY, assignee: "me" }, ctx)).task;
    kv.set("teamboard.today.workspace", picks("tsk_other"));
    p.calls.length = 0;
    expect((await list({}, ctx)).tasks).toEqual([]);
    expect(p.calls).toEqual([]);
    kv.set("teamboard.today.prj_1", picks(t.id));
    expect((await list({}, ctx)).tasks).toEqual([{ id: t.id, title: "Ship it", minutes: 30, column: "To do", columnId: "todo", due: DAY, done: false }]);
    expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET projects/prj_1/board"]);
  });
});

describe("teamboard.today.pick.v1", () => {
  const dashboard = (ctx: WorkerCtx): WorkerCtx => ({ ...ctx, actor: { kind: "app", appId: "dev.mini.dashboard" } });
  const NEXT = "2026-12-25";
  it("carries tasks to a later day with the time they had, once, and takes back only what it is asked to", async () => {
    const kv = new Map<string, unknown>([["teamboard.today.workspace", picks("tsk_a", "tsk_b")]]), ctx = dashboard(personal(kv));
    expect(await pick({ day: NEXT, add: ["tsk_b", "tsk_c"] }, ctx)).toEqual({ day: NEXT, added: ["tsk_b", "tsk_c"], removed: [] });
    expect(await pick({ day: NEXT, add: ["tsk_a", "tsk_b"] }, ctx)).toEqual({ day: NEXT, added: ["tsk_a"], removed: [] });
    expect((kv.get("teamboard.today.workspace") as { days: object }).days).toEqual({ [DAY]: picks("tsk_a", "tsk_b").days[DAY], [NEXT]: { picks: [{ id: "tsk_b", minutes: 60 }, { id: "tsk_c", minutes: 30 }, { id: "tsk_a", minutes: 30 }] } });
    expect(await pick({ day: NEXT, remove: ["tsk_b", "tsk_zz"] }, ctx)).toEqual({ day: NEXT, added: [], removed: ["tsk_b"] });
    // Monday of next week, looked at that morning.
    await pick({ day: "2026-12-28", add: ["tsk_a"] }, ctx);
    vi.setSystemTime(new Date(2026, 11, 28, 9));
    expect(picksOnDay(kv, "2026-12-28")).toEqual(["tsk_a"]);
  });
  it("is refused for an agent, a run, a recipe and any other app, before anything is read", async () => {
    const kv = new Map<string, unknown>(), base = personal(kv);
    const who = [{ ...base, actor: { kind: "agent", appId: "dev.mini.agent" } }, { ...base, actor: { kind: "external", name: "Cursor" } }, { ...base, actor: { kind: "app", appId: "dev.mini.recipes" } }, { ...dashboard(base), task: "run_1" }, { ...base, task: "run_1" }] as WorkerCtx[];
    for (const ctx of who) await expect(pick({ day: NEXT, add: ["tsk_a"] }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    expect(kv.size).toBe(0);
    await expect(pick({ day: NEXT, add: ["tsk_a"] }, base)).resolves.toMatchObject({ added: ["tsk_a"] });
  });
  it("takes only a day from today to a week ahead and task ids, and nothing while Plan today is off", async () => {
    const kv = new Map<string, unknown>(), ctx = dashboard(personal(kv));
    for (const bad of [{ day: "2026-12-23" }, { day: "2027-01-01" }, { day: "soon" }, { day: NEXT, add: ["x y"] }, { day: NEXT, add: "tsk_a" }]) await expect(pick(bad as never, ctx)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(pick({ day: NEXT, add: ["tsk_a"] }, dashboard(personal(kv, {})))).rejects.toMatchObject({ code: "conflict" });
    expect(kv.size).toBe(0);
  });
});
const picksOnDay = (kv: Map<string, unknown>, day: string) => (kv.get("teamboard.today.workspace") as { days: Record<string, { picks: { id: string }[] }> }).days[day]?.picks.map((p) => p.id);

describe("the Today's tasks widget", () => {
  it("shows the picks in order with how long each takes, and opens Plan today", async () => {
    const kv = new Map<string, unknown>(), ctx = personal(kv);
    const a = (await create({ title: "Write the plan" }, ctx)).task, b = (await create({ title: "Send it", column: "Done" }, ctx)).task;
    kv.set("teamboard.today.workspace", picks(a.id, b.id));
    const w = await widget(undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.open.params])).toEqual([["Write the plan", "30 min · To do", { task: a.id }], ["Send it", "Done", { task: b.id }]]);
    expect(w.footer).toEqual({ text: "1 of 2 done", open: { app: "dev.mini.teamboard", view: "main", params: { plan: "today" } } });
  });
  const DATED = "notes.todos.dated.v1", TICKED = "notes.todos.ticked.v1", TICK = "notes.todo.set.v1";
  const todo = (noteId: string, at: string, title: string) => ({ id: todoId({ noteId, at }) ?? "", minutes: 15, todo: { noteId, at, title, due: DAY } });
  const bank = todo("n1", "2:Call the bank by Dec 24", "Call the bank"), form = todo("n2", "4:Send the form 24 Dec", "Send the form");
  /** Notes beside the board: its open lines, asked and ticked by its own actions. */
  const withNotes = (kv: Map<string, unknown>, settings?: Record<string, unknown>, actions = [DATED, TICKED, TICK]) => {
    const base = personal(kv, settings), open = new Map([bank, form].map((p) => [p.todo.at.slice(2), p.todo])), asked: [string, unknown][] = [];
    const ctx = { ...base, cap: (async (c: string, op: string, a: never) => (c === "actions.invoke" ? { actions: actions.map((id) => ({ id })) } : base.cap(c, op, a))) as WorkerCtx["cap"], invoke: (async (id: string, input: { text: string; done: boolean }) => {
      asked.push([id, input]);
      if (id === DATED) return { todos: [...open.values()].map((t) => ({ noteId: t.noteId, note: "Home", text: t.title, due: t.due, open: t.at })), more: false };
      if (id === TICKED) return { todos: [bank, form].filter((p) => !open.has(p.todo.at.slice(2))).map((p) => ({ noteId: p.todo.noteId, text: p.todo.title })), more: false };
      const line = [bank, form].find((p) => p.todo.at.slice(2) === input.text);
      if (id !== TICK || !line || open.has(input.text) !== input.done) throw new Error("That to-do changed in its note since.");
      if (input.done) open.delete(input.text); else open.set(input.text, line.todo);
      return { note: {} };
    }) as WorkerCtx["invoke"] } as WorkerCtx;
    return { ctx, open, asked };
  };
  const plan = (kv: Map<string, unknown>, ...list: object[]) => kv.set("teamboard.today.workspace", { v: 1, days: { [DAY]: { picks: list } } });
  const shown = async (ctx: WorkerCtx) => { const w = await widget(undefined, ctx); expect(checkWidgetData(w)).toBeNull(); return w; };

  it("offers no tick for a to-do of a locked note", async () => {
    const kv = new Map<string, unknown>(), { ctx } = withNotes(kv), invoke = ctx.invoke;
    ctx.invoke = (async (id: string, input: unknown) => {
      const out = await invoke(id, input) as { todos?: { noteId: string }[] };
      return id === DATED ? { ...out, todos: out.todos?.map((t) => (t.noteId === "n1" ? { ...t, locked: true } : t)) } : out;
    }) as WorkerCtx["invoke"];
    plan(kv, bank, form);
    expect((await shown(ctx)).items?.map((i) => [i.title, !!i.action])).toEqual([["Call the bank", false], ["Send the form", true]]);
  });

  it("shows a to-do picked from a note with the tasks, and ticks both as Plan today does", async () => {
    const kv = new Map<string, unknown>(), { ctx, open, asked } = withNotes(kv);
    const a = (await create({ title: "Write the plan" }, ctx)).task;
    plan(kv, { id: a.id, minutes: 30 }, bank, form);
    asked.length = 0;
    let w = await shown(ctx);
    expect(w.items?.map((i) => [i.title, i.subtitle, i.icon])).toEqual([["Write the plan", "30 min · To do", "kanban"], ["Call the bank", "15 min · Notes", "note"], ["Send the form", "15 min · Notes", "note"]]);
    expect(w.items?.[1]?.open).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "2:Call the bank by Dec 24" } });
    expect(w.footer?.text).toBe("0 of 3 done");
    const [task, line] = [w.items?.[0]?.action, w.items?.[1]?.action];
    for (const x of [task, line]) for (const id of [x?.id, x?.undo.id]) expect(manifest.actions.some((m) => m.id === id)).toBe(true);
    await worker["teamboard.task.update.v1"](task?.input as never, ctx);
    asked.length = 0;
    // The Dashboard presses it for the person.
    await tickTodo(line?.input as never, { ...ctx, actor: { kind: "app", appId: "dev.mini.dashboard" } } as WorkerCtx);
    expect(asked).toEqual([[TICK, { id: "n1", line: 2, text: "Call the bank by Dec 24", done: true, expectedWorkspace: "local:ws_1" }]]);
    w = await shown(ctx);
    expect([w.footer?.text, w.items?.map((i) => [i.subtitle, !!i.action])]).toEqual(["2 of 3 done", [["Done", false], ["Done", false], ["15 min · Notes", true]]]);
    await tickTodo(line?.undo.input as never, ctx);
    expect(open.size).toBe(2);
    expect((await shown(ctx)).items?.[1]).toMatchObject({ subtitle: "15 min · Notes", action: { input: { id: bank.id, done: true } } });
  });
  it("shows one ticked in Notes as done, leaves out one whose line is gone, and shows the tasks alone without an answer", async () => {
    const kv = new Map<string, unknown>(), { ctx, open } = withNotes(kv), a = (await create({ title: "Write the plan" }, ctx)).task;
    plan(kv, { id: a.id, minutes: 30 }, bank, todo("n3", "1:Not there now", "Not there now"));
    open.delete("Call the bank by Dec 24");
    expect((await shown(ctx)).items?.map((i) => [i.title, i.subtitle])).toEqual([["Write the plan", "30 min · To do"], ["Call the bank", "Done"]]);
    for (const none of [withNotes(kv, undefined, []).ctx, { ...ctx, invoke: async () => { throw new Error("no"); } } as WorkerCtx]) expect((await shown(none)).items?.map((i) => i.title)).toEqual(["Write the plan"]);
    expect((await shown(withNotes(kv, undefined, [DATED]).ctx)).items?.map((i) => !!i.action)).toEqual([true, false]);
  });
  it("does not ask Notes without a picked to-do or with the switch off, and ticks for nobody but the person", async () => {
    const kv = new Map<string, unknown>(), { ctx, asked } = withNotes(kv), a = (await create({ title: "Write the plan" }, ctx)).task;
    asked.length = 0;
    plan(kv, { id: a.id, minutes: 30 }); await shown(ctx);
    plan(kv, bank);
    const off = withNotes(kv, {});
    expect((await shown(off.ctx)).empty?.text).toBe("Plan today is off. Turn it on in Settings › Advanced › Labs.");
    await expect(tickTodo({ id: bank.id }, off.ctx)).rejects.toMatchObject({ code: "conflict" });
    for (const who of [{ kind: "agent", appId: "dev.mini.agent" }, { kind: "external", name: "Cursor" }, { kind: "app", appId: "dev.mini.recipes" }]) await expect(tickTodo({ id: bank.id }, { ...ctx, actor: who } as WorkerCtx)).rejects.toMatchObject({ code: "forbidden" });
    await expect(tickTodo({ id: "notes:n9:x" }, ctx)).rejects.toMatchObject({ code: "not_found" });
    expect([...asked, ...off.asked]).toEqual([]);
  });
  it("says what to do when nothing is picked or it is off", async () => {
    const empty = await widget(undefined, personal(new Map())), off = await widget(undefined, personal(new Map(), {}));
    expect([checkWidgetData(empty), checkWidgetData(off)]).toEqual([null, null]);
    expect(empty.empty?.text).toBe("Nothing is picked for today. On the board, open More, then Plan today.");
    expect(off.empty?.text).toBe("Plan today is off. Turn it on in Settings › Advanced › Labs.");
    expect(checkWidgetData(manifest.widgets.find((w) => w.id === "today")?.preview)).toBeNull();
  });
});
