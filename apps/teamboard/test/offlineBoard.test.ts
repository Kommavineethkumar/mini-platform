// A team board without a connection: what is changed is kept, shown, and sent once, and never takes the place of a teammate's newer change.
import { describe, expect, it } from "vitest";
import { moveLocal, type BoardData, type Comment, type Task } from "../src/core";
import { fitting, folded, offlineBoard, onlyHere, overlay, type OfflineBoard, type OfflineOptions } from "../src/offlineBoard";
import { askHowBody, handoverBody, takeBody } from "@mini/briefs/handover";
import { askOnce } from "../src/howGoing";
import { fittingTalks } from "../src/keptTalk";
import { handOver } from "../src/room";
import type { BoardApi, NewTask, TaskPatch } from "../src/portal";

const ME = { id: "u1", name: "Asha" };
const fail = (code: string, detail?: unknown) => Object.assign(new Error(code === "conflict" ? "A teammate changed it." : "The portal could not be reached."), { code, detail });
const task = (id: string, more: Partial<Task> = {}): Task => ({ id, boardId: "b", workspaceId: "ws", projectId: null, title: id, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null,
  labels: [], fields: {}, createdBy: ME, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...more });

/** A Portal that can be cut off, lose an answer or hang, with the merge rule of `task_discussion.rs`. */
function portal() {
  const p = {
    said: [] as Comment[],
    tasks: [task("a"), task("b", { order: 1 }), task("c", { column: "doing" })] as Task[], up: true, hang: undefined as Promise<void> | undefined, lose: 0, asked: [] as string[], refuse: undefined as unknown, clock: 100, workflow: undefined as unknown, held: false,
    data: (): BoardData => structuredClone({ board: { id: "b", workspaceId: "ws", projectId: null, columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [], ...(p.workflow ? { reviewWorkflow: p.workflow } : {}) },
      tasks: p.tasks, people: [{ id: "u1", name: "Asha" }, { id: "u2", name: "Ben" }], can: { write: true, delete: true, columns: true } }) as unknown as BoardData,
    write: async <T,>(what: string, fn: () => T): Promise<T> => {
      p.asked.push(what);
      if (p.hang) await p.hang;
      if (!p.up) throw fail("upstream_error");
      if (p.refuse) throw p.refuse;
      const t = structuredClone(fn());
      if (p.lose > 0) { p.lose--; throw fail("network_error"); }
      return t;
    },
    patch: (id: string, { base, workflowRevision: _w, index, force: _f, ...patch }: TaskPatch): Task => {
      const t = p.tasks.find((x) => x.id === id);
      if (!t) throw fail("not_found");
      const was = base as unknown as Record<string, unknown> | undefined, now = t as unknown as Record<string, unknown>, j = JSON.stringify;
      if (was) for (const [k, v] of Object.entries(patch)) {
        if (k === "assigneeLabel" || k === "fields") continue;
        if (j(was[k] ?? null) !== j(now[k] ?? null) && j(v) !== j(now[k])) throw fail("conflict", { reason: "field_conflict", field: k, current: now[k] });
      }
      const { fields, ...rest } = patch, gone = Object.keys(fields ?? {}).find((f) => f !== "points");
      if (gone) throw Object.assign(new Error(`This board has no field '${gone}'.`), { code: "invalid_input" });
      if (p.held && patch.column && patch.column !== t.column) throw Object.assign(new Error("This task is blocked by unfinished dependencies."), { code: "conflict", detail: { reason: "blocked_by_dependencies" } });
      if (index !== undefined) p.tasks = moveLocal(p.tasks, id, patch.column ?? t.column, index);
      const now2 = must(p.tasks.find((x) => x.id === id));
      return Object.assign(now2, rest, fields ? { fields: { ...now2.fields, ...fields } } : {}, { updatedAt: ++p.clock });
    },
  };
  const api = {
    board: async () => { if (!p.up) throw fail("upstream_error"); return p.data(); },
    milestones: async () => { if (!p.up) throw fail("upstream_error"); return []; },
    createTask: (i: NewTask) => p.write(`add ${i.title}`, () => { const t = task(`t${++p.clock}`, { ...(i as Partial<Task>), column: i.column ?? "todo", createdAt: p.clock, updatedAt: p.clock }); p.tasks.push(t); return t; }),
    updateTask: (id: string, patch: TaskPatch) => p.write(`change ${id}`, () => p.patch(id, patch)),
    moveTask: (id: string, to: string | { column: string }) => p.write(`move ${id}`, () => p.patch(id, { column: typeof to === "string" ? to : to.column })),
    deleteTask: (id: string) => p.write(`delete ${id}`, () => { p.tasks = p.tasks.filter((t) => t.id !== id); }),
    comments: async (id: string) => { if (!p.up) throw fail("upstream_error"); return structuredClone(p.said.filter((c) => c.taskId === id)); },
    addComment: (id: string, body: string, _via?: string, parent?: string) => p.write(`say ${body}`, () => {
      if (!p.tasks.some((t) => t.id === id)) throw fail("not_found");
      const c = { id: `c${++p.clock}`, taskId: id, author: ME, via: null, body, createdAt: p.clock, thread: { parentId: parent ?? null, reactions: [] } };
      p.said.push(c); return c;
    }),
  } as unknown as BoardApi;
  return Object.assign(p, { api });
}
function storage() {
  const held = new Map<string, string>();
  return { held, get: async <T = unknown>(k: string) => { const v = held.get(k); return v === undefined ? undefined : JSON.parse(v) as T; }, set: async (k: string, v: unknown) => { held.set(k, JSON.stringify(v)); }, delete: async (k: string) => { held.delete(k); },
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (held.get(k) !== (was === undefined ? undefined : JSON.stringify(was))) return false; held.set(k, JSON.stringify(next)); return true; } };
}
type P = ReturnType<typeof portal>;
const open = (p: P, store = storage(), o: Partial<OfflineOptions> = {}) => offlineBoard(p.api, { store, key: "k", me: async () => ME, clock: () => ++p.clock, slowMs: 30, ...o });
const titles = (d: BoardData) => d.tasks.map((t) => `${t.title}@${t.column}`);
const must = <T,>(v: T | undefined): T => { if (v === undefined) throw new Error("missing"); return v; };
const settle = () => new Promise((r) => setTimeout(r, 5));

