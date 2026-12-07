// @vitest-environment happy-dom
// Saved check-ins show even when the Team board cannot be read (wave 2, Task 10, ruling 23): in a personal workspace without
// Team board, "No check-ins yet" after a restart reads to a person as their check-ins gone.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), call: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, on: () => () => {}, ui: { setTitle: () => {}, openView: () => {} }, cap: async (_c: string, op: string, a: { key: string; value?: unknown }) => { if (op === "get") return { value: mocks.store.get(a.key) }; mocks.store.set(a.key, a.value); return {}; }, call: mocks.call } }));
import { App } from "../src/App";
import { key } from "../src/service";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
afterEach(() => { render(null, host); mocks.store.clear(); vi.clearAllMocks(); });

const saved = { id: "u1", health: "on_track", body: "## Completed\nShipped the saved check-in", createdAt: 1, author: { name: "You" } };
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

it.each([
  ["Team board is not installed", () => Promise.reject(new Error("No installed app provides teamboard.tasks.list.v1 here."))],
  ["the Team board load fails", () => Promise.reject(new Error("Team board is unavailable."))],
])("saved check-ins show when %s, and the board problem is reported", async (_case, fail) => {
  mocks.store.set(key({ workspace: "local:one" } as never, "updates"), [saved]);
  mocks.call.mockImplementation(fail);
  await act(async () => { render(<App />, host); });
  await settle();
  const text = host.textContent ?? "";
  expect(text).toContain("Shipped the saved check-in");
  expect(text).not.toContain("No check-ins yet");
  // Board data is lazy-loaded only when switching to Release gates; the board problem is reported there, not swallowed.
  expect(mocks.call).not.toHaveBeenCalled();
  const gates = need([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Release gates"), "[...host.querySelectorAll<HTMLElement>('.viewbar b");
  await act(async () => { gates.click(); });
  await settle();
  expect(host.querySelector('[role="alert"]')?.textContent ?? host.textContent ?? "").toMatch(/teamboard\.tasks\.list\.v1|Team board is unavailable/);
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
