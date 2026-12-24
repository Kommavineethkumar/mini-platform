// @vitest-environment happy-dom
// Beside the text, a short note is drawn again between letters; a long one waits until the typing rests.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view } from "../src/core";

const LONG = `Plan\n\n${"some words of the plan\n\n".repeat(1200)}`;
const note = (text: string) => view({ id: "n_1", text, pinned: false, createdAt: 1, updatedAt: 1 });
const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []) }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1", mode: "split" }, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, kv: { get: async () => null, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";

let root: HTMLElement;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const shown = () => root.querySelector(".preview")?.textContent ?? "";
const open = async (text: string) => { api.list.mockResolvedValue([note(text)]); await act(async () => { render(<App />, root); }); await pass(600); };
const type = (words: string) => act(async () => {
  const box = root.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
  box.value = `${words}\n\n${box.value}`;
  box.dispatchEvent(new Event("input", { bubbles: true }));
});
beforeEach(() => { vi.useFakeTimers(); api.update.mockImplementation(async (_id: string, p: { text: string }) => note(p.text)); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

it("draws a short note again soon after a letter", async () => {
  await open("Plan\n\nfirst words");
  await type("fresh");
  await pass(150);
  expect(shown()).toContain("fresh");
});

it("draws a long note again when the typing rests, not between letters", async () => {
  await open(LONG);
  await type("fresh");
  await pass(250);
  await type("newer");
  await pass(250);
  expect(shown()).toContain("some words of the plan");
  expect(shown()).not.toContain("fresh");
  await pass(200);
  expect(shown()).toContain("newer");
});
