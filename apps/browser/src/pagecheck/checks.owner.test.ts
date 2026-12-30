// @vitest-environment happy-dom
// No page, run, task or host: only held fictional catalogue reads.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const h = vi.hoisted(() => ({
  ws: "a",
  listeners: new Map<string, Set<() => void>>(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("../state", () => ({ settings: signal({ labsPageChecks: true }), uid: () => "unused" }));
vi.mock("../mini", () => ({
  mini: {
    get context() { return { workspace: h.ws }; },
    app: { id: "dev.mini.browser" },
    kv: { getPrefix: h.get, set: h.set, delete: h.remove },
    on: (event: string, cb: () => void) => {
      const listeners = h.listeners.get(event) ?? new Set<() => void>();
      listeners.add(cb); h.listeners.set(event, listeners);
      return () => { listeners.delete(cb); };
    },
  },
}));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../saveText", () => ({ saveBlob: vi.fn() }));
const { checks, runs, tasks, loaded, watchChecks } = await import("./checks");
const { CHECK_PREFIX } = await import("./core/store");

const row = (name: string) => ({
  key: `${CHECK_PREFIX}same`,
  value: { id: "same", v: 1, name, at: 1, blanks: [], steps: [{ id: "s1", do: "open", url: "https://fixture.invalid/" }] },
});
const move = (ws: string) => { h.ws = ws; for (const cb of h.listeners.get("context") ?? []) cb(); };
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers(); h.ws = "a"; h.listeners.clear(); h.get.mockReset(); h.set.mockClear(); h.remove.mockClear();
  checks.value = []; runs.value = {}; tasks.value = {}; loaded.value = "loading";
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

it.each([false, true])("does not publish a retired workspace check read (return to same workspace: %s)", async (returning) => {
  let finish!: (rows: unknown[]) => void, fail!: (e: Error) => void;
  h.get.mockImplementation((prefix: string) =>
    prefix === CHECK_PREFIX ? new Promise((resolve, reject) => { finish = resolve; fail = reject; }) : Promise.resolve([]));
  stop = watchChecks();
  expect(h.get).toHaveBeenCalledTimes(3);
  move("b");
  if (returning) move("a");
  if (returning) finish([row("Old catalogue")]); else fail(new Error("old read failed"));
  await vi.advanceTimersByTimeAsync(0);
  expect(checks.peek()).toEqual([]);
  expect(loaded.peek()).toBe("loading");
  h.get.mockImplementation(async (prefix: string) => prefix === CHECK_PREFIX ? [row("Current catalogue")] : []);
  await vi.advanceTimersByTimeAsync(250);
  expect(checks.peek().map(c => c.name)).toEqual(["Current catalogue"]);
  expect(loaded.peek()).toBe("ready");
  expect(h.get).toHaveBeenCalledTimes(6);
  expect(h.set).not.toHaveBeenCalled();
  expect(h.remove).not.toHaveBeenCalled();
});
