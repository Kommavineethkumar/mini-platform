// @vitest-environment happy-dom
// Widgets at a glance (labs.widgetglance): the sheet of every sidebar and top bar widget, its keys, and what it does while Mini is
// locked or presenting; its command and its key, which is nobody's while the lab is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetData, WidgetState } from "@mini/types";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { labWidgetGlance } from "../state/labSignals";
import { protection } from "../state/lock";
import { activeBindings, shortcutOs } from "../state/shortcuts";
import { canonical, dispatchFor, platformKeys, WIDGET_GLANCE } from "../state/shortcutsModel";
import { apps } from "../state/store";
import { closeWidgetGlance, glanceWidgets, toggleWidgetGlance, widgetGlanceOpen } from "../state/widgetGlance";
import { choiceAsk } from "../state/widgetOptions";
import { sidebarStack, sidebarWidgets, topbarWidgets, widgetStates } from "../state/widgets";
import { instanceKey } from "../state/widgetsModel";
import { must } from "../testSupport";
import { runChordsFor } from "./runKeys";
import { cardStep, WidgetGlance } from "./WidgetGlance";
import { WIDGET_GLANCE_COMMANDS, WIDGET_GLANCE_PALETTE_COMMANDS, WIDGETS_ALL, WIDGETS_LOOK, WIDGETS_ONE, widgetOfCommand } from "./widgetGlanceCommands";

const app = (id: string, name: string, title: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [],
    widgets: [{ id: "w", title, action: "x.read" }], actions: [{ id: "x.read", title: "x", sideEffect: "none", handler: "worker" }, { id: "x.done", title: "x", sideEffect: "local", handler: "worker" }] },
}) as unknown as InstalledApp;
const NOTES = app("dev.test.notes", "Notes", "To-dos");
const PLAN = app("dev.test.plan", "Plan", "Up next");
const todos = { kind: "list", title: "To-dos", items: [{ title: "Water plants", private: true, action: { id: "x.done", label: "Mark done", icon: "check", done: "Marked done", undo: { id: "x.done", input: { undo: true } } } }] };
const mac = shortcutOs === "mac";

let root: HTMLDivElement;
let watch: ReturnType<typeof vi.fn>;
const state = (a: InstalledApp, data: unknown) => ({ key: "k", appId: a.id, widget: "w", status: "ok", data: data as WidgetData, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true }) as WidgetState;
const Sheet = () => (widgetGlanceOpen.value ? h(WidgetGlance, {}) : null);
const open = async () => { await act(async () => { toggleWidgetGlance(); }); await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); };
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-wgl-card]")];
const key = (k: string, el: Element | null = document.activeElement) => act(() => { must(el).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  labWidgetGlance.value = true;
  apps.value = [NOTES, PLAN];
  sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "w" }];
  topbarWidgets.value = [{ id: "t", app: NOTES.id, widget: "w" }, { id: "u", app: PLAN.id, widget: "w" }];
  const states = { [instanceKey(NOTES.id, "w")]: state(NOTES, todos), [instanceKey(PLAN.id, "w")]: state(PLAN, { kind: "metric", value: 2, caption: "events today" }) };
  widgetStates.value = states;
  watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 }) as never;
  vi.spyOn(api, "widgetRead").mockImplementation(async (a, w) => states[instanceKey(a, w)] as WidgetState);
  act(() => { render(h(Sheet, {}), root); });
});
afterEach(() => {
  act(() => { closeWidgetGlance(); });
  act(() => { render(null, root); });
  root.remove();
  labWidgetGlance.value = false; presenting.value = false; protection.value = null;
  sidebarWidgets.value = []; topbarWidgets.value = []; sidebarStack.value = false;
  vi.restoreAllMocks();
});

describe("the sheet", () => {
  it("holds each widget of the sidebar and the top bar once, less those of an app that is not here", () => {
    const list = glanceWidgets([{ id: "a", app: "n", widget: "w" }, { id: "b", app: "gone", widget: "w" }], [{ id: "c", app: "n", widget: "w" }, { id: "d", app: "n", widget: "w", input: { x: 1 } }], (id) => id === "n");
    expect(list.map((x) => x.id)).toEqual(["a", "d"]);
  });

  it("opens on the first card, asks the host while it is open, and Escape gives the focus back", async () => {
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    await open();
    expect(cards().map((c) => c.getAttribute("aria-label"))).toEqual(["To-dos, Notes", "Up next, Plan"]);
    expect(document.activeElement).toBe(cards()[0]);
    expect(watch.mock.calls.at(-1)).toEqual(["widget-glance", [{ app: NOTES.id, widget: "w", input: undefined }, { app: PLAN.id, widget: "w", input: undefined }]]);
    key("Escape");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(widgetGlanceOpen.value).toBe(false);
    expect(watch.mock.calls.at(-1)).toEqual(["widget-glance", []]);
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it("moves between cards with the arrow keys, Home and End", async () => {
    await open();
    key("ArrowRight");
    expect(document.activeElement).toBe(cards()[1]);
    expect(cards().map((c) => c.tabIndex)).toEqual([-1, 0]);
    key("ArrowRight");
    expect(document.activeElement).toBe(cards()[1]);
    key("Home");
    expect(document.activeElement).toBe(cards()[0]);
    expect([cardStep("ArrowDown", 3, 5, false), cardStep("ArrowUp", 3, 5, false), cardStep("ArrowDown", 2, 2, false), cardStep("ArrowRight", 3, 5, true), cardStep("a", 3, 5, false)]).toEqual([3, -3, 1, -1, null]);
  });

  it("ticks a row in place, says so in the card and takes it back", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {} } as never);
    await open();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".wv-tick")).click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(invoke).toHaveBeenLastCalledWith({ action: "x.done", input: undefined });
    expect(must(cards()[0]).querySelector("[role=status]")?.textContent).toBe("Marked done");
    await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "Undo")).click(); });
    expect(invoke).toHaveBeenLastCalledWith({ action: "x.done", input: { undo: true } });
  });

  it("offers the Widget Gallery when there is nothing to show", async () => {
    sidebarWidgets.value = []; topbarWidgets.value = [];
    await open();
    expect(root.textContent).toContain("No widgets yet");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Open the Widget Gallery")).toBe(true);
  });

  it("shows no private line and no button while presenting", async () => {
    presenting.value = true;
    await open();
    expect(cards()).toHaveLength(2);
    expect(root.textContent).not.toContain("Water plants");
    expect(root.querySelector(".wv-tick")).toBeNull();
  });

  it("does not open while Mini is locked, and locking closes it for good", async () => {
    await open();
    await act(async () => { protection.value = { state: "locked" } as never; });
    expect(widgetGlanceOpen.value).toBe(false);
    await open();
    await act(async () => { protection.value = null; });
    expect(widgetGlanceOpen.value).toBe(false);
    expect(cards()).toHaveLength(0);
  });
});

