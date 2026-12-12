// @vitest-environment happy-dom
// Tide triage like sorting mail (command.html#tide): a missed notice's row can be swiped (finger, pen, mouse drag, or a
// two-finger trackpad swipe) right for Done and left for Keep, the same as the arrows and buttons; a short swipe does
// nothing; one trackpad swipe never takes two rows; a notice marked Done can be brought back while the tray is open;
// notices from the focused pane's app sit first within their urgency. A swipe never runs an action or opens anything.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { labTide, labTideLine } from "../state/labSignals";
import { clearTide, focusedId, layout, restoreTideItems, tide, toast, toastTimedOut, toasts, type TideItem } from "../state/store";
import { emptyLayout } from "../state/layout";
import { TIDE_SWIPE_PX, TIDE_WHEEL_GAP_MS, TideLine, tideGroups, tideSwipe, wheelFingerDx } from "./TideLine";

let root: HTMLElement;
let focused = true;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const away = () => act(() => { focused = false; window.dispatchEvent(new Event("blur")); });
const drawLine = () => act(() => { render(h(TideLine, {}), root); });
const count = () => root.querySelector<HTMLButtonElement>("button.tide-count");
const rows = () => [...root.querySelectorAll<HTMLElement>(".tide-item")];
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const row = (i: number) => must(rows()[i], `row ${i}`);
const texts = () => rows().map((r) => must(r.querySelector(".tide-text"), "tide text").textContent);
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const timeOut = (text: string, o: Parameters<typeof toast>[1] = {}) => {
  const id = toast(text, o);
  act(() => { toastTimedOut(id); });
  return id;
};
const ptr = (el: Element, type: string, x: number, y = 0) => act(() => {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: y }));
});
/** Drag a row from x 100 by `dx` px (and `dy`), in steps, then let go. */
const drag = (row: Element, dx: number, dy = 0, end = "pointerup") => {
  ptr(row, "pointerdown", 100, 100);
  for (let i = 1; i <= 4; i++) ptr(row, "pointermove", 100 + (dx * i) / 4, 100 + (dy * i) / 4);
  ptr(row, end, 100 + dx, 100 + dy);
};
const wheelOn = (el: Element, deltaX: number, deltaY = 0) => act(() => {
  el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX, deltaY, deltaMode: 0 }));
});

beforeEach(() => {
  vi.useFakeTimers();
  focused = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  toasts.value = [];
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
  layout.value = emptyLayout();
  focusedId.value = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the pure parts", () => {
  it("a swipe acts only past the threshold: right is Done, left is Keep", () => {
    expect(tideSwipe(TIDE_SWIPE_PX)).toBe("done");
    expect(tideSwipe(-TIDE_SWIPE_PX)).toBe("keep");
    expect(tideSwipe(TIDE_SWIPE_PX - 1)).toBeNull();
    expect(tideSwipe(-(TIDE_SWIPE_PX - 1))).toBeNull();
    expect(tideSwipe(0)).toBeNull();
  });

  it("reads a trackpad's wheel move as the fingers went, in px", () => {
    expect(wheelFingerDx({ deltaX: -30, deltaMode: 0 })).toBe(30);
    expect(wheelFingerDx({ deltaX: 2, deltaMode: 1 })).toBe(-32);
  });

  it("puts notices from the focused pane's app first, within the same urgency and never above kept ones", () => {
    const item = (id: number, text: string, o: Partial<TideItem> = {}): TideItem => ({ id, text, at: id, missedAt: id, ...o });
    const notes = { app: "notes" }, editor = { app: "editor" };
    const items = [item(1, "Kept", { kept: true }), item(2, "Notes saved", { source: notes }), item(3, "Editor saved", { source: editor }),
      item(4, "Editor failed", { source: editor, icon: "warn" }), item(5, "Copied")];
    expect(tideGroups(items, 10).map((g) => g.item.text)).toEqual(["Kept", "Editor failed", "Copied", "Editor saved", "Notes saved"]);
    expect(tideGroups(items, 10, "notes").map((g) => g.item.text)).toEqual(["Kept", "Editor failed", "Notes saved", "Copied", "Editor saved"]);
  });

  it("brings notices back in the order they were missed, once", () => {
    away();
    timeOut("A"); timeOut("B"); timeOut("C");
    const [a, b] = tide.value;
    act(() => { tide.value = tide.value.filter((t) => t.text === "C"); });
    restoreTideItems([must(b, "B"), must(a, "A"), must(b, "B")]);
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B", "C"]);
    restoreTideItems([must(a, "A")]);
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B", "C"]);
  });
});