async function cutOff(o: Partial<OfflineOptions> = {}): Promise<{ p: P; store: ReturnType<typeof storage>; b: OfflineBoard }> {
  const p = portal(), store = storage(), b = open(p, store, o);
  await b.api.board(); b.remember(ME); await settle();
  p.up = false;
  await expect(b.read()).rejects.toMatchObject({ code: "upstream_error" });
  p.asked.length = 0;
  return { p, store, b };
}

describe("without a connection", () => {
  it("keeps what is added, moved and changed, shows it, and sends each task once when the connection is back", async () => {
    let sent = 0;
    const { p, b } = await cutOff({ onSent: (n) => { sent += n; } });
    const made = await b.api.createTask({ title: " Call the printer ", column: "doing", assignee: "user:u2" });
    expect(made).toMatchObject({ title: "Call the printer", column: "doing", assigneeLabel: "Ben", createdBy: ME });
    expect(onlyHere(made.id)).toBe(true);
    expect((await b.api.moveTask("a", { column: "doing", index: 0 })).column).toBe("doing");
    await b.api.updateTask("a", { title: "a, sooner", base: task("a") });
    await b.api.updateTask(made.id, { due: "2027-01-04" });
    expect(p.asked).toEqual([]); // known to be away: nobody waits for a try that cannot work
    expect(b.now()).toMatchObject({ offline: true, waiting: new Set([made.id, "a"]) });
    expect(titles((await b.last())!.data)).toEqual(["a, sooner@doing", "b@todo", "c@doing", "Call the printer@doing"]);
    p.up = true;
    const after = await b.api.board();
    expect(p.asked).toEqual(["add  Call the printer ", "change a"]);
    expect(sent).toBe(2);
    expect(b.now()).toMatchObject({ offline: false, waiting: new Set() });
    const real = b.sentAs(made.id);
    expect(after.tasks.find((t) => t.id === real)).toMatchObject({ due: "2027-01-04", column: "doing" });
    expect(after.tasks.find((t) => t.id === "a")).toMatchObject({ title: "a, sooner", column: "doing" });
    // A press that still held the first id reaches the task all the same.
    await b.api.updateTask(made.id, { due: null });
    expect(p.tasks.find((t) => t.id === real)!.due).toBeNull();
  });

  it("opens with the last board and what waits after a restart, and sends it from there", async () => {
    const { p, store, b } = await cutOff();
    b.remember(ME);
    await b.api.updateTask("b", { due: "2027-01-05" });
    b.close(); await settle();
    const again = open(p, store);
    await expect(again.read()).rejects.toMatchObject({ code: "upstream_error" });
    const last = (await again.last())!;
    expect(last.data.tasks.find((t) => t.id === "b")!.due).toBe("2027-01-05");
    expect((await again.last())).toBe(last); // the same answer, so that nothing is drawn again
    expect(again.now().waiting.has("b")).toBe(true);
    p.up = true;
    await again.api.board();
    expect(p.tasks.find((t) => t.id === "b")!.due).toBe("2027-01-05");
    expect(again.now().waiting.size).toBe(0);
  });

  it("does not make a task twice when only the answer was lost", async () => {
    const p = portal(), b = open(p);
    await b.api.board();
    p.lose = 1;
    const made = await b.api.createTask({ title: "Once", column: "todo" });
    expect(onlyHere(made.id)).toBe(true);
    const d = await b.api.board();
    expect(d.tasks.filter((t) => t.title === "Once")).toHaveLength(1);
    expect(p.asked).toEqual(["add Once"]);
    expect(b.sentAs(made.id)).toBe(d.tasks.find((t) => t.title === "Once")!.id);
  });

  it("does not send a save that hangs a second time once it gets through", async () => {
    const p = portal(), b = open(p);
    await b.api.board();
    let go = () => {};
    p.hang = new Promise((r) => { go = r; });
    const made = await b.api.createTask({ title: "Slow", column: "todo" });
    expect(onlyHere(made.id)).toBe(true);
    await b.api.updateTask(made.id, { due: "2027-02-01" }); // changed again meanwhile
    p.hang = undefined; go(); await settle();
    const d = await b.api.board();
    expect(d.tasks.filter((t) => t.title === "Slow")).toMatchObject([{ due: "2027-02-01" }]);
    expect(p.asked.filter((a) => a === "add Slow")).toHaveLength(1);
  });

  it("leaves a teammate's newer change in place, sends the rest, and offers the person's own", async () => {
    const { p, b } = await cutOff();
    await b.api.updateTask("a", { title: "Mine", due: "2027-01-04", base: task("a") });
    p.up = true; p.tasks[0]!.title = "Theirs";
    await b.api.board();
    expect(p.tasks[0]).toMatchObject({ title: "Theirs", due: "2027-01-04" });
    expect(b.now().waiting.size).toBe(0);
    expect(b.now().refused).toMatchObject([{ task: "a", field: "title", mine: "Mine", theirs: "Theirs" }]);
    await b.useMine(b.now().refused[0]!.id);
    expect(p.tasks[0]!.title).toBe("Mine");
    expect(b.now().refused).toEqual([]);
  });

  it("does not fight itself when a task is changed again while the first change is on its way", async () => {
    const { p, b } = await cutOff();
    await b.api.updateTask("a", { title: "One" });
    p.up = true;
    let go = () => {};
    p.hang = new Promise((r) => { go = r; });
    const read = b.api.board(); await settle();
    await b.api.updateTask("a", { title: "Two" });
    p.hang = undefined; go(); await read;
    await b.api.board();
    expect(p.tasks[0]!.title).toBe("Two");
    expect(b.now().refused).toEqual([]);
  });

  it("says what the Portal would not take, and keeps the words", async () => {
    const { p, b } = await cutOff();
    await b.api.createTask({ title: "Too many", column: "todo", notes: "Long words" });
    await b.api.updateTask("b", { notes: "For b" });
    p.up = true; p.tasks = p.tasks.filter((t) => t.id !== "b"); p.refuse = Object.assign(new Error("This board is full."), { code: "invalid" });
    await b.api.board();
    expect(b.now().waiting.size).toBe(0);
    expect(b.now().refused).toMatchObject([{ why: "This board is full.", add: { notes: "Long words" } }, { why: "The task is no longer on this board.", patch: { notes: "For b" } }]);
    p.refuse = undefined;
    await b.useMine(b.now().refused[0]!.id);
    expect(p.tasks.at(-1)).toMatchObject({ title: "Too many" });
    await b.dismiss(b.now().refused[0]!.id);
    expect(b.now().refused).toEqual([]);
  });

  it("sends the parts the Portal takes when one of them has no place any more", async () => {
    const { p, b } = await cutOff();
    await b.api.updateTask("a", { title: "a, sooner", notes: "By Friday", column: "doing", due: "2027-01-04", fields: { points: 3, size: "big" } });
    p.up = true; p.held = true;
    await b.api.board();
    expect(p.tasks[0]).toMatchObject({ title: "a, sooner", notes: "By Friday", due: "2027-01-04", column: "todo", fields: { points: 3 } });
    expect(b.now().waiting.size).toBe(0);
    expect(b.now().refused).toMatchObject([{ task: "a", patch: { column: "doing" }, why: "This task is blocked by unfinished dependencies." }, { task: "a", patch: { fields: { size: "big" } }, why: "A detail that was filled in is no longer on this board." }]);
    p.held = false;
    await b.useMine(b.now().refused[0]!.id);
    expect(p.tasks[0]!.column).toBe("doing");
  });

  it("saves a new task whose column and field are gone, and says which part has no place", async () => {
    const { p, b } = await cutOff();
    const t = await b.api.createTask({ title: "Leaflet", notes: "Both sides", column: "doing", due: "2027-03-01", fields: { gone: 1 } });
    await b.say(t, { text: "Ask Eva", marks: [] }, "Ask Eva");
    const create = p.api.createTask;
    p.api.createTask = async (i) => { if (i.fields) throw Object.assign(new Error("This board has no field 'gone'."), { code: "invalid_input" }); return create(i); };
    p.up = true; p.lose = 1; // the task arrives, and the answer does not come back
    await b.read().catch(() => {}); await b.read();
    const made = p.tasks.filter((x) => x.title === "Leaflet");
    expect(made).toMatchObject([{ notes: "Both sides", column: "doing", due: "2027-03-01" }]);
    expect(b.now()).toMatchObject({ count: 0, refused: [{ task: made[0]?.id, why: "A detail that was filled in is no longer on this board." }] });
    expect(p.said.map((c) => [c.taskId, c.body])).toEqual([[made[0]?.id, "Ask Eva"]]);
  });

  it("says who wrote for the person in both steps, so an app does nothing in two that it may not do in one", async () => {
    const { p, b } = await cutOff(), said: unknown[] = [], update = p.api.updateTask;
    await b.api.createTask({ title: "Leaflet", column: "done", via: "Helper", viaApp: "app.helper" });
    p.api.createTask = ((create) => async (i: NewTask) => { said.push([i.column, i.via, i.viaApp]); if (i.column) throw Object.assign(new Error("An app cannot do that."), { code: "forbidden" }); return create(i); })(p.api.createTask);
    p.api.updateTask = async (id, patch) => { said.push([patch.column, patch.via, patch.viaApp]); return update(id, patch); };
    p.up = true; await b.read();
    expect(said).toEqual([["done", "Helper", "app.helper"], [undefined, "Helper", "app.helper"], ["done", "Helper", "app.helper"]]);
  });

  it("does not put a change that is tried again over what a teammate wrote since", async () => {
    const { p, b } = await cutOff();
    await b.api.updateTask("a", { notes: "Mine" });
    p.up = true; p.refuse = Object.assign(new Error("Not on this board."), { code: "invalid_input" });
    await b.api.board();
    p.refuse = undefined;
    p.tasks[0]!.notes = "Theirs";
    await b.useMine(b.now().refused[0]!.id);
    await b.api.board();
    expect(p.tasks[0]!.notes).toBe("Theirs");
    expect(b.now().refused).toMatchObject([{ task: "a", field: "notes", mine: "Mine", theirs: "Theirs" }]);
  });

  it("places a card under the one it was put under, wherever that is by then", async () => {
    const p = portal();
    p.tasks = ["a", "b", "c", "d", "e"].map((id, order) => task(id, { order }));
    const b = open(p), order = () => [...p.tasks].sort((x, y) => x.order - y.order).map((t) => t.id).join("");
    const save = p.api.updateTask, under: unknown[] = [];
    p.api.updateTask = async (id, patch) => { under.push([id, patch.above]); return save(id, patch); };
    await b.api.board(); b.remember(ME); await settle();
    p.up = false;
    await b.read().catch(() => {});
    await b.api.moveTask("e", { column: "todo", index: 1, above: "a" }); // under a
    await b.api.moveTask("d", { column: "todo", index: 2 }); // under e
    await b.api.moveTask("c", { column: "todo", index: 0 }); // to the top
    p.up = true;
    p.tasks = moveLocal([...p.tasks, task("x", { order: 9 }), task("y", { order: 10 })], "a", "todo", 6); // a teammate added two and put a last
    await b.api.board();
    expect(order()).toBe("cbxyaed");
    expect(under).toEqual([["e", "a"], ["d", "e"], ["c", undefined]]); // the Portal hears it too: it may change once more on the way
    expect(b.now().refused).toEqual([]);
  });

  it("puts a card at the end of the column it went to last, not at its place in the one before", async () => {
    const { p, b } = await cutOff();
    p.tasks.push(task("d", { column: "done" }), task("e", { column: "done", order: 1 }));
    await b.api.moveTask("a", { column: "doing", index: 0 });
    await b.api.moveTask("a", { column: "done" });
    expect(b.now().waiting.size).toBe(1);
    expect(folded({ kind: "change", id: "a", at: 1, title: "a", patch: { column: "doing", index: 0 }, base: { column: "todo" } }, "a", 2, "a", { column: "done" }, task("a"))?.patch).toEqual({ column: "done" });
  });

  it("lets a change that is put back wait for nothing, and a task only made here be deleted here", async () => {
    const { b } = await cutOff();
    await b.api.moveTask("a", "doing");
    await b.api.moveTask("a", "todo");
    expect(b.now().waiting.size).toBe(0);
    const made = await b.api.createTask({ title: "Never mind" });
    expect(await b.api.comments(made.id)).toEqual([]);
    expect(onlyHere((await b.api.addComment(made.id, "hello")).id)).toBe(true); // it waits with its task, and goes with it
    await b.api.deleteTask(made.id);
    expect(b.now().waiting.size).toBe(0);
  });

  it("asks the Portal for what needs its answer at that moment", async () => {
    const p = portal(), b = open(p);
    p.workflow = { reviewColumn: "doing", doneColumn: "done", reviewerId: "u2", revision: "r1" };
    await b.api.board();
    p.up = false;
    await expect(b.read()).rejects.toBeTruthy();
    await expect(b.api.moveTask("c", { column: "done" })).rejects.toMatchObject({ code: "upstream_error" });
    await expect(b.api.updateTask("c", { column: "done", reviewedRevision: "x" })).rejects.toMatchObject({ code: "upstream_error" });
    await expect(b.api.deleteTask("c")).rejects.toMatchObject({ code: "upstream_error" });
    expect(b.now().waiting.size).toBe(0);
  });

  it("fails as before when no board was ever read here", async () => {
    const p = portal(), b = open(p);
    p.up = false;
    await expect(b.api.createTask({ title: "x" })).rejects.toMatchObject({ code: "upstream_error" });
    expect(await b.last()).toBeNull();
  });
});

