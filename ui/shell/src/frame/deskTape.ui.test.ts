// @vitest-environment happy-dom
// Desk Tape on screen (frame/DeskTape.tsx, frame/sidebar/Tape.tsx): the film with its legend, a frame turning the panes
// into a diagram, Enter twice to put the desk back, Escape to come back, the time ribbon unfolding Tape, Rewind the desk's
// scrubber putting a moment back, and the Tape layout listed only while the lab is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TAPE_DWELL_MS, TAPE_KEY } from "../state/deskTape";
import { __resetTapeForTests, rewindOpen, tapePreview, wireDeskTape } from "../state/deskTapeStore";
import { labTape } from "../state/labs";
import { columns, columnSlots, type ViewItem } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { sidebarEntries, sidebarLayout } from "../state/sidebar";
import { apps, focusedId, layout, layoutHistory, toasts, undoLayout, winW } from "../state/store";
import { RewindDeskMount, TapePreviewMount } from "./DeskTape";
import { TapeList, TimeRibbon } from "./sidebar/Tape";
import { Sidebar } from "./Sidebar";
import { must } from "../testSupport";

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const pane = (col: number, appId: string, app: string, address?: string) => ({ col, appId, viewId: "main", app, ...(address ? { address } : {}) });
const MOMENTS = [
  { id: "a", at: at(10), until: at(11), mode: 2, weights: [1, 1], workspace: "", panes: [pane(0, "browser", "Browser", "https://github.com/mini/pull/12"), pane(1, "notes", "Notes")] },
  { id: "b", at: at(13), until: at(14), mode: 2, weights: [1.2, 0.8], workspace: "", room: "Write", panes: [{ col: 0, blank: true }, pane(1, "notes", "Notes")] },
  { id: "c", at: at(14, 30), until: at(14, 50), mode: 1, weights: [1], workspace: "", panes: [pane(0, "term", "Terminal")] },
];

let root: HTMLElement;
let over: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  root = document.createElement("div"); document.body.appendChild(root);
  over = document.createElement("div"); document.body.appendChild(over);
  localStorage.clear();
  localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: MOMENTS }));
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  sidebarEntries.value = [];
  layout.value = { mode: 1, items: [v("t", "term")] };
  focusedId.value = "t";
  layoutHistory.value = emptyHistory;
  __resetTapeForTests();
  labTape.value = true;
});
afterEach(() => {
  act(() => { render(null, root); render(null, over); });
  root.remove(); over.remove();
  labTape.value = false; __resetTapeForTests(); apps.value = []; sidebarLayout.value = "browser";
  vi.useRealTimers(); vi.unstubAllGlobals();
});
const frames = () => [...root.querySelectorAll<HTMLButtonElement>(".tp-frame")];
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
const drawOver = () => act(() => render(h("div", {}, h(TapePreviewMount, {}), h(RewindDeskMount, {})), over));

