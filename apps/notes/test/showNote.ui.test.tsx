// @vitest-environment happy-dom
// Another app opens one note by its id (the intent `show.note`, CONTRACT § 3.8): with the view's first params, and in a view that is open.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, title: string) => ({ id, text: `${title}\nmore`, title, pinned: false, createdAt: 1, updatedAt: 3_000 });
const heard = vi.hoisted(() => new Map<string, (e: unknown) => void>());
const view = vi.hoisted(() => ({ params: {} as Record<string, unknown>, slot: "pane" }));
const setTitle = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view, kv: { get: vi.fn(async () => null) }, handle: () => () => {},
    on: (name: string, fn: (e: unknown) => void) => { heard.set(name, fn); return () => {}; },
    sidebar: { on: () => () => {} }, ui: { setTitle, toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const sent = (id: unknown) => ({ intent: "show.note", data: { id, trash: true }, from: "com.example.app" });
beforeEach(() => { api.list.mockResolvedValue([note("n_1", "Groceries"), note("n_2", "Packing for Goa")]); setTitle.mockClear(); });
afterEach(() => { render(null, host); });

it("opens that note at the start, and another one later", async () => {
  view.params = sent("n_2");
  await act(async () => { render(<App />, host); });
  await tick();
  expect(setTitle.mock.lastCall?.[0]).toBe("Packing for Goa");
  await act(async () => { heard.get("command")?.({ name: "view.params", args: { ...sent("n_1"), params: sent("n_1") } }); });
  await tick();
  expect(setTitle.mock.lastCall?.[0]).toBe("Groceries");
});

it("says so when there is no such note", async () => {
  view.params = sent("n_9");
  await act(async () => { render(<App />, host); });
  await tick();
  expect(host.textContent).toContain("That note no longer exists.");
});