describe("what is on this device", () => {
  it("goes when the Portal says the person is out", async () => {
    const p = portal(), store = storage(), b = open(p, store);
    await b.api.board(); await settle();
    expect(store.held.has("k/board")).toBe(true);
    await expect(b.read(async () => { throw fail("forbidden"); })).rejects.toMatchObject({ code: "forbidden" });
    await settle();
    expect(store.held.has("k/board")).toBe(false);
    expect(await b.last()).toBeNull();
  });

  it("says what can't be sent any more once the person is taken off the board, and sends it when they are let in again", async () => {
    const { p, store, b } = await cutOff();
    await b.api.updateTask("a", { notes: "Matt paper" });
    const mine = await b.api.createTask({ title: "Leaflet" });
    await b.say({ id: "a", title: "a" }, { text: "Booked", marks: [] }, "Booked");
    await b.say(mine, { text: "Both sides", marks: [] }, "Both sides");
    expect(b.now()).toMatchObject({ offline: true, count: 4 });
    p.up = true;
    await expect(b.read(async () => { throw fail("not_found"); })).rejects.toMatchObject({ code: "not_found" });
    // Not "offline", and nothing waits: it can't be sent. The words are all there.
    expect(b.now()).toMatchObject({ offline: false, count: 0 });
    expect(b.now().refused.map((r) => [r.title, r.patch ?? r.say?.body ?? r.add])).toEqual([["a", { notes: "Matt paper" }], ["Leaflet", { title: "Leaflet" }], ["a", "Booked"], ["Leaflet", "Both sides"]]);
    expect(p.asked).toEqual([]);
    // Again, and after a restart: they are said once.
    const later = open(p, store);
    await expect(later.read(async () => { throw fail("forbidden"); })).rejects.toBeTruthy();
    expect(later.now().refused).toHaveLength(4);
    await later.dismiss(must(later.now().refused[2]).id);
    // Let in again.
    await later.read();
    expect(later.now()).toMatchObject({ count: 0, refused: [] });
    expect(must(p.tasks.find((t) => t.id === "a")).notes).toBe("Matt paper");
    expect(p.said.map((c) => [p.tasks.find((t) => t.id === c.taskId)?.title, c.body])).toEqual([["Leaflet", "Both sides"]]);
  });

  it("loses none of many changes that are not taken", async () => {
    const { p, b } = await cutOff();
    for (let i = 1; i <= 60; i++) await b.api.createTask({ title: `Line ${i}` });
    p.up = true; p.refuse = fail("forbidden");
    await b.read();
    expect(b.now().refused).toHaveLength(60);
    expect(b.now().refused[0]?.title).toBe("Line 1");
  });

  it("is sent by one view when two are open", async () => {
    const { p, store, b } = await cutOff();
    await b.api.createTask({ title: "One of it" });
    const other = open(p, store);
    p.up = true;
    await Promise.all([b.api.board(), other.api.board()]);
    await Promise.all([b.api.board(), other.api.board()]);
    expect(p.tasks.filter((t) => t.title === "One of it")).toHaveLength(1);
    expect(b.now().waiting.size + other.now().waiting.size).toBe(0);
  });

  it("keeps the words of the task that is being written until they are saved", async () => {
    let hold: string | undefined;
    const { p, b } = await cutOff({ hold: () => hold });
    await b.api.updateTask("a", { title: "New" });
    await b.api.updateTask("b", { title: "Other" });
    hold = "a"; p.up = true;
    expect(titles(await b.api.board())).toEqual(["New@todo", "Other@todo", "c@doing"]);
    expect(p.asked).toEqual(["change b"]);
    hold = undefined;
    await b.api.board();
    expect(p.tasks[0]!.title).toBe("New");
  });

  it("answers whoever checks a change with the board that is kept, also after it was closed", async () => {
    const { store, b, p } = await cutOff();
    await b.api.moveTask("a", { column: "done" });
    expect([titles(await b.api.board()), b.keeping()]).toEqual([["a@done", "b@todo", "c@doing"], true]);
    const again = open(p, store);
    expect([titles(await again.api.board()), again.keeping()]).toEqual([["a@done", "b@todo", "c@doing"], true]);
  });

  it("fails as it always did where nothing can be kept, and does not stop trying", async () => {
    const store = storage(), full = { ...store, compareExchange: async () => { throw new Error("no room"); } };
    const p = portal(), b = open(p, full as unknown as typeof store);
    await b.api.board(); await settle();
    p.up = false;
    await expect(b.api.createTask({ title: "One" })).rejects.toMatchObject({ code: "upstream_error" });
    await expect(b.api.updateTask("a", { title: "One" })).rejects.toMatchObject({ code: "upstream_error" });
    await expect(b.api.board()).rejects.toMatchObject({ code: "upstream_error" });
    expect([b.keeping(), p.asked]).toEqual([false, ["add One", "change a"]]);
    p.up = true;
    expect(await b.api.createTask({ title: "Two" })).toMatchObject({ title: "Two" });
  });

  it("drops the oldest finished tasks to fit, and never an open one", () => {
    const data = portal().data();
    data.tasks = [task("old", { column: "done", updatedAt: 1, notes: "x".repeat(400) }), task("new", { column: "done", updatedAt: 9, notes: "x".repeat(400) }), task("open", { notes: "x".repeat(400) })];
    const all = { v: 1 as const, at: 1, data }, size = JSON.stringify(all).length;
    expect(fitting(all, size)).toBe(all);
    expect(fitting(all, size - 100)).toMatchObject({ cut: 1, data: { tasks: [{ id: "new" }, { id: "open" }] } });
    expect(fitting(all, 300)).toBeNull();
  });

  describe("a board too large for one value", () => {
    const many = (n: number, note: string) => Array.from({ length: n }, (_, i) => task(`t${i}`, { order: i, column: i % 4 ? "todo" : "done", notes: note.padEnd(1_000, ".") }));
    const large = async (store = storage()) => {
      const p = portal();
      p.tasks = many(2_000, "first");
      const b = open(p, store);
      await b.api.board(); b.remember(ME); b.close(); await settle();
      return { p, store };
    };
    const offline = async (p: P, store: ReturnType<typeof storage>) => { p.up = false; const b = open(p, store); await b.read().catch(() => {}); return must((await b.last()) ?? undefined); };

    it("is kept in full, each value small enough", async () => {
      const { p, store } = await large(), last = await offline(p, store);
      expect([last.data.tasks.length, last.cut]).toEqual([2_000, 0]);
      expect(Math.max(...[...store.held.values()].map((v) => v.length))).toBeLessThan(1024 * 1024);
      // A Mini that knows of the first value only: what is open is in it before what is done, and it says how many are missing.
      const first = JSON.parse(must(store.held.get("k/board"))) as { cut: number; data: BoardData };
      expect(first.cut).toBe(2_000 - first.data.tasks.length);
      expect(first.data.tasks.every((t) => t.column === "todo")).toBe(true);
    });

    it("a newer copy takes the place of the older one, and one that was cut short leaves the older one whole", async () => {
      const { p, store } = await large();
      p.tasks = many(2_000, "second");
      const b = open(p, store); await b.api.board(); b.close(); await settle();
      expect(new Set((await offline(p, store)).data.tasks.map((t) => t.notes.replace(/\.+/, "")))).toEqual(new Set(["second"]));
      const values = store.held.size;
      p.up = true; p.tasks = many(2_000, "third");
      const set = store.set;
      store.set = async (k, v) => { if (k === "k/board") throw new Error("closed"); return set(k, v); };
      const c = open(p, store); await c.api.board(); c.close(); await settle();
      store.set = set;
      const last = await offline(p, store);
      expect([last.data.tasks.length, last.cut, last.data.tasks[0]?.notes.slice(0, 6)]).toEqual([2_000, 0, "second"]);
      p.up = true; p.tasks = many(2_000, "fourth");
      const d = open(p, store); await d.api.board(); d.close(); await settle();
      expect(store.held.size).toBe(values); // nothing is left behind
    });

    it("leaves nothing here once the person is taken out of it", async () => {
      const { p, store } = await large(), b = open(p, store);
      await b.read(async () => { throw Object.assign(new Error("No."), { code: "forbidden" }); }).catch(() => {});
      await settle();
      expect([...store.held.keys()].filter((k) => k.startsWith("k/board"))).toEqual([]);
    });
  });
});

