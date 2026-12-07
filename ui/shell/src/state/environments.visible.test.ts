// @vitest-environment happy-dom
// The environment poll (5 s with a remote, 2 s while the current remote is not connected) stops while the window is hidden and
// refreshes once as soon as it is shown again after a period has passed.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EnvironmentView, LinkState } from "../api/client";

type Win = Window & { __MINI__?: unknown; ipc?: unknown };
const w = window as Win;
const LOCAL = { id: "local", name: "This Mac", kind: "local", link: { state: "connected" } } as const;
const remote = (link: LinkState): EnvironmentView => ({ id: "env_1", name: "Studio", kind: "remote", link });
const TEN_MIN = 10 * 60_000;

let apiEnvironments: ReturnType<typeof vi.fn>;
let vis: DocumentVisibilityState = "visible";
const setVisible = (on: boolean) => { vis = on ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); };

async function load(environment?: unknown) {
  w.__MINI__ = { token: "t", hostUrl: "http://h", desktop: true, ...(environment ? { environment } : {}) };
  w.ipc = { postMessage: vi.fn() };
  vi.resetModules();
  vi.doMock("../api/client", async (orig) => ({ ...await orig<typeof import("../api/client")>(), api: { environments: apiEnvironments } }));
  return import("./environments");
}

beforeEach(() => {
  vi.useFakeTimers();
  vis = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => vis === "hidden" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("../api/client");
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "hidden");
  delete w.__MINI__;
  delete w.ipc;
});

/** Calls made over ten hidden minutes, and on being shown again. */
async function hiddenTenMinutes() {
  const base = apiEnvironments.mock.calls.length;
  setVisible(false);
  await vi.advanceTimersByTimeAsync(TEN_MIN);
  const hidden = apiEnvironments.mock.calls.length - base;
  setVisible(true);
  await vi.advanceTimersByTimeAsync(0);
  return { hidden, onShow: apiEnvironments.mock.calls.length - base - hidden };
}

test("with a paired remote the 5 s poll makes no requests while hidden, then one when shown", async () => {
  apiEnvironments = vi.fn().mockResolvedValue({ environments: [LOCAL, remote({ state: "connected" })] });
  const m = await load();
  await m.refreshEnvironments(); // the list names a remote: the 5 s poll starts
  await vi.advanceTimersByTimeAsync(5000);
  expect(apiEnvironments.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(await hiddenTenMinutes()).toEqual({ hidden: 0, onShow: 1 });
  const before = apiEnvironments.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(apiEnvironments.mock.calls.length).toBe(before + 1);
});

test("while the current remote is not connected the 2 s poll is gated the same way", async () => {
  apiEnvironments = vi.fn().mockResolvedValue({ environments: [LOCAL, remote({ state: "connecting" })] });
  await load({ id: "env_1", name: "Studio", kind: "remote" });
  await vi.advanceTimersByTimeAsync(2000);
  expect(apiEnvironments).toHaveBeenCalledTimes(2);
  expect(await hiddenTenMinutes()).toEqual({ hidden: 0, onShow: 1 });
  const before = apiEnvironments.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(apiEnvironments.mock.calls.length).toBe(before + 1);
});

test("shown again before the period is up, it waits for the rest of the period", async () => {
  apiEnvironments = vi.fn().mockResolvedValue({ environments: [LOCAL, remote({ state: "connected" })] });
  const m = await load();
  await m.refreshEnvironments();
  await vi.advanceTimersByTimeAsync(5000);
  const base = apiEnvironments.mock.calls.length;
  await vi.advanceTimersByTimeAsync(1000);
  setVisible(false);
  await vi.advanceTimersByTimeAsync(2000);
  setVisible(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(apiEnvironments.mock.calls.length).toBe(base);
  await vi.advanceTimersByTimeAsync(2000);
  expect(apiEnvironments.mock.calls.length).toBe(base + 1);
});
