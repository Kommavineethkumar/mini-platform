// @vitest-environment happy-dom
// Moving a view to another window (state/store.ts `sendViews`): it leaves here once the other window says it has it. Until then a
// second press must not send it once more, or that window shows it twice.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { receiveRuntimeSent } from "./runtimeBus";
import { apps, dockInMainTopBar, layout, sendViews, toasts } from "./store";

const BROWSER = "dev.mini.browser";
const pane = (id: string) => ({ id, appId: BROWSER, viewId: "main", slot: "pane" as const });
let posted: Record<string, unknown>[];
const sends = () => posted.filter((m) => m.type === "runtime.send");
const answer = (n: number, accepted: number[], reason?: string) => receiveRuntimeSent({ nonce: sends()[n]?.nonce, accepted, ...(reason ? { reason } : {}) });

beforeEach(() => {
  posted = [];
  const w = window as unknown as Record<string, unknown>;
  w.__MINI__ = { desktop: true, windows: true, windowId: "win_2" };
  w.ipc = { postMessage: (s: string) => void posted.push(JSON.parse(s)) };
  apps.value = [{ id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { id: BROWSER, name: "Browser", capabilities: [], views: [{ id: "main", slots: ["pane"] }] } } as never];
  layout.value = { mode: 2, items: [pane("v_a"), pane("v_b")] };
  toasts.value = [];
});
afterEach(() => { const w = window as unknown as Record<string, unknown>; delete w.__MINI__; delete w.ipc; layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); });

it("sends a view once, however often it is asked for before the other window answers", async () => {
  const first = sendViews(["v_a"], "main");
  const second = sendViews(["v_a"], "main");
  const other = sendViews(["v_a", "v_b"], "main");
  expect(sends().map((m) => (m.views as unknown[]).length)).toEqual([1, 1]);
  answer(0, [0]); answer(1, [0]);
  await Promise.all([first, second, other]);
  expect(layout.value.items).toEqual([]);
  expect(toasts.value).toEqual([]);
});

it("may be sent again once the other window refused it, and a second press says why nothing happens", async () => {
  const first = dockInMainTopBar("v_a");
  const second = dockInMainTopBar("v_a");
  expect(sends()).toHaveLength(1);
  expect(await second).toBe(false);
  expect(toasts.value.map((t) => t.text)).toEqual(["This view is on its way to the other window."]);
  answer(0, [], "That window is busy.");
  expect(await first).toBe(false);
  void dockInMainTopBar("v_a");
  expect(sends()).toHaveLength(2);
});