describe("swiping rows in the tray", () => {
  it("a drag right past the threshold is Done; a short one springs back and does nothing", () => {
    away();
    timeOut("A"); timeOut("B");
    drawLine();
    press(count());
    expect(texts()).toEqual(["B", "A"]);
    ptr(row(0), "pointerdown", 100, 100);
    ptr(row(0), "pointermove", 140, 100);
    expect(row(0).style.transform).toBe("translateX(40px)");
    expect(row(0).getAttribute("data-swipe")).toBeNull();
    ptr(row(0), "pointermove", 100 + TIDE_SWIPE_PX + 4, 100);
    expect(row(0).getAttribute("data-swipe")).toBe("done");
    expect(must(row(0).querySelector(".tide-cue"), "cue").textContent).toBe("Done");
    ptr(row(0), "pointermove", 130, 100); // changed their mind
    ptr(row(0), "pointerup", 130, 100);
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B"]);
    expect(row(0).style.transform).toBe("");
    drag(row(0), TIDE_SWIPE_PX + 10);
    expect(tide.value.map((t) => t.text)).toEqual(["A"]);
  });

  it("a drag left past the threshold keeps the row, and again stops keeping it", () => {
    away();
    timeOut("A"); timeOut("B");
    drawLine();
    press(count());
    drag(row(1), -(TIDE_SWIPE_PX + 10));
    expect(tide.value.filter((t) => t.kept).map((t) => t.text)).toEqual(["A"]);
    expect(texts()).toEqual(["A", "B"]);
    ptr(row(0), "pointerdown", 100, 100);
    ptr(row(0), "pointermove", 100 - TIDE_SWIPE_PX - 5, 100);
    expect(must(row(0).querySelector(".tide-cue"), "cue").textContent).toBe("Stop keeping");
    ptr(row(0), "pointerup", 100 - TIDE_SWIPE_PX - 5, 100);
    expect(tide.value.some((t) => t.kept)).toBe(false);
  });

  it("a mostly vertical move, a cancelled drag, and a press on a button are not swipes", () => {
    away();
    const ran = vi.fn();
    timeOut("Deleted", { action: "Undo", onAction: ran });
    drawLine();
    press(count());
    drag(row(0), 20, 120);
    drag(row(0), TIDE_SWIPE_PX + 20, 0, "pointercancel");
    expect(tide.value.map((t) => t.text)).toEqual(["Deleted"]);
    const undo = [...row(0).querySelectorAll("button")].find((b) => b.textContent === "Undo");
    if (!undo) throw new Error("missing Undo");
    drag(undo, TIDE_SWIPE_PX + 20);
    expect(tide.value.map((t) => t.text)).toEqual(["Deleted"]);
    expect(ran).not.toHaveBeenCalled();
  });

  it("a two-finger trackpad swipe acts once, and its momentum never takes the next row", () => {
    away();
    timeOut("A"); timeOut("B"); timeOut("C");
    drawLine();
    press(count());
    // Fingers to the right: the content scrolls left, so deltaX is negative.
    for (let i = 0; i < 3; i++) wheelOn(row(0), -20);
    expect(row(0).style.transform).toBe("translateX(60px)");
    for (let i = 0; i < 6; i++) wheelOn(row(0), -20); // past the threshold, then momentum lands on the next row
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B"]);
    wait(TIDE_WHEEL_GAP_MS + 10);
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B"]);
    // A short swipe springs back when it ends; an up-and-down scroll is left to the tray.
    wheelOn(row(0), -20);
    wait(TIDE_WHEEL_GAP_MS + 10);
    expect(row(0).style.transform).toBe("");
    wheelOn(row(0), -5, 60);
    expect(row(0).style.transform).toBe("");
    // Fingers to the left keep it.
    for (let i = 0; i < 5; i++) wheelOn(row(0), 20);
    expect(must(tide.value.find((t) => t.text === "B"), "B").kept).toBe(true);
  });
});

describe("Bring back and the focused app", () => {
  it("a notice marked Done can be brought back while the tray is open, even the last one", () => {
    away();
    timeOut("A"); timeOut("B");
    drawLine();
    press(count());
    press(row(0).querySelector(".tide-x"));
    expect(must(root.querySelector(".tide-back span"), "Done line").textContent).toBe("Done: B");
    press([...root.querySelectorAll<HTMLButtonElement>(".tide-back button")].find((b) => b.textContent === "Bring back"));
    expect(tide.value.map((t) => t.text)).toEqual(["A", "B"]);
    expect(root.querySelector(".tide-back")).toBeNull();
    // The last one: the tray stays open to offer it back.
    drag(row(0), TIDE_SWIPE_PX + 10);
    drag(row(0), TIDE_SWIPE_PX + 10);
    expect(tide.value).toEqual([]);
    expect(root.querySelector(".tide-tray")).not.toBeNull();
    expect(must(root.querySelector(".tide-back span"), "Done line").textContent).toBe("Done: A");
    expect(root.querySelectorAll(".tide-head button").length).toBe(0);
    press(root.querySelector(".tide-back button"));
    expect(tide.value.map((t) => t.text)).toEqual(["A"]);
    // Closing the tray forgets what was done.
    press(row(0).querySelector(".tide-x"));
    act(() => { must(root.querySelector(".tide-tray"), "tray").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.innerHTML).toBe("");
  });

  it("the tray lists notices from the focused pane's app first", () => {
    layout.value = { ...emptyLayout(2), items: [{ id: "p1", appId: "notes", viewId: "main", slot: "pane" }, { id: "p2", appId: "editor", viewId: "main", slot: "pane" }] };
    focusedId.value = "p2";
    away();
    timeOut("Editor saved", { from: "Editor", source: { app: "editor", item: "p2" } });
    timeOut("Notes saved", { from: "Notes", source: { app: "notes", item: "p1" } });
    drawLine();
    press(count());
    expect(texts()).toEqual(["Editor saved", "Notes saved"]);
    act(() => { focusedId.value = "p1"; });
    expect(texts()).toEqual(["Notes saved", "Editor saved"]);
  });
});
