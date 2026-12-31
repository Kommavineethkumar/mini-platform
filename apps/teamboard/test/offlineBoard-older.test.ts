// What Board keeps on this device, between the versions: a Mini that goes back to the Board of 26 December (which knows of one stored
// value, and of no place in a column, note or part of a change), and forward again. That day's code itself, with MINI_E2E_OLDER
// (docs/dev/TESTING.md, "Old and new Minis together").
import { describe, expect, it } from "vitest";
import { moveLocal, type BoardData, type Comment, type Task } from "../src/core";
import * as now from "../src/offlineBoard";
import type { BoardApi, NewTask, TaskPatch } from "../src/portal";

const ME = { id: "u1", name: "Asha" }, at = process.env.MINI_E2E_OLDER;
type Code = Pick<typeof now, "offlineBoard">;
const older = (): Promise<Code> => import(/* @vite-ignore */ `${at}/apps/teamboard/src/offlineBoard.ts`) as Promise<Code>;
const task = (id: string, more: Partial<Task> = {}): Task => ({ id, boardId: "b", workspaceId: "ws", projectId: null, title: id, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null,
  labels: [], fields: {}, createdBy: ME, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...more });
const must = <T,>(v: T | undefined | null): T => { if (v === undefined || v === null) throw new Error("missing"); return v; };
const settle = () => new Promise((r) => setTimeout(r, 5));

/** A Portal, and this device's storage beside it. */
function world(tasks: Task[]) {
  const held = new Map<string, string>(), w = { tasks, said: [] as Comment[], up: true, asked: [] as string[], clock: 100 };
  const answer = <T,>(what: string, fn: () => T): Promise<T> => { if (!w.up) return Promise.reject(Object.assign(new Error("Not reached."), { code: "upstream_error" })); w.asked.push(what); return Promise.resolve(structuredClone(fn())); };
  const store = {
    get: async <T = unknown>(k: string) => { const v = held.get(k); return v === undefined ? undefined : JSON.parse(v) as T; }, set: async (k: string, v: unknown) => { held.set(k, JSON.stringify(v)); }, delete: async (k: string) => { held.delete(k); },
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (held.get(k) !== (was === undefined ? undefined : JSON.stringify(was))) return false; held.set(k, JSON.stringify(next)); return true; },
  };
  const api = {
    board: () => answer("read", () => ({ board: { id: "b", workspaceId: "ws", projectId: null, columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] }, tasks: w.tasks, people: [ME], can: { write: true, delete: true, columns: true } }) as unknown as BoardData),
    milestones: () => answer("milestones", () => []),
    createTask: (i: NewTask) => answer(`add ${i.title}`, () => { const t = task(`t${++w.clock}`, { order: w.tasks.length, ...(i as Partial<Task>), createdAt: w.clock }); w.tasks.push(t); return t; }),
    updateTask: (id: string, { base: _b, index, above: _a, workflowRevision: _w, ...patch }: TaskPatch) => answer(`change ${id}`, () => {
      if (index !== undefined || patch.column) w.tasks = moveLocal(w.tasks, id, patch.column ?? must(w.tasks.find((t) => t.id === id)).column, index);
      return Object.assign(must(w.tasks.find((t) => t.id === id)), patch);
    }),
    comments: (id: string) => answer("comments", () => w.said.filter((c) => c.taskId === id)),
    addComment: (id: string, body: string) => answer(`say ${body}`, () => { const c = { id: `c${++w.clock}`, taskId: id, author: ME, via: null, body, createdAt: ++w.clock, thread: { parentId: null, reactions: [] } } as Comment; w.said.push(c); return c; }),
  } as unknown as BoardApi;
  const open = (code: Code) => code.offlineBoard(api, { store, key: "k", me: async () => ME, clock: () => ++w.clock, slowMs: 30 });
  return Object.assign(w, { held, open });
}
type World = ReturnType<typeof world>;

describe.skipIf(!at)("Board's stored values, between this version and the one of 26 December", () => {
  const many = (n: number, note: string) => Array.from({ length: n }, (_, i) => task(`t${i}`, { order: i, column: i % 4 ? "todo" : "done", notes: note.padEnd(1_000, ".") }));
  const online = async (w: World, code: Code) => { w.up = true; const b = w.open(code); await b.api.board(); b.remember(ME); b.close(); await settle(); };
  const offline = async (w: World, code: Code) => { w.up = false; const b = w.open(code); await b.read().catch(() => {}); const last = must(await b.last()); b.close(); await settle(); return last; };
  const words = (d: BoardData) => [...new Set(d.tasks.map((t) => t.notes.replace(/\.+/, "")))];

  it("a large board: the older one shows what is open and says what is missing, and what it keeps is shown here without old tasks among it", async () => {
    const was = await older(), w = world(many(2_000, "first"));
    await online(w, now);
    const there = await offline(w, was);
    expect(there.data.tasks.every((t) => t.column === "todo")).toBe(true);
    expect([there.cut, there.data.tasks.length > 600]).toEqual([2_000 - there.data.tasks.length, true]);
    // It reads the board again and keeps its own copy, where that fits.
    w.tasks = many(600, "second");
    await online(w, was);
    expect(await offline(w, now)).toMatchObject({ cut: 0, data: { tasks: { length: 600 } } });
    expect(words((await offline(w, now)).data)).toEqual(["second"]);
    w.tasks = many(2_000, "third");
    await online(w, now);
    const back = await offline(w, now);
    expect([back.data.tasks.length, back.cut, words(back.data)]).toEqual([2_000, 0, ["third"]]);
  });

  const change = async (w: World, code: Code) => {
    w.up = true;
    const b = w.open(code); await b.read(); b.remember(ME);
    w.up = false; b.cut();
    await b.api.updateTask("c", { column: "todo", index: 1 });
    await b.api.updateTask("a", { title: "Poster" });
    await b.api.createTask({ title: "Bring cake", due: "2027-01-05" } as NewTask);
    await b.say({ id: "b", title: "b" }, { text: "On my way", marks: [] }, "On my way");
    expect(b.now().count).toBe(4);
    b.close(); await settle();
  };
  it.each<[string, string]>([["this version", "the older one"], ["the older one", "this version"]])("what waits from %s is sent by %s, once, and is where it was put", async (first, second) => {
    const code = async (which: string) => (which === "this version" ? now : await older());
    const w = world([task("a"), task("b", { order: 1 }), task("c", { column: "doing" })]);
    await change(w, await code(first));
    w.up = true; w.asked = [];
    for (let i = 0; i < 2; i++) { const b = w.open(await code(second)); b.remember(ME); await b.read(); await settle(); expect([b.now().count, b.now().refused]).toEqual([0, []]); b.close(); }
    expect(w.asked.filter((x) => /^(add|change|say)/.test(x)).sort()).toEqual(["add Bring cake", "change a", "change c", "say On my way"]);
    expect(w.tasks.filter((t) => t.column === "todo").sort((x, y) => x.order - y.order).map((t) => t.title)).toEqual(["Poster", "c", "b", "Bring cake"]);
  });
});