describe("Tape in the sidebar", () => {
  it("shows the legend and the film, newest first, each frame said in words", () => {
    act(() => render(h(TapeList, {}), root));
    expect(root.querySelector(".tp-legend")?.textContent).toContain("What is kept: which panes stood where, how they were split, and each page's address.");
    expect(root.querySelector(".tp-legend")?.textContent).toContain("What is not kept: what you read or typed, page text, or pictures of the screen.");
    expect(root.querySelector(".tp-legend")?.textContent).toContain("30 days");
    expect(frames().map((f) => f.dataset.frame)).toEqual(["c", "b", "a"]);
    expect(frames()[2]!.getAttribute("aria-label")).toBe("Today, 10:00 AM: Browser at github.com/mini/pull/12, Notes");
    expect(frames()[1]!.getAttribute("aria-label")).toContain("A private pane, Notes");
    expect(frames().filter((f) => f.tabIndex === 0)).toHaveLength(1);
    expect(root.textContent).not.toMatch(/—|–/);
  });

  it("turns the panes into a diagram on hover, puts the desk back on Enter twice, and comes back on Escape", () => {
    act(() => render(h(TapeList, {}), root));
    drawOver();
    act(() => { frames()[2]!.dispatchEvent(new PointerEvent("pointerenter")); });
    expect(tapePreview.value).toBe("a");
    drawOver();
    const pre = over.querySelector('[data-testid="tape-preview"]')!;
    expect(pre).not.toBeNull();
    expect(pre.textContent).toContain("Browser");
    expect(pre.textContent).toContain("github.com/mini/pull/12");
    act(() => { root.querySelector(".tp-film")!.dispatchEvent(new PointerEvent("pointerleave")); });
    expect(tapePreview.value).toBeNull();

    const f = frames()[2]!;
    f.focus();
    key(f, "Escape");
    key(f, "Enter");
    expect(tapePreview.value).toBe("a");
    expect(frames()[2]!.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".tp-step")?.textContent).toBe("Put the desk back like this");
    key(frames()[2]!, "Escape");
    expect(tapePreview.value).toBeNull();
    key(frames()[2]!, "Enter");
    key(frames()[2]!, "Enter");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
    expect(tapePreview.value).toBeNull();
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
  });

  it("moves between frames with the arrow keys", () => {
    act(() => render(h(TapeList, {}), root));
    frames()[0]!.focus();
    key(frames()[0]!, "ArrowDown");
    expect(document.activeElement).toBe(frames()[1]);
    key(frames()[1]!, "End");
    expect(document.activeElement).toBe(frames()[2]);
    key(frames()[2]!, "Home");
    expect(document.activeElement).toBe(frames()[0]);
  });

  it("says there is nothing to put back for a moment whose panes were all private", () => {
    localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [{ id: "x", at: at(12), until: at(12, 5), mode: 1, weights: [1], workspace: "", panes: [{ col: 0, blank: true }] }] }));
    __resetTapeForTests(); labTape.value = true;
    act(() => render(h(TapeList, {}), root));
    act(() => frames()[0]!.click());
    expect(root.querySelector(".tp-step")).toBeNull();
    expect(root.querySelector(".tp-note")?.textContent).toContain("nothing to put back");
  });

  it("folds into the time ribbon, which marks today's moments and unfolds Tape", () => {
    sidebarLayout.value = "rooms";
    act(() => render(h(TimeRibbon, {}), root));
    const r = root.querySelector<HTMLButtonElement>('[data-testid="time-ribbon"]')!;
    expect(r.getAttribute("aria-label")).toBe("Desk history: 3 moments today. Open it");
    expect(root.querySelectorAll(".tp-mark")).toHaveLength(3);
    act(() => r.click());
    expect(sidebarLayout.value).toBe("tape");
    labTape.value = false;
    act(() => render(h(TimeRibbon, {}), root));
    expect(root.querySelector('[data-testid="time-ribbon"]')).toBeNull();
  });
});

