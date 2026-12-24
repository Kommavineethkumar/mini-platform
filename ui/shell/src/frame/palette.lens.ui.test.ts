// @vitest-environment happy-dom
// "The bar knows the pane" (Labs: labs.bar, command.html#bar), the lens step: over a pane only the other panes dim, Tab with
// nothing typed moves the bar to the next pane (Shift+Tab back) so its commands lead, and in-window ⇧⌘K opens the bar for
// the whole window. With the lab off, all of it is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { barAnchorPane } from "./Panes";
import { Palette } from "./Palette";
import { BAR_MIN_PANE } from "./palette/bar";
import { focusFrontView, returnFocus } from "./focusReturn";
import { barWholeWindow, dimBoxes, nextBarPane, paneReadingOrder, windowBarKey, type PaneBox } from "./palette/barPanes";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes", TERM = "dev.mini.terminal";
const ACTIONS: Record<string, [string, string][]> = {
  [FILES]: [["files.open", "Open file"], ["files.find", "Find file"]],
  [NOTES]: [["notes.new", "New note"], ["notes.find", "Find in notes"]],
  [TERM]: [["term.run", "Run command"]],
};
const NAMES: Record<string, string> = { [FILES]: "Files", [NOTES]: "Notes", [TERM]: "Terminal" };
const HOST_ACTIONS = Object.entries(ACTIONS).flatMap(([appId, list]) => list.map(([id, title]) => ({ id, title, sideEffect: "none", handler: "worker", appId, appName: NAMES[appId] })));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./focusReturn", async (orig) => {
  const m = await orig<typeof import("./focusReturn")>();
  return { ...m, focusFrontView: vi.fn(), returnFocus: vi.fn(m.returnFocus) };
});

