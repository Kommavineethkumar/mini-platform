// @vitest-environment happy-dom
// The shell at phone widths (labs.phoneshell) and apps that need a computer (the manifest's `needsComputer`): with the lab on and
// a phone-wide window their panes are left out of stepping, a line under the strip says which, why and how to see them, the
// focus never stays on one, and a room's card marks them. With the flag unset, the lab off or a wider window, nothing changes.
// And of the bundled apps only Moldable sets it.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../state/layout";
import { labPhoneShell } from "../state/labs";
import { __resetRoomsForTests, saveAsRoom } from "../state/roomsStore";
import { folded, sidebarEntries } from "../state/sidebar";
import { apps, focusedId, layout, phoneMode, sidebarSheet, toasts, winH, winW } from "../state/store";
import { closeRoomsSheet } from "../state/tabletRoomsStore";
import { fanOpen, goPhoneHome, needsComputerItem, phoneHome, phonePanes, stepPane, wirePhoneShell } from "../state/phoneShellStore";
import { Panes } from "./Panes";
import { PaneFanMount } from "./PhoneShell";
import { PhoneHomeMount } from "./PhoneHome";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "",
      actions: vi.fn(async () => []), requests: vi.fn(async () => []),
      usage: vi.fn(async () => ({ enabled: true, apps: [] })), usageRecord: vi.fn(async () => ({})),
    },
  };
});

const app = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views: [{ id: "main", title: name, slots: ["pane", "dock"] }], ...extra } }) as never;
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const ROOM = { mode: 3 as const, items: [v("b", "browser"), v("m", "moldable"), v("n", "notes")] };
const LINE = "Moldable needs a computer (a large screen and a keyboard), so it is left out here. Make the window wider, or open this room on a computer, to see it.";

function sizeWindow(width: number, height = 820) {
  const hd = (window as unknown as { happyDOM?: { setInnerWidth?: (w: number) => void; setInnerHeight?: (h: number) => void } }).happyDOM;
  if (hd?.setInnerWidth) { hd.setInnerWidth(width); hd.setInnerHeight?.(height); }
  else Object.defineProperties(window, { innerWidth: { configurable: true, value: width }, innerHeight: { configurable: true, value: height } });
  window.dispatchEvent(new Event("resize"));
  winW.value = window.innerWidth;
  winH.value = window.innerHeight;
}

let root: HTMLElement;
let unwire: (() => void) | null = null;
const draw = () => act(() => render(h("div", null, h(Panes, {}), h(PaneFanMount, {}), h(PhoneHomeMount, {})), root));
const tabs = () => [...root.querySelectorAll(".phone-strip [role=tab]")].map((t) => t.getAttribute("aria-label"));
const shownPanes = () => [...root.querySelectorAll<HTMLElement>(".pane[data-pane]")].map((p) => p.dataset.pane);
const awayNote = () => root.querySelector<HTMLElement>(".ph-away");
const pastHome = () => act(() => { phoneHome.value = false; });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  labPhoneShell.value = false;
  apps.value = [app("browser", "Browser"), app("moldable", "Moldable", { needsComputer: true }), app("notes", "Notes")];
  sidebarEntries.value = [];
  folded.value = new Set();
  layout.value = ROOM;
  focusedId.value = "b";
  sidebarSheet.value = false;
  toasts.value = [];
  __resetRoomsForTests("");
  root = document.createElement("div");
  document.body.appendChild(root);
  unwire = wirePhoneShell(window);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  unwire?.();
  unwire = null;
  labPhoneShell.value = false;
  fanOpen.value = false;
  closeRoomsSheet();
  __resetRoomsForTests("");
  layout.value = { mode: 1, items: [] };
  apps.value = [];
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("which panes need a computer", () => {
  it("only an app whose manifest says needsComputer: true; never Mini's own pages or an app the shell does not know", () => {
    expect(needsComputerItem({ appId: "moldable" })).toBe(true);
    expect(needsComputerItem({ appId: "notes" })).toBe(false);
    expect(needsComputerItem({ appId: "core" })).toBe(false);
    expect(needsComputerItem({ appId: "not.installed" })).toBe(false);
    apps.value = [app("moldable", "Moldable", { needsComputer: "true" })];
    expect(needsComputerItem({ appId: "moldable" })).toBe(false);
  });
});

