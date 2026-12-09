// @vitest-environment happy-dom
// Missed notices, Open beside (command.html#tide: "an item opens in the pane that owns it, or splits beside the focused
// pane"): when the pane that sent a notice is closed, or its app is not open here, the row offers to open the app in a
// new pane beside the focused one, only on the person's press and only when that closes no pane. The notice then
// belongs to the new pane, so Open goes there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { labTide, labTideLine } from "../state/labSignals";
import { apps, clearTide, focusedId, layout, tide, toast, toastTimedOut, toasts, winW } from "../state/store";
import { emptyLayout } from "../state/layout";
import { TideLine, tideBeside, tidePane } from "./TideLine";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTES = "dev.mini.notes";
const EDITOR = "dev.mini.editor";
const app = (id: string, name: string, o: { enabled?: boolean; slots?: string[] } = {}) => ({
  id, enabled: o.enabled ?? true, scope: { kind: "user" },
  manifest: { name, capabilities: [], views: [{ id: "main", slots: o.slots ?? ["pane"] }], entry: { ui: "ui/index.html" } },
}) as never;
const pane = (id: string, appId = EDITOR) => ({ id, appId, viewId: "main", slot: "pane" as const });

let root: HTMLElement;
let focused = true;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const drawLine = () => act(() => { render(h(TideLine, {}), root); });
const count = () => root.querySelector<HTMLButtonElement>("button.tide-count");
const rows = () => [...root.querySelectorAll<HTMLElement>(".tide-item")];
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const missed = (text: string, source: { app: string; item?: string; workspace?: string }) => {
  const id = toast(text, { from: "Notes", source });
  wait(4500);
  act(() => { toastTimedOut(id); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  focused = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  winW.value = 1600;
  apps.value = [app(NOTES, "Notes"), app(EDITOR, "Editor")];
  layout.value = { ...emptyLayout(1), items: [pane("p2")] };
  focusedId.value = "p2";
  toasts.value = [];
  labTide.value = true;
  labTideLine.value = true;
  clearTide();
  window.dispatchEvent(new Event("focus"));
  root = document.createElement("div");
  document.body.appendChild(root);
  // Away, so notices that run out collect.
  focused = false;
  window.dispatchEvent(new Event("blur"));
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  clearTide();
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Open beside, the pure part", () => {
  const notes = { name: "Notes", enabled: true, paneOk: true };
  const l1 = { ...emptyLayout(1), items: [pane("p2")] };
  const l3 = { ...emptyLayout(3), items: [pane("a"), pane("b"), pane("c")] };
  it("offers it only when Open has nowhere to go, the app is on, and a column is free", () => {
    const closed = { app: NOTES, item: "p9", workspace: "w1" };
    expect(tideBeside(closed, tidePane(closed, l1, "w1", "Notes"), l1, "w1", notes, 3)).toEqual({ app: NOTES });
    // A host notice for an app that is not open here.
    expect(tideBeside({ app: NOTES }, tidePane({ app: NOTES }, l1, "w1", "Notes"), l1, "w1", notes, 3)).toEqual({ app: NOTES });
    // Open can focus the pane: nothing new.
    const open = { app: EDITOR, item: "p2" };
    expect(tideBeside(open, tidePane(open, l1, "w1", "Editor"), l1, "w1", notes, 3)).toBeNull();
    // A shell notice, another workspace, an app that is off, gone or can't be a pane.
    expect(tideBeside(undefined, null, l1, "w1", notes, 3)).toBeNull();
    const other = { app: NOTES, item: "p9", workspace: "w2" };
    expect(tideBeside(other, tidePane(other, l1, "w1", "Notes"), l1, "w1", notes, 3)).toBeNull();
    const why = tidePane(closed, l1, "w1", "Notes");
    expect(tideBeside(closed, why, l1, "w1", { ...notes, enabled: false }, 3)).toBeNull();
    expect(tideBeside(closed, why, l1, "w1", undefined, 3)).toBeNull();
    expect(tideBeside(closed, why, l1, "w1", { ...notes, paneOk: false }, 3)).toBeNull();
  });
  it("never closes a pane to make room: full columns say so instead", () => {
    const closed = { app: NOTES, item: "p9" };
    expect(tideBeside(closed, tidePane(closed, l3, "", "Notes"), l3, "", notes, 3)).toEqual({ why: "To open Notes beside, close a pane first." });
    // A narrow window that holds one pane has no room beside the one it shows.
    expect(tideBeside(closed, tidePane(closed, l1, "", "Notes"), l1, "", notes, 1)).toEqual({ why: "To open Notes beside, close a pane first." });
  });
});

describe("Open beside in the tray", () => {
  it("opens the app beside the focused pane on a press, keeps the notice, and Open goes to the new pane after", () => {
    missed("Saved the draft", { app: NOTES, item: "p9" });
    drawLine();
    press(count());
    const row = must(rows()[0], "row");
    expect(row.querySelector(".tide-open")).toBeNull();
    expect(must(row.querySelector(".tide-gone"), "closed line").textContent).toBe("The Notes pane that sent this is closed.");
    const beside = must(row.querySelector<HTMLButtonElement>(".tide-beside"), "Open beside");
    expect(beside.textContent).toBe("Open beside");
    expect(beside.getAttribute("aria-label")).toBe("Open Notes beside the focused pane: Saved the draft");
    // Nothing opens until the press.
    expect(layout.value.items.map((i) => i.appId)).toEqual([EDITOR]);
    press(beside);
    const items = layout.value.items;
    expect(items.map((i) => i.appId)).toEqual([EDITOR, NOTES]);
    expect(layout.value.mode).toBe(2);
    const fresh = must(items[1], "new pane").id;
    expect(focusedId.value).toBe(fresh);
    expect(root.querySelector(".tide-tray")).toBeNull();
    // The notice stays, and now belongs to the new pane.
    expect(tide.value).toHaveLength(1);
    expect(must(tide.value[0], "notice").source).toMatchObject({ app: NOTES, item: fresh });
    act(() => { focusedId.value = "p2"; });
    press(count());
    const again = must(rows()[0], "row");
    expect(again.querySelector(".tide-beside")).toBeNull();
    expect(again.querySelector(".tide-gone")).toBeNull();
    press(again.querySelector(".tide-open"));
    expect(focusedId.value).toBe(fresh);
    expect(layout.value.items).toHaveLength(2);
  });

  it("with every column taken, says to close a pane and opens nothing", () => {
    layout.value = { ...emptyLayout(3), items: [pane("a"), pane("b"), pane("c")] };
    missed("Saved the draft", { app: NOTES, item: "p9" });
    drawLine();
    press(count());
    const row = must(rows()[0], "row");
    expect(row.querySelector(".tide-beside")).toBeNull();
    expect(must(row.querySelector(".tide-room"), "room line").textContent).toBe("To open Notes beside, close a pane first.");
    expect(layout.value.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("is not offered for an app that is off here", () => {
    apps.value = [app(NOTES, "Notes", { enabled: false }), app(EDITOR, "Editor")];
    missed("Saved the draft", { app: NOTES, item: "p9" });
    drawLine();
    press(count());
    expect(must(rows()[0], "row").querySelector(".tide-beside")).toBeNull();
    expect(must(rows()[0], "row").querySelector(".tide-room")).toBeNull();
  });
});
