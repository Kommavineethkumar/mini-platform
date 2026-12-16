// Repeating tasks through the Board's actions: the personal board takes a repeat rule; an organisation's board refuses it in
// words and sends nothing (the portal keeps no rule, so the next task would never be made there).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { fakePortal } from "./fake-portal";

const create = worker["teamboard.task.create.v1"];
const update = worker["teamboard.task.update.v1"];
const list = worker["teamboard.tasks.list.v1"];

function localCtx(workspace = "local:ws_1") {
  const store = new Map<string, unknown>();
  const cap = async (capability: string, op: string, args: { key: string; value?: unknown }): Promise<unknown> => {
    if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
    if (op === "get") return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null };
    if (op === "set") { store.set(args.key, structuredClone(args.value)); return {}; }
    throw new Error(`unknown op ${op}`);
  };
  const ctx = {
    actor: { kind: "agent" }, context: { workspace }, settings: {},
    log: () => {}, invoke: async () => { throw new Error("not used"); }, cap,
  } as unknown as WorkerCtx;
  return { ctx };
}
/** An input no caller's types allow, as an agent may still send it. */
const loose = <T,>(v: unknown): T => v as T;
type UpdateIn = Parameters<typeof update>[0];

afterEach(() => { vi.useRealTimers(); });

describe("repeat in the Board's actions", () => {
  it("the manifest offers repeat on create and update, with the four rules", () => {
    for (const id of ["teamboard.task.create.v1", "teamboard.task.update.v1"]) {
      const input = manifest.actions.find((a) => a.id === id)?.input as { properties: { repeat?: { enum: unknown[]; description: string } } } | undefined;
      expect(input?.properties.repeat?.enum.filter(Boolean)).toEqual(["daily", "weekly", "monthly", "yearly"]);
      expect(input?.properties.repeat?.description).toMatch(/personal board/i);
    }
  });

  it("personal board: a task is made repeating, listed as such, and finishing it answers with the next one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 0, 31, 12));
    const { ctx } = localCtx();
    const { task } = await create({ title: "Close the books", due: "2027-01-31", repeat: "monthly" }, ctx);
    expect(task.repeat).toBe("monthly");
    const done = await update({ id: task.id, column: "Done" }, ctx);
    expect(done.task.repeat).toBeUndefined();
    expect(done.next).toMatchObject({ title: "Close the books", due: "2027-02-28", repeat: "monthly", columnId: "todo" });
    const { tasks } = await list({ query: "books" }, ctx);
    expect(tasks.map((t) => [t.columnId, t.due, t.repeat])).toEqual([["done", "2027-01-31", undefined], ["todo", "2027-02-28", "monthly"]]);
  });

  it("personal board: update sets and clears the rule, and says what is wrong in plain words", async () => {
    const { ctx } = localCtx();
    const { task } = await create({ title: "Stretch" }, ctx);
    await expect(update({ id: task.id, repeat: "daily" }, ctx)).rejects.toThrow("A repeating task needs a due date.");
    await expect(update(loose<UpdateIn>({ id: task.id, due: "2026-12-16", repeat: "fortnightly" }), ctx)).rejects.toThrow('"repeat" must be daily, weekly, monthly or yearly, or null to stop repeating.');
    expect((await update({ id: task.id, due: "2026-12-16", repeat: "daily" }, ctx)).task.repeat).toBe("daily");
    expect((await update({ id: task.id, repeat: null }, ctx)).task.repeat).toBeUndefined();
  });

  it("an organisation's board refuses repeat and sends nothing to the portal", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor({ kind: "user" });
    const before = p.calls.length;
    await expect(create({ title: "Weekly sync", due: "2026-12-16", repeat: "weekly" }, ctx)).rejects.toThrow(/Repeating tasks are on your personal board only/);
    const made = await create({ title: "Weekly sync", due: "2026-12-16" }, ctx);
    const sent = p.calls.length;
    await expect(update({ id: made.task.id, repeat: "weekly" }, ctx)).rejects.toThrow(/Repeating tasks are on your personal board only/);
    expect(p.calls.length).toBe(sent);
    expect(sent).toBeGreaterThan(before);
    expect(JSON.stringify(p.calls)).not.toContain("repeat");
  });
});
