// The personal board, its private links and what comes round are the person's only copy. Cut short, or written by a newer Board, they
// are never written over: opening Board used to put three sample tasks where such a board was.
import { describe, expect, it } from "vitest";
import { partKey, readKept } from "../src/boardParts";
import type { Task } from "../src/core";
import { parseRules, rulesOver } from "../src/comesRound";
import { type KvStore, makeTask, personalApi, personalKey } from "../src/personal";
import { changePrivate, readPrivate } from "../src/privateWork";
import { addPicks, dropPicks, type Kept, writeKept } from "../src/todayPicks";

const WS = "local:ws_1", KEY = personalKey(WS), NOW = 1_700_000_000_000;
const unread = { code: "conflict", message: expect.stringContaining("could not be read. Nothing was changed") };
function memory(init: Record<string, unknown> = {}): KvStore & { m: Map<string, unknown> } {
  const m = new Map(Object.entries(init)), same = (k: string, v: unknown) => JSON.stringify(m.get(k)) === JSON.stringify(v);
  return {
    m, get: async <T,>(k: string) => structuredClone(m.get(k)) as T, set: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => { m.delete(k); },
    compareExchange: async (k, was, next) => { if (!same(k, was)) return false; if (next === undefined) m.delete(k); else m.set(k, structuredClone(next)); return true; },
    swapMany: async (k, was, entries, gone) => { if (!same(k, was)) return false; for (const g of gone) m.delete(g); for (const [e, v] of Object.entries(entries)) m.set(e, structuredClone(v)); return true; },
  };
}
const task = (id: string, title: string, more: Partial<Task> = {}): Task => makeTask(WS, id, NOW, { title, column: "todo", order: 0, ...more });
const board = (tasks: unknown[], comments: unknown[] = [], more: object = {}) => ({ v: 1, seq: 9, createdAt: NOW, tasks, comments, ...more });

describe("the personal board", () => {
  for (const [what, there] of [["a newer shape", { v: 2, lanes: { todo: [task("a", "Renew the passport")] } }], ["cut short", '{"v":1,"tasks":[{"id"'], ["without its comments", { v: 1, seq: 1, createdAt: 1, tasks: [task("a", "Renew the passport")] }]] as const) {
    it(`is left as it is when it cannot be read (${what}), by opening it and by adding to it`, async () => {
      const store = memory({ [KEY]: there }), api = personalApi(store, { workspace: WS }, () => NOW);
      await expect(api.board()).rejects.toMatchObject(unread);
      await expect(api.createTask({ title: "Buy milk" })).rejects.toMatchObject(unread);
      expect(store.m.get(KEY)).toEqual(there);
    });
  }
  it("begins with its starting points where nothing is stored", async () => {
    const store = memory();
    expect((await personalApi(store, { workspace: WS }, () => NOW).board()).tasks).toHaveLength(3);
  });
  it("shows the rest when one task or comment cannot be read, and keeps that one through a change", async () => {
    const odd = { id: "n", heading: [["Ask Priya", 2]] }, said = { id: "c9", by: "me", parts: ["yes"] };
    const store = memory({ [KEY]: board([null, odd, task("a", "Renew the passport")], [said]) }), api = personalApi(store, { workspace: WS }, () => NOW);
    expect((await api.board()).tasks.map((t) => t.title)).toEqual(["Renew the passport"]);
    await api.createTask({ title: "Buy milk" });
    const now = store.m.get(KEY) as { tasks: unknown[]; comments: unknown[] };
    expect(now.tasks).toHaveLength(3);
    expect(now.tasks).toContainEqual(odd);
    expect(now.comments).toEqual([said]);
  });
  it("keeps it also when it was in a part of a long board", async () => {
    const odd = { id: "n", heading: [["Ask Priya", 2]] }, long = "x".repeat(9_000);
    const done = Array.from({ length: 40 }, (_, i) => task(`d${i}`, `Old ${i}`, { column: "done", notes: long }));
    const store = memory({ [KEY]: board([task("a", "Renew the passport", { notes: long })], [], { more: ["p1"] }), [partKey(KEY, "p1")]: { v: 1, tasks: [odd, null, ...done], comments: [] } });
    const api = personalApi(store, { workspace: WS }, () => NOW);
    expect((await api.board()).tasks).toHaveLength(41);
    await api.createTask({ title: "Buy milk" });
    expect((await api.board()).tasks).toHaveLength(42);
    const kept = await readKept(store, KEY);
    expect([kept.raw, ...kept.parts.values()].flatMap((p) => (p as { tasks: unknown[] }).tasks).filter((t) => (t as { id?: string } | null)?.id === "n")).toEqual([odd]);
  });
});

