// @vitest-environment happy-dom
// The tide line (Tide lab, start-command.md §7 item 10): a toast whose timer runs out while the person is elsewhere
// collects at the window's bottom edge; a toast that was seen, one that is also on a page, and approval requests never
// do. The count is a button; the tray lists them newest first, with each action only while it is still good.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { labTide, labTideLine } from "../state/labSignals";
import { TIDE_MAX, TIDE_SEEN_MS, clearTide, dismissedRequests, endTideActions, keepTideItems, pendingRequests, runTideAction, tide, tideActionLeft, toast, toastTimedOut, toasts } from "../state/store";
import { occlusionReasons } from "../state/occlusion";
import { Toasts } from "./Overlays";
import { must } from "../testSupport";
import { tideRoom } from "../state/tideRoom";
import { TideLine, agoText, clearSpot, leftText, tideAction, tideGroups, tideLevel, tidePane, tideTone, tideUrgency } from "./TideLine";
import { focusedId, layout } from "../state/store";
import { registerFrame } from "./bridge";
import { emptyLayout } from "../state/layout";

let root: HTMLElement;
let focused = true;
let visibility: DocumentVisibilityState = "visible";
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const away = () => act(() => { focused = false; window.dispatchEvent(new Event("blur")); });
const back = () => act(() => { focused = true; window.dispatchEvent(new Event("focus")); });
const drawLine = () => act(() => { render(h(TideLine, {}), root); });
const count = () => root.querySelector<HTMLButtonElement>("button.tide-count");
const rows = () => [...root.querySelectorAll<HTMLElement>(".tide-item")];
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
/** Raise a toast and let the stack's timer run out on it (what the kit's onDismiss(id, "timeout") does). */
const timeOut = (text: string, o: Parameters<typeof toast>[1] = {}, upFor = 4500) => {
  const id = toast(text, o);
  wait(upFor);
  act(() => { toastTimedOut(id); });
  return id;
};

beforeEach(() => {
  vi.useFakeTimers();
  focused = true;
  visibility = "visible";
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  labTide.value = true;
  labTideLine.value = true;
  clearTide();
  window.dispatchEvent(new Event("focus"));
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  clearTide();
  vi.restoreAllMocks();
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.useRealTimers();
});