describe("Rewind the desk", () => {
  it("opens one step back, previews the moment as a diagram and puts it back with one undo step", () => {
    act(() => { rewindOpen.value = true; });
    drawOver();
    const dlg = over.querySelector('[role="dialog"]')!;
    expect(dlg.textContent).toContain("Rewind the desk");
    expect(dlg.textContent).toContain("not a time machine for documents");
    const slider = dlg.querySelector<HTMLElement>('[role="slider"]')!;
    // The desk now is the Terminal alone, which is moment c: listed once, as the desk now.
    expect(slider.getAttribute("aria-valuemax")).toBe("2");
    expect(slider.getAttribute("aria-valuenow")).toBe("1");
    expect(dlg.querySelector(".dt-desk.big")?.getAttribute("aria-label")).toBe("A private pane, Notes");
    key(slider, "ArrowLeft");
    expect(dlg.querySelector(".dt-desk.big")?.getAttribute("aria-label")).toBe("Browser at github.com/mini/pull/12, Notes");
    const put = [...dlg.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Put the desk back like this"))!;
    act(() => put.click());
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
    expect(rewindOpen.value).toBe(false);
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
  });

  it("is modal: focus comes in on the scrubber, Tab stays inside, Escape closes it alone and focus goes back", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    act(() => { rewindOpen.value = true; });
    drawOver();
    const dlg = must(over.querySelector<HTMLElement>('[role="dialog"]'), "dialog");
    expect(document.activeElement).toBe(dlg.querySelector('[role="slider"]'));
    const done = must([...dlg.querySelectorAll<HTMLButtonElement>(".sl-ft button")].find((b) => b.textContent === "Done"), "Done button");
    done.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => { done.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(done);
    expect(dlg.contains(document.activeElement)).toBe(true);
    const under = vi.fn();
    document.addEventListener("keydown", under);
    key(must(document.activeElement, "focused element"), "Escape");
    document.removeEventListener("keydown", under);
    expect(rewindOpen.value).toBe(false);
    expect(under).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("closes on Escape, and draws nothing with the lab off", () => {
    act(() => { rewindOpen.value = true; });
    drawOver();
    key(over.querySelector('[role="dialog"]')!, "Escape");
    expect(rewindOpen.value).toBe(false);
    labTape.value = false;
    act(() => { rewindOpen.value = true; });
    drawOver();
    expect(over.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("the sidebar", () => {
  it("lists the Tape layout only while the lab is on, and shows the ribbon while Tape is folded", () => {
    labTape.value = false;
    act(() => { sidebarLayout.value = "tape"; });
    act(() => render(h(Sidebar, { sheet: true }), root));
    expect(root.querySelector(".tp-body")).toBeNull();
    expect(root.querySelector(".sb-scroll")?.getAttribute("aria-label")).toBe("Tabs and items");
    expect(root.querySelector('[data-testid="time-ribbon"]')).toBeNull();
    // The layouts wait behind the menu's "Layout: …" row, which shows them in place.
    // In a browser the menu's backdrop takes the click that closes it; here the click reaches the button and keeps the same
    // menu open, so the row is only there the first time.
    const menu = () => {
      act(() => root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!.click());
      act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Layout: "))?.click());
      return [...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')].map((m) => m.textContent ?? ""); };
    expect(menu().some((t) => t.startsWith("Desk history"))).toBe(false);
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!.click());
    act(() => { labTape.value = true; });
    expect(menu().some((t) => t.startsWith("Desk history"))).toBe(true);
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!.click());
    expect(root.querySelector(".tp-body")).not.toBeNull();
    expect(root.querySelector(".sb-scroll")?.getAttribute("aria-label")).toBe("Desk history");
    expect(root.querySelector('[data-testid="time-ribbon"]')).toBeNull();
    act(() => { sidebarLayout.value = "rooms"; });
    expect(root.querySelector('[data-testid="time-ribbon"]')).not.toBeNull();
  });
});

it("captures and restores a synthetic Canvas pane beside a private Notes blank", () => {
  function must<T>(value: T | null | undefined, name: string): T {
    if (value == null) throw new Error(`Missing ${name} in the Tape fixture`);
    return value;
  }
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  localStorage.removeItem(TAPE_KEY);
  __resetTapeForTests();
  const marker = "private-synthetic-tape-note";
  act(() => {
    apps.value = [...apps.value, app("canvas", "Canvas")];
    sidebarEntries.value = [{
      appId: "notes", id: marker, kind: "tab", title: marker,
      ownerInstance: "notes-on-tape", private: true, state: { active: true },
    }];
    layout.value = { mode: 2, items: [v("canvas-on-tape", "canvas"), v("notes-on-tape", "notes")] };
    focusedId.value = "canvas-on-tape";
  });
  const stop = wireDeskTape();
  try {
    act(() => { vi.advanceTimersByTime(TAPE_DWELL_MS + 1); });
  } finally {
    stop();
  }
  const saved = JSON.parse(must(localStorage.getItem(TAPE_KEY), "synthetic localStorage tape"));
  expect(saved.moments).toHaveLength(1);
  expect(saved.moments[0].panes[0]).toMatchObject({ col: 0, appId: "canvas", app: "Canvas", viewId: "main" });
  expect(saved.moments[0].panes[1]).toEqual({ col: 1, appId: "", viewId: "", app: "", blank: true });
  expect(JSON.stringify(saved)).not.toContain(marker);
  expect(JSON.stringify(saved)).not.toContain('"notes"');

  const before = {
    mode: 2 as const,
    items: [v("terminal-now", "term"), { ...v("notes-now", "notes"), params: { documentId: "other-synthetic-note" } }],
  };
  act(() => {
    sidebarEntries.value = [];
    layout.value = before;
    focusedId.value = "terminal-now";
    layoutHistory.value = emptyHistory;
    rewindOpen.value = true;
  });
  drawOver();
  const dlg = must(over.querySelector('[role="dialog"]'), "Rewind dialog");
  const diagram = must(dlg.querySelector(".dt-desk.big"), "synthetic mixed diagram");
  expect(diagram.getAttribute("aria-label")).toBe("Canvas, a private pane");
  expect(diagram.querySelectorAll(".dt-cell.blank")).toHaveLength(1);
  expect(diagram.textContent).not.toContain(marker);
  expect(layout.value).toEqual(before);
  expect(layoutHistory.value.past).toHaveLength(0);

  const restore = must([...dlg.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.textContent?.includes("Put the desk back like this")), "Restore button");
  act(() => { restore.click(); });
  expect(rewindOpen.value).toBe(false);
  expect(layout.value.mode).toBe(2);
  expect(columnSlots(layout.value).map(c => c?.appId ?? null)).toEqual(["canvas", null]);
  expect(layout.value.items.some(i => i.appId === "notes")).toBe(false);
  expect(layoutHistory.value.past).toHaveLength(1);
  const toast = must(toasts.value.at(-1), "Restore toast");
  expect(toast.action).toBe("Undo last layout change");
  const undo = must(toast.onAction, "Undo callback");
  act(() => { undo(); });
  expect(layout.value).toEqual(before);
  expect(layoutHistory.value.past).toHaveLength(0);
});
