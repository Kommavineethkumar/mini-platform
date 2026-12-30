// @vitest-environment happy-dom
// The one button of a widget's row in the menu bar, from the shell's side (state/glanceBoot.ts): which button a row offers and to whom,
// and what a press does: the action is looked up again in the data the shell holds, run as the person, and the widget read again.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import type { ContextsTree, InstalledApp, WidgetData } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { orgAudience, presenting } from "../../state/audience";
import { glanceEnv, glanceNow, glanceUndo, WIDGET_UNDO_MS } from "../../state/glanceBoot";
import { performGlanceAct } from "../../state/glanceWire";
import { protection } from "../../state/lock";
import { EMPTY_MENUBAR, menubarPrefs } from "../../state/menubarPrefs";
import { apps, contexts, toasts } from "../../state/store";
import { widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";

const APP = "dev.test.board";
const app = (actions: string[]): InstalledApp => ({
  id: APP, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: APP, name: "Board", version: "1.0.0", views: [], capabilities: [], actions: actions.map((id) => ({ id })), widgets: [{ id: "w", title: "My tasks", action: "b.w", placements: ["menubar"] }] },
}) as unknown as InstalledApp;
const DONE = { id: "b.done.v1", label: "Finish next", input: { task: "secret-task-id" } };
const REOPEN = { id: "b.reopen.v1", input: { task: "secret-task-id" } };
const data = (over: Partial<WidgetData> = {}): WidgetData => ({ kind: "list", items: [{ title: "Pay the rent" }], glance: { text: "3 open" }, actions: [DONE, { id: "b.plan.v1", label: "Plan" }], ...over });
const hold = (d: WidgetData | null, status = "ok") => { widgetStates.value = { [instanceKey(APP, "w")]: { key: "k", appId: APP, widget: "w", status, data: d, updatedAt: 1, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true } as never }; };
const row = () => glanceNow.value.widgets[0];
const press = (over: Record<string, unknown> = {}) => performGlanceAct(glanceNow.value, { kind: "widget", appId: APP, widget: "w", ...row()?.button, ...over }, glanceEnv, "menubar");
let invoke: ReturnType<typeof vi.fn>;
let next: WidgetData;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  apps.value = [app(["b.done.v1", "b.reopen.v1", "b.plan.v1"])];
  menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: APP, widget: "w" }] };
  hold(data());
  next = data();
  invoke = vi.fn(async () => ({ status: "ok", output: {} }));
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  vi.spyOn(api, "widgetRead").mockImplementation((async () => ({ key: "k", appId: APP, widget: "w", status: "ok", data: next, updatedAt: 2, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true })) as never);
});
afterEach(() => {
  glanceUndo.value = null; protection.value = null; presenting.value = false; orgAudience.value = {}; menubarPrefs.value = EMPTY_MENUBAR; widgetStates.value = {}; apps.value = []; toasts.value = [];
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("offers the first button by its label and id alone, so nothing it acts on leaves the main window", () => {
  expect(row()).toEqual({ appId: APP, widget: "w", title: "My tasks", text: "3 open", button: { id: DONE.id, label: DONE.label } });
  expect(JSON.stringify(glanceNow.value)).not.toMatch(/secret-task-id|Pay the rent/);
});

it("says when the time in a row's words runs out, so the popover counts by itself, and never beside other words or while presenting", () => {
  const endsAt = Date.now() + 8 * 60_000 - 5000;
  hold(data({ glance: { text: "12 min left" }, endsAt }));
  expect(row()).toMatchObject({ text: "8 min left", endsAt });
  hold(data({ value: 8, subtitle: "min to go", glance: { text: "3 open" }, endsAt }));
  expect(row()).toMatchObject({ text: "3 open" });
  expect(row()).not.toHaveProperty("endsAt");
  hold(data({ glance: { text: "12 min left" }, endsAt }));
  presenting.value = true;
  expect(row()).toMatchObject({ text: "8 min left" });
  expect(row()).not.toHaveProperty("endsAt");
});

it("offers none where the person could not press it on the widget itself", () => {
  presenting.value = true;
  expect(row()).toMatchObject({ text: "3 open" });
  expect(row()).not.toHaveProperty("button");
  presenting.value = false;
  orgAudience.value = { person: "redacted" };
  expect(row()).not.toHaveProperty("button");
  orgAudience.value = {};
  protection.value = { state: "locked", reason: "user_locked", canUseRecovery: true } as never;
  expect(row()).toBeUndefined();
  protection.value = null;
  expect(row()?.button?.label).toBe("Finish next");
  // An action its app does not declare is not offered, and the second button does not take its place.
  apps.value = [app(["b.plan.v1"])];
  expect(row()).not.toHaveProperty("button");
  hold(null, "off");
  expect(row()).not.toHaveProperty("button");
});

it("runs the action with the input the shell holds and answers once the row says what changed", async () => {
  next = data({ glance: { text: "2 open" } });
  expect(await press({ input: { task: "another" } })).toEqual({ ok: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ action: "b.done.v1", input: { task: "secret-task-id" } });
  expect(row()?.text).toBe("2 open");
  expect(toasts.value).toEqual([]);
});

it("runs nothing when the widget has changed between the press and the look-up", async () => {
  const seen = glanceNow.value;
  hold(data({ actions: [{ id: "b.done.v1", label: "Finish all" }] }));
  expect(await performGlanceAct(seen, { kind: "widget", appId: APP, widget: "w", id: DONE.id, label: DONE.label }, glanceEnv, "menubar")).toEqual({ ok: false, message: "No longer available" });
  presenting.value = true;
  hold(data());
  expect((await performGlanceAct(seen, { kind: "widget", appId: APP, widget: "w", id: DONE.id, label: DONE.label }, glanceEnv, "menubar")).ok).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
});

it("says a refusal on the row, and lets one that waits for a yes be answered above it", async () => {
  invoke.mockResolvedValueOnce({ status: "denied", error: { message: "Board is read only." } });
  expect(await press()).toEqual({ ok: false, message: "Board is read only." });
  invoke.mockResolvedValueOnce({ status: "pending", requestId: "r" });
  expect(await press()).toEqual({ ok: true });
  invoke.mockRejectedValueOnce(new Error("Host is restarting."));
  expect(await press()).toEqual({ ok: false, message: expect.stringContaining("Host is restarting.") });
  expect(api.widgetRead).not.toHaveBeenCalled();
});

it("offers Undo in the button's place after one that can be taken back, even when nothing is left to show, and then lets go", async () => {
  hold(data({ actions: [{ ...DONE, done: "Marked done", undo: REOPEN }] }));
  next = { kind: "empty", empty: { text: "Nothing open" }, glance: { text: "Clear" } };
  expect((await press()).ok).toBe(true);
  expect(row()).toMatchObject({ text: "Marked done", button: { id: REOPEN.id, label: "Undo" } });
  presenting.value = true;
  expect(row()).toBeUndefined();
  presenting.value = false;
  next = data();
  expect((await press()).ok).toBe(true);
  expect(invoke).toHaveBeenLastCalledWith({ action: REOPEN.id, input: REOPEN.input });
  expect(row()).toMatchObject({ text: "3 open", button: { label: "Finish next" } });

  vi.useFakeTimers();
  hold(data({ actions: [{ ...DONE, undo: REOPEN }] }));
  next = data({ actions: [{ ...DONE, undo: REOPEN }] });
  const pressed = press();
  await vi.advanceTimersByTimeAsync(0);
  await pressed;
  expect(row()).toMatchObject({ text: "Done", button: { label: "Undo" } });
  await vi.advanceTimersByTimeAsync(WIDGET_UNDO_MS);
  expect(row()).toMatchObject({ text: "3 open", button: { label: "Finish next" } });
});

it("lets go of Undo when another workspace comes to the front, also while the press is still on its way", async () => {
  const goTo = (id: string) => { contexts.value = { active: { workspace: id }, local: [{ id: "local:a", name: "A" }, { id: "local:b", name: "B" }], accounts: [] } as unknown as ContextsTree; };
  const was = contexts.value;
  try {
    goTo("local:a");
    hold(data({ actions: [{ ...DONE, done: "Marked done", undo: REOPEN }] }));
    expect((await press()).ok).toBe(true);
    expect(glanceUndo.value).not.toBeNull();
    goTo("local:b");
    expect(glanceUndo.value).toBeNull();
    invoke.mockImplementationOnce(async () => { goTo("local:a"); return { status: "ok", output: {} }; });
    hold(data({ actions: [{ ...DONE, done: "Marked done", undo: REOPEN }] }));
    expect((await press()).ok).toBe(true);
    expect(glanceUndo.value).toBeNull();
  } finally { contexts.value = was; }
});

it("reads and presses the widget as it is set, and its row names nothing of what was chosen", async () => {
  const input = { project: "web" };
  menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: APP, widget: "w", input }] };
  // What it shows by itself is another widget's data now.
  expect(row()?.text).toBe("");
  widgetStates.value = { ...widgetStates.value, [instanceKey(APP, "w", input)]: { key: "k", appId: APP, widget: "w", status: "ok", data: data({ glance: { text: "1 open" }, chosen: { text: "Website" } } as never), updatedAt: 1, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true } as never };
  expect(row()).toEqual({ appId: APP, widget: "w", title: "My tasks", text: "1 open", button: { id: DONE.id, label: DONE.label } });
  expect(JSON.stringify(glanceNow.value)).not.toMatch(/Website|"web"/);
  expect(await press()).toEqual({ ok: true });
  expect(api.widgetRead).toHaveBeenCalledWith(APP, "w", input, true);
});
