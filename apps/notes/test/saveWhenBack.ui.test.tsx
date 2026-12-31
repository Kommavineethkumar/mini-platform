// @vitest-environment happy-dom
// Words typed while Mini cannot be reached are saved by themselves once it can be, without a letter more or a press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view } from "../src/core";

const net = vi.hoisted(() => ({ up: true, back: [] as (() => void)[], asked: 0 }));
const lost = (code = "network_error") => Object.assign(new Error("Can't reach Mini"), { code });
const NOTE = { id: "n_1", text: "Plan\n", pinned: false, createdAt: 1, updatedAt: 1 };
const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []) }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  kv: { get: async (key: string) => { if (key === "notes:reach") net.asked++; if (!net.up) throw new Error("down"); return null; }, set: async () => {} },
  onResync: (cb: () => void) => { net.back.push(cb); return () => { net.back = net.back.filter((x) => x !== cb); }; },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";
import { reachedNothing } from "../src/ui/useSaveWhenBack";

let root: HTMLElement;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const type = (text: string) => act(async () => { const ta = root.querySelector("textarea") as HTMLTextAreaElement; ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(net, { up: true, back: [], asked: 0 });
  api.list.mockResolvedValue([view(NOTE)]);
  api.update.mockImplementation(async (_id: string, patch: { text: string }) => { if (!net.up) throw lost(); return view({ ...NOTE, text: patch.text, updatedAt: 2 }); });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await pass(50);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

it("asks quietly while Mini is away, then saves the words once", async () => {
  net.up = false;
  await type("Plan\nwritten on a train");
  await pass(800);
  expect(root.textContent).toContain("Not saved");
  await pass(20_000);
  expect(net.asked).toBeGreaterThan(2);
  expect(api.update).toHaveBeenCalledTimes(1);
  net.up = true;
  await pass(30_000);
  expect(api.update).toHaveBeenCalledTimes(2);
  expect(api.update.mock.calls[1]?.[1]).toEqual({ text: "Plan\nwritten on a train" });
  expect(root.textContent).toContain("Saved");
  await pass(60_000);
  expect(api.update).toHaveBeenCalledTimes(2);
});

it("does not wait its turn when the connection says it is back", async () => {
  net.up = false;
  await type("Plan\nmore");
  await pass(16_000);
  net.up = true;
  await act(async () => { for (const cb of net.back) cb(); await vi.advanceTimersByTimeAsync(20); });
  expect(api.update).toHaveBeenCalledTimes(2);
});

it("makes again only what cannot end up there twice", () => {
  expect(reachedNothing(lost(), true)).toBe(true);
  expect(reachedNothing(lost("timeout"), false)).toBe(true);
  expect(reachedNothing(lost("timeout"), true)).toBe(false);
  expect(reachedNothing(lost("invalid_input"), false)).toBe(false);
});

it("a new note whose save got no answer is not made twice: Try again finds the one that is there and goes on in it", async () => {
  const words = "Ideas\nOne", made = view({ id: "n_2", text: words, pinned: false, createdAt: Date.now() + 5_000, updatedAt: Date.now() + 5_000 });
  await act(async () => { (root.querySelector('[aria-label="New note"]') as HTMLElement).click(); });
  await pass(50);
  api.create.mockRejectedValueOnce(lost("timeout"));
  await type(words); await pass(800);
  expect(root.textContent).toContain("Not saved");
  api.list.mockResolvedValue([made, view(NOTE)]);
  api.update.mockImplementation(async (id: string, patch: { text: string }) => view({ ...made, id, text: patch.text, updatedAt: made.updatedAt + 1 }));
  await type(`${words}\nTwo`); await pass(800);
  expect(api.create).toHaveBeenCalledTimes(1);
  expect(api.update.mock.calls.map(([id, patch]) => [id, patch.text])).toEqual([["n_2", `${words}\nTwo`]]);
  expect(root.textContent).toContain("Saved");
  expect((root.querySelector("textarea") as HTMLTextAreaElement).value).toBe(`${words}\nTwo`);
});

it("and one that never arrived is made", async () => {
  await act(async () => { (root.querySelector('[aria-label="New note"]') as HTMLElement).click(); });
  await pass(50);
  api.create.mockRejectedValueOnce(lost("timeout"));
  await type("Ideas"); await pass(800);
  api.create.mockImplementation(async (text: string) => ({ id: "n_2", note: view({ id: "n_2", text, pinned: false, createdAt: 9, updatedAt: 9 }) }));
  await type("Ideas and more"); await pass(800);
  expect(api.create.mock.calls.map(([text]) => text)).toEqual(["Ideas", "Ideas and more"]);
  expect(root.textContent).toContain("Saved");
});
