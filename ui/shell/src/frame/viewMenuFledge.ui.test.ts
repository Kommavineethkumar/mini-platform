// @vitest-environment happy-dom
// Fledge (Labs): a pane's View options menu has Open as an app right after Open in new window, only with the lab on and
// only in the desktop app, and the menu still keeps inside its budget. The lift-and-drop leaves the pane as it was when
// the host refuses, and hides it when the app left.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PaneMenu, VIEW_MENU_BUDGET, VIEW_MENU_MORE } from "./ViewActions";
import { LIFT_AND_DROP_MS, liftAndDrop, tileSize } from "./fledgeMotion";
import { apps, layout, peerWindows, winW } from "../state/store";
import { BROWSER_APP, labFledge, labTouch, resetLabsForTest } from "../state/labs";
import type { ViewItem } from "../state/layout";

vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));
vi.mock("../state/fledge", async (orig) => ({ ...(await orig<typeof import("../state/fledge")>()), openAsApp: vi.fn(() => Promise.resolve(true)) }));

import { openAsApp } from "../state/fledge";

const APP = "dev.mini.notes";
const pane = (id: string, appId = APP): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const menu = () => must(document.querySelector<HTMLElement>('[role="menu"][aria-label="View options"]'));
const words = (b: HTMLElement) => [...must(b.querySelector(".t")).childNodes].filter((n) => !(n instanceof Element && n.classList.contains("mi-sub"))).map((n) => n.textContent).join("").trim();
const rows = () => [...menu().querySelectorAll<HTMLElement>('[role="menuitem"]')].map(words);
const row = (text: string) => [...menu().querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => words(b) === text);

const W = window as unknown as Record<string, unknown>;
const desktop = (on: boolean) => {
  if (on) { W.__MINI__ = { desktop: true, platform: "macos" }; W.ipc = { postMessage() {} }; }
  else { delete W.__MINI__; delete W.ipc; }
};

let root: HTMLElement;
let onClose: ReturnType<typeof vi.fn>;
let saved: { apps: typeof apps.value; layout: typeof layout.value; w: number };
const open = (item: ViewItem) => act(() => render(h(PaneMenu, { item, x: 0, y: 0, onClose }), root));

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  saved = { apps: apps.peek(), layout: layout.peek(), w: winW.peek() };
  apps.value = [
    { id: APP, enabled: true, manifest: { id: APP, name: "Notes", views: [{ id: "main", title: "Notes", slots: ["pane", "dock", "full-page", "sidebar-panel"] }] } } as never,
    { id: BROWSER_APP, enabled: true, manifest: { id: BROWSER_APP, name: "Browser", views: [{ id: "main", title: "Browser", slots: ["pane", "dock"] }] } } as never,
  ];
  winW.value = 1600;
  layout.value = { mode: 1, items: [pane("v1")] } as never;
  peerWindows.value = [];
  onClose = vi.fn();
  vi.mocked(openAsApp).mockClear();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = saved.apps; layout.value = saved.layout; winW.value = saved.w;
  desktop(false);
  resetLabsForTest();
});

describe("Open as an app in View options", () => {
  it("is not there while the lab is off, even in the desktop app", () => {
    desktop(true);
    open(pane("v1"));
    expect(row("Open as an app")).toBeUndefined();
  });

  it("is not there outside the desktop app, even with the lab on", () => {
    labFledge.value = true;
    open(pane("v1"));
    expect(row("Open as an app")).toBeUndefined();
  });

  it("with the lab on in the desktop app, sits right after Open in new window and starts the move", () => {
    desktop(true); labFledge.value = true;
    open(pane("v1"));
    const all = rows();
    expect(all[all.indexOf("Open in new window") + 1]).toBe("Open as an app");
    act(() => must(row("Open as an app")).click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(openAsApp).toHaveBeenCalledWith(expect.objectContaining({ id: "v1", appId: APP, viewId: "main" }));
  });

  it("is not offered for the Browser, whose own pages need Mini", () => {
    desktop(true); labFledge.value = true;
    layout.value = { mode: 1, items: [pane("b1", BROWSER_APP)] } as never;
    open(pane("b1", BROWSER_APP));
    expect(row("Open in new window")).toBeDefined();
    expect(row("Open as an app")).toBeUndefined();
  });

  it("counts with the rows that always show, so a split menu still fits its budget", () => {
    desktop(true); labFledge.value = true; labTouch.value = true;
    layout.value = { mode: 2, items: [pane("v1"), pane("v2", "dev.mini.mail")] } as never;
    open(pane("v1"));
    expect(rows()).toEqual([
      "Open as full page", "Open beside", "Add a web page", "Dock at the bottom", "Show in sidebar panel", "Open in new window", "Open as an app",
      VIEW_MENU_MORE, "Close view", "Close and stop the app",
    ]);
    expect(rows().length).toBeLessThanOrEqual(VIEW_MENU_BUDGET);
  });
});

describe("the lift-and-drop", () => {
  const paneEl = () => {
    const el = document.createElement("section");
    el.className = "pane";
    document.body.appendChild(el);
    return el;
  };

  it("folds the pane into a tile over it, and gives the pane back when the host refuses", async () => {
    vi.useFakeTimers();
    try {
      const el = paneEl();
      const m = liftAndDrop(el, "/icon.svg", "full");
      expect(el.classList.contains("fledge-leaving")).toBe(true);
      const tile = must(document.querySelector<HTMLImageElement>(".fledge-fly .fledge-tile"));
      m.setIcon("data:image/png;base64,AAAA");
      expect(tile.getAttribute("src")).toBe("data:image/png;base64,AAAA");
      let done = false;
      void m.done.then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(LIFT_AND_DROP_MS);
      expect(done).toBe(true);
      m.settle(false);
      expect(document.querySelector(".fledge-fly")).toBeNull();
      expect(el.className).toBe("pane");
      el.remove();
    } finally { vi.useRealTimers(); }
  });

  it("keeps the pane out of sight once the app left; motion off and reduced motion draw no tile", async () => {
    const el = paneEl();
    const off = liftAndDrop(el, "/icon.svg", "off");
    expect(document.querySelector(".fledge-fly")).toBeNull();
    expect(el.classList.contains("fledge-gone")).toBe(true);
    await off.done;
    off.settle(true);
    expect(el.classList.contains("fledge-gone")).toBe(true);
    el.className = "pane";
    const reduced = liftAndDrop(el, "/icon.svg", "reduced");
    expect(el.classList.contains("fledge-fading")).toBe(true);
    expect(document.querySelector(".fledge-fly")).toBeNull();
    reduced.settle(false);
    expect(el.className).toBe("pane");
    el.remove();
  });

  it("the tile is about a third of the pane's short side, between 96 and 160 px", () => {
    expect(tileSize(1200, 800)).toBe(160);
    expect(tileSize(400, 360)).toBe(115);
    expect(tileSize(200, 120)).toBe(96);
  });
});
