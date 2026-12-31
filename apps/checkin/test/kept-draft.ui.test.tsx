// @vitest-environment happy-dom
// A check-in being written is kept until it is posted (keptDraft.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { blank, draftKey, KEEP_AFTER_MS, readDraft, useKeptDraft, type DraftKv, type KeptDraft, type Words } from "../src/keptDraft";
import type { Context, Health } from "../src/core";

const one = { workspace: "local:one" } as Context, two = { workspace: "local:one", project: "p2" } as Context;
const none: Words = { done: "", next: "", blockers: "" };
const store = new Map<string, unknown>();
let hold: Promise<void> | undefined;
const kv: DraftKv = {
  get: async (key) => { await hold; return (store.get(key) ?? null) as never; },
  set: async (key, value) => { store.set(key, value); },
  delete: async (key) => { store.delete(key); },
};
const host = document.createElement("div");
let form: Words, setForm: (w: Words) => void, from: number | null, unread: (() => Promise<void>) | null;
function Probe({ ctx, owner = "" }: { ctx: Context; owner?: string | null }) {
  const [words, paint] = useState<Words>(none), [health, setHealth] = useState<Health>("on_track");
  form = words; setForm = paint;
  ({ from, unread } = useKeptDraft({ ctx, owner, kv, form: words, health, restore: (d) => { if (!blank(form)) return false; paint({ done: d.done, next: d.next, blockers: d.blockers }); setHealth(d.health); return true; } }));
  return null;
}
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const show = async (ctx: Context) => { await act(async () => render(<Probe ctx={ctx} />, host)); await settle(); };
const type = async (w: Partial<Words>) => { await act(async () => setForm({ ...form, ...w })); };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 11, 24, 10)); });
afterEach(() => { act(() => render(null, host)); store.clear(); heard.clear(); hold = undefined; vi.useRealTimers(); });

it("brings the words back after the view is gone, even ones typed a moment before", async () => {
  await show(one);
  await type({ done: "Shipped the form" });
  await settle(KEEP_AFTER_MS);
  await type({ next: "Write the guide" });
  act(() => render(null, host));
  await show(one);
  expect(form).toMatchObject({ done: "Shipped the form", next: "Write the guide" });
  expect(from).toBe(Date.UTC(2026, 11, 24, 10) + KEEP_AFTER_MS);
});

it("clears the draft at once when the check-in is posted or emptied", async () => {
  await show(one);
  await type({ done: "Shipped" });
  await settle(KEEP_AFTER_MS);
  expect(store.size).toBe(1);
  await type(none);
  await settle();
  expect(store.size).toBe(0);
  await show(one);
  expect(from).toBeNull();
});

it("keeps one draft for each project, and writes the old one under its own", async () => {
  await show(one);
  await type({ done: "For one" });
  await act(async () => { setForm(none); render(<Probe ctx={two} />, host); });
  await settle(KEEP_AFTER_MS);
  expect([...store.keys()]).toEqual([draftKey(one)]);
  expect((store.get(draftKey(one)) as KeptDraft).done).toBe("For one");
  expect(form.done).toBe("");
});

it("never writes over a stored draft it has not read, and typed words win over it", async () => {
  store.set(draftKey(one), { done: "Earlier", next: "", blockers: "", health: "at_risk", at: 5 });
  let open = () => {};
  hold = new Promise((r) => { open = r; });
  await show(one);
  await type({ done: "Typed first" });
  await settle(KEEP_AFTER_MS * 2);
  expect((store.get(draftKey(one)) as KeptDraft).done).toBe("Earlier");
  open();
  await settle();
  await settle(KEEP_AFTER_MS);
  expect(form.done).toBe("Typed first");
  expect((store.get(draftKey(one)) as KeptDraft).done).toBe("Typed first");
  expect(from).toBeNull();
});

it("belongs to the person signed in: nobody else on this computer reads it, and nothing is kept until that is known", async () => {
  const as = (owner: string | null) => act(async () => render(<Probe ctx={two} owner={owner} />, host));
  await as(null);
  await type({ done: "Private to Ana" });
  await settle(KEEP_AFTER_MS);
  expect(store.size).toBe(0);
  await as("ana");
  await settle();
  await settle(KEEP_AFTER_MS);
  expect([...store.keys()]).toEqual([draftKey(two, "ana")]);
  act(() => render(null, host));
  await as("ben");
  await settle();
  expect(form.done).toBe("");
  act(() => render(null, host));
  await as("ana");
  await settle();
  expect(form.done).toBe("Private to Ana");
});

