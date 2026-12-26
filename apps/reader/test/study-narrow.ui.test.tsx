// @vitest-environment happy-dom
// Marking passages in a narrow pane: the Study panel would lie over the page, so it is offered and not opened (study/useStudy.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), toasts: [] as unknown[][] }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: { labsStudy: true }, context: { workspace: "ws", account: "ana" }, on: () => () => {},
  ui: { toast: (...a: unknown[]) => { h.toasts.push(a); } },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } },
} }));
import { useStudy, type StudyApi, type StudyDeps } from "../src/study/useStudy";
import { toastPressed } from "../src/toastActions";

let api: StudyApi, narrow = true, quote = "";
const session = { context: { workspace: "ws" }, state: { page: 1 }, goto() {} };
const deps = { session, pages: { current: { excerpt: () => ({ page: 1, rects: [{ x: 0.1, y: quote.length / 100, w: 0.5, h: 0.02 }], quote }) } }, view: () => "page", narrow: () => narrow, tell: () => {}, say: () => {} } as unknown as StudyDeps;
const shown = { path: "a.pdf", pages: 3, generation: 1, status: "ready", rotation: 0 as const, outline: [], title: "A", name: "a.pdf" };
const View = () => { api = useStudy(deps, shown); return null; };
const host = document.createElement("div");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const mark = async (words: string) => { quote = words; await act(async () => { api.excerpt(); }); await settle(); };

beforeEach(async () => { h.kv.clear(); h.toasts.length = 0; narrow = true; await act(async () => { render(<View />, host); }); await settle(); });
afterEach(async () => { await act(async () => { render(null, host); }); });

it("keeps one passage after another with the page in sight, and opens the panel when asked", async () => {
  await mark("The first passage.");
  await mark("Then the second passage.");
  expect(api.open).toBe(false);
  expect(api.study.excerpts.map((e) => e.quote)).toEqual(["The first passage.", "Then the second passage."]);
  expect(h.toasts.map((t) => t[0])).toEqual(["Kept in Study", "Kept in Study"]);
  await act(async () => { toastPressed(h.toasts[1]?.[1]); });
  expect(api.open).toBe(true);
  expect(api.focus).toBe(api.study.excerpts[1]?.id);
  // Open already, it stays, and says nothing more.
  await mark("And a third passage here.");
  expect([api.open, h.toasts.length]).toEqual([true, 2]);
});

it("opens the panel beside the page where there is room", async () => {
  narrow = false;
  await mark("The first passage.");
  expect([api.open, h.toasts.length]).toEqual([true, 0]);
});
