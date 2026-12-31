// @vitest-environment happy-dom
// Words typed in Builder and not sent are written again after the storage refused them once.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { KEEP_AFTER_MS, KEEP_AGAIN_MS, type TypedWords, useTypedWords } from "../src/ui/useTypedWords";

const root = document.createElement("div");
afterEach(async () => { await act(async () => { render(null, root); }); vi.useRealTimers(); });

it("a refused write is made again by itself with what was typed since, and when Builder is closed", async () => {
  vi.useFakeTimers();
  let kept: Record<string, { text: string }> = {}, full = true, words!: TypedWords;
  const store = { get: async () => structuredClone(kept), set: async (book: unknown) => { if (full) throw new Error("The disk is full"); kept = structuredClone(book) as typeof kept; } };
  function Box() { words = useTypedWords(store); return null; }
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => { render(h(Box, null), root); });
  await pass(1);
  words.put("start", "A log of who has the van keys");
  await pass(KEEP_AFTER_MS);
  words.put("p1", "Add a");
  await pass(KEEP_AFTER_MS);
  words.put("p1", "Add a search");
  await pass(KEEP_AFTER_MS);
  expect(kept).toEqual({});
  full = false;
  await pass(KEEP_AGAIN_MS);
  expect(Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, v.text]))).toEqual({ start: "A log of who has the van keys", p1: "Add a search" });
  full = true;
  words.put("p1", "Add a search box");
  await pass(KEEP_AFTER_MS);
  full = false;
  dispatchEvent(new Event("pagehide"));
  await pass(1);
  expect(kept.p1?.text).toBe("Add a search box");
});
