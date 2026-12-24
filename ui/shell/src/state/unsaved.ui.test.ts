// @vitest-environment happy-dom
// What ends a page with changes in it that are not saved asks first (state/unsaved.ts; docs/design/builder-saves.md): Close and stop
// the app, closing a window, moving a view to another window. With everything saved, nothing is asked.
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { api } from "../api/client";
import { markUnsaved } from "./frames";
import { apps, askUnsaved, closeApp, confirmDlg, contexts, layout, popStays, sendViews, tearOff, toasts } from "./store";
import { andList, unsavedQuestion, unsavedViews } from "./unsaved";

const VISITS = "com.acme.visits", STOCK = "com.acme.stock";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" as const });
let posted: Array<Record<string, unknown>>;
let stop: MockInstance<typeof api.stopApp>;

beforeEach(() => {
  posted = [];
  const w = window as unknown as Record<string, unknown>;
  w.__MINI__ = { desktop: true };
  w.ipc = { postMessage: (s: string) => void posted.push(JSON.parse(s)) };
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app(VISITS, "Site visits"), app(STOCK, "Stock")];
  layout.value = { mode: 2, items: [pane("v1", VISITS), pane("s1", STOCK)] };
  confirmDlg.value = null; toasts.value = [];
  stop = vi.spyOn(api, "stopApp").mockResolvedValue({ id: "", stopped: { workerCalls: 0, terminals: 0, uiInvocations: 0, tokens: 0 } });
});
afterEach(() => {
  for (const id of [...unsavedViews.peek().keys()]) markUnsaved(id, false);
  confirmDlg.value = null;
  vi.restoreAllMocks();
  const w = window as unknown as Record<string, unknown>;
  delete w.__MINI__; delete w.ipc;
});
const saysUnsaved = () => posted.filter((m) => m.op === "unsaved").map((m) => m.value);

it("Close and stop asks when that app has changes that are not saved, and stops on the press only", () => {
  markUnsaved("v1", true, VISITS);
  closeApp(VISITS);
  expect(confirmDlg.value).toMatchObject({ title: "Stop Site visits?", body: "Your latest changes in Site visits aren't saved. If you stop it now, you lose them.", confirm: "Stop anyway", danger: true });
  expect([stop.mock.calls.length, layout.value.items.map((i) => i.id)]).toEqual([0, ["v1", "s1"]]);
  void confirmDlg.value?.run();
  expect([stop.mock.calls, layout.value.items.map((i) => i.id)]).toEqual([[[VISITS]], ["s1"]]);
});

it("another app, or one with everything saved, stops at once", () => {
  markUnsaved("v1", true, VISITS);
  closeApp(STOCK);
  expect([confirmDlg.value, stop.mock.calls]).toEqual([null, [[STOCK]]]);
  markUnsaved("v1", false);
  closeApp(VISITS);
  expect([confirmDlg.value, stop.mock.calls.length]).toEqual([null, 2]);
});

it("tells the desktop when the first change is not saved and when the last one is, and again after Cancel", () => {
  markUnsaved("v1", true, VISITS); markUnsaved("s1", true, STOCK); markUnsaved("v1", false);
  expect(saysUnsaved()).toEqual([true]);
  const close = vi.fn();
  expect(askUnsaved("window", close)).toBe(true);
  confirmDlg.value?.cancel?.();
  expect([saysUnsaved(), close.mock.calls.length]).toEqual([[true, true], 0]);
  markUnsaved("s1", false);
  expect(saysUnsaved()).toEqual([true, true, false]);
  expect(askUnsaved("window", close)).toBe(false);
});

it("a view with changes that are not saved is not moved to another window, and says why", async () => {
  markUnsaved("v1", true, VISITS);
  const why = "Site visits can't move to another window yet, because your latest changes in it aren't saved.";
  expect(tearOff(["v1"])).toBe(false);
  expect(await sendViews(["v1"], "win_2")).toEqual({ accepted: [], reason: why });
  expect(popStays()).toBe(true);
  expect(toasts.value.map((t) => t.text)).toContain(why);
  expect(layout.value.items.map((i) => i.id)).toEqual(["v1", "s1"]);
  expect(posted.some((m) => m.type === "window.open")).toBe(false);
});

it("words", () => {
  expect([andList(["A"]), andList(["A", "B"]), andList(["A", "B", "C", "A"])]).toEqual(["A", "A and B", "A, B and C"]);
  expect(unsavedQuestion("quit", ["Site visits", "Stock"])).toEqual({ title: "Quit Mini?", body: "Your latest changes in Site visits and Stock aren't saved. If you quit now, you lose them.", confirm: "Quit anyway", danger: true });
});
