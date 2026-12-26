import { beforeEach, describe, expect, it } from "vitest";
import { HISTORY_LIMITS, keepHistory, PAST, trimmed, whoDid, whoSays, type HistoryAnswer } from "../src/history";
import { createTestHost } from "../src/testing";

interface Thing { id: string; name: string; day?: string; tags?: string[]; pin?: string }
const manifest = { id: "dev.test.things", version: "1.0.0", capabilities: [{ id: "storage.kv", reason: "x" }], actions: [] };
const past = keepHistory({ app: "dev.test.things", kinds: { "thing:": { kind: "Thing", name: (t: Thing) => t.name, read: (x) => ((x as Thing)?.name ? (x as Thing) : null),
  fields: { name: { label: "Name" }, day: { label: "Day" }, tags: { label: "Tags", say: (v?: string[]) => v ?? [] }, pin: { label: "PIN", secret: true } } } } });
const KEY = "thing:a", A: Thing = { id: "a", name: "Exam", day: "3 March", tags: ["one"] };
type Ctx = Parameters<typeof past.change>[0];
/** The app's storage as a worker sees it, with a caller of choice, and a way to break or race one write. */
function world() {
  const host = createTestHost({ manifest } as never);
  let before: ((op: string) => void | Promise<void>) | null = null;
  const as = (actor: unknown, task?: string): Ctx => ({ ...host.ctxFor({ actor, task } as never), cap: async (c: string, op: string, args: unknown) => { const b = before; if (op === "compareExchangeMany" && b) { before = null; await b(op); } return host.ctxFor({ actor } as never).cap(c, op, args as never); } }) as never;
  const me = as({ kind: "user" });
  const get = async (key: string) => (await host.ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value ?? null;
  const set = (key: string, value: unknown) => host.ctx.cap("storage.kv", "set", { key, value });
  const put = async (now: Thing | null, ctx = me) => (await past.change(ctx, [{ key: KEY, was: await get(KEY), now }])).versions[0] as string;
  return { as, me, get, set, put, onWrite: (f: typeof before) => { before = f; }, versions: async () => (await past.read(me, { item: KEY })).versions ?? [] };
}
let w: ReturnType<typeof world>;
beforeEach(() => { w = world(); });
const all = async () => JSON.stringify([await w.get(KEY), await w.get(PAST + KEY)]);

describe("what is kept", () => {
  it("tells what changed, when and by whom, as the host says it", async () => {
    await w.put(A);
    await w.put({ ...A, day: "4 March", tags: ["one", "two"] }, w.as({ kind: "agent", runId: "r", appId: "dev.mini.agent" }, "r"));
    await w.put(null, w.as({ kind: "external", agentId: "x", name: "Claude Code" }));
    const v = await w.versions();
    expect(v.map((x) => [x.how, whoSays(x.who)])).toEqual([["delete", "Claude Code"], ["change", "Mini's Agent"], ["add", "You"]]);
    expect(v[1]?.changes).toEqual([{ label: "Day", from: "3 March", to: "4 March" }, { label: "Tags", added: ["two"] }]);
    expect(whoSays(whoDid({ actor: { kind: "user" }, task: "r" }))).toBe("Mini's Agent");
    expect([{ appId: "dev.test.things" }, { appId: "dev.other" }, { appId: "dev.mini.recipes" }].map((a) => whoSays(whoDid({ actor: { kind: "app", ...a } }, "dev.test.things")))).toEqual(["You", "Another app", "A routine"]);
  });
  it("keeps an item from before there was a history, and one that something else changed", async () => {
    await w.set(KEY, A); await w.put({ ...A, name: "B" });
    await w.set(KEY, { ...A, name: "C" }); await w.put({ ...A, name: "D" });
    expect((await w.versions()).map((x) => [x.how, x.name])).toEqual([["change", "D"], ["outside", "C"], ["change", "B"], ["before", "Exam"]]);
  });
  it("never keeps a secret, and leaves the one of now on a restore", async () => {
    const v = await w.put({ ...A, pin: "4321" });
    await w.put({ ...A, name: "B", pin: "9876" });
    expect(JSON.stringify(await w.get(PAST + KEY))).not.toMatch(/4321|9876/);
    await past.restore(w.me, { version: v });
    expect(await w.get(KEY)).toEqual({ ...A, pin: "9876" });
  });
  it("is bounded by count, age and size, and keeps now and the one before it", () => {
    const now = 1e12, e = (at: number, size = 1) => ({ at, value: "x".repeat(size) });
    expect(trimmed(Array.from({ length: 80 }, () => e(now)), now)).toHaveLength(HISTORY_LIMITS.versions);
    expect(trimmed([e(1), e(2), e(3), e(4)], now)).toEqual([e(3), e(4)]);
    expect(trimmed(Array.from({ length: 9 }, () => e(now, 60_000)), now)).toHaveLength(4);
  });
  it("does not write over a past it cannot read", async () => {
    await w.set(KEY, A); await w.set(PAST + KEY, { v: 2, later: true });
    await w.put({ ...A, name: "B" });
    const { keys } = await w.me.cap<{ keys: string[] }>("storage.kv", "list", { prefix: "past~aside:" });
    expect(await w.get(keys[0] as string)).toEqual({ v: 2, later: true });
  });
});

describe("bringing back", () => {
  it("keeps what is there now first, and can be undone", async () => {
    const one = await w.put(A), now = { ...A, name: "Final", day: "9 May" };
    await w.put(now);
    const r = await past.restore(w.me, { version: one });
    expect(await w.get(KEY)).toEqual(A);
    expect((await w.versions()).map((x) => x.name)).toEqual(["Exam", "Final", "Exam"]);
    await past.restore(w.me, { undo: r.versions });
    expect(await w.get(KEY)).toEqual(now);
  });
  it("changes nothing when it fails midway", async () => {
    const one = await w.put(A); await w.put({ ...A, name: "B" });
    const was = await all();
    w.onWrite(() => { throw new Error("The disk is full."); });
    await expect(past.restore(w.me, { version: one })).rejects.toThrow("disk is full");
    expect(await all()).toBe(was);
  });
  it("shows a newer change instead of writing over it: seen before, and in the moment of writing", async () => {
    const one = await w.put(A); await w.put({ ...A, name: "B" });
    const { look } = await past.read(w.me, { version: one }) as Required<HistoryAnswer>;
    await w.put({ ...A, name: "Newer" });
    await expect(past.restore(w.me, { version: one, seen: look.seen })).rejects.toMatchObject({ code: "conflict" });
    w.onWrite(() => w.set(KEY, { ...A, name: "Newest" }) as Promise<void>);
    await expect(past.restore(w.me, { version: one })).rejects.toMatchObject({ code: "conflict" });
    expect(await w.get(KEY)).toMatchObject({ name: "Newest" });
  });
  it("brings a deleted item back, once", async () => {
    await w.put(A); await w.put(null);
    const row = (await past.read(w.me, {})).deleted?.[0];
    expect(row).toMatchObject({ name: "Exam", item: KEY });
    await past.restore(w.me, { version: row?.id as string });
    expect(await w.get(KEY)).toEqual(A);
    expect((await past.read(w.me, {})).deleted).toEqual([]);
    await expect(past.restore(w.me, { version: row?.id as string })).rejects.toThrow("like that already");
  });
});

describe("undo and redo", () => {
  it("takes back only what the change did, and refuses the same field changed since", async () => {
    await w.put(A);
    const day = await w.put({ ...A, day: "4 March" });
    await w.put({ ...A, day: "4 March", name: "New name" });
    const r = await past.restore(w.me, { undo: [day] });
    expect(await w.get(KEY)).toEqual({ ...A, name: "New name" });
    await past.restore(w.me, { undo: r.versions });
    expect(await w.get(KEY)).toMatchObject({ day: "4 March", name: "New name" });
    await w.put({ ...A, day: "8 March", name: "New name" });
    await expect(past.restore(w.me, { undo: [day] })).rejects.toThrow("“Day” of “New name” was changed again since");
  });
  it("takes a group back in one step, or none of it", async () => {
    const keys = ["thing:x", "thing:y"], { versions } = await past.change(w.me, keys.map((key) => ({ key, was: null, now: { id: key, name: key } })));
    await past.change(w.me, [{ key: "thing:y", was: await w.get("thing:y"), now: { id: "thing:y", name: "changed" } }]);
    await expect(past.restore(w.me, { undo: versions })).rejects.toMatchObject({ code: "conflict" });
    expect(await w.get("thing:x")).not.toBeNull();
    const { versions: gone } = await past.change(w.me, await Promise.all(keys.map(async (key) => ({ key, was: await w.get(key), now: null }))));
    await past.restore(w.me, { undo: gone });
    expect([await w.get("thing:x"), await w.get("thing:y")]).toMatchObject([{ name: "thing:x" }, { name: "changed" }]);
  });
});