let root: HTMLElement;
let extra: HTMLElement[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const palette = () => root.querySelector<HTMLElement>(".palette")!;
const scrim = () => root.querySelector<HTMLElement>(".pal-scrim")!;
const sections = () => [...root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
const dims = () => [...root.querySelectorAll<HTMLElement>(".pal-dim")].map((d) => d.dataset.dimPane);
const input = () => root.querySelector<HTMLInputElement>(".pal-head input")!;
const foot = () => root.querySelector(".pal-foot")!.textContent ?? "";
const type = async (text: string) => {
  act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};
/** Press a key in the bar's field; true when the bar took it (default prevented). */
const press = async (key: string, mods: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  act(() => { input().dispatchEvent(e); });
  await flush();
  return e.defaultPrevented;
};

function paneBox(id: string, r: { left: number; top: number; width: number; height: number }) {
  const el = document.createElement("section");
  el.className = "pane";
  el.dataset.pane = id;
  const body = document.createElement("div");
  body.className = "pbody";
  el.appendChild(body);
  const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
  el.getBoundingClientRect = () => rect(r.left, r.top, r.width, r.height);
  body.getBoundingClientRect = () => rect(r.left, r.top + 34, r.width, r.height - 34);
  document.body.appendChild(el);
  extra.push(el);
}

function openPanes(ids: [string, string][], focus: string) {
  apps.value = Object.keys(ACTIONS).map((id) => ({
    id, enabled: true, version: "1", scope: { kind: "personal" },
    manifest: { name: NAMES[id], views: [{ id: "main", title: NAMES[id] }], actions: ACTIONS[id]!.map(([aid, title]) => ({ id: aid, title, sideEffect: "none", handler: "worker" })) },
  })) as never;
  const items: ViewItem[] = ids.map(([id, appId]) => ({ id, appId, viewId: "main", slot: "pane" }));
  layout.value = { mode: Math.min(3, ids.length), items } as never;
  focusedId.value = focus;
}
/** Files on the left, Notes on the right (focused), both wide enough for the bar. */
function twoPanes() {
  openPanes([["f1", FILES], ["n1", NOTES]], "n1");
  paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
  paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  winW.value = 1400; winH.value = 900;
  labBar.value = false;
  barWholeWindow.value = false;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  for (const el of extra) el.remove();
  extra = [];
  labBar.value = false;
  barWholeWindow.value = false;
  paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("switch off", () => {
  it("dims the whole window, Tab moves nothing, and the footer is as before", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    expect(scrim().className).toBe("pal-scrim");
    expect(dims()).toEqual([]);
    expect(foot()).not.toContain("fill in"); // the selected row has no fields, so Tab is not offered for them
    expect(foot()).not.toContain("next pane");
    expect(await press("Tab")).toBe(false);
    expect(focusedId.value).toBe("n1");
  });

  it("⇧⌘K is ⌘K: it toggles the palette and never asks for the whole window", () => {
    paletteOpen.value = false;
    windowBarKey();
    expect(paletteOpen.value).toBe(true);
    expect(barWholeWindow.value).toBe(false);
    windowBarKey();
    expect(paletteOpen.value).toBe(false);
  });
});

describe("switch on: only the other panes dim", () => {
  beforeEach(() => { labBar.value = true; });

  it("leaves the scrim clear and shades every other pane on screen, not the bar's own", async () => {
    openPanes([["f1", FILES], ["n1", NOTES], ["t1", TERM]], "n1");
    paneBox("f1", { left: 0, top: 50, width: 450, height: 800 });
    paneBox("n1", { left: 450, top: 50, width: 500, height: 800 });
    paneBox("t1", { left: 950, top: 50, width: 450, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(true);
    expect(scrim().classList.contains("lens")).toBe(true);
    expect(dims().sort()).toEqual(["f1", "t1"]);
    const f = root.querySelector<HTMLElement>('.pal-dim[data-dim-pane="f1"]')!;
    expect([f.style.left, f.style.top, f.style.width, f.style.height]).toEqual(["0px", "50px", "450px", "800px"]);
  });

  it("dims the whole window as before when the bar is not over a pane (pane too narrow)", async () => {
    openPanes([["n1", NOTES]], "n1");
    paneBox("n1", { left: 1000, top: 50, width: BAR_MIN_PANE - 1, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(false);
    expect(scrim().classList.contains("lens")).toBe(false);
    expect(dims()).toEqual([]);
  });
});

describe("switch on: Tab moves the bar", () => {
  beforeEach(() => { labBar.value = true; });

  it("with nothing typed, Tab puts the bar on the next pane, which takes focus, and its commands lead", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    expect(sections()[0]).toBe("In Notes");
    expect(foot()).toContain("next pane");
    expect(await press("Tab")).toBe(true);
    expect(focusedId.value).toBe("f1");
    expect(barAnchorPane.value).toBe("f1");
    expect(palette().style.left).toBe("400px");
    expect(sections()[0]).toBe("In Files");
    expect(dims()).toEqual(["n1"]);
    expect(document.activeElement).toBe(input());
    expect(root.querySelector('[role="status"][aria-live]')?.textContent).toContain("The bar is now on Files.");
    // and Shift+Tab back
    expect(await press("Tab", { shiftKey: true })).toBe(true);
    expect(focusedId.value).toBe("n1");
    expect(sections()[0]).toBe("In Notes");
  });

  it("wraps in reading order and skips a pane too narrow for the bar", async () => {
    openPanes([["f1", FILES], ["t1", TERM], ["n1", NOTES]], "n1");
    paneBox("f1", { left: 0, top: 50, width: 500, height: 800 });
    paneBox("t1", { left: 500, top: 50, width: 300, height: 800 });
    paneBox("n1", { left: 800, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    await press("Tab");
    expect(focusedId.value).toBe("f1");
    await press("Tab");
    expect(focusedId.value).toBe("n1");
  });

  it("once something is typed, Tab keeps its job and the bar stays", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("find");
    expect(foot()).not.toContain("next pane");
    await press("Tab");
    expect(focusedId.value).toBe("n1");
    expect(barAnchorPane.value).toBe("n1");
  });

  it("with one pane there is nowhere to go: Tab is left alone", async () => {
    openPanes([["n1", NOTES]], "n1");
    paneBox("n1", { left: 100, top: 50, width: 900, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(foot()).not.toContain("next pane");
    expect(await press("Tab")).toBe(false);
    expect(focusedId.value).toBe("n1");
  });

  it("closing after a move puts the keyboard in the pane the bar is on; closing without one gives focus back as before", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    act(() => render(null, root));
    expect(focusFrontView).not.toHaveBeenCalled();
    expect(returnFocus).toHaveBeenCalledTimes(1);
    act(() => render(h(Palette, {}), root)); await flush();
    await press("Tab");
    act(() => render(null, root));
    expect(focusFrontView).toHaveBeenCalledTimes(1);
    expect(returnFocus).toHaveBeenCalledTimes(1);
    expect(focusedId.value).toBe("f1");
  });
});

describe("switch on: ⇧⌘K for the whole window", () => {
  beforeEach(() => { labBar.value = true; });

  it("the desktop app's windowBar command is the same key (it catches ⇧⌘K before the window sees it)", async () => {
    const { COMMANDS } = await import("./commands");
    twoPanes();
    paletteOpen.value = false;
    COMMANDS.windowBar();
    expect(paletteOpen.value).toBe(true);
    expect(barWholeWindow.value).toBe(true);
    COMMANDS.windowBar();
    expect(paletteOpen.value).toBe(false);
  });

  it("opens window-centred, names the window, and no app leads", async () => {
    twoPanes();
    paletteOpen.value = false;
    windowBarKey();
    expect(paletteOpen.value).toBe(true);
    expect(barWholeWindow.value).toBe(true);
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(false);
    expect(palette().getAttribute("aria-label")).toBe("Command bar for this window");
    expect(root.querySelector(".pal-anchor")?.textContent).toBe("in this window");
    expect(sections()).not.toContain("In Notes");
    expect(scrim().classList.contains("lens")).toBe(false);
    expect(barAnchorPane.value).toBeNull();
    expect(foot()).toContain("onto the pane");
  });

  it("Tab brings it down onto the focused pane", async () => {
    twoPanes();
    barWholeWindow.value = true;
    act(() => render(h(Palette, {}), root)); await flush();
    expect(await press("Tab")).toBe(true);
    expect(barWholeWindow.value).toBe(false);
    expect(focusedId.value).toBe("n1");
    expect(palette().classList.contains("anchored")).toBe(true);
    expect(sections()[0]).toBe("In Notes");
  });

  it("pressed over a pane it widens to the window; pressed again it closes; closing forgets it", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(true);
    act(() => windowBarKey()); await flush();
    expect(paletteOpen.value).toBe(true);
    expect(palette().classList.contains("anchored")).toBe(false);
    windowBarKey();
    expect(paletteOpen.value).toBe(false);
    act(() => render(null, root));
    expect(barWholeWindow.value).toBe(false);
  });

  it("the floating palette never reads the whole-window request", async () => {
    twoPanes();
    barWholeWindow.value = true;
    act(() => render(h(Palette, { standalone: true }), root)); await flush();
    expect(palette().getAttribute("aria-label")).toBe("Command palette");
    act(() => render(null, root));
    expect(barWholeWindow.value).toBe(true);
  });
});

describe("barPanes rules", () => {
  const box = (id: string, left: number, top: number, width = 500, height = 400): PaneBox => ({ id, left, top, width, height });
  it("reads columns left to right, then the dock under them", () => {
    expect(paneReadingOrder([box("dock", 0, 500), box("b", 500, 52), box("a", 0, 50)]).map((b) => b.id)).toEqual(["a", "b", "dock"]);
  });
  it("finds the next and previous pane that can hold the bar, wrapping, or none", () => {
    const boxes = [box("a", 0, 50), box("thin", 500, 50, 200), box("c", 700, 50)];
    expect(nextBarPane(boxes, "a", 1)).toBe("c");
    expect(nextBarPane(boxes, "c", 1)).toBe("a");
    expect(nextBarPane(boxes, "a", -1)).toBe("c");
    expect(nextBarPane(boxes, "thin", 1)).toBe("c");
    expect(nextBarPane(boxes, null, 1)).toBe("a");
    expect(nextBarPane(boxes, null, -1)).toBe("c");
    expect(nextBarPane([box("a", 0, 50), box("thin", 500, 50, 200)], "a", 1)).toBeNull();
    expect(nextBarPane([], "a", 1)).toBeNull();
  });
  it("dims every pane but the bar's own", () => {
    expect(dimBoxes([box("a", 0, 0), box("b", 500, 0)], "a").map((b) => b.id)).toEqual(["b"]);
  });
});
