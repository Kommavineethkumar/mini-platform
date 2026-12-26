// A long personal board, over a store with the host's own limits: 1 MB to a value, 4 MiB to a write.
import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import { BOARD_ROOM, bytesOf } from "../src/boardParts";
import { importInto } from "../src/bringBoard";
import { type KvStore, makeTask, personalBoard, personalKey, type PersonalState, savedBoard, taskId } from "../src/personal";
import { workerStore } from "../src/worker";

const WS = "local:ws_1", KEY = personalKey(WS);
type Host = ReturnType<typeof createTestHost>;
const open = (host: Host, store: KvStore = workerStore(host.ctx)) => personalBoard(store, { workspace: WS });
const kept = (host: Host) => [...host.kv.keys()].filter((k) => k.startsWith("personal:board"));
const own = (host: Host) => host.kv.get(KEY) as PersonalState & { more?: string[] };
const partKeys = (host: Host) => (own(host).more ?? []).map((id) => `personal:board-more:local:ws_1:${id}`);
const there = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("not there"); return v; };
const saved = async (host: Host) => there(await savedBoard(workerStore(host.ctx), WS));

/** A board as an older Mini saved it: one value, `n` tasks of some 600 bytes, most of them finished. */
function older(n: number, notes = 130): PersonalState {
  const s: PersonalState = { v: 1, seq: n, createdAt: 1, tasks: [], comments: [] };
  for (let i = 0; i < n; i++) s.tasks.push(makeTask(WS, taskId(1000 + i, i), 1000 + i, { title: `Task ${i} مهمة`, column: i % 5 ? "done" : "todo", order: i, notes: "n".repeat(notes), writtenBy: ["me"], commentCount: i % 50 ? 0 : 1 }));
  s.comments = s.tasks.filter((_, i) => i % 50 === 0).map((t, i) => ({ id: `cmt_${i}`, taskId: t.id, author: { id: "me", name: "You" }, via: null, body: `About ${t.id}`, createdAt: 5 + i }));
  return s;
}
/** As many tasks as one value of the host holds. */
const FULL = (() => { let n = 1400; while (bytesOf(JSON.stringify(older(n + 20))) < 1024 * 1024) n += 20; return n; })();
const start = (s: PersonalState): Host => { const host = createTestHost(); host.kv.set(KEY, JSON.parse(JSON.stringify(s))); return host; };
const byId = (tasks: PersonalState["tasks"]) => [...tasks].sort((a, b) => (a.id < b.id ? -1 : 1));