describe("what collects in the tide line", () => {
  it("a toast that times out while the window is unfocused collects; one the person saw does not", () => {
    timeOut("Seen");
    expect(tide.value).toEqual([]);
    away();
    timeOut("Missed while elsewhere");
    expect(tide.value.map((t) => t.text)).toEqual(["Missed while elsewhere"]);
    expect(toasts.value).toEqual([]);
  });

  it("a toast up while the window was hidden collects, even when the window is back for a moment at its timeout", () => {
    act(() => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); });
    const id = toast("Build passed");
    wait(60_000);
    act(() => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
    wait(TIDE_SEEN_MS - 100);
    act(() => { toastTimedOut(id); });
    expect(tide.value.map((t) => t.text)).toEqual(["Build passed"]);
  });

  it("never collects a toast that is also on a page, or anything with the lab off", () => {
    away();
    timeOut("Could not save: shown on the page", { icon: "warn", alsoOnPage: true });
    labTide.value = false;
    timeOut("Lab off");
    expect(tide.value).toEqual([]);
  });

  it("never collects approval requests, and a close (not a timeout) only dismisses", () => {
    const request: ApprovalRequest = {
      id: "req_1", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day works?", risk: "low", status: "pending",
      limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
      detail: { prompt: "Which day works?", choices: [{ id: "tue", label: "Tuesday" }], allowText: true },
    };
    away();
    const id = toast("Copied");
    pendingRequests.value = [request];
    act(() => { render(h(Toasts, {}), root); });
    const onDismiss = stack.props.at(-1)!.onDismiss as (id: string | number, reason: string) => void;
    act(() => { onDismiss("req:req_1", "timeout"); });
    act(() => { onDismiss(id, "closed"); });
    expect([...dismissedRequests.value]).toEqual(["req_1"]);
    expect(toasts.value).toEqual([]);
    expect(tide.value).toEqual([]);
    const id2 = toast("Moved to Work.");
    act(() => { onDismiss(id2, "timeout"); });
    expect(tide.value.map((t) => t.text)).toEqual(["Moved to Work."]);
  });

  it("keeps at most TIDE_MAX, oldest out first, and clears when the lab is turned off", () => {
    away();
    for (let i = 0; i < TIDE_MAX + 3; i++) timeOut(`n${i}`, {}, 0);
    expect(tide.value).toHaveLength(TIDE_MAX);
    expect(tide.value[0].text).toBe("n3");
    act(() => { labTide.value = false; });
    expect(tide.value).toEqual([]);
  });

  it("an action keeps the rest of its own window: the toast's time, counted only while the window is looked at", () => {
    away();
    timeOut("Deleted the note", { action: "Undo", onAction: () => {} }, 30_000);
    const [t] = tide.value;
    // Raised and timed out while elsewhere: none of its 8 s (the undo window) was seen, so all of it is left.
    expect(tideAction(t, Date.now())).toEqual({ live: true, left: 8000 });
    wait(60_000);
    expect(tideActionLeft(t)).toBe(8000);
    back();
    wait(5000);
    expect(tideActionLeft(t)).toBe(3000);
    wait(3000);
    expect(tideActionLeft(t)).toBe(0);
    expect(tideAction(t, Date.now())).toMatchObject({ live: false, why: expect.stringMatching(/^Undo is no longer possible: its time ran out/) });
    expect(tideAction({ text: "x" } as never, 0)).toBeNull();
  });

  it("a caller's actionFor is plain time from when the toast was raised, whether or not anyone looked", () => {
    away();
    timeOut("Moved 3 files", { action: "Undo", onAction: () => {}, actionFor: 10 * 60_000 }, 8000);
    const [t] = tide.value;
    expect(tideActionLeft(t)).toBe(10 * 60_000 - 8000);
    expect(tideAction(t, t.at + 13 * 60_000)).toMatchObject({ live: false, why: expect.stringContaining("3 min ago") });
  });

  it("a toast whose action had ended before it timed out collects without it; one without onAction has none", () => {
    timeOut("Layout changed", { action: "Undo", onAction: () => {} }, 8000); // seen for 8 s: its window is spent...
    expect(tide.value).toEqual([]); // ...and a seen toast never collects anyway
    away();
    timeOut("Old news", { action: "Undo", onAction: () => {}, actionFor: 1000 }, 8000);
    timeOut("Nothing to run", { action: "Show" }, 8000);
    const [old, none] = tide.value;
    expect(old.onAction).toBeUndefined();
    expect(old.actionEndedAt).toBe(old.missedAt);
    expect(none.onAction).toBeUndefined();
    expect(tideAction(none, Date.now())).toMatchObject({ live: false });
  });

  it("runs an action once, only inside its window, and drops actions whose window passed", () => {
    away();
    const undo = vi.fn();
    timeOut("Deleted the note", { action: "Undo", onAction: undo }, 8000);
    timeOut("Forgot the journal", { action: "Undo", onAction: undo }, 8000);
    const [a, b] = tide.value;
    expect(runTideAction(a.id)).toBe(true);
    expect(runTideAction(a.id)).toBe(false);
    expect(undo).toHaveBeenCalledTimes(1);
    back();
    wait(9000);
    expect(runTideAction(b.id)).toBe(false);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(tide.value).toHaveLength(1);
    expect(tide.value[0].onAction).toBeUndefined();
    expect(endTideActions()).toBe(false);
  });

  it("kept notices are never pushed out by newer ones", () => {
    away();
    timeOut("Keep me", {}, 0);
    keepTideItems([tide.value[0].id], true);
    for (let i = 0; i < TIDE_MAX + 2; i++) timeOut(`n${i}`, {}, 0);
    expect(tide.value).toHaveLength(TIDE_MAX);
    expect(tide.value[0].text).toBe("Keep me");
    expect(tide.value[1].text).toBe("n3");
  });
});

