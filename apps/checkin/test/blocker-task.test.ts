import { beforeEach, expect, it, vi } from "vitest";
import { makeTask, type MakeTask, type TaskRoom } from "../src/blockerTask";
import { MAKING_MS, taskKey, type TalkEntry, type TalkValue } from "../src/replies";

const words = "api keys", blocker = { key: taskKey("c1", words), words, text: "API keys", more: [] };
let entries: Map<string, TalkEntry>, seq = 0, now = 0;
const conflict = () => Object.assign(new Error("Changed"), { collabCode: "collab_conflict" });
const room = (by: string, over: Partial<TaskRoom> = {}): TaskRoom => ({
  status: "live", get: id => entries.get(id),
  update: async (id, value, o) => {
    if (o?.ifSeq !== undefined && (entries.get(id)?.seq ?? 0) !== o.ifSeq) throw conflict();
    const e: TalkEntry = { id, value, seq: ++seq, by, at: now };
    entries.set(id, e);
    return e;
  },
  remove: async (id, o) => { if (o?.ifSeq !== undefined && entries.get(id)?.seq !== o.ifSeq) throw conflict(); entries.delete(id); }, ...over,
});
const create = vi.fn(async (): Promise<unknown> => ({ task: { id: "t1", title: "API keys" } })), open = vi.fn(async (): Promise<{ id: string; title: string }[]> => []);
const ask = (over: Partial<MakeTask> = {}): Promise<unknown> => makeTask({ room: room("u1"), blocker, on: "c1", name: "Asha", input: { title: "API keys", notes: "n" }, offered: async () => true, open, create, current: () => true, now: () => now, ...over });
const value = () => entries.get(blocker.key)?.value as (TalkValue & { state?: string; task?: string }) | undefined;
const err = (code: string, message = code) => Object.assign(new Error(message), { code });
beforeEach(() => { entries = new Map(); seq = 0; now = 1_000_000; create.mockReset().mockResolvedValue({ task: { id: "t1", title: "API keys" } }); open.mockReset().mockResolvedValue([]); });

it("makes one task when two people press at once", async () => {
  const out = await Promise.all([ask(), ask({ room: room("u2") })]);
  expect(out).toEqual([{ is: "made", found: false }, { is: "taken" }]);
  expect(create).toHaveBeenCalledTimes(1);
  expect(value()).toMatchObject({ state: "made", task: "t1", title: "API keys", on: "c1" });
  expect(await ask()).toEqual({ is: "taken" });
});

it("links a task the Board already has", async () => {
  open.mockResolvedValue([{ id: "t7", title: "**api keys**" }]);
  expect(await ask()).toEqual({ is: "made", found: true });
  expect(create).not.toHaveBeenCalled();
  expect(value()?.task).toBe("t7");
});

it("takes over from someone who closed Mini in the middle, but not before their time is up", async () => {
  await room("u2").update(blocker.key, { kind: "task", on: "c1", words, name: "Ben", state: "making" });
  now += MAKING_MS - 1;
  expect(await ask()).toEqual({ is: "taken" });
  now += 1;
  expect(await ask()).toEqual({ is: "made", found: false });
});

it("finds the task when only the answer was lost", async () => {
  open.mockResolvedValueOnce([]).mockResolvedValue([{ id: "t1", title: "API keys" }]);
  create.mockRejectedValue(err("timeout"));
  expect(await ask()).toEqual({ is: "made", found: false });
  expect(value()?.task).toBe("t1");
});

it("says so plainly and frees the blocker when no task was made", async () => {
  const because = async (over: Partial<MakeTask>) => { const r = await ask(over) as { is: string; why: string }; expect(r.is).toBe("refused"); expect(entries.size).toBe(0); return r.why; };
  expect(await because({ room: room("u1", { status: "offline" }) })).toMatch(/^You are offline/);
  expect(await because({ offered: async () => false })).toBe("Board isn’t available here, so no task was made.");
  expect(create).not.toHaveBeenCalled();
  expect(await because({ create: async () => { throw err("denied", "Your access is view only"); } })).toBe("No task was made. Your access is view only.");
  expect(await because({ create: async () => { throw err("timeout"); } })).toContain("Look on the Board before you try again");
  expect(await because({ create: async () => ({}) })).toContain("could not confirm");
  expect(await because({ room: room("u1", { update: async () => { throw Object.assign(new Error("x"), { collabCode: "collab_too_large" }); } }) })).toContain("replies are full");
  // Written on this device only, so nobody else knows it is taken: the Portal has nothing of it.
  expect(await because({ room: room("u1", { update: async (id, value) => ({ id, value, seq: 0, by: "u1", at: now, pending: true }) }) })).toMatch(/^You are offline/);
});

it("offline in the middle, takes back only its own word: a teammate's task link that came first stays", async () => {
  const kept = room("u1"), later: (() => Promise<void>)[] = [];
  const out = await ask({ room: { ...kept, update: async (id, value) => ({ id, value, seq: 0, by: "u1", at: now, pending: true }), remove: async (...a) => { later.push(() => kept.remove(...a)); } } });
  expect(out).toMatchObject({ is: "refused", why: expect.stringMatching(/^You are offline/) });
  expect(later).toHaveLength(1);
  await room("u2").update(blocker.key, { kind: "task", on: "c1", words, name: "Ben", state: "made", task: "t9", title: "API keys" });
  // Back online: what waited goes now.
  for (const go of later) await go().catch(() => {});
  expect(value()).toMatchObject({ state: "made", task: "t9" });
});

it("stops when the project was switched, and says when only the link could not be saved", async () => {
  let here = true;
  expect(await ask({ open: async () => { here = false; return []; }, current: () => here })).toEqual({ is: "gone" });
  expect(create).not.toHaveBeenCalled();
  expect(entries.size).toBe(0);
  const flaky = room("u1");
  let n = 0;
  expect(await ask({ room: { ...flaky, update: (...a) => n++ ? Promise.reject(new Error("no")) : flaky.update(...a) } })).toMatchObject({ is: "refused", why: expect.stringContaining("on the Board, but the link") });
});

it("keeps the link to a task whose long title would be cut inside an emoji", async () => {
  create.mockResolvedValue({ task: { id: "t1", title: `${"a".repeat(199)}🚀 launch` } });
  expect(await ask()).toEqual({ is: "made", found: false });
  expect((entries.get(blocker.key)?.value as { title?: string } | undefined)?.title).toBe("a".repeat(199));
});
