// @vitest-environment happy-dom
// Ctrl or Command with E goes between the text and its preview: the keyboard and the caret go along.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view } from "../src/core";

const NOTE = { id: "n_1", text: "Plan\n\nfirst words, then more", pinned: false, createdAt: 1, updatedAt: 1 };
const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []) }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, kv: { get: async () => null, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const box = () => root.querySelector<HTMLTextAreaElement>("textarea.body");
const swap = async () => { await act(async () => { (document.activeElement ?? window).dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true })); }); await settle(); };
beforeEach(async () => { api.list.mockResolvedValue([view(NOTE)]); root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await settle(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("takes the keyboard to the preview and back to the same place in the text", async () => {
  box()?.focus();
  box()?.setSelectionRange(8, 11);
  await swap();
  expect(box()).toBeNull();
  expect((document.activeElement as HTMLElement).classList.contains("preview")).toBe(true);
  await swap();
  expect(document.activeElement).toBe(box());
  expect([box()?.selectionStart, box()?.selectionEnd]).toEqual([8, 11]);
});

it("leaves the keyboard where it is when it is on neither", async () => {
  const search = root.querySelector<HTMLInputElement>(".list-head input");
  search?.focus();
  await swap();
  expect(document.activeElement).toBe(search);
});
