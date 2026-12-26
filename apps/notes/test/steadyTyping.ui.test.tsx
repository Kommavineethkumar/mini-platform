// @vitest-environment happy-dom
// Someone who writes without a pause has the note kept as they go, so Mini closing on them costs a few words and not the page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view } from "../src/core";

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []) }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, kv: { get: async () => null, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";

const NOTE = { id: "n_1", text: "Plan\n", pinned: false, createdAt: 1, updatedAt: 1 };
let root: HTMLElement, text = "";
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** One letter every tenth of a second. */
const write = async (letters: number) => {
  for (let i = 0; i < letters; i++) {
    text += "a";
    await act(async () => { const ta = root.querySelector("textarea") as HTMLTextAreaElement; ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); await vi.advanceTimersByTimeAsync(100); });
  }
};
beforeEach(async () => {
  vi.useFakeTimers(); text = "Plan\n";
  api.list.mockResolvedValue([view(NOTE)]);
  api.update.mockImplementation(async (_id: string, patch: { text: string }) => view({ ...NOTE, text: patch.text, updatedAt: 2 }));
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await pass(50);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

it("keeps what is written every two seconds, and the rest at the pause", async () => {
  await write(15);
  expect(api.update).not.toHaveBeenCalled();
  await write(50);
  expect(api.update.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(api.update.mock.calls.length).toBeLessThanOrEqual(4);
  await pass(800);
  expect(api.update.mock.calls.at(-1)?.[1]).toEqual({ text });
});

it("tries a save that fails at that pace too, not at every letter", async () => {
  api.update.mockRejectedValue(new Error("The disk is full"));
  await write(60);
  expect(api.update.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(api.update.mock.calls.length).toBeLessThanOrEqual(4);
});