describe("triage and placement, the pure parts", () => {
  const item = (id: number, text: string, o: Partial<import("../state/store").TideItem> = {}) => ({ id, text, at: id, missedAt: id, ...o });
  it("groups the same notice said again, keeps live actions apart, and puts kept ones first", () => {
    const live = { action: "Undo", onAction: () => {}, window: { until: Number.MAX_SAFE_INTEGER } };
    const groups = tideGroups([item(1, "Copied"), item(2, "Saved", { kept: true }), item(3, "Copied"), item(4, "Deleted", live), item(5, "Deleted", live), item(6, "Copied", { icon: "warn" })], 10);
    expect(groups.map((g) => [g.item.text, g.ids, g.times, g.kept])).toEqual([
      ["Saved", [2], 1, true],
      ["Copied", [6], 1, false],
      ["Deleted", [5], 1, false],
      ["Deleted", [4], 1, false],
      ["Copied", [3, 1], 2, false],
    ]);
  });

  it("finds the spot along the bottom edge nearest the centre that no native page covers", () => {
    // 1000 px wide, the count is 80 px; a page covers 300..1000 at the bottom: the count goes left of it.
    expect(clearSpot(1000, 80, 960, 990, [])).toBe(500);
    expect(clearSpot(1000, 80, 960, 990, [{ x: 300, y: 40, w: 700, h: 960 }])).toBe(252);
    // Pages that end above the band do not count; a band covered end to end has no spot.
    expect(clearSpot(1000, 80, 960, 990, [{ x: 0, y: 0, w: 1000, h: 900 }])).toBe(500);
    expect(clearSpot(1000, 80, 960, 990, [{ x: 0, y: 40, w: 520, h: 960 }, { x: 520, y: 40, w: 480, h: 960 }])).toBeNull();
    expect(clearSpot(1000, 80, 960, 990, [{ x: 0, y: 40, w: 450, h: 960 }])).toBe(500);
    expect([0, 999, 8000, 59_000, 61_000, 3_600_001].map(leftText)).toEqual(["0 s", "1 s", "8 s", "59 s", "2 min", "2 h"]);
  });
});