it("folds changes of one task into one, from what it was before the first", () => {
  const was = task("a", { fields: { f: 1 }, assignee: "user:u1", assigneeLabel: "Asha" });
  const one = folded(undefined, "a", 5, "a", { title: "x", fields: { f: 2, g: 3 } }, was)!;
  const two = folded(one, "a", 9, "a", { title: "y", fields: { f: 1 }, assignee: null }, { ...was, title: "x", fields: { f: 2, g: 3 } })!;
  expect(two).toMatchObject({ at: 5, patch: { title: "y", fields: { g: 3 }, assignee: null }, base: { title: "a", fields: { g: null }, assignee: "user:u1", assigneeLabel: "Asha" } });
  expect(two.patch.fields).toEqual({ g: 3 });
  expect(overlay(portal().data(), [{ kind: "change", id: "gone", at: 1, title: "", patch: { title: "x" }, base: {} }]).tasks).toHaveLength(3);
});

describe("comments without a connection", () => {
  const words = (text: string) => ({ text, marks: [] });
  const say = (b: OfflineBoard, id: string, body: string, parent?: string) => b.say({ id, title: id }, words(body), body, parent);

  it("shows the ones read last, also after a restart, and none that were never read", async () => {
    const p = portal(), store = storage(), b = open(p, store);
    await b.api.addComment("a", "Ready for a look");
    await b.api.board();
    expect((await b.comments("a")).at).toBeUndefined();
    await settle();
    p.up = false;
    for (const x of [b, open(p, store)]) {
      const was = await x.comments("a");
      expect(was.rows.map((c) => c.body)).toEqual(["Ready for a look"]);
      expect(was.at).toBeGreaterThan(0);
      await expect(x.comments("b")).rejects.toMatchObject({ code: "upstream_error" });
    }
  });

  it("keeps what is said, in order, over a restart, and sends each once", async () => {
    const { p, store, b } = await cutOff();
    expect(await say(b, "a", "One")).toBeNull();
    expect(await say(b, "a", "Two", "c0")).toBeNull();
    expect(p.asked).toEqual([]);
    expect(b.now()).toMatchObject({ count: 2, waiting: new Set(), marked: new Set(["a"]) });
    b.close();
    const again = open(p, store);
    p.up = true;
    await again.api.board();
    expect(p.asked).toEqual(["say One", "say Two"]);
    expect(p.said.map((c) => c.thread?.parentId)).toEqual([null, "c0"]);
    expect(again.now()).toMatchObject({ count: 0, says: [] });
    await again.api.board();
    expect(p.said).toHaveLength(2);
  });

  it("goes with the task it was written on when that is only here too", async () => {
    const { p, b } = await cutOff();
    const made = await b.api.createTask({ title: "New" });
    await say(b, made.id, "On the new one");
    expect(await b.comments(made.id)).toEqual({ rows: [] });
    p.up = true;
    await b.api.board();
    expect(p.said).toMatchObject([{ taskId: b.sentAs(made.id), body: "On the new one" }]);
    expect(b.now().count).toBe(0);
  });

  it("goes away with a task that is deleted here", async () => {
    const { p, b } = await cutOff();
    const made = await b.api.createTask({ title: "New" });
    await say(b, made.id, "Never mind"); await say(b, "a", "Stays");
    await b.api.deleteTask(made.id);
    expect(b.now().says.map((s) => s.body)).toEqual(["Stays"]);
    p.up = true; await b.api.board();
    expect(p.said.map((c) => c.body)).toEqual(["Stays"]);
  });

  it("does not post a comment twice when only the answer was lost, or it hung", async () => {
    const { p, b } = await cutOff();
    p.up = true; await b.api.board();
    p.lose = 1;
    expect(await say(b, "a", "Lost")).toBeNull();
    expect(p.said).toHaveLength(1);
    await b.api.board();
    expect(p.said.map((c) => c.body)).toEqual(["Lost"]);
    let go = () => {};
    p.hang = new Promise<void>((r) => { go = r; });
    expect(await say(b, "a", "Slow")).toBeNull();
    p.hang = undefined; go();
    await b.api.board();
    expect(p.said.map((c) => c.body)).toEqual(["Lost", "Slow"]);
    expect(b.now().count).toBe(0);
  });

  it("does not post twice when Mini closed while it was sent", async () => {
    const { p, store, b } = await cutOff();
    await say(b, "a", "Once");
    p.up = true; p.lose = 1;
    await b.api.board();
    expect(b.now().count).toBe(1);
    const again = open(p, store);
    await again.api.board();
    expect(p.said).toHaveLength(1);
    expect(again.now().count).toBe(0);
  });

  it("can be taken back to write on, and hands the words back when the Portal does not take them", async () => {
    const { p, b } = await cutOff();
    await say(b, "a", "Half a tho");
    expect(await b.unsay(b.now().says[0].id)).toEqual(words("Half a tho"));
    expect(b.now().count).toBe(0);
    await say(b, "b", "For a task that goes");
    p.tasks = p.tasks.filter((t) => t.id !== "b");
    p.up = true;
    await b.api.board();
    expect(b.now().refused).toMatchObject([{ title: "b", say: { body: "For a task that goes" } }]);
    p.tasks.push(task("b"));
    await b.useMine(b.now().refused[0].id);
    await b.api.board();
    expect(p.said.map((c) => c.body)).toEqual(["For a task that goes"]);
    expect(b.now()).toMatchObject({ refused: [], count: 0 });
  });

  it("keeps the comments of the tasks read last", () => {
    const row = { rows: [{ body: "x".repeat(100) }] as Comment[] };
    const kept = fittingTalks({ v: 1, tasks: { old: { at: 1, ...row }, mid: { at: 2, ...row }, fresh: { at: 3, ...row } } }, 300);
    expect(Object.keys(kept.tasks)).toEqual(["fresh", "mid"]);
  });
});