describe("its command and key", () => {
  it("a row whose command is an app's own, not a name, is no widget and does not break the panel beside the list", () => {
    expect(widgetOfCommand({ id: "new" })).toBeUndefined();
    expect(widgetOfCommand(undefined)).toBeUndefined();
  });
  const chord = canonical(platformKeys(shortcutOs)[WIDGET_GLANCE] ?? "", shortcutOs);
  const listed = (name: string) => WIDGET_GLANCE_PALETTE_COMMANDS.find((c) => c.name === name)?.available();

  it("are there only while the lab is on, in apps too", () => {
    expect(dispatchFor(chord, activeBindings.value, shortcutOs)).toEqual({ kind: "run", cmd: WIDGET_GLANCE });
    expect(runChordsFor("dev.mini.notes").find((c) => c.key === chord)).toEqual({ key: chord, code: "Quote", ctrl: !mac, alt: false, shift: true, meta: mac });
    expect(listed(WIDGET_GLANCE)).toBe(true);
    labWidgetGlance.value = false;
    expect(dispatchFor(chord, activeBindings.value, shortcutOs)).toEqual({ kind: "default" });
    expect(runChordsFor("dev.mini.notes").some((c) => c.key === chord)).toBe(false);
    expect(listed(WIDGET_GLANCE)).toBe(false);
  });

  it("the same press closes it", async () => {
    const press = () => act(async () => { WIDGET_GLANCE_COMMANDS[WIDGET_GLANCE]?.(); await new Promise((r) => setTimeout(r, 5)); });
    await press();
    expect(widgetGlanceOpen.value).toBe(true);
    await press();
    expect(widgetGlanceOpen.value).toBe(false);
  });

  it("one at a time in the sidebar is offered when there is more than one, and can be taken back", () => {
    vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    expect(listed(WIDGETS_ONE)).toBe(false);
    sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "w" }, { id: "b", app: PLAN.id, widget: "w" }];
    expect(listed(WIDGETS_ONE)).toBe(true);
    WIDGET_GLANCE_COMMANDS[WIDGETS_ONE]?.();
    expect([sidebarStack.value, listed(WIDGETS_ONE), listed(WIDGETS_ALL)]).toEqual([true, false, true]);
    // What went behind Look… in a widget's menu is found by its words.
    const look = WIDGET_GLANCE_PALETTE_COMMANDS.find((c) => c.name === WIDGETS_LOOK);
    expect([look?.available(), look?.keywords]).toEqual([true, expect.arrayContaining(["theme", "size", "compact", "taller"])]);
    WIDGET_GLANCE_COMMANDS[WIDGETS_ALL]?.();
    expect(sidebarStack.value).toBe(false);
  });
});

describe("the same as in the other places", () => {
  const PICK = { ...NOTES, manifest: { ...NOTES.manifest, widgets: [{ id: "w", title: "One note", action: "x.read", options: [{ id: "note", label: "Note", kind: "choice", choices: [{ value: "a", label: "A" }] }] }] } } as InstalledApp;
  const read = (input: { note?: string } | undefined) => state(PICK, input?.note ? { kind: "metric", value: 1, chosen: { text: input.note } } : { kind: "empty", empty: { text: "Nothing chosen yet" }, chosen: { ask: "note" } });

  it("two of one widget are told apart by what each shows, and one with nothing chosen says so once and opens its sheet alone", async () => {
    apps.value = [PICK]; topbarWidgets.value = [];
    const list = [{ id: "a", app: PICK.id, widget: "w", input: { note: "Lisbon" } }, { id: "b", app: PICK.id, widget: "w", input: { note: "Work" } }, { id: "c", app: PICK.id, widget: "w" }];
    sidebarWidgets.value = list;
    vi.mocked(api.widgetRead).mockImplementation(async (_a, _w, input) => read(input as never));
    widgetStates.value = Object.fromEntries(list.map((x) => [instanceKey(x.app, x.widget, x.input), read(x.input)]));
    await open();
    expect(cards().map((c) => c.getAttribute("aria-label"))).toEqual(["One note · Lisbon, Notes", "One note · Work, Notes", "One note, Notes"]);
    const last = must(cards()[2]);
    expect(last.textContent?.split("Nothing chosen yet")).toHaveLength(2);
    await act(async () => { must([...last.querySelectorAll("button")].find((x) => x.textContent === "Choose a note")).click(); });
    expect(choiceAsk.value).toMatchObject({ kind: "placed", place: "sidebar", id: "c" });
    expect(widgetGlanceOpen.value).toBe(false);
    choiceAsk.value = null;
  });
});