describe("with the lab on, at a phone width", () => {
  beforeEach(() => { labPhoneShell.value = true; sizeWindow(390); pastHome(); });

  it("leaves the pane out of stepping, with a line saying why and how to see it", () => {
    draw();
    expect(tabs()).toEqual(["Browser, pane 1 of 2", "Notes, pane 2 of 2"]);
    expect(awayNote()?.textContent).toBe(LINE);
    expect(awayNote()?.getAttribute("role")).toBe("note");
    expect(root.querySelector(".panes")?.hasAttribute("data-away")).toBe(true);
    expect(stepPane(1)).toBe(true);
    expect(focusedId.value).toBe("n");
    draw();
    expect(shownPanes()).toEqual(["n"]);
    expect(stepPane(1)).toBe(false); // Notes is the last step: Moldable is not one
    expect(stepPane(-1)).toBe(true);
    expect(focusedId.value).toBe("b");
    // Nothing is closed or moved: the room still holds it.
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "m", "n"]);
  });

  it("never leaves the focus on it, so the fan and the bar act on the pane on screen", () => {
    act(() => { focusedId.value = "m"; });
    expect(focusedId.value).toBe("b");
    draw();
    expect(shownPanes()).toEqual(["b"]);
    expect(document.querySelector(".pf-button")?.getAttribute("aria-label")).toBe("Commands for Browser");
  });

  it("names every app left out, once each", () => {
    apps.value = [...apps.value, app("canvas", "Canvas", { needsComputer: true })];
    layout.value = { mode: 3, items: [v("m", "moldable"), v("c", "canvas"), v("n", "notes")] };
    draw();
    expect(tabs()).toEqual(["Notes, pane 1 of 1"]);
    expect(awayNote()?.textContent).toBe("Moldable and Canvas need a computer (a large screen and a keyboard), so they are left out here. Make the window wider, or open this room on a computer, to see them.");
  });

  it("a room of only such panes shows none, and says so", () => {
    layout.value = { mode: 1, items: [v("m", "moldable")] };
    focusedId.value = "m";
    draw();
    expect(phonePanes().steps).toEqual([]);
    expect(tabs()).toEqual([]);
    expect(awayNote()?.textContent).toBe(LINE);
    expect(stepPane(1)).toBe(false);
    expect(focusedId.value).toBe("m"); // nowhere to move it
  });

  it("a room's card on the home screen marks it", () => {
    act(() => { saveAsRoom({ name: "Study" }); });
    act(() => { goPhoneHome(); });
    draw();
    expect(document.querySelector(".ph-card-panes")?.textContent).toBe("Browser · Moldable (on a computer) · Notes");
    expect(document.querySelector(".ph-card")?.getAttribute("aria-label")).toContain("3 panes, Browser, Moldable (on a computer), Notes");
  });

  it("with the flag unset, every pane is a step and there is no line", () => {
    apps.value = [app("browser", "Browser"), app("moldable", "Moldable"), app("notes", "Notes")];
    draw();
    expect(tabs()).toEqual(["Browser, pane 1 of 3", "Moldable, pane 2 of 3", "Notes, pane 3 of 3"]);
    expect(awayNote()).toBeNull();
    expect(root.querySelector(".panes")?.hasAttribute("data-away")).toBe(false);
    act(() => { focusedId.value = "m"; });
    expect(focusedId.value).toBe("m");
  });
});

describe("with the lab off, or a wider window, nothing changes", () => {
  it("lab off at a phone width: no strip, no line, the focus stays", () => {
    sizeWindow(390);
    act(() => { focusedId.value = "m"; });
    draw();
    expect(phoneMode.value).toBe(false);
    expect(awayNote()).toBeNull();
    expect(focusedId.value).toBe("m");
    expect(shownPanes()).toContain("m");
  });

  it("lab on at 800 px: the pane is shown as before", () => {
    labPhoneShell.value = true;
    sizeWindow(800);
    act(() => { focusedId.value = "m"; });
    draw();
    expect(phoneMode.value).toBe(false);
    expect(awayNote()).toBeNull();
    expect(focusedId.value).toBe("m");
    expect(shownPanes()).toContain("m");
  });

  it("widening the window brings it back where it was", () => {
    labPhoneShell.value = true;
    sizeWindow(390);
    pastHome();
    draw();
    expect(tabs()).toHaveLength(2);
    sizeWindow(1366);
    draw();
    expect(awayNote()).toBeNull();
    expect(shownPanes()).toEqual(["b", "m", "n"]);
  });
});

describe("the bundled apps", () => {
  it("only Moldable sets needsComputer: its chain of 400 px panes and 260 px side columns has no narrow layout", () => {
    const appsDir = join(dirname(fileURLToPath(import.meta.url)), "../../../../apps");
    const set = readdirSync(appsDir)
      .filter((d) => existsSync(join(appsDir, d, "manifest.json")))
      .filter((d) => "needsComputer" in JSON.parse(readFileSync(join(appsDir, d, "manifest.json"), "utf8")));
    expect(set).toEqual(["moldable"]);
    expect(JSON.parse(readFileSync(join(appsDir, "moldable", "manifest.json"), "utf8")).needsComputer).toBe(true);
  });
});