it("reads only a real draft", () => {
  expect(readDraft(null)).toBeNull();
  expect(readDraft({ done: "x" })).toBeNull();
  expect(readDraft({ done: " ", next: "", blockers: "" })).toBeNull();
  expect(readDraft({ done: "x", next: "", blockers: "", health: "odd" })).toEqual({ done: "x", next: "", blockers: "", health: "on_track", at: 0 });
});

it("leaves a draft that cannot be read as it is until the person lets it go, and then keeps what they type", async () => {
  const newer = { v: 2, parts: [{ under: "Completed", text: "The whole of Monday" }] };
  store.set(draftKey(one), newer);
  await show(one);
  expect([form.done, from]).toEqual(["", null]);
  await type({ done: "Tuesday" });
  await settle(KEEP_AFTER_MS);
  expect(store.get(draftKey(one))).toEqual(newer);
  await type(none); // posted, or emptied
  await settle();
  expect(store.get(draftKey(one))).toEqual(newer);
  await type({ done: "Wednesday" });
  await act(async () => { await unread?.(); });
  await settle(KEEP_AFTER_MS);
  expect(unread).toBeNull();
  expect((store.get(draftKey(one)) as KeptDraft).done).toBe("Wednesday");
});

it("a stored form with no words in it stands in nobody's way", async () => {
  store.set(draftKey(one), { ...none, health: "on_track", at: 1 });
  await show(one);
  expect(unread).toBeNull();
  await type({ done: "Tuesday" });
  await settle(KEEP_AFTER_MS);
  expect((store.get(draftKey(one)) as KeptDraft).done).toBe("Tuesday");
});

// ---------------------------------------------------------------- two windows
const heard = new Set<(key?: string) => void>();
const shared: DraftKv = {
  get: kv.get,
  set: async (key, value) => { store.set(key, value); queueMicrotask(() => { for (const f of [...heard]) f(key); }); },
  delete: async (key) => { store.delete(key); queueMicrotask(() => { for (const f of [...heard]) f(key); }); },
};
interface Pane { form: Words; health: Health; set(w: Partial<Words>): void }
const panes: Record<string, Pane> = {};
function PaneOf({ name }: { name: string }) {
  const [words, paint] = useState<Words>(none), [health, setHealth] = useState<Health>("on_track");
  const put = (d: KeptDraft | null) => { paint(d ? { done: d.done, next: d.next, blockers: d.blockers } : none); setHealth(d?.health ?? "on_track"); return true; };
  panes[name] = { form: words, health, set: (w) => paint({ ...words, ...w }) };
  useKeptDraft({ ctx: one, owner: "", kv: shared, form: words, health, restore: put, heard: (look) => { heard.add(look); return () => { heard.delete(look); }; }, follow: put });
  return null;
}
const both = async () => { await act(async () => render(<><PaneOf name="a" /><PaneOf name="b" /></>, host)); await settle(); };
const write = async (name: string, w: Partial<Words>) => { await act(async () => panes[name]?.set(w)); };

it("two windows show one draft: what is typed in one is in the other, and posted in one it is gone from both", async () => {
  await both();
  await write("a", { done: "A long list" });
  await settle(KEEP_AFTER_MS);
  expect(panes.b?.form.done).toBe("A long list");
  await write("b", { next: "And what comes next" });
  await settle(KEEP_AFTER_MS);
  expect(panes.a?.form).toEqual({ done: "A long list", next: "And what comes next", blockers: "" });
  await write("b", none);
  await settle();
  expect(panes.a?.form).toEqual(none);
  expect(store.size).toBe(0);
});

it("words of its own stay in a window when the other one posts, and are kept", async () => {
  await both();
  await write("a", { done: "First" });
  await settle(KEEP_AFTER_MS);
  // Typed here in the moment the other window posts.
  await write("a", { done: "First, and more" });
  await write("b", none);
  await settle();
  expect(panes.a?.form.done).toBe("First, and more");
  await settle(KEEP_AFTER_MS);
  expect((store.get(draftKey(one)) as KeptDraft).done).toBe("First, and more");
});
