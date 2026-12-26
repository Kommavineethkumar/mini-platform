import { expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { personalApi } from "../src/personal";
import type { TaskPatch } from "../src/portal";
import { saveStep } from "../src/stepSave";
import { keyOf, stepsOf } from "../src/steps";
import type { StepChange } from "../src/steps";

const task = (notes: string, updatedAt = 1): Task => ({
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Offsite", notes, column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null,
  labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: 1, updatedAt, commentCount: 0,
});
const tick = (notes: string, i: number, done = true): StepChange => ({ kind: "tick", step: keyOf(notes, stepsOf(notes), i), done });
const add = (text: string): StepChange => ({ kind: "add", items: [{ text, done: false }] });
const code = (c: string, detail?: object) => Object.assign(new Error(c), { code: c, detail });

/** A portal that turns a change down when the notes are not what it was made on. */
function portal(notes: string) {
  const s = { now: task(notes), sent: [] as TaskPatch[], fail: null as null | ((n: number) => void), readable: true };
  return { s, api: {
    updateTask: vi.fn(async (_id: string, p: TaskPatch) => {
      s.sent.push(p);
      if (p.base?.notes !== s.now.notes) throw code("conflict", { reason: "field_conflict", field: "notes", current: s.now.notes });
      const answer = () => s.fail?.(s.sent.length);
      if (s.fail && s.fail.name === "before") answer();
      s.now = { ...s.now, notes: String(p.notes).trimEnd(), updatedAt: s.now.updatedAt + 1 };
      answer();
      return s.now;
    }),
    task: vi.fn(async () => { if (!s.readable) throw code("network_error"); return { task: s.now, comments: [] }; }),
  } };
}

it("sends only the notes, with what they were", async () => {
  const { s, api } = portal("a\n- [ ] b");
  const r = await saveStep(api, s.now, tick("a\n- [ ] b", 0));
  expect([r, s.sent.map((p) => Object.keys(p)), api.task.mock.calls.length]).toMatchObject([{ ok: true, task: { notes: "a\n- [x] b" } }, [["notes", "base"]], 0]);
});

it("makes the change again on a teammate's newer notes, and keeps both", async () => {
  const seen = task("- [ ] a\n- [ ] b"), { s, api } = portal("Read this first\n- [x] a\n- [ ] b\n- [ ] c");
  const r = await saveStep(api, seen, tick(seen.notes, 1));
  expect([r.ok, s.now.notes, s.sent.length]).toEqual([true, "Read this first\n- [x] a\n- [x] b\n- [ ] c", 2]);
});

it("does not write what a teammate already ticked, and says when the step is not there any more", async () => {
  const seen = task("- [ ] a"), one = portal("- [x] a, twice");
  expect(await saveStep(one.api, seen, tick(seen.notes, 0))).toMatchObject({ ok: false, why: "changed", task: { notes: "- [x] a, twice" } });
  expect(one.s.now.notes).toBe("- [x] a, twice");
  const two = portal("- [x] a");
  expect([(await saveStep(two.api, seen, tick(seen.notes, 0))).ok, two.s.sent.length]).toEqual([true, 1]);
});

it("does not add a step twice when only the answer was lost, and never sends it again by itself", async () => {
  const one = portal("x");
  one.s.fail = () => { throw code("timeout"); };
  expect(await saveStep(one.api, one.s.now, add("a"))).toMatchObject({ ok: true, task: { notes: "x\n\n- [ ] a" } });
  const two = portal("x");
  two.s.fail = function before() { throw code("network_error"); };
  expect(await saveStep(two.api, two.s.now, add("a"))).toMatchObject({ ok: false, why: "failed", maybe: false });
  two.s.readable = false;
  expect(await saveStep(two.api, two.s.now, add("a"))).toMatchObject({ ok: false, why: "failed", maybe: true });
  expect([one.s.sent.length, two.s.sent.length]).toEqual([1, 2]);
});

it("stops when the board says no, when the answer does not have it, and when the notes are full", async () => {
  const { s, api } = portal("- [ ] a");
  s.fail = function before() { throw code("forbidden"); };
  expect(await saveStep(api, s.now, tick("- [ ] a", 0))).toMatchObject({ ok: false, why: "failed", text: expect.any(String) });
  expect(await saveStep({ ...api, updateTask: async () => s.now }, s.now, tick("- [ ] a", 0))).toMatchObject({ ok: false, why: "failed" });
  const full = task(`- [ ] a\n${"x".repeat(9_990)}`);
  expect(await saveStep(api, full, add("one more"))).toEqual({ ok: false, why: "full" });
});

it("on the personal board, keeps what an agent wrote in the notes meanwhile", async () => {
  const kv = new Map<string, unknown>(), store = {
    get: async <T,>(k: string) => structuredClone(kv.get(k)) as T | undefined, set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); },
  };
  const me = personalApi(store, { workspace: "w" }), agent = personalApi(store, { workspace: "w" }, Date.now, "agent");
  const seen = await me.createTask({ title: "T", notes: "- [ ] a\r\n- [ ] b" });
  await agent.updateTask(seen.id, { notes: "- [ ] a\r\n- [x] b\r\nFound two more." });
  const r = await saveStep(me, seen, tick(seen.notes, 0));
  expect(r).toMatchObject({ ok: true, task: { notes: "- [x] a\r\n- [x] b\r\nFound two more." } });
});
