// @vitest-environment happy-dom
// Words typed in a task are written again after the storage refused them once: nobody has to type on for that.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KEEP_AFTER_MS, KEEP_AGAIN_MS, type Typed, typedStore, useTypedWords, wordsFollow } from "../src/typedWords";

const ctx = { account: "a1", workspace: "ws", project: "p1" } as unknown as Parameters<typeof typedStore>[1];
const words = (text: string): Typed => ({ comment: { text, marks: [], parent: null } });
let full = false, root: HTMLElement;
const data = new Map<string, unknown>();
const kv = {
  get: async (k: string) => structuredClone(data.get(k)), list: async (p: string) => [...data.keys()].filter((k) => k.startsWith(p)),
  set: async (k: string, v: unknown) => { if (full) throw new Error("The disk is full"); data.set(k, structuredClone(v)); }, delete: async (k: string) => { data.delete(k); },
} as unknown as Parameters<typeof typedStore>[0];
function Task({ of }: { of: Typed | null }) { useTypedWords(store, "t1", of, () => true); return null; }
let store: ReturnType<typeof typedStore>;
const show = (of: Typed | null) => act(async () => { render(h(Task, { of }), root); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => { vi.useFakeTimers(); full = false; data.clear(); store = typedStore(kv, ctx); root = document.createElement("div"); });
afterEach(async () => { await act(async () => { render(null, root); }); vi.useRealTimers(); });

it("a refused write is made again by itself, and when Board is hidden", async () => {
  await show(null);
  full = true;
  await show(words("Call the printer"));
  await pass(KEEP_AFTER_MS);
  expect(await store.read("t1")).toBeNull();
  full = false;
  await pass(KEEP_AGAIN_MS);
  expect(await store.read("t1")).toMatchObject(words("Call the printer"));
  full = true;
  await show(words("Call the printer today"));
  await pass(KEEP_AFTER_MS);
  full = false;
  dispatchEvent(new Event("pagehide"));
  await pass(1);
  expect(await store.read("t1")).toMatchObject(words("Call the printer today"));
});

it("words of a task that was sent stay under its old name when they could not be written under the new one", async () => {
  await store.write("local1", words("Ask Mia"), 5);
  full = true;
  expect([...await wordsFollow(store, (id) => (id === "local1" ? "t9" : undefined))]).toEqual([]);
  expect(await store.read("local1")).toMatchObject(words("Ask Mia"));
  full = false;
  expect([...await wordsFollow(store, (id) => (id === "local1" ? "t9" : undefined))]).toEqual([["local1", "t9"]]);
  expect(await store.read("t9")).toMatchObject(words("Ask Mia"));
  expect(await store.read("local1")).toBeNull();
});
