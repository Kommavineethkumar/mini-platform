// @vitest-environment happy-dom
// A note another app just made, opened from "Sent to Notes. Open": one that holds a table is laid out this once.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view } from "../src/core";

const note = (id: string, text: string) => view({ id, text, pinned: false, createdAt: 1, updatedAt: 1 });
const TABLE = note("n_1", "Spending\n\n**204.95** in all.\n\n| Shop | Amount |\n| --- | ---: |\n| City Rail | 16.40 |");
const WORDS = note("n_2", "Plan\n\nfirst words");
const REPORT = note("n_4", "My month\n\nI spent 12.50[^spent] so far.\n\n[^spent]: [Spending](mini://open?app=dev.mini.spending), as shown there.");
const CODE = note("n_3", "How to\n\n```\n| a | b |\n| --- | --- |\n```");
const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []) }));
const heard = vi.hoisted(() => new Map<string, (v: unknown) => void>());
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "full-page" }, on: (name: string, cb: (v: unknown) => void) => { heard.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, kv: { get: async () => null, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (params: object) => { await act(async () => { heard.get("command")?.({ name: "view.params", args: params }); }); await settle(); };
const mode = () => root.querySelector<HTMLElement>('.editor [role="radio"][aria-checked="true"], .editor [role="tab"][aria-selected="true"]')?.textContent;
const pick = async (name: string) => { await act(async () => { [...root.querySelectorAll<HTMLElement>(".editor button")].find((b) => b.textContent === name)?.click(); }); await settle(); };
beforeEach(async () => { api.list.mockResolvedValue([TABLE, WORDS, CODE, REPORT]); root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await settle(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("lays out a note with a table once, and leaves the person's own choice alone", async () => {
  await open({ noteId: "n_1", made: "app" });
  expect(mode()).toBe("Preview");
  expect(root.querySelector(".preview table")).not.toBeNull();
  // The next note, and this one opened again by hand, are in the mode the person had.
  await open({ noteId: "n_2" });
  expect(mode()).toBe("Write");
  await open({ noteId: "n_1" });
  expect(mode()).toBe("Write");
});

it("lays out a report whose figures say where they are from", async () => {
  await open({ noteId: "n_4", made: "app" });
  expect(mode()).toBe("Preview");
  expect(root.querySelector(".preview")?.textContent).not.toContain("[^spent]");
});

it("goes to Write at a press, and is not turned back while it is open", async () => {
  await open({ noteId: "n_1", made: "app" });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true })); });
  await settle();
  expect(mode()).toBe("Write");
  await open({ noteId: "n_1", made: "app" });
  expect(mode()).toBe("Write");
});

it("keeps Split, and opens a note without a table as before", async () => {
  await open({ noteId: "n_2", made: "app" });
  expect(mode()).toBe("Write");
  await open({ noteId: "n_3", made: "app" });
  expect(mode()).toBe("Write");
  await pick("Split");
  await open({ noteId: "n_1", made: "app" });
  expect(mode()).toBe("Split");
});
