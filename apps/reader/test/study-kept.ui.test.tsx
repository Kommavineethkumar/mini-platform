// @vitest-environment happy-dom
// What the person keeps with Study is there afterwards: while storage refuses, with a second pane on the same PDF, and when another PDF is
// opened in the middle of a word (study/useStudy.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), full: false, before: undefined as (() => void) | undefined, slow: 0 }));
vi.mock("@mini/sdk", () => {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const write = async (k: string, v: unknown) => { if (h.full) throw new Error("database or disk is full"); h.kv.set(k, structuredClone(v)); };
  return { mini: {
    settings: { labsStudy: true }, context: { workspace: "ws" }, on: () => () => {}, ui: { toast() {} },
    kv: {
      get: async (k: string) => { if (h.slow) await new Promise((r) => setTimeout(r, h.slow)); return structuredClone(h.kv.get(k)); }, set: async (k: string, v: unknown) => { h.before?.(); h.before = undefined; await write(k, v); },
      compareExchange: async (k: string, was: unknown, next: unknown) => { h.before?.(); h.before = undefined; if (!same(h.kv.get(k), was)) return false; await write(k, next); return true; },
    },
  } };
});
import { addExcerpt, EMPTY_STUDY, moveUnder, readStudy, setHue, setNote, studyKey, writeStudy, type Study } from "../src/study/model";
import { NOT_SAVED, SAVED_NOW, useStudy, type StudyApi, type StudyDeps } from "../src/study/useStudy";

const id = (n: number) => `x${n}`.padEnd(11, "a"), KEY = studyKey("ws", "a.pdf");
const card = (s: Study, n: number, page = n) => addExcerpt(s, { page, quote: `Passage ${n}`, rects: [], rot: 0, chapter: "" }, id(n), n);
let api: StudyApi;
const told: string[] = [];
const deps = { session: { state: { page: 1 }, goto() {} }, pages: { current: null }, view: () => "page", tell: (t: string) => { told.push(t); }, say: () => {} } as unknown as StudyDeps;
const View = ({ path = "a.pdf", pages = 300, generation = 1 }) => { api = useStudy(deps, { path, pages, generation, status: "ready", rotation: 0, outline: [], title: path, name: path }); return null; };
const host = document.createElement("div");
const settle = (ms = 15) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const show = async (p: { path?: string; pages?: number; generation?: number } = {}) => { await act(async () => { render(<View {...p} />, host); }); await settle(); };
const kept = () => readStudy(h.kv.get(KEY)).excerpts;
beforeEach(() => { h.kv.clear(); h.full = false; h.slow = 0; h.before = undefined; told.length = 0; h.kv.set(KEY, writeStudy(moveUnder([1, 2, 3].reduce((s, n) => card(s, n, n * 100), EMPTY_STUDY), id(1), id(3)))); });
afterEach(async () => { await act(async () => { render(null, host); }); });

it("words typed while storage refuses them stay on the card, and are kept with the next change", async () => {
  await show();
  h.full = true;
  await act(async () => { api.change((s) => setNote(s, id(1), "Ask Mia about this")); }); await settle();
  expect(told).toEqual([expect.stringContaining("still here")]);
  h.full = false;
  await act(async () => { api.change((s) => setHue(s, id(2), "blue")); }); await settle();
  expect(api.study.excerpts.map((e) => [e.note, e.hue])).toEqual([["Ask Mia about this", "amber"], ["", "blue"], ["", "amber"]]);
  expect(kept()).toEqual(api.study.excerpts);
});
it("words storage refused are kept once it takes them again, with nothing else changed", async () => {
  vi.useFakeTimers();
  try {
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await act(async () => { render(<View />, host); }); await pass(1);
    h.full = true;
    await act(async () => { api.change((s) => setNote(s, id(1), "Ask Mia about this")); }); await pass(6000);
    expect(told).toEqual([NOT_SAVED]); // said once, however often it is tried
    h.full = false;
    await pass(10_000);
    expect(kept()[0]?.note).toBe("Ask Mia about this");
    expect(told).toEqual([NOT_SAVED, SAVED_NOW]);
    await pass(200_000);
    expect(told).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});
it("closing the window tries once more to keep them", async () => {
  await show();
  h.full = true;
  await act(async () => { api.change((s) => setNote(s, id(1), "The last words")); }); await settle();
  h.full = false;
  await act(async () => { render(null, host); }); await settle();
  expect(kept()[0]?.note).toBe("The last words");
});
it("keeps an excerpt another pane made at the same moment", async () => {
  await show();
  h.before = () => { h.kv.set(KEY, writeStudy(card(readStudy(h.kv.get(KEY)), 4, 5))); };
  await act(async () => { api.change((s) => setNote(s, id(1), "Mine")); }); await settle();
  expect(kept().map((e) => [e.id, e.note])).toEqual([[id(1), "Mine"], [id(2), ""], [id(3), ""], [id(4), ""]]);
});
it("keeps the last words of a card whose PDF makes way for a shorter one", async () => {
  await show();
  const { change } = api;
  h.slow = 30;
  await show({ path: "b.pdf", pages: 4, generation: 2 });
  await act(async () => { change((s) => setNote(s, id(2), "The last words")); }); await settle(120);
  expect(kept().map((e) => [e.note, e.parent])).toEqual([["", id(3)], ["The last words", null], ["", null]]);
  expect(api.study.excerpts).toEqual([]);
  expect(told).toEqual([]);
});
