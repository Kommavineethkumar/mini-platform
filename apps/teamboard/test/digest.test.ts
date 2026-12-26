// The digest a personal board leaves for My tasks everywhere: right after every worker change, only with the lab on, only from a
// personal workspace, and never in the way of the save itself.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { boardWithDigest, dropDigests } from "../src/digest";
import type { PersonStore } from "../src/digest";
import { digestKey } from "../src/everywhere";
import type { Digest } from "../src/everywhere";
import { makeTask, personalApi, personalBoard, personalKey } from "../src/personal";
import type { KvStore } from "../src/personal";
import { fakePortal } from "./fake-portal";

const WS = "local:ws_1", KEY = digestKey(WS), on = { labsEverywhere: true };
const create = worker["teamboard.task.create.v1"], update = worker["teamboard.task.update.v1"], remove = worker["teamboard.task.delete.v1"];

function world(settings: Record<string, unknown> = on, o: { refuse?: boolean; swap?: boolean } = {}) {
  const kv = new Map<string, unknown>(), person = new Map<string, unknown>(), asked: string[] = [];
  const store = (m: Map<string, unknown>, op: string, a: { key: string; value?: unknown; prefix?: string; expected?: { present: boolean; value?: unknown }; replacement?: { value?: unknown } }) => {
    if (op === "get") return { value: structuredClone(m.get(a.key)) };
    if (op === "set") { m.set(a.key, structuredClone(a.value)); return {}; }
    if (op === "delete") { m.delete(a.key); return {}; }
    if (op === "getPrefix") return { entries: [...m].flatMap(([key, value]) => (key.startsWith(a.prefix ?? "") ? [{ key, value: structuredClone(value) }] : [])) };
    if (op === "list") return { keys: [...m.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
    if (op === "compareExchange" && o.swap) {
      const same = a.expected?.present ? JSON.stringify(m.get(a.key)) === JSON.stringify(a.expected?.value) : !m.has(a.key);
      if (same) m.set(a.key, structuredClone(a.replacement?.value));
      return { swapped: same };
    }
    throw new Error(`no operation ${op}`);
  };
  const ctx = { actor: { kind: "user" }, context: { workspace: WS }, settings, log: () => {}, invoke: async () => ({}), cap: async (cap: string, op: string, args: { key: string }) => {
    if (cap === "storage.kv") return store(kv, op, args);
    if (cap !== "storage.person") throw new Error("no portal here");
    asked.push(op);
    if (o.refuse) throw Object.assign(new Error("not allowed"), { code: "capability_not_granted" });
    return store(person, op, args);
  } } as unknown as WorkerCtx;
  return { kv, person, asked, ctx, titles: () => (person.get(KEY) as Digest | undefined)?.tasks.map((t) => `${t.title}, ${t.column}`) };
}

describe.each([true, false])("the worker on a personal board (atomic swap: %s)", (swap) => {
  it("has the digest right when create, update and delete answer", async () => {
    const w = world(on, { swap });
    const { task } = await create({ title: "Write the plan", due: "2026-12-24" }, w.ctx);
    expect(w.titles()).toEqual(["Write the plan, To do"]); // the starter cards are nothing to do
    await update({ id: task.id, title: "Send the plan", column: "Doing" }, w.ctx);
    expect(w.titles()).toEqual(["Send the plan, Doing"]);
    const second = (await create({ title: "Second" }, w.ctx)).task;
    await update({ id: task.id, column: "Done" }, w.ctx);
    expect(w.titles()).toEqual(["Second, To do"]);
    await remove({ id: second.id }, w.ctx);
    expect(w.titles()).toEqual([]);
  });
});

it("saves the board all the same when the digest may not be kept", async () => {
  const w = world(on, { refuse: true });
  const { task } = await create({ title: "Write the plan" }, w.ctx);
  expect(task.title).toBe("Write the plan");
  expect(JSON.stringify(w.kv.get(personalKey(WS)))).toContain("Write the plan");
});

it("does not come near the person's store with the lab off", async () => {
  const w = world({});
  const { task } = await create({ title: "Quiet" }, w.ctx);
  await update({ id: task.id, column: "Done" }, w.ctx);
  expect(w.asked).toEqual([]);
});

it("does not write a digest that says the same", async () => {
  const w = world();
  const { task } = await create({ title: "Write the plan" }, w.ctx);
  const sets = () => w.asked.filter((op) => op === "set").length, before = sets();
  await worker["teamboard.task.comment.v1"]({ id: task.id, body: "Soon" }, w.ctx);
  expect(sets()).toBe(before);
});

it("never touches the person's store from an organisation's workspace", async () => {
  const asked: string[] = [], base = fakePortal().ctxFor();
  const seen = { ...base, settings: on, cap: (async (cap: string, op: string, args: unknown) => { asked.push(cap); return base.cap(cap, op, args); }) as WorkerCtx["cap"] };
  await create({ title: "The team's own" }, seen);
  expect(asked).not.toContain("storage.person");
});

it("has the digest right after a file was imported by action, and taken back", async () => {
  const w = world();
  const done = await worker["teamboard.import.v1"]({ name: "list.csv", text: "Title,Status\nBuy soil,To do\nCall Sam,To do\n" }, w.ctx) as { id: string };
  expect(w.titles()?.sort()).toEqual(["Buy soil, To do", "Call Sam, To do"]);
  await worker["teamboard.import.undo.v1"]({ id: done.id }, w.ctx);
  expect(w.titles()).toEqual([]);
});

it("has every open task of a board so long that it is kept in parts", async () => {
  const kv = new Map<string, string>(), kept = new Map<string, unknown>();
  const same = (key: string, expected: unknown) => kv.get(key) === (expected === undefined || expected === null ? undefined : JSON.stringify(expected));
  const store: KvStore = {
    get: async (key) => JSON.parse(kv.get(key) ?? "null"), set: async (key, value) => { kv.set(key, JSON.stringify(value)); },
    compareExchange: async (key, expected, next) => same(key, expected) && !!kv.set(key, JSON.stringify(next)),
    swapMany: async (key, expected, entries, gone) => {
      if (!same(key, expected)) return false;
      for (const [k, v] of Object.entries(entries)) kv.set(k, JSON.stringify(v));
      for (const k of gone) kv.delete(k);
      return true;
    },
  };
  const person: PersonStore = async (op, a) => (op === "set" ? void kept.set(String(a.key), a.value) : { value: kept.get(String(a.key)) });
  const notes = "n".repeat(2000);
  await personalBoard(boardWithDigest(store, person, WS), { workspace: WS }).change((s, now) => {
    s.tasks = Array.from({ length: 900 }, (_, n) => makeTask(WS, `t${n}`, now, { title: `Task ${n}`, notes, column: n < 3 ? "todo" : "done", order: n }));
  });
  expect(kv.size).toBeGreaterThan(1); // it is in parts
  expect((kept.get(KEY) as Digest).tasks.map((t) => t.title).sort()).toEqual(["Task 0", "Task 1", "Task 2"]);
});

it("passes on a save that failed, and keeps no digest of it", async () => {
  const calls: string[] = [];
  const person: PersonStore = async (op) => { calls.push(op); return {}; };
  const store = boardWithDigest({ get: async () => null, set: async () => { throw new Error("disk full"); } }, person, WS);
  await expect(personalApi(store, { workspace: WS }).createTask({ title: "Lost" })).rejects.toThrow("disk full");
  expect(calls).toEqual([]);
});

it("takes away the digests of workspaces that are gone, and nothing else the app keeps for the person", async () => {
  const w = world();
  for (const k of [KEY, digestKey("local:gone"), "something/else"]) w.person.set(k, {});
  const person: PersonStore = (op, args) => w.ctx.cap("storage.person", op, args);
  await dropDigests(person, [WS]);
  expect([...w.person.keys()]).toEqual([KEY, "something/else"]);
  await dropDigests(person);
  expect([...w.person.keys()]).toEqual(["something/else"]);
});
