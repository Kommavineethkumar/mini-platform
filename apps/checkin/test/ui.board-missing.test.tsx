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
  ["Board is not installed", () => Promise.reject(new Error("No installed app provides teamboard.tasks.list.v1 here.")), "You can add it from the Library."],
  ["the Board load fails", () => Promise.reject(new Error("Board is unavailable.")), "Board is unavailable."],
])("saved check-ins show when %s, and the board problem is reported", async (_case, fail, said) => {
  mocks.store.set(key({ workspace: "local:one" } as never, "updates"), [saved]);
  mocks.call.mockImplementation(fail);
  await act(async () => { render(<App />, host); });
  await settle();
  const text = host.textContent ?? "";
  expect(text).toContain("Shipped the saved check-in");
  expect(text).not.toContain("No check-ins yet");
  // Board data is lazy-loaded only when switching to Milestones; the board problem is reported there, not swallowed.
  expect(mocks.call).not.toHaveBeenCalled();
  const gates = need([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "[...host.querySelectorAll<HTMLElement>('.viewbar b");
  await act(async () => { gates.click(); });
  await settle();
  expect(host.querySelector('[role="alert"]')?.textContent ?? host.textContent ?? "").toContain(said);
  expect(host.textContent).not.toContain("teamboard.");
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it("retries unreadable Milestones without treating missing data as an empty milestone list", async () => {
  const milestoneRead = vi.fn().mockRejectedValueOnce(new Error("Milestones temporarily unavailable")).mockResolvedValue(null);
  const storage = vi.mocked((await import("@mini/sdk")).mini.cap);
  const original = storage;
  const patched = vi.spyOn((await import("@mini/sdk")).mini, "cap").mockImplementation((...args) => {
    const [, op, input] = args as unknown as [string, string, { key: string }];
    return op === "get" && input.key === key({ workspace: "local:one" } as never, "milestones")
      ? milestoneRead().then((value: unknown) => ({ value }))
      : original(...args);
  });
  mocks.call.mockResolvedValue({ board: { columns: [{ id: "done" }] }, tasks: [] });
  try {
    await act(() => render(<App />, host));
    const gates = need([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "Milestones");
    await act(() => gates.click());
    await vi.waitFor(() => expect(host.textContent).toContain("Milestones temporarily unavailable"));
    expect(host.textContent).not.toContain("No active milestones");
    const retry = need([...host.querySelectorAll("button")].find(button => button.textContent === "Retry milestones"), "Retry milestones");
    patched.mockClear();
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(host.textContent).toContain("No active milestones"));
    expect(host.textContent).not.toContain("Milestones temporarily unavailable");
    expect(milestoneRead).toHaveBeenCalledTimes(2);
    expect(mocks.call).toHaveBeenCalledTimes(2);
    expect(patched.mock.calls.map(([cap, op]) => [cap, op])).toEqual([["storage.kv", "get"], ["actions.invoke", "list"]]);
  } finally { patched.mockRestore(); }
});
