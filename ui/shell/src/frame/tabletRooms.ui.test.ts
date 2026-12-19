// @vitest-environment happy-dom
// Rooms on a tablet (labs.tabletrooms): the mode by window width and matchMedia, two panes and the slide-over in Panes, the
// Rooms sheet of cards, room swipes, and that nothing changes with the lab off or in a wide window with a mouse.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViewItem } from "../state/layout";
import { columns, maxPanesFor } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { labTabletRooms } from "../state/labs";
import { __resetRoomsForTests, currentRoomId, deleteRoomWithUndo, enterRoom, rooms, saveAsRoom } from "../state/roomsStore";
import { folded, sidebarEntries } from "../state/sidebar";
import { apps, coarsePointer, contexts, focusedId, focusView, layout, layoutHistory, maxPanes, tabletMode, winH, winW } from "../state/store";
import { closeRoomsSheet, installSwipes, openRoomsSheet, roomsSheetOpen, slideOpen, wireTabletRooms } from "../state/tabletRoomsStore";
import { paneRunners } from "./paneCommands";
import { Panes } from "./Panes";
import { RoomsSheetMount, TabletRoomsButton } from "./TabletRooms";
import { TABLET_COMMANDS, TABLET_PALETTE_COMMANDS } from "./tabletRoomsCommands";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const THREE = { mode: 3 as const, items: [v("b", "browser"), v("n", "notes"), v("t", "term")] };

