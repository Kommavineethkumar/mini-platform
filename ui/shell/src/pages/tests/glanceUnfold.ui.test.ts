// @vitest-environment happy-dom
// A widget's row opened in the menu bar window, from the shell's side (state/glanceBoot.ts): what is published and when it is dropped,
// and what a press in it runs. The window's side is pages/menubar/widgetUnfold.ui.test.ts.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import type { InstalledApp, WidgetData } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { orgAudience, presenting } from "../../state/audience";
import { glanceEnv, glanceNow, glancePopoverOpen, glanceUndo, glanceUnfold, modelForPress, wireGlance } from "../../state/glanceBoot";
import { performGlanceAct } from "../../state/glanceWire";
import { protection } from "../../state/lock";
import { EMPTY_MENUBAR, MENUBAR_KEY, menubarPrefs } from "../../state/menubarPrefs";
import { apps } from "../../state/store";
import * as widgets from "../../state/widgets";
import { widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";

const APP = "dev.test.board", OTHER = "dev.test.other";
const app = (id: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name: id === APP ? "Board" : "Other", version: "1.0.0", views: [], capabilities: [], actions: ["b.done.v1", "b.open.v1", "b.plan.v1", "b.add.v1"].map((x) => ({ id: x, sideEffect: "local" })), widgets: [{ id: "w", title: "My tasks", action: "b.w", placements: ["menubar"] }] },
}) as unknown as InstalledApp;
const task = (n: string, over = {}) => ({ id: n, title: `Task ${n}`, action: { id: "b.done.v1", label: "Done", icon: "check", input: { task: `id-${n}` }, done: "Marked done", undo: { id: "b.open.v1", input: { task: `id-${n}` } } }, ...over });
const data = (over: Partial<WidgetData> = {}): WidgetData => ({
  kind: "list", items: [task("a"), task("b"), task("c", { title: "Salary letter", private: true })], glance: { text: "3 open" },
  actions: [{ id: "b.plan.v1", label: "Plan" }], add: { id: "b.add.v1", label: "Add a task", field: "title", input: { list: "mine" }, done: "Task added" }, ...over,
});
const state = (id: string, d: WidgetData) => ({ key: "k", appId: id, widget: "w", status: "ok", data: d, updatedAt: 1, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true }) as never;
const hold = (d: WidgetData) => { widgetStates.value = { [instanceKey(APP, "w")]: state(APP, d), [instanceKey(OTHER, "w")]: state(OTHER, data()) }; };
const press = (act: Record<string, unknown>) => performGlanceAct(glanceNow.value, { appId: APP, widget: "w", ...act }, glanceEnv, "menubar");
const open = () => press({ kind: "unfold", on: true });
let invoke: ReturnType<typeof vi.fn>;
let next: WidgetData;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  apps.value = [app(APP), app(OTHER)];
  menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: APP, widget: "w" }, { app: OTHER, widget: "w" }] };
  next = data();
  hold(next);
  glancePopoverOpen.value = true;
  invoke = vi.fn(async () => ({ status: "ok", output: {} }));
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({ [MENUBAR_KEY]: menubarPrefs.value } as never);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 2 });
  vi.spyOn(api, "widgetRead").mockImplementation((async (id: string) => state(id, next)) as never);
});
afterEach(() => {
  glancePopoverOpen.value = false; glanceUnfold.value = null; glanceUndo.value = null; protection.value = null; presenting.value = false; orgAudience.value = {};
  menubarPrefs.value = EMPTY_MENUBAR; widgetStates.value = {}; apps.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("publishes the rows of the one that was opened, and of no other", async () => {
  expect(glanceNow.value.unfolds).toEqual([`${APP}/w`, `${OTHER}/w`]);
  expect(JSON.stringify(glanceNow.value)).not.toMatch(/Task a|Salary/);
  expect(await open()).toEqual({ ok: true });
  expect(glanceNow.value.unfolded).toMatchObject({ appId: APP, appName: "Board", rows: [{ key: "a", title: "Task a" }, { key: "b", title: "Task b" }], more: 1, hidden: 1 });
  expect(JSON.stringify(glanceNow.value)).not.toMatch(/Salary|id-a|mine/);
  await press({ kind: "unfold", appId: OTHER, on: true });
  expect(glanceNow.value.unfolded?.appId).toBe(OTHER);
  // A late "fold" for the one before does not close this one.
  await press({ kind: "unfold", on: false });
  expect(glanceNow.value.unfolded?.appId).toBe(OTHER);
  await press({ kind: "unfold", appId: OTHER, on: false });
  expect(glanceNow.value).not.toHaveProperty("unfolded");
});

it("drops them when the window closes, on a lock and on a shared screen, and does not open them again by itself", async () => {
  wireGlance();
  const away: [() => void, () => void][] = [
    [() => { glancePopoverOpen.value = false; }, () => { glancePopoverOpen.value = true; }],
    [() => { presenting.value = true; }, () => { presenting.value = false; }],
    [() => { protection.value = { state: "locked", reason: "user_locked", canUseRecovery: true } as never; }, () => { protection.value = null; }],
  ];
  for (const [go, back] of away) {
    await vi.waitFor(() => expect(glanceNow.value.unfolds).toContain(`${APP}/w`));
    await open();
    expect(glanceNow.value.unfolded).toBeDefined();
    go();
    expect(glanceNow.value).not.toHaveProperty("unfolded");
    expect((await press({ kind: "widget", id: "b.done.v1", label: "Done", row: "a" })).ok).toBe(false);
    back();
    expect(glanceNow.value).not.toHaveProperty("unfolded");
  }
  // Where the organization shows less, there is nothing to open.
  orgAudience.value = { person: "redacted" };
  expect(glanceNow.value).not.toHaveProperty("unfolds");
  expect(invoke).not.toHaveBeenCalled();
});

it("ticks the row it names with the input the shell holds, and offers Undo on the widget's row", async () => {
  await open();
  next = data({ items: [task("a")] });
  expect(await press({ kind: "widget", id: "b.done.v1", label: "Done", row: "b" })).toEqual({ ok: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ action: "b.done.v1", input: { task: "id-b" } });
  expect(glanceNow.value.widgets[0]).toMatchObject({ text: "Marked done", button: { id: "b.open.v1", label: "Undo" } });
  expect(glanceNow.value.unfolded?.rows.map((r) => r.key)).toEqual(["a"]);
  // The row left with the tick: a press that was on its way does nothing.
  expect(await press({ kind: "widget", id: "b.done.v1", label: "Done", row: "b" })).toEqual({ ok: false, message: "No longer available" });
  // The widget's own first button is still there under the row while Undo has its place.
  expect(await press({ kind: "widget", id: "b.plan.v1", label: "Plan" })).toEqual({ ok: true });
  expect(invoke).toHaveBeenLastCalledWith({ action: "b.plan.v1", input: undefined });
});

it("hands a typed line to the widget's own add with the rest of its input, and offers the Undo the action answers with", async () => {
  await open();
  invoke.mockResolvedValueOnce({ status: "ok", output: { undo: { action: "b.done.v1", input: { task: "new" } } } });
  expect(await press({ kind: "widgetAdd", id: "b.add.v1", text: "Call Ana" })).toEqual({ ok: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ action: "b.add.v1", input: { list: "mine", title: "Call Ana" } });
  expect(glanceNow.value.widgets[0]).toMatchObject({ text: "Task added", button: { label: "Undo" } });
  invoke.mockResolvedValueOnce({ status: "denied", error: { message: "Board is read only." } });
  expect(await press({ kind: "widgetAdd", id: "b.add.v1", text: "Call Bo" })).toEqual({ ok: false, message: "Board is read only." });
  expect((await press({ kind: "widgetAdd", id: "b.done.v1", text: "Call Bo" })).ok).toBe(false);
  // This box has no field for a day.
  expect((await press({ kind: "widgetAdd", id: "b.add.v1", text: "Call Bo", day: "2026-12-25" })).ok).toBe(false);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("keeps the open row when the last thing under it is done, and leaves it out once it is folded", async () => {
  await open();
  hold({ kind: "empty", empty: { text: "Nothing open" }, glance: { text: "Clear" } });
  expect(glanceNow.value.widgets[0]).toMatchObject({ appId: APP, text: "Clear" });
  expect(glanceNow.value.unfolded).toMatchObject({ rows: [], actions: [] });
  await press({ kind: "unfold", on: false });
  expect(glanceNow.value.widgets.map((w) => w.appId)).toEqual([OTHER]);
});

it("opens the thing a row names, at the place the shell holds, also when the window closes first", async () => {
  wireGlance();
  const went = vi.spyOn(widgets, "openWidgetTarget").mockImplementation(() => {});
  const at = { app: APP, view: "main", params: { task: "id-a" } };
  next = data({ items: [task("a", { open: at }), task("b"), task("c", { title: "Salary letter", private: true, open: at })] });
  hold(next);
  const go = (row: string, over = {}) => { const act = { kind: "open", target: { appId: APP, widget: "w", row, ...over } }; return performGlanceAct(modelForPress(act), act, glanceEnv, "menubar"); };
  // Not in a row that was not opened.
  expect((await go("a", { appId: OTHER })).ok).toBe(false);
  await open();
  expect(glanceNow.value.unfolded?.rows.map((r) => [r.key, r.opens])).toEqual([["a", true], ["b", undefined]]);
  expect(JSON.stringify(glanceNow.value)).not.toContain("id-a");
  expect(await go("a")).toEqual({ ok: true });
  expect(went).toHaveBeenCalledExactlyOnceWith(at);
  for (const [row, over] of [["b", {}], ["c", {}], ["=Salary letter", {}], ["gone", {}], ["a", { appId: OTHER }]] as const) expect((await go(row, over)).ok).toBe(false);
  // The desktop closes the window before the press arrives. Nothing is published then, and the press still finds its row.
  glancePopoverOpen.value = false;
  expect(glanceNow.value).not.toHaveProperty("unfolded");
  expect(await go("a")).toEqual({ ok: true });
  expect(went).toHaveBeenCalledTimes(2);
  presenting.value = true;
  expect((await go("a")).ok).toBe(false);
  presenting.value = false;
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  expect((await go("a")).ok).toBe(false);
  expect(went).toHaveBeenCalledTimes(2);
});

it("puts a day read out of the words in the field the box names for it", async () => {
  next = data({ add: { id: "b.add.v1", label: "Add a task", field: "title", day: "due", input: { list: "mine" }, done: "Task added" } });
  hold(next);
  await open();
  expect(glanceNow.value.unfolded?.add).toMatchObject({ id: "b.add.v1", day: true });
  expect(await press({ kind: "widgetAdd", id: "b.add.v1", text: "Pay rent", day: "2026-12-25" })).toEqual({ ok: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ action: "b.add.v1", input: { list: "mine", title: "Pay rent", due: "2026-12-25" } });
});