describe("the line and its tray", () => {
  it("draws nothing while empty, then a count button that rises a level per notice up to five", () => {
    drawLine();
    expect(root.innerHTML).toBe("");
    away();
    timeOut("One");
    drawLine();
    expect(count()!.textContent).toBe("1 missed");
    expect(count()!.getAttribute("aria-label")).toBe("1 missed notice");
    expect(count()!.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector<HTMLElement>(".tide")!.style.getPropertyValue("--tide-lv")).toBe("1");
    for (const t of ["Two", "Three", "Four", "Five", "Six"]) timeOut(t, {}, 0);
    drawLine();
    expect(count()!.getAttribute("aria-label")).toBe("6 missed notices");
    expect(root.querySelector<HTMLElement>(".tide")!.style.getPropertyValue("--tide-lv")).toBe("5");
    expect([0, 1, 3, 9].map(tideLevel)).toEqual([0, 1, 3, 5]);
  });

  it("opens a tray, newest first, runs a live action once and removes it, and says when one has run out", () => {
    away();
    const undone = vi.fn();
    timeOut("Deleted the note", { action: "Undo", onAction: vi.fn() }, 8000);
    timeOut("Copied");
    timeOut("Moved 3 files", { action: "Undo", onAction: undone, actionFor: 60_000 }, 8000);
    back();
    wait(9000); // the plain Undo's 8 s pass while the window is looked at
    drawLine();
    press(count());
    expect(count()!.getAttribute("aria-expanded")).toBe("true");
    const tray = root.querySelector<HTMLElement>("section.tide-tray")!;
    expect(count()!.getAttribute("aria-controls")).toBe(tray.id);
    expect(rows().map((r) => r.querySelector(".tide-text")!.textContent)).toEqual(["Moved 3 files", "Copied", "Deleted the note"]);
    // Copied has no action; the plain Undo's window passed, so it has no button and says so.
    expect(rows()[1].querySelector(".btn")).toBeNull();
    expect(rows()[2].querySelector(".btn")).toBeNull();
    expect(rows()[2].querySelector(".tide-why")!.textContent).toMatch(/^Undo is no longer possible/);
    expect(tide.value[0].onAction).toBeUndefined();
    expect(rows()[0].querySelector(".tide-when")!.textContent).toBe("just now · Undo for 43 s more");
    const live = rows()[0].querySelector<HTMLButtonElement>(".btn")!;
    expect(live.textContent).toBe("Undo");
    press(live);
    expect(undone).toHaveBeenCalledTimes(1);
    expect(tide.value.map((t) => t.text)).toEqual(["Deleted the note", "Copied"]);
  });

  it("offers a missed Undo from the tray for the rest of its own window, then takes the button away", () => {
    away();
    const undo = vi.fn();
    timeOut("Deleted the note", { action: "Undo", onAction: undo }, 8000);
    back();
    drawLine();
    press(count());
    expect(rows()[0].querySelector(".tide-when")!.textContent).toBe("just now · Undo for 8 s more");
    wait(5000);
    expect(rows()[0].querySelector(".tide-when")!.textContent).toBe("just now · Undo for 3 s more");
    wait(3000);
    expect(rows()[0].querySelector(".btn")).toBeNull();
    expect(rows()[0].querySelector(".tide-why")!.textContent).toBe("Undo is no longer possible: its time ran out just now.");
    expect(undo).not.toHaveBeenCalled();
  });

  it("shows the same notice said again once, with how many times; Done takes them all away", () => {
    away();
    timeOut("Copied", {}, 0); timeOut("Saved", {}, 0); timeOut("Copied", {}, 0);
    drawLine();
    press(count());
    expect(count()!.textContent).toBe("3 missed");
    expect(rows().map((r) => r.getAttribute("aria-label"))).toEqual(["Copied (2 times)", "Saved"]);
    expect(rows()[0].querySelector(".tide-when")!.textContent).toBe("just now · 2 times");
    press(rows()[0].querySelector(".tide-x"));
    expect(tide.value.map((t) => t.text)).toEqual(["Saved"]);
  });

  it("Keep holds a notice first and through Clear the rest; the arrows on a row are Keep and Done", () => {
    away();
    timeOut("A", {}, 0); timeOut("B", {}, 0); timeOut("C", {}, 0);
    drawLine();
    press(count());
    const keepB = rows()[1].querySelector<HTMLButtonElement>(".tide-keep")!;
    expect(keepB.getAttribute("aria-pressed")).toBe("false");
    press(keepB);
    expect(rows().map((r) => r.querySelector(".tide-text")!.textContent)).toEqual(["B", "C", "A"]);
    expect(rows()[0].querySelector(".tide-keep")!.getAttribute("aria-pressed")).toBe("true");
    expect(rows()[0].querySelector(".tide-when")!.textContent).toBe("just now · Kept");
    const key = (row: Element, k: string) => act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    key(rows()[2], "ArrowLeft"); // keep A
    expect(tide.value.filter((t) => t.kept).map((t) => t.text)).toEqual(["A", "B"]);
    key(rows()[0], "ArrowRight"); // Done on the newest kept: B
    expect(tide.value.map((t) => t.text)).toEqual(["A", "C"]);
    const heads = () => [...root.querySelectorAll<HTMLButtonElement>(".tide-head button")].map((b) => b.textContent);
    expect(heads()).toEqual(["Clear the rest"]);
    press(root.querySelector(".tide-head button"));
    expect(tide.value.map((t) => t.text)).toEqual(["A"]);
    expect(heads()).toEqual([]);
    expect(root.querySelector(".tide-tray")).not.toBeNull();
  });

  it("removes one, clears all, and Esc closes the tray and puts focus back on the count", () => {
    away();
    timeOut("A", {}, 0); timeOut("B", {}, 0); timeOut("C", {}, 0);
    drawLine();
    press(count());
    press(rows()[0].querySelector(".tide-x"));
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B"]);
    act(() => { root.querySelector(".tide-tray")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".tide-tray")).toBeNull();
    expect(document.activeElement).toBe(count());
    press(count());
    const clear = [...root.querySelectorAll<HTMLButtonElement>(".tide-head button")].find((b) => b.textContent === "Clear all")!;
    press(clear);
    expect(tide.value).toEqual([]);
    expect(root.innerHTML).toBe("");
  });

  it("keeps the keyboard in the tray after Done on the last row, beside Bring back", () => {
    away();
    timeOut("A", {}, 0);
    back();
    drawLine();
    press(count());
    const done = rows()[0].querySelector<HTMLElement>(".tide-x")!;
    done.focus();
    press(done);
    wait(50);
    const tray = root.querySelector(".tide-tray")!;
    expect(document.activeElement).toBe(tray);
    expect(tray.textContent).toContain("Bring back");
  });

  it("is mounted by the toast host only with the lab on", () => {
    away();
    timeOut("Missed");
    act(() => { render(h(Toasts, {}), root); });
    expect(count()).not.toBeNull();
    act(() => { labTide.value = false; });
    act(() => { render(h(Toasts, {}), root); });
    expect(count()).toBeNull();
  });

  it("writes how long ago in words, and stops the rise under reduced motion", () => {
    expect([0, 59_000, 60_000, 59 * 60_000, 2 * 3_600_000].map(agoText)).toEqual(["just now", "just now", "1 min ago", "59 min ago", "2 h ago"]);
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tideLine.css"), "utf8");
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.tide-line[^{]*\{ transition: none;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.tide-line/);
  });
});

describe("native pages and the line", () => {
  let page: HTMLIFrameElement;
  let pageBox = { left: 300, top: 0, width: 724, height: 1000 };
  beforeEach(() => {
    page = document.createElement("iframe");
    page.setAttribute("data-native", "");
    document.body.appendChild(page);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const r = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON() {} }) as DOMRect;
      if (this === page) return r(pageBox.left, pageBox.top, pageBox.width, pageBox.height);
      if (this.classList.contains("tide-count")) return r(472, 960, 80, 30);
      if (this.classList.contains("tide-tray")) return r(322, 500, 380, 420);
      return r(0, 0, 0, 0);
    });
  });
  afterEach(() => { page.remove(); pageBox = { left: 300, top: 0, width: 724, height: 1000 }; });

  it("slides the count to the nearest spot no native page covers, and the open tray holds occlusion", async () => {
    away();
    timeOut("Missed");
    drawLine();
    const line = root.querySelector<HTMLElement>(".tide")!;
    expect(line.style.getPropertyValue("--tide-x")).toBe("252px");
    expect(occlusionReasons.value).not.toContain("tide");
    press(count());
    expect(occlusionReasons.value).toContain("tide");
    expect(line.hasAttribute("data-over-pages")).toBe(true);
    // Invisible until the pages have made way (at once outside the desktop window).
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelector(".tide-tray")!.hasAttribute("data-waiting")).toBe(false);
    press(count());
    expect(occlusionReasons.value).not.toContain("tide");
  });

  describe("over the sidebar", () => {
    let side: HTMLElement;
    let roomBox = { left: 40, top: 734, width: 160, height: 24 };
    const at = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON() {} }) as DOMRect;
    /** A docked sidebar 274 px wide, its footer's space between Settings and the account button. */
    const sidebar = (rail = false) => {
      side = document.createElement("aside");
      side.className = `sidebar${rail ? " rail" : ""}`;
      side.innerHTML = rail ? '<div class="sb-foot"></div>' : '<div class="sb-foot"><span class="grow sb-foot-room"></span></div>';
      document.body.appendChild(side);
      const base = must(vi.mocked(Element.prototype.getBoundingClientRect).getMockImplementation());
      vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
        if (this === side) return at(0, 0, 274, 768);
        if (this.classList.contains("sb-foot-room")) return at(roomBox.left, roomBox.top, roomBox.width, roomBox.height);
        if (this.classList.contains("tide-count")) return at(472, 738, 80, 30);
        return base.call(this);
      });
    };
    const line = () => must(root.querySelector<HTMLElement>(".tide"));
    beforeEach(() => { pageBox = { left: 274, top: 0, width: 750, height: 768 }; roomBox = { left: 40, top: 734, width: 160, height: 24 }; });
    afterEach(() => { side.remove(); });

    it("never lands on the sidebar's buttons: the footer makes room and the count sits in it", () => {
      sidebar();
      away();
      timeOut("Missed");
      drawLine();
      expect(tideRoom.value).toBe(88); // the count's width and a little on each side
      expect(line().hasAttribute("data-foot")).toBe(true);
      expect(line().style.getPropertyValue("--tide-x")).toBe("120px");
      expect(line().style.getPropertyValue("--tide-foot")).toBe(`${window.innerHeight - 746}px`);
      // Nothing is covered there, so no page has to make way at rest.
      expect(occlusionReasons.value).not.toContain("tide");
      act(() => { clearTide(); });
      expect(tideRoom.value).toBe(0);
    });

    it("sits in the footer while other spots are free too, so it is always in the same place", () => {
      pageBox = { left: 600, top: 0, width: 424, height: 768 };
      sidebar();
      away();
      timeOut("Missed");
      drawLine();
      expect(line().hasAttribute("data-foot")).toBe(true);
      expect(line().style.getPropertyValue("--tide-x")).toBe("120px");
      page.remove();
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect(line().hasAttribute("data-foot")).toBe(true);
    });

    it("stays on the window's edge, off a floating sidebar, while a spot is free there", () => {
      page.remove();
      sidebar();
      side.classList.add("sheet");
      const base = must(vi.mocked(Element.prototype.getBoundingClientRect).getMockImplementation());
      vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) { return this === side ? at(0, 0, 600, 768) : base.call(this); });
      away();
      timeOut("Missed");
      drawLine();
      expect(line().hasAttribute("data-foot")).toBe(false);
      expect(tideRoom.value).toBe(0);
      expect(line().style.getPropertyValue("--tide-x")).toBe("648px");
    });

    it("sits in a floating sidebar's footer when nothing else is free", () => {
      pageBox = { left: 200, top: 0, width: 824, height: 768 };
      sidebar();
      side.classList.add("sheet");
      away();
      timeOut("Missed");
      drawLine();
      expect(line().hasAttribute("data-foot")).toBe(true);
    });

    it("stays centred beside the icon rail, whose footer has no room for it", () => {
      sidebar(true);
      away();
      timeOut("Missed");
      drawLine();
      expect(line().hasAttribute("data-foot")).toBe(false);
      expect(tideRoom.value).toBe(0);
      expect(line().style.getPropertyValue("--tide-x")).toBe("");
    });

    it("does not count a closed sheet that stays mounted", () => {
      pageBox = { left: 274, top: 0, width: 750, height: 768 };
      sidebar();
      side.setAttribute("inert", "");
      away();
      timeOut("Missed");
      drawLine();
      expect(line().hasAttribute("data-foot")).toBe(false);
      expect(line().style.getPropertyValue("--tide-x")).toBe("226px");
    });
  });

  it("a count with nowhere clear to go stays centred and never holds at rest off macOS", () => {
    pageBox = { left: 0, top: 0, width: 1024, height: 1000 };
    away();
    timeOut("Missed");
    drawLine();
    expect(root.querySelector<HTMLElement>(".tide")!.style.getPropertyValue("--tide-x")).toBe("");
    expect(occlusionReasons.value).not.toContain("tide");
    press(count());
    expect(occlusionReasons.value).toContain("tide");
  });
});