/** A media query list that answers `(pointer: coarse)` as told and can say it changed. */
function pointerMedia(coarse: boolean) {
  const subs = new Set<(e: { matches: boolean }) => void>();
  const mq = { matches: coarse, media: "(pointer: coarse)", addEventListener: (_: string, f: (e: { matches: boolean }) => void) => subs.add(f), removeEventListener: (_: string, f: (e: { matches: boolean }) => void) => subs.delete(f) };
  const matchMedia = vi.fn((q: string) => (q === "(pointer: coarse)" ? mq : { matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  return { matchMedia, listeners: () => subs.size, set(c: boolean) { mq.matches = c; for (const f of subs) f({ matches: c }); } };
}

/** Resize the window as a person would: the width the window reports, then its resize event (store.ts follows it). */
function sizeWindow(width: number, height = 820) {
  const hd = (window as unknown as { happyDOM?: { setInnerWidth?: (w: number) => void; setInnerHeight?: (h: number) => void } }).happyDOM;
  if (hd?.setInnerWidth) { hd.setInnerWidth(width); hd.setInnerHeight?.(height); }
  else Object.defineProperties(window, { innerWidth: { configurable: true, value: width }, innerHeight: { configurable: true, value: height } });
  window.dispatchEvent(new Event("resize"));
  // The store's own listener is installed at boot; tests that never boot it set the signals the listener would.
  winW.value = window.innerWidth;
  winH.value = window.innerHeight;
}

let root: HTMLElement;
let unwire: (() => void) | null = null;
let media: ReturnType<typeof pointerMedia>;
const draw = (node: ReturnType<typeof h>) => act(() => render(node, root));
/** The one element `sel` finds (under `from`), or the test fails here. */
function q<T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T {
  const el = from.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
}
/** A palette command by name, or the test fails here. */
function cmd(name: string): () => void {
  const f = TABLET_COMMANDS[name];
  if (!f) throw new Error(`no command ${name}`);
  return f;
}
/** Item `i` of `list`, or the test fails here. */
function at<T>(list: readonly T[], i: number): T {
  const x = list[i];
  if (x === undefined) throw new Error(`no item ${i}`);
  return x;
}
const panesEl = () => q<HTMLElement>(".panes");
const pane = (id: string) => q<HTMLElement>(`.pane[data-pane="${id}"]`);
const order = () => columns(layout.value).map((c) => c.id);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  media = pointerMedia(false);
  vi.stubGlobal("matchMedia", media.matchMedia);
  window.matchMedia = media.matchMedia as never;
  localStorage.clear();
  sessionStorage.clear();
  labTabletRooms.value = false;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  sidebarEntries.value = [];
  folded.value = new Set();
  layout.value = THREE;
  layoutHistory.value = emptyHistory;
  focusedId.value = "b";
  __resetRoomsForTests("");
  root = document.createElement("div");
  document.body.appendChild(root);
  unwire = wireTabletRooms(window);
});
afterEach(() => {
  // A fixture has no native transitionend. Retire any pane flights before the document goes away.
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  visibility.mockRestore();
  act(() => render(null, root));
  root.remove();
  unwire?.();
  unwire = null;
  labTabletRooms.value = false;
  closeRoomsSheet();
  slideOpen.value = false;
  __resetRoomsForTests("");
  layout.value = { mode: 1, items: [] };
  apps.value = [];
  contexts.value = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("with the lab off nothing changes, at any width or pointer", () => {
  it("tablet widths and a touch screen keep today's panes, breakpoints and band", () => {
    for (const [w, coarse] of [[800, false], [800, true], [1366, true], [640, false]] as const) {
      sizeWindow(w);
      act(() => media.set(coarse));
      // Off, nothing listens for the pointer changing either.
      expect(media.listeners()).toBe(0);
      expect(coarsePointer.value).toBe(false);
      expect(tabletMode.value).toBe(false);
      expect(maxPanes.value).toBe(maxPanesFor(w));
      draw(h("div", null, h(Panes, {}), h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
      expect(panesEl().getAttribute("data-cols")).toBe("3");
      expect(panesEl().hasAttribute("data-tablet")).toBe(false);
      expect(root.querySelectorAll("[data-slide-over]")).toHaveLength(0);
      expect(root.querySelector(".tr-slide-tab, .tr-band-btn, .tr-sheet")).toBeNull();
      expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(false);
      expect(openRoomsSheet()).toBe(false);
    }
  });

  it("its commands do nothing and are not listed", () => {
    sizeWindow(800);
    for (const c of TABLET_PALETTE_COMMANDS) expect(c.available()).toBe(false);
    act(() => cmd("tabletrooms.sheet")());
    act(() => cmd("tabletrooms.pinLeft")());
    expect(roomsSheetOpen.value).toBe(false);
    expect(order()).toEqual(["b", "n", "t"]);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labTabletRooms.value = true; });

  it("a wide window with a mouse stays as it is", () => {
    sizeWindow(1440);
    expect(tabletMode.value).toBe(false);
    expect(maxPanes.value).toBe(3);
    draw(h(Panes, {}));
    expect(panesEl().getAttribute("data-cols")).toBe("3");
    expect(panesEl().style.gridTemplateColumns.match(/minmax/g)).toHaveLength(3);
    expect(root.querySelectorAll(".grip.v")).toHaveLength(2);
    expect(root.querySelector("[data-slide-over], .tr-slide-tab")).toBeNull();
    expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(false);
  });

  it("is on from 640 to 1024 px, and by touch above, following the window and the pointer", () => {
    sizeWindow(639);
    expect(tabletMode.value).toBe(false);
    sizeWindow(640);
    expect(tabletMode.value).toBe(true);
    expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(true);
    sizeWindow(1024);
    expect(tabletMode.value).toBe(true);
    sizeWindow(1366);
    expect(tabletMode.value).toBe(false);
    expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(false);
    act(() => media.set(true));
    expect(tabletMode.value).toBe(true);
    expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(true);
    act(() => { labTabletRooms.value = false; });
    expect(tabletMode.value).toBe(false);
    expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(false);
  });

  it("two panes stand side by side and the third waits as a shut slide-over with a tab", () => {
    sizeWindow(800);
    expect(maxPanes.value).toBe(3);
    draw(h(Panes, {}));
    const p = panesEl();
    expect(p.hasAttribute("data-cols")).toBe(false);
    expect(p.getAttribute("data-tablet")).toBe("3");
    expect(p.style.gridTemplateColumns.match(/minmax/g)).toHaveLength(2);
    expect(root.querySelectorAll(".grip.v")).toHaveLength(1);
    expect(pane("b").getAttribute("data-pos")).toBe("first");
    expect(pane("n").getAttribute("data-pos")).toBe("last");
    expect(pane("t").getAttribute("data-slide-over")).toBe("shut");
    expect(pane("b").hasAttribute("data-slide-over")).toBe(false);
    const tab = q<HTMLButtonElement>(".tr-slide-tab");
    expect(tab.getAttribute("aria-label")).toBe("Slide over Terminal");
    expect(tab.getAttribute("aria-expanded")).toBe("false");
    expect(tab.getAttribute("aria-controls")).toBe("pane-t");
  });

  it("two columns at 700 px stay side by side, with no slide-over", () => {
    sizeWindow(700);
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    draw(h(Panes, {}));
    expect(panesEl().getAttribute("data-tablet")).toBe("2");
    expect(panesEl().hasAttribute("data-cols")).toBe(false);
    expect(root.querySelector("[data-slide-over], .tr-slide-tab")).toBeNull();
    // A single pane keeps today's single-column look.
    layout.value = { mode: 1, items: [v("b", "browser")] };
    draw(h(Panes, {}));
    expect(panesEl().getAttribute("data-cols")).toBe("1");
  });

  it("the slide-over comes out on a press, takes the focus, and Escape puts it back with the focus on its tab", () => {
    sizeWindow(800);
    draw(h(Panes, {}));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    expect(slideOpen.value).toBe(true);
    expect(pane("t").getAttribute("data-slide-over")).toBe("open");
    expect(focusedId.value).toBe("t");
    const bar = q<HTMLElement>('[role="toolbar"]');
    expect(bar.getAttribute("aria-label")).toBe("Slide-over: Terminal");
    expect([...bar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Pin Terminal in on the left", "Pin Terminal in on the right", "Close the slide-over (Terminal)"]);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(slideOpen.value).toBe(false);
    expect(pane("t").getAttribute("data-slide-over")).toBe("shut");
    expect(document.activeElement).toBe(root.querySelector(".tr-slide-tab"));
    expect(focusedId.value).toBe("b");
  });

  it("Escape dismisses the slide-over without taking focus from an outside control", () => {
    sizeWindow(800);
    draw(h("div", null, h("button", { id: "outside" }, "Other controls"), h(Panes, {})));
    const outside = q<HTMLButtonElement>("#outside");
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    act(() => outside.focus());
    const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { outside.dispatchEvent(escapeKey); });
    expect(escapeKey.defaultPrevented).toBe(true);
    expect(pane("t").getAttribute("data-slide-over")).toBe("shut");
    expect(focusedId.value).toBe("b");
    expect(document.activeElement).toBe(outside);
  });

  it.each(["Escape", "Close"] as const)("%s from the slide-over toolbar restores focus to its own tab", (action) => {
    sizeWindow(800);
    draw(h(Panes, {}));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    const close = q<HTMLButtonElement>('.tr-slide-bar [title="Close"]');
    act(() => close.focus());
    act(() => {
      if (action === "Escape") close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else close.click();
    });
    expect(pane("t").getAttribute("data-slide-over")).toBe("shut");
    expect(focusedId.value).toBe("b");
    expect(document.activeElement).toBe(q(".tr-slide-tab"));
  });

  it("does not restore focus to a new slide tab after a close followed by disabling and re-enabling the lab", () => {
    sizeWindow(800);
    draw(h("div", null, h("button", { id: "outside" }, "Other controls"), h(Panes, {})));
    const outside = q<HTMLButtonElement>("#outside");
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    const close = q<HTMLButtonElement>('.tr-slide-bar [title="Close"]');
    act(() => close.focus());
    act(() => { close.click(); labTabletRooms.value = false; outside.focus(); });
    expect(root.querySelector(".tr-slide-tab")).toBeNull();
    expect(document.activeElement).toBe(outside);
    act(() => { labTabletRooms.value = true; });
    expect(q(".tr-slide-tab").getAttribute("aria-controls")).toBe("pane-t");
    expect(document.activeElement).toBe(outside);
  });

  it("keeps newer outside focus when the toolbar closes the slide-over", () => {
    sizeWindow(800);
    draw(h("div", null, h("button", { id: "outside" }, "Other controls"), h(Panes, {})));
    const outside = q<HTMLButtonElement>("#outside");
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    const close = q<HTMLButtonElement>('.tr-slide-bar [title="Close"]');
    act(() => close.focus());
    act(() => { close.click(); outside.focus(); });
    expect(pane("t").getAttribute("data-slide-over")).toBe("shut");
    expect(document.activeElement).toBe(outside);
  });

  it("after closing the slide-over, Swap with next pane acts on the visible pane, not the hidden one", () => {
    sizeWindow(800);
    draw(h(Panes, {}));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    act(() => q<HTMLButtonElement>('[aria-label="Close the slide-over (Terminal)"]').click());
    expect(pane("t").getAttribute("data-slide-over")).toBe("shut");
    const swap = paneRunners["pane.swapNext"];
    if (!swap) throw new Error("missing swap command");
    act(() => swap());
    expect(order()).toEqual(["n", "b", "t"]);
  });

  it("opening Rooms over the slide-over then dismissing restores the previous right pane", () => {
    sizeWindow(800);
    focusedId.value = "n";
    draw(h("div", null, h(Panes, {}), h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    expect(focusedId.value).toBe("t");
    act(() => q<HTMLButtonElement>(".tr-band-btn").click());
    act(() => q<HTMLButtonElement>(".tr-grab").click());
    expect(slideOpen.value).toBe(false);
    expect(focusedId.value).toBe("n");
  });

  it("the palette falls back to a visible pane if the previous pane was replaced, but respects a deliberate dock focus", () => {
    sizeWindow(800);
    focusedId.value = "n";
    act(() => cmd("tabletrooms.slide")());
    layout.value = { mode: 3, items: [v("b", "browser"), v("new", "notes"), v("t", "term"), { ...v("dock", "notes"), slot: "dock" }] };
    act(() => cmd("tabletrooms.slide")());
    expect(focusedId.value).toBe("b");
    act(() => cmd("tabletrooms.slide")());
    act(() => { focusedId.value = "dock"; });
    act(() => cmd("tabletrooms.slide")());
    expect(focusedId.value).toBe("dock");
  });

  it("does not carry the previous focus into a workspace that reuses the same pane ids", () => {
    sizeWindow(800);
    const workspace = (id: string) => ({ local: [{ id, name: id }], accounts: [], active: { workspace: id } });
    contexts.value = workspace("local:one");
    focusedId.value = "n";
    act(() => cmd("tabletrooms.slide")());
    act(() => { contexts.value = workspace("local:two"); });
    expect(focusedId.value).toBe("t");
    act(() => { openRoomsSheet(); });
    expect(focusedId.value).toBe("b");
  });

  it("focusing one of the side-by-side panes puts the slide-over back", () => {
    sizeWindow(800);
    draw(h(Panes, {}));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    act(() => { focusedId.value = "n"; });
    expect(slideOpen.value).toBe(false);
  });

  it("Pin in swaps the slide-over into the split in one undo step; the pane it replaces waits instead", () => {
    sizeWindow(800);
    draw(h(Panes, {}));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    const before = layoutHistory.value.past.length;
    act(() => q<HTMLButtonElement>('[aria-label="Pin Terminal in on the left"]').click());
    expect(order()).toEqual(["t", "n", "b"]);
    expect(layoutHistory.value.past.length).toBe(before + 1);
    expect(slideOpen.value).toBe(false);
    expect(focusedId.value).toBe("t");
    expect(pane("b").getAttribute("data-slide-over")).toBe("shut");
    expect(q(".tr-slide-tab").getAttribute("aria-label")).toBe("Slide over Browser");
    // From the palette, on the right this time.
    act(() => cmd("tabletrooms.slide")());
    act(() => cmd("tabletrooms.pinRight")());
    expect(order()).toEqual(["t", "b", "n"]);
  });

  it("every control the mode adds is at least 44 px, and the mode lifts the shared hit targets to 44 px", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tabletRooms.css"), "utf8");
    const root = /html:root\[data-tablet-rooms\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const t of ["--hit", "--hit-sm", "--icon-hit", "--row", "--menu-row", "--seg-h"]) expect(root, t).toMatch(new RegExp(`${t}:\\s*44px`));
    for (const sel of [".tr-slide-btn", ".tr-band-btn", ".tr-btn", ".tr-card", ".tr-grab"]) {
      const rule = new RegExp(`\\${sel} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
      expect(rule, sel).toMatch(/min-height:\s*44px/);
    }
    expect(/\.tr-slide-tab \{([^}]*)\}/.exec(css)?.[1]).toMatch(/min-width:\s*var\(--hit\)/);
  });

  it("reduced motion takes every slide and rise away", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tabletRooms.css"), "utf8");
    expect(css).toMatch(/:root\[data-motion="reduced"\][^{]*\.tr-sheet[^{]*\{\s*animation:\s*none/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*data-slide-over="open"[^{]*\{\s*animation:\s*none/);
  });
});

describe("the Rooms sheet", () => {
  beforeEach(() => {
    labTabletRooms.value = true;
    sizeWindow(800);
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    saveAsRoom({ name: "Weekly plan" });
    layout.value = THREE;
    saveAsRoom({ name: "Ferry research" });
  });

  it("opens from the band's Rooms button as a modal bottom sheet of room cards, the room you are in focused", () => {
    draw(h("div", null, h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    const btn = q<HTMLButtonElement>(".tr-band-btn");
    expect(btn.getAttribute("aria-haspopup")).toBe("dialog");
    act(() => btn.focus());
    act(() => btn.click());
    const sheet = q<HTMLElement>('[role="dialog"]');
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(q(`#${sheet.getAttribute("aria-labelledby")}`).textContent).toBe("Rooms");
    const cards = [...sheet.querySelectorAll<HTMLButtonElement>(".tr-card")];
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(rooms.value.map((r) =>
      r.name === "Ferry research" ? "Ferry research: Browser beside Notes, Terminal in the slide-over, you are here" : "Weekly plan: Browser beside Notes"));
    // Each card draws the screen it makes, hidden from assistive tech (the label says it).
    expect(cards.every((c) => c.querySelector('.rm-mini.small[aria-hidden="true"]'))).toBe(true);
    expect(document.activeElement).toBe(sheet.querySelector('.tr-card[aria-current="true"]'));
    expect(btn.getAttribute("aria-expanded")).toBe("true");
  });

  it("arrow keys move between cards, Tab goes round inside, Escape closes and gives the focus back", () => {
    draw(h("div", null, h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    const btn = q<HTMLButtonElement>(".tr-band-btn");
    act(() => btn.focus());
    act(() => btn.click());
    const sheet = q<HTMLElement>('[role="dialog"]');
    const cards = [...sheet.querySelectorAll<HTMLButtonElement>(".tr-card")];
    act(() => at(cards, 0).focus());
    act(() => { at(cards, 0).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(cards[1]);
    act(() => { at(cards, 1).dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(cards[0]);
    const buttons = [...sheet.querySelectorAll<HTMLButtonElement>("button")];
    act(() => at(buttons, buttons.length - 1).focus());
    act(() => { at(buttons, buttons.length - 1).dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(buttons[0]);
    act(() => { at(buttons, 0).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(roomsSheetOpen.value).toBe(false);
    expect(root.querySelector(".tr-sheet")).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it("keeps Escape available when the room card with focus is removed", () => {
    draw(h("div", null, h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    const opener = q<HTMLButtonElement>(".tr-band-btn");
    act(() => { opener.focus(); opener.click(); });
    const ferry = at(rooms.value.filter((r) => r.name === "Ferry research"), 0);
    const weekly = at(rooms.value.filter((r) => r.name === "Weekly plan"), 0);
    const card = q(`.tr-card[data-room="${ferry.id}"]`);
    expect(document.activeElement).toBe(card);

    act(() => { expect(deleteRoomWithUndo(ferry.id)).toBe(true); });
    expect(card.isConnected).toBe(false);
    const remaining = q(`.tr-card[data-room="${weekly.id}"]`);
    expect(document.activeElement).toBe(remaining);
    act(() => { expect(deleteRoomWithUndo(weekly.id)).toBe(true); });
    const close = q(".tr-grab");
    expect(document.activeElement).toBe(close);
    act(() => { close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(roomsSheetOpen.value).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("returns focus inside the sheet when the focused Save button disappears", () => {
    draw(h(RoomsSheetMount, {}));
    act(() => { openRoomsSheet(); });
    const save = at([...root.querySelectorAll<HTMLButtonElement>(".tr-btn")].filter((b) => b.textContent === "Save this screen"), 0);
    act(() => save.focus());
    expect(document.activeElement).toBe(save);
    act(() => { layout.value = { mode: 1, items: [] }; });
    expect(save.isConnected).toBe(false);
    expect(document.activeElement).toBe(q('.tr-card[aria-current="true"]'));
  });

  it("does not take deliberate newer outside focus when a card disappears", () => {
    draw(h("div", null, h("button", { id: "outside" }, "Other controls"), h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    const opener = q<HTMLButtonElement>(".tr-band-btn");
    const outside = q<HTMLButtonElement>("#outside");
    act(() => { opener.focus(); opener.click(); });
    const ferry = at(rooms.value.filter((r) => r.name === "Ferry research"), 0);
    expect(document.activeElement).toBe(q(`.tr-card[data-room="${ferry.id}"]`));
    act(() => { expect(deleteRoomWithUndo(ferry.id)).toBe(true); outside.focus(); });
    expect(document.activeElement).toBe(outside);
  });

  it("keeps newer Browser focus when a saved-room card closes the sheet over a folded Terminal", () => {
    const ownerParams = { browser: { fixtureOwner: "browser" }, term: { fixtureOwner: "terminal" } };
    layout.value = { ...THREE, items: THREE.items.map(item => ({ ...item, params: ownerParams[item.appId as keyof typeof ownerParams] })) };
    focusedId.value = "t";
    const target = saveAsRoom({ name: "Saved focus in Terminal" });
    if (!target) throw new Error("missing target room");
    focusedId.value = "b";
    saveAsRoom({ name: "Temporary Browser focus" });
    draw(h("div", null, h(Panes, {}), h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    const opener = q<HTMLButtonElement>(".tr-band-btn");
    const browser = q<HTMLButtonElement>('[aria-label="View options"]', pane("b"));
    act(() => { opener.focus(); opener.click(); });
    const card = q<HTMLButtonElement>(`.tr-card[data-room="${target.id}"]`);
    act(() => {
      card.click();
      focusView("b");
      browser.focus();
    });
    expect(currentRoomId.value).toBe(target.id);
    expect(root.querySelector(".tr-sheet")).toBeNull();
    expect(document.activeElement).toBe(browser);
    expect(focusedId.value).toBe("b");
    expect(pane("t").dataset.slideOver).toBe("shut");
    expect(layout.value.items.find(item => item.id === "b")?.params).toEqual(ownerParams.browser);
    expect(layout.value.items.find(item => item.id === "t")?.params).toEqual(ownerParams.term);
  });

  it("does not restore keyboard focus to the Terminal opener after Rooms folded its slide-over", () => {
    draw(h("div", null, h(Panes, {}), h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));
    act(() => q<HTMLButtonElement>(".tr-slide-tab").click());
    const terminal = q<HTMLButtonElement>('[aria-label="View options"]', pane("t"));
    act(() => terminal.focus());
    expect(document.activeElement).toBe(terminal);
    const refocus = vi.spyOn(terminal, "focus");
    try {
      act(() => { openRoomsSheet(); });
      expect(pane("t").dataset.slideOver).toBe("shut");
      const close = q<HTMLButtonElement>(".tr-grab");
      act(() => { close.focus(); close.click(); });
      expect(root.querySelector(".tr-sheet")).toBeNull();
      expect(terminal.isConnected).toBe(true);
      expect(refocus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(q(".tr-band-btn"));
      expect(focusedId.value).toBe("b");
    } finally { refocus.mockRestore(); }
  });

  it.each(["sheet", "direct", "wide"] as const)("entering a three-pane room keeps saved focus visible (%s)", (via) => {
    focusedId.value = "t";
    const saved = saveAsRoom({ name: "Folded editor" });
    if (!saved) throw new Error("room not saved");
    expect(saved.focus).toBe("c2");
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    focusedId.value = "n";
    if (via === "wide") sizeWindow(1440);
    draw(h("div", null, h(Panes, {}), h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));

    if (via === "sheet") {
      act(() => q<HTMLButtonElement>(".tr-band-btn").click());
      act(() => q<HTMLButtonElement>(`.tr-card[data-room="${saved.id}"]`).click());
    } else act(() => { expect(enterRoom(saved.id)).toBe(true); });
    expect(currentRoomId.value).toBe(saved.id);
    expect(roomsSheetOpen.value).toBe(false);
    const focusedPane = q<HTMLElement>('.pane[data-focus="1"]');
    expect(focusedId.value).toBe(focusedPane.dataset.pane);
    expect(at(order(), 2)).toBe(focusedId.value);

    if (via === "wide") {
      expect(slideOpen.value).toBe(false);
      expect(root.querySelector("[data-slide-over], .tr-slide-tab")).toBeNull();
    } else {
      expect(focusedPane.dataset.slideOver).toBe("open");
      const close = q<HTMLButtonElement>('.tr-slide-bar [title="Close"]');
      act(() => { close.focus(); close.click(); });
      expect(focusedId.value).toBe(at(order(), 0));
      expect(focusedPane.dataset.slideOver).toBe("shut");
      expect(document.activeElement).toBe(q(".tr-slide-tab"));
    }
  });

  it("a card enters its room and the sheet goes away", () => {
    draw(h(RoomsSheetMount, {}));
    act(() => { openRoomsSheet(); });
    const weekly = at(rooms.value.filter((r) => r.name === "Weekly plan"), 0);
    act(() => q<HTMLButtonElement>(`.tr-card[data-room="${weekly.id}"]`).click());
    expect(currentRoomId.value).toBe(weekly.id);
    expect(roomsSheetOpen.value).toBe(false);
    expect(layout.value.mode).toBe(2);
  });

  it("Save this screen adds a card; an empty workspace says how rooms start", () => {
    layout.value = { mode: 1, items: [v("t", "term")] };
    draw(h(RoomsSheetMount, {}));
    act(() => { openRoomsSheet(); });
    const save = at([...root.querySelectorAll<HTMLButtonElement>(".tr-btn")].filter((b) => b.textContent === "Save this screen"), 0);
    act(() => save.click());
    expect(rooms.value).toHaveLength(3);
    expect(root.querySelectorAll(".tr-card")).toHaveLength(3);
    act(() => { closeRoomsSheet(); });
    __resetRoomsForTests("");
    layout.value = { mode: 1, items: [] };
    act(() => { openRoomsSheet(); });
    expect(q(".tr-sub").textContent).toContain("No rooms yet.");
    expect(root.querySelector(".tr-card")).toBeNull();
    expect([...root.querySelectorAll(".tr-btn")].map((b) => b.textContent)).toEqual(["Done"]);
  });

  it("closes by itself when the window grows past the tablet width", () => {
    draw(h(RoomsSheetMount, {}));
    act(() => { openRoomsSheet(); });
    expect(root.querySelector(".tr-sheet")).not.toBeNull();
    act(() => sizeWindow(1440));
    expect(roomsSheetOpen.value).toBe(false);
    expect(root.querySelector(".tr-sheet")).toBeNull();
  });
});

describe("room swipes", () => {
  const touch = (type: string, id: number, x: number, y: number, target: EventTarget = document.body) =>
    target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));

  it("two fingers left go to the next room, along the bottom edge right to the previous one", () => {
    const seen: string[] = [];
    const stop = installSwipes(window, (d) => seen.push(d));
    sizeWindow(800, 820);
    touch("pointerdown", 1, 500, 300); touch("pointerdown", 2, 540, 360);
    touch("pointermove", 1, 420, 302); touch("pointermove", 2, 450, 362);
    touch("pointerup", 1, 360, 305); touch("pointerup", 2, 400, 365);
    touch("pointerdown", 3, 200, 812);
    touch("pointerup", 3, 420, 808);
    // A finger in the middle of the window, a mouse, and a touch on a field are not room swipes.
    touch("pointerdown", 4, 600, 400); touch("pointerup", 4, 300, 400);
    window.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 5, pointerType: "mouse", clientX: 600, clientY: 815, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 5, pointerType: "mouse", clientX: 300, clientY: 815, bubbles: true }));
    const field = document.createElement("input");
    document.body.appendChild(field);
    touch("pointerdown", 6, 500, 300, field); touch("pointerdown", 7, 540, 360, field);
    touch("pointerup", 6, 360, 305, field); touch("pointerup", 7, 400, 365, field);
    field.remove();
    stop();
    expect(seen).toEqual(["next", "prev"]);
  });

  it("move between rooms only in the tablet mode", () => {
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    const a = saveAsRoom({ name: "A" });
    layout.value = THREE;
    const b = saveAsRoom({ name: "B" });
    if (!a || !b) throw new Error("rooms not saved");
    expect(currentRoomId.value).toBe(b.id);
    sizeWindow(800, 820);
    const swipe = () => { touch("pointerdown", 1, 500, 300); touch("pointerdown", 2, 540, 360); touch("pointerup", 1, 360, 305); touch("pointerup", 2, 400, 365); };
    // Lab off: nothing.
    act(swipe);
    expect(currentRoomId.value).toBe(b.id);
    act(() => { labTabletRooms.value = true; });
    act(swipe);
    expect(currentRoomId.value).toBe(a.id);
  });
});

describe("what a verification round found", () => {
  const touch = (type: string, id: number, x: number, y: number, target: EventTarget = document.body) =>
    target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));
  const swipeLeft = (target?: EventTarget) => { touch("pointerdown", 1, 500, 300, target); touch("pointerdown", 2, 540, 360, target); touch("pointerup", 1, 360, 305, target); touch("pointerup", 2, 400, 365, target); };
  const swipeRight = () => { touch("pointerdown", 1, 360, 300); touch("pointerdown", 2, 400, 360); touch("pointerup", 1, 500, 305); touch("pointerup", 2, 540, 365); };

  it("with the lab off nothing listens for the pointer changing; on, one listener; off again, none", () => {
    expect(media.listeners()).toBe(0);
    act(() => { labTabletRooms.value = true; });
    expect(media.listeners()).toBe(1);
    sizeWindow(1400);
    act(() => media.set(true));
    expect(tabletMode.value).toBe(true);
    act(() => { labTabletRooms.value = false; });
    expect(media.listeners()).toBe(0);
    expect(document.documentElement.hasAttribute("data-tablet-rooms")).toBe(false);
  });

  it.each([false, true])("opening Rooms cancels a swipe already in progress (closed before release: %s)", (closeBeforeRelease) => {
    act(() => { labTabletRooms.value = true; });
    sizeWindow(800, 820);
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    const a = saveAsRoom({ name: "A" });
    layout.value = THREE;
    const b = saveAsRoom({ name: "B" });
    if (!a || !b) throw new Error("rooms not saved");
    draw(h("div", null, h(TabletRoomsButton, {}), h(RoomsSheetMount, {})));

    act(() => { touch("pointerdown", 1, 500, 300); touch("pointerdown", 2, 540, 360); });
    act(() => q<HTMLButtonElement>(".tr-band-btn").click());
    expect(roomsSheetOpen.value).toBe(true);
    if (closeBeforeRelease) act(() => q<HTMLButtonElement>(".tr-grab").click());
    act(() => { touch("pointerup", 1, 360, 305); touch("pointerup", 2, 400, 365); });
    expect(currentRoomId.value).toBe(b.id);
    expect(roomsSheetOpen.value).toBe(!closeBeforeRelease);

    if (!closeBeforeRelease) act(() => q<HTMLButtonElement>(".tr-grab").click());
    act(() => swipeLeft());
    expect(currentRoomId.value).toBe(a.id);
  });

  it("a swipe on the dimmed screen behind the open Rooms sheet does not change the room underneath", () => {
    act(() => { labTabletRooms.value = true; });
    sizeWindow(800, 820);
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    const a = saveAsRoom({ name: "A" });
    layout.value = THREE;
    const b = saveAsRoom({ name: "B" });
    if (!a || !b) throw new Error("rooms not saved");
    draw(h(RoomsSheetMount, {}));
    act(() => { openRoomsSheet(); });
    act(() => swipeLeft(q(".tr-scrim", document.body)));
    expect(currentRoomId.value).toBe(b.id);
    expect(roomsSheetOpen.value).toBe(true);
    act(() => closeRoomsSheet());
    act(() => swipeLeft());
    expect(currentRoomId.value).toBe(a.id);
  });

  it("in no room yet, a swipe back goes to the last room and a swipe forward to the first", () => {
    act(() => { labTabletRooms.value = true; });
    sizeWindow(800, 820);
    for (const name of ["A", "B", "C"]) saveAsRoom({ name });
    if (rooms.value.length !== 3) throw new Error("rooms not saved");
    // The list is most recently visited first, so it is read again at each step.
    const last = () => rooms.value[rooms.value.length - 1]?.id;
    const first = () => rooms.value[0]?.id;
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(5000);
      act(() => { currentRoomId.value = null; });
      const back = last();
      act(swipeRight);
      expect(currentRoomId.value).toBe(back);
      // One switch at a time: let the first settle.
      vi.advanceTimersByTime(5000);
      act(() => { currentRoomId.value = null; });
      const forward = first();
      act(() => swipeLeft());
      expect(currentRoomId.value).toBe(forward);
      vi.advanceTimersByTime(5000);
    } finally {
      vi.useRealTimers();
    }
  });
});