describe("questions and hand-overs without a connection", () => {
  const TO = handoverBody("u2", { stands: "Copy is done", next: "Pick two pictures" });
  const give = async (b: OfflineBoard) => { const t = await handOver(b.api, must((await b.last())?.data.tasks.find((x) => x.id === "a")), "user:u2"); return { t, c: await b.api.addComment("a", TO) }; };

  it("keeps a hand-over with its note, through a restart, and sends the task first and the note once", async () => {
    const { p, store, b } = await cutOff();
    const { t, c } = await give(b);
    expect(t).toMatchObject({ assignee: "user:u2", assignedBy: "user:u1" });
    expect(c).toMatchObject({ taskId: "a", author: ME, body: TO });
    expect(onlyHere(c.id)).toBe(true);
    expect(b.now().says[0]?.words.text).toBe("Handed over to @Ben.\nWhere it stands: Copy is done\nWhat is next: Pick two pictures"); // what "Copy yours" copies
    expect(p.asked).toEqual([]);
    b.close();
    const again = open(p, store);
    p.up = true; p.lose = 2; // both arrive, and neither answer comes back
    for (let i = 0; i < 4; i++) await again.read().catch(() => {});
    expect(p.tasks[0]).toMatchObject({ assignee: "user:u2" });
    expect(p.said.map((x) => x.body)).toEqual([TO]);
    expect(p.asked[0]).toBe("change a");
    expect(again.now()).toMatchObject({ count: 0, refused: [] });
  });

  it("does not send the note when a teammate gave the task to somebody else first, and keeps its words", async () => {
    const { p, b } = await cutOff();
    await give(b);
    Object.assign(must(p.tasks[0]), { assignee: "user:u3", assigneeLabel: "Cy" });
    p.up = true;
    await b.read();
    expect(p.said).toEqual([]);
    expect(b.now().refused).toMatchObject([{ field: "assignee" }, { why: "Somebody else has this task now.", say: { body: TO } }]);
  });

  it("asks how it is going once, however often it is pressed, and not when the task has moved on", async () => {
    const p = portal(), b = open(p);
    p.clock = Date.now(); // a question is open for a day
    Object.assign(must(p.tasks[0]), { assignee: "user:u2" }); Object.assign(must(p.tasks[1]), { assignee: "user:u2" });
    await b.api.board(); b.remember(ME);
    await b.comments("a"); await b.comments("b"); await settle();
    p.up = false;
    await expect(b.read()).rejects.toBeTruthy();
    const ask = (taskId: string) => askOnce(b.api, { taskId, to: "u2", meId: "u1" });
    expect(await ask("a")).toMatchObject({ ok: true, sent: true });
    expect(await ask("a")).toMatchObject({ ok: true, sent: false });
    expect(await ask("b")).toMatchObject({ ok: true, sent: true });
    Object.assign(must(p.tasks[1]), { assignee: "user:u3" });
    p.up = true;
    await b.read(); await b.read();
    expect(p.said.map((x) => [x.taskId, x.body])).toEqual([["a", askHowBody("u2")]]);
    expect(b.now().refused).toMatchObject([{ task: "b", why: "Somebody else has this task now." }]);
    expect(await ask("a")).toMatchObject({ ok: true, sent: false });
  });

  it("keeps \"I have this\", and leaves a bot's comment to fail", async () => {
    const { p, b } = await cutOff();
    Object.assign(must(p.tasks[0]), { assignee: "user:u1" });
    expect(onlyHere((await b.api.addComment("a", takeBody("u2"))).id)).toBe(true);
    await expect(b.api.addComment("a", "Built it", "agent")).rejects.toMatchObject({ code: "upstream_error" });
    p.up = true;
    await b.read();
    expect(p.said.map((x) => x.body)).toEqual([takeBody("u2")]);
  });
});