describe("where a notice came from, and urgency", () => {
  const NOTES = "dev.mini.notes";
  const pane = (id: string, appId = NOTES) => ({ id, appId, viewId: "main", slot: "pane" as const });
  let unregister: (() => void) | null = null;
  const win = {} as Window;
  const ran = vi.fn();
  /** A Notes frame on the bridge whose handler does what frame/AppFrame.tsx does with a `toast` message. */
  const frame = (itemId: string, workspace?: string) => {
    unregister = registerFrame({
      itemId, appId: NOTES, win, hostOrigin: "http://host", ...(workspace ? { context: { workspace } } : {}),
      handler: (msg) => { if (msg.type === "toast") toast(msg.text, { from: "Notes", action: msg.action, onAction: msg.action ? () => ran(msg.action) : undefined }); },
    }).unregister;
  };
  const send = (data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, origin: "null", source: win as never })); });
  const flush = () => act(async () => { await Promise.resolve(); });
  beforeEach(() => {
    ran.mockReset();
    layout.value = { ...emptyLayout(2), items: [pane("p1"), pane("p2", "dev.mini.editor")] };
    focusedId.value = "p2";
  });
  afterEach(() => { unregister?.(); unregister = null; layout.value = emptyLayout(); focusedId.value = null; });

  it("a toast an app sends over the bridge remembers its app, pane and workspace; a shell toast remembers nothing", async () => {
    frame("p1", "w1");
    send({ type: "toast", text: "Saved the draft" });
    await flush();
    expect(toasts.value.at(-1)).toMatchObject({ text: "Saved the draft", from: "Notes", source: { app: NOTES, item: "p1", workspace: "w1" } });
    toast("Copied");
    expect(toasts.value.at(-1)!.source).toBeUndefined();
    // The note never outlives the message: an app-named toast with other words, later, gets no pane.
    toast("Something else", { from: "Notes" });
    expect(toasts.value.at(-1)!.source).toBeUndefined();
  });

  it("Open focuses the pane that sent it and leaves the notice; a shell notice has no Open", async () => {
    frame("p1");
    away();
    send({ type: "toast", text: "Saved the draft" });
    const id = toasts.value.at(-1)!.id;
    wait(4500);
    act(() => { toastTimedOut(id); });
    timeOut("Layout changed");
    await flush();
    drawLine();
    press(count());
    const [shell, app] = rows();
    expect(shell.querySelector(".tide-open")).toBeNull();
    expect(shell.querySelector(".tide-when")!.textContent).toBe("just now");
    expect(app.querySelector(".tide-when")!.textContent).toBe("just now · From Notes");
    const open = app.querySelector<HTMLButtonElement>(".tide-open")!;
    expect(open.textContent).toBe("Open");
    expect(open.getAttribute("aria-label")).toBe("Open the Notes pane: Saved the draft");
    press(open);
    expect(focusedId.value).toBe("p1");
    expect(root.querySelector(".tide-tray")).toBeNull();
    expect(tide.value.map((t) => t.text)).toEqual(["Saved the draft", "Layout changed"]);
    expect(ran).not.toHaveBeenCalled();
  });

  it("says the pane is gone once it is closed, and while the tray is open", async () => {
    frame("p1");
    away();
    send({ type: "toast", text: "Saved the draft" });
    const id = toasts.value.at(-1)!.id;
    wait(4500);
    act(() => { toastTimedOut(id); });
    await flush();
    drawLine();
    press(count());
    expect(rows()[0].querySelector(".tide-open")).not.toBeNull();
    act(() => { layout.value = { ...emptyLayout(1), items: [pane("p2", "dev.mini.editor")] }; });
    expect(rows()[0].querySelector(".tide-open")).toBeNull();
    expect(rows()[0].querySelector(".tide-gone")!.textContent).toBe("The Notes pane that sent this is closed.");
  });

  it("never runs an app action from the tray except its own Undo", async () => {
    frame("p1");
    away();
    send({ type: "toast", text: "Marco replied", action: "Reply" });
    const reply = toasts.value.at(-1)!.id;
    send({ type: "toast", text: "Deleted the note", action: "Undo" });
    const undo = toasts.value.at(-1)!.id;
    wait(7000);
    act(() => { toastTimedOut(reply); toastTimedOut(undo); });
    await flush();
    const [r, u] = tide.value;
    expect(r).toMatchObject({ action: "Reply", appAction: true });
    expect(r.onAction).toBeUndefined();
    expect(runTideAction(r.id)).toBe(false);
    expect(tideAction(r, Date.now())).toEqual({ live: false, why: "Reply is done in the app, not from here." });
    expect(u.onAction).toBeTypeOf("function");
    drawLine();
    press(count());
    const replyRow = rows().find((x) => x.getAttribute("aria-label") === "Marco replied")!;
    expect([...replyRow.querySelectorAll(".btn")].map((b) => b.textContent)).toEqual(["Open"]);
    expect(replyRow.querySelector(".tide-why")!.textContent).toBe("Reply is done in the app, not from here.");
    const undoRow = rows().find((x) => x.getAttribute("aria-label") === "Deleted the note")!;
    press([...undoRow.querySelectorAll<HTMLButtonElement>(".btn")].find((b) => b.textContent === "Undo"));
    expect(ran.mock.calls).toEqual([["Undo"]]);
    // A notice the host raised for an app keeps an action only when the app named it as its undo.
    timeOut("Moved 3 files", { action: "Put back", onAction: ran, source: { app: NOTES }, undo: true }, 0);
    timeOut("Order shipped", { action: "Track", onAction: ran, source: { app: NOTES } }, 0);
    expect(tide.value.slice(-2).map((t) => [t.text, !!t.onAction, !!t.appAction])).toEqual([["Moved 3 files", true, false], ["Order shipped", false, true]]);
  });

  it("puts what needs the person above plain information, and the count takes the most urgent tone", () => {
    away();
    timeOut("Copied", {}, 0);
    timeOut("Could not sync", { icon: "warn" }, 0);
    timeOut("Deleted the note", { action: "Undo", onAction: () => {} }, 0);
    timeOut("Saved", {}, 0);
    drawLine();
    const line = root.querySelector<HTMLElement>(".tide")!;
    expect(line.getAttribute("data-tone")).toBe("warn");
    expect(count()!.getAttribute("aria-label")).toBe("4 missed notices, 2 need you");
    press(count());
    expect(rows().map((r) => r.querySelector(".tide-text")!.textContent)).toEqual(["Could not sync", "Deleted the note", "Saved", "Copied"]);
    // Kept still comes first, whatever its urgency.
    press(rows()[3].querySelector(".tide-keep"));
    expect(rows().map((r) => r.querySelector(".tide-text")!.textContent)).toEqual(["Copied", "Could not sync", "Deleted the note", "Saved"]);
    press(rows()[1].querySelector(".tide-x"));
    expect(line.getAttribute("data-tone")).toBe("act");
    expect(count()!.getAttribute("aria-label")).toBe("3 missed notices, 1 needs you");
    // The Undo's window passes while the window is looked at: nothing needs the person any more.
    back();
    wait(9000);
    expect(line.hasAttribute("data-tone")).toBe(false);
    expect(count()!.getAttribute("aria-label")).toBe("3 missed notices");
  });

  it("urgency, tone and where Open goes, the pure parts", () => {
    const live = { onAction: () => {}, window: { until: 100 } };
    expect(tideUrgency({ icon: "warn" }, 0)).toBe(2);
    expect(tideUrgency(live, 0)).toBe(1);
    expect(tideUrgency(live, 100)).toBe(0);
    expect(tideUrgency({ appAction: true }, 0)).toBe(1);
    expect(tideUrgency({}, 0)).toBe(0);
    expect(tideTone([], 0)).toEqual({ tone: null, needing: 0 });
    const l = { ...emptyLayout(2), items: [pane("p1"), pane("p2", "dev.mini.editor")] };
    expect(tidePane(undefined, l, "w1", "Notes")).toBeNull();
    expect(tidePane({ app: NOTES, item: "p1", workspace: "w1" }, l, "w1", "Notes")).toEqual({ item: "p1" });
    expect(tidePane({ app: NOTES, item: "p1", workspace: "w2" }, l, "w1", "Notes")).toEqual({ why: "The Notes pane that sent this is in another workspace." });
    // The pane now shows another app: the one that sent it is gone.
    expect(tidePane({ app: NOTES, item: "p2" }, l, "w1", "Notes")).toEqual({ why: "The Notes pane that sent this is closed." });
    expect(tidePane({ app: NOTES }, l, "w1", "Notes")).toEqual({ item: "p1" });
    expect(tidePane({ app: "dev.mini.pdf" }, l, "w1", "PDF")).toEqual({ why: "PDF is not open in this workspace." });
  });
});

describe("the placement check", () => {
  it("is not run while the window is hidden, and catches up when it is shown", () => {
    away();
    timeOut("Missed while elsewhere");
    drawLine();
    const measure = vi.spyOn(Element.prototype, "getBoundingClientRect");
    visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
    measure.mockClear();
    wait(4500);
    expect(measure).not.toHaveBeenCalled();
    visibility = "visible"; document.dispatchEvent(new Event("visibilitychange"));
    wait(1500);
    expect(measure).toHaveBeenCalled();
  });
});