describe("a long personal board", () => {
  it("stays one value while it is short, written as it always was", async () => {
    const host = start(older(1000));
    await open(host).api.createTask({ title: "One more" });
    expect(kept(host)).toEqual([KEY]);
    expect(own(host).more).toBeUndefined();
    expect(own(host).tasks).toHaveLength(1001);
  });

  it("takes one more task where a value of 1 MB is full, and loses nothing", async () => {
    const before = older(FULL), host = start(before), { api } = open(host);
    const made = await api.createTask({ title: "Book the van", notes: "x".repeat(9000) });
    const all = await saved(host);
    expect(byId(all.tasks.filter((t) => t.id !== made.id))).toEqual(byId(before.tasks));
    expect([...all.comments].sort((a, b) => a.createdAt - b.createdAt)).toEqual(before.comments);
    expect(kept(host).length).toBeGreaterThan(1);
    // What is still to do is in the board's own value, and the longest finished are the ones that left it.
    expect(own(host).tasks.filter((t) => t.column === "todo")).toHaveLength(before.tasks.filter((t) => t.column === "todo").length + 1);
    expect(bytesOf(JSON.stringify(own(host)))).toBeLessThan(600_000);
  });

  it("changes, moves, comments on, deletes and puts back a task kept in a part", async () => {
    const host = start(older(FULL)), { api } = open(host);
    await api.createTask({ title: "Now it is in parts" });
    const here = new Set(own(host).tasks.map((t) => t.id)), far = there((await api.board()).tasks.find((t) => !here.has(t.id)));
    await api.updateTask(far.id, { title: "Changed" });
    await api.addComment(far.id, "Said later");
    await api.moveTask(far.id, "todo");
    expect(await api.task(far.id)).toMatchObject({ task: { title: "Changed", column: "todo" }, comments: [{ body: "Said later" }] });
    const { was } = await api.deleteTask(far.id) as { was: Parameters<NonNullable<typeof api.restoreTask>>[0] };
    expect((await api.board()).tasks).toHaveLength(FULL);
    await there(api.restoreTask)(was);
    expect(await api.task(far.id)).toMatchObject({ task: { title: "Changed" }, comments: [{ body: "Said later" }] });
    // Nothing of what was replaced is left behind.
    expect(kept(host).sort()).toEqual([KEY, ...partKeys(host)].sort());
  });

  it("keeps both changes when the window and an action change it at once", async () => {
    const host = start(older(FULL)), a = open(host).api, b = open(host).api;
    const far = there((await a.board({ q: "Task 1 " })).tasks[0]);
    await Promise.all([a.createTask({ title: "From the window" }), b.updateTask(far.id, { title: "From the action" }), a.addComment(far.id, "Both"), b.createTask({ title: "Second" })]);
    const { tasks } = await a.board();
    expect(tasks).toHaveLength(FULL + 2);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(FULL + 2);
    expect(await b.task(far.id)).toMatchObject({ task: { title: "From the action" }, comments: [{ body: "Both" }] });
  });

  it("is one value again once most of it was deleted", async () => {
    const host = start(older(FULL)), { api, change } = open(host);
    await api.createTask({ title: "In parts" });
    await change((s) => { s.tasks = s.tasks.slice(0, 300); s.comments = []; });
    expect(kept(host)).toEqual([KEY]);
    expect(own(host).more).toBeUndefined();
    expect(own(host).tasks).toHaveLength(300);
  });

  it("says that it is full in words that help, saves nothing of that change, and can still be made smaller", async () => {
    const host = start(older(1500)), { api, change } = open(host);
    const grow = (n: number) => change((s, now) => { for (let i = 0; i < n; i++) s.tasks.push(makeTask(WS, taskId(now, ++s.seq), now, { title: `More ${s.seq}`, column: "done", order: s.seq, notes: "z".repeat(5000) })); });
    let made = 1500;
    const error = await (async () => { for (;;) { try { await grow(60); made += 60; } catch (e) { return e as Error; } } })();
    expect(error.message).toMatch(/^Not saved: your board is full\. Delete old finished tasks to make room\.$/);
    expect((await api.board()).tasks).toHaveLength(made);
    expect(bytesOf(JSON.stringify(await saved(host)))).toBeGreaterThan(BOARD_ROOM * 0.8);
    const old = (await api.board()).tasks.filter((t) => t.title.startsWith("More")).slice(0, 5);
    for (const t of old) await api.deleteTask(t.id);
    await api.createTask({ title: "Room again" });
    expect((await api.board()).tasks).toHaveLength(made - 4);
  }, 20_000);

  it("shows the rest and forgets nothing when a part cannot be read", async () => {
    const host = start(older(FULL)), { api } = open(host);
    await api.createTask({ title: "In parts" });
    const lost = there(partKeys(host)[0]), part = host.kv.get(lost);
    host.kv.delete(lost);
    expect((await api.board()).tasks.length).toBeGreaterThan(500);
    await api.createTask({ title: "Meanwhile" });
    host.kv.set(lost, part);
    expect((await api.board()).tasks).toHaveLength(FULL + 2);
  });

  it("imports past what one value holds", async () => {
    const host = start(older(FULL)), { change } = open(host);
    const cards = Array.from({ length: 1200 }, (_, i) => ({ key: `k${i}`, title: `New ${i}`, column: "todo", notes: "", due: null, labels: [], fields: {} }));
    const { plan } = await change((s, now) => importInto(s, WS, now, { cards: cards as never, left: [], from: "Old list" }));
    expect(plan.add).toHaveLength(1200);
    expect((await saved(host)).tasks).toHaveLength(FULL + 1200);
  });

  it("without a write of several values it stays one value, and says so in plain words when that is full", async () => {
    const host = start(older(FULL)), { swapMany: _none, ...store } = workerStore(host.ctx);
    await expect(open(host, store).api.createTask({ title: "x", notes: "y".repeat(9000) })).rejects.toThrow(/your board is full/);
    expect(kept(host)).toEqual([KEY]);
  });
});