it("links only the person sees: one that cannot be read stays, and none is written over", async () => {
  const odd = { task: "tsk_1", app: "dev.mini.notes", go: ["n1"] }, good = { task: "tsk_1", app: "dev.mini.notes", title: "Plan", at: 1, back: { view: "main", params: { noteId: "n1" } } };
  const store = memory({ k: { v: 1, links: [odd, good] } }), n = readPrivate({ v: 1, links: [good] }).length;
  await changePrivate(store, "k", () => []);
  expect(store.m.get("k")).toEqual({ v: 1, links: n ? [odd] : [odd, good] });
  store.m.set("k", { v: 2, by: { tsk_1: [odd] } });
  await expect(changePrivate(store, "k", () => [])).rejects.toMatchObject(unread);
  expect(store.m.get("k")).toEqual({ v: 2, by: { tsk_1: [odd] } });
});

it("what comes round: the same", () => {
  const odd = { id: "r1", task: "tsk_1", cron: "0 9 1 * *" }, none = parseRules(null);
  expect(rulesOver({ v: 1, rules: [odd] }, none)).toEqual({ v: 1, rules: [odd] });
  expect(rulesOver(undefined, none)).toEqual(none);
  expect(() => rulesOver({ v: 2, rounds: [odd] }, none)).toThrow("could not be read. Nothing was changed");
});

describe("what was picked for today", () => {
  const TODAY = "2026-12-24", odd = { task: "tsk_9", slot: ["09:00", "10:30"] }, a = { id: "tsk_1", minutes: 30 };
  const over = async (raw: unknown, edit: (k: Kept) => Kept = (k) => addPicks(k, TODAY, [{ id: "tsk_2", minutes: 45 }])) => {
    const held = new Map<string, unknown>([["k", raw]]);
    await writeKept({ get: async (k: string) => held.get(k), set: async (k: string, v: unknown) => { held.set(k, v); }, delete: async () => {} } as never, "k", TODAY, edit);
    return held.get("k");
  };
  it("one pick, or one day, that cannot be read stays with the others until its day is long over", async () => {
    const tomorrow = { plan: "Only the budget" };
    expect(await over({ v: 1, days: { [TODAY]: { picks: [odd, a] }, "2026-12-25": tomorrow, "2026-12-01": { plan: "old" } } })).toEqual({ v: 1, days: { [TODAY]: { picks: [a, { id: "tsk_2", minutes: 45 }, odd] }, "2026-12-25": tomorrow } });
    expect(await over({ v: 1, days: { [TODAY]: { picks: [odd, a] } } }, (k) => dropPicks(k, TODAY, ["tsk_1"]))).toEqual({ v: 1, days: { [TODAY]: { picks: [odd] } } });
  });
  it("picks that cannot be read are not written over while they matter, and are in nobody's way after", async () => {
    const newer = (day: string) => ({ v: 2, plans: [{ day, tasks: ["tsk_1"] }] });
    await expect(over(newer(TODAY))).rejects.toThrow("could not be read. Nothing was changed");
    await expect(over({ v: 1, days: { [TODAY]: { picks: { tsk_1: 30 } } } })).rejects.toThrow("could not be read. Nothing was changed");
    expect(await over(newer("2026-11-02"))).toEqual({ v: 1, days: { [TODAY]: { picks: [{ id: "tsk_2", minutes: 45 }] } } });
    expect(await over(undefined)).toEqual({ v: 1, days: { [TODAY]: { picks: [{ id: "tsk_2", minutes: 45 }] } } });
  });
});
