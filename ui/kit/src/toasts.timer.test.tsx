// @vitest-environment happy-dom
// The opt-in toast timer (start-command.md §7 item 3, Tide's first piece): a toast with a `duration` is dismissed by
// the stack itself; `pauseOnHover` holds it while the pointer is over the stack or focus is inside it, `countdown`
// shows the time left (and tells a screen reader on focus only), and `undoWindowMs` keeps a toast with an action up
// at least that long. Without the props nothing changes: no timer, no bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ToastStack, UNDO_WINDOW_MS, toastDuration, type DismissReason, type StackToast } from "./toasts";

let root: HTMLElement;
let dismissed: StackToast["id"][] = [];
const LEAVE = 150; // the exit animation before onDismiss

beforeEach(() => {
  vi.useFakeTimers();
  dismissed = [];
  reasons = [];
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.useRealTimers();
});

type Props = { pauseOnHover?: boolean; pauseWhenHidden?: boolean; countdown?: boolean; undoWindowMs?: number };
let reasons: [StackToast["id"], DismissReason][] = [];
const show = (items: StackToast[], p: Props = {}) => act(() => {
  render(<ToastStack items={items} onDismiss={(id, reason) => { dismissed.push(id); reasons.push([id, reason]); }} {...p} />, root);
});
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const section = () => root.querySelector<HTMLElement>("section.mini-toasts")!;
const card = (n = 0) => root.querySelectorAll<HTMLElement>(".mini-toast")[n]!;
const fire = (el: Element, type: string) => act(() => { el.dispatchEvent(new Event(type)); });
const focus = (el: Element) => act(() => { (el as HTMLElement).focus(); });
const blur = (el: Element) => act(() => { (el as HTMLElement).blur(); });

describe("ToastStack timer (opt-in)", () => {
  it("without a duration it keeps no timer and draws no bar, whatever the props", () => {
    show([{ id: 1, text: "Saved" }], { pauseOnHover: true, countdown: true, undoWindowMs: 8000 });
    wait(60_000);
    expect(dismissed).toEqual([]);
    expect(root.querySelector(".tbar")).toBeNull();
    expect(card().classList.contains("paused")).toBe(false);
  });

  it("dismisses a timed toast after its duration; without pauseOnHover a hover does not hold it", () => {
    show([{ id: 1, text: "Saved", duration: 4000 }]);
    fire(section(), "mouseenter");
    wait(3999);
    expect(dismissed).toEqual([]);
    wait(1 + LEAVE);
    expect(dismissed).toEqual([1]);
  });

  it("pauses while hovered and resumes with the time that was left", () => {
    show([{ id: 1, text: "Saved", duration: 5000 }], { pauseOnHover: true });
    wait(3000);
    fire(section(), "mouseenter");
    wait(20_000);
    expect(dismissed).toEqual([]);
    fire(section(), "mouseleave");
    wait(1999);
    expect(dismissed).toEqual([]);
    wait(1 + LEAVE);
    expect(dismissed).toEqual([1]);
  });

  it("pauses while focus is inside, also after the pointer leaves, and resumes when focus goes", () => {
    show([{ id: 1, text: "Saved", duration: 5000 }], { pauseOnHover: true });
    wait(1000);
    const x = card().querySelector<HTMLButtonElement>("button.tx")!;
    fire(section(), "mouseenter");
    focus(x);
    fire(section(), "mouseleave");
    wait(30_000);
    expect(dismissed).toEqual([]);
    blur(x);
    wait(3999);
    expect(dismissed).toEqual([]);
    wait(1 + LEAVE);
    expect(dismissed).toEqual([1]);
  });

  it("does not stay paused when the focused toast is removed without a focusout", () => {
    const a: StackToast = { id: "a", text: "Copied", duration: 3000 }, b: StackToast = { id: "b", text: "Moved", duration: 3000 };
    show([a, b], { pauseOnHover: true });
    const x = card(0).querySelector<HTMLButtonElement>("button.tx")!; // the front card is b
    focus(x);
    wait(10_000);
    expect(dismissed).toEqual([]);
    show([a], { pauseOnHover: true }); // the owner removed b; focus left with it
    wait(3000 + LEAVE);
    expect(dismissed).toEqual(["a"]);
  });

  it("draws a countdown bar that holds while paused, and gives the time left as words only on focus", () => {
    show([{ id: 1, text: "Deleted the note", duration: 6000, actions: [{ label: "Undo", run: () => {} }] }], { pauseOnHover: true, countdown: true });
    const bar = card().querySelector<HTMLElement>(".tbar")!;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.style.getPropertyValue("--toast-ms")).toBe("6000ms");
    expect(card().classList.contains("paused")).toBe(false);
    // Nothing for a screen reader until focus comes in: no ticking text in the live region.
    expect(card().querySelector(".sr-only")).toBeNull();
    expect(card().querySelector("button.tx")!.hasAttribute("aria-describedby")).toBe(false);
    wait(2000);
    fire(section(), "mouseenter");
    expect(card().classList.contains("paused")).toBe(true);
    focus(card().querySelector("button.tx")!);
    const sr = card().querySelector<HTMLElement>(".sr-only")!;
    expect(sr.textContent).toBe("Waiting while you are here. Closes 4 seconds after you move away.");
    expect(sr.getAttribute("aria-live")).toBe("off");
    const undo = [...card().querySelectorAll("button")].find((b) => b.textContent === "Undo")!;
    expect(undo.getAttribute("aria-describedby")).toBe(sr.id);
    expect(card().querySelector("button.tx")!.getAttribute("aria-describedby")).toBe(sr.id);
    // It does not tick while focus stays.
    wait(3000);
    expect(card().querySelector(".sr-only")!.textContent).toBe(sr.textContent);
    blur(card().querySelector("button.tx")!);
    expect(card().querySelector(".sr-only")).toBeNull();
  });

  it("without pauseOnHover, the words on focus say the toast is still counting", () => {
    show([{ id: 1, text: "Saved", duration: 4000 }], { countdown: true });
    wait(1500);
    focus(card().querySelector("button.tx")!);
    expect(card().querySelector(".sr-only")!.textContent).toBe("Closes in about 3 seconds.");
  });

  it("keeps a toast with an action up for the undo window, and leaves one without an action alone", () => {
    expect(UNDO_WINDOW_MS).toBe(8000);
    const undo = [{ label: "Undo", run: () => {} }];
    expect(toastDuration({ duration: 4000, actions: undo }, 8000)).toBe(8000);
    expect(toastDuration({ duration: 10_000, actions: undo }, 8000)).toBe(10_000);
    expect(toastDuration({ duration: 4000 }, 8000)).toBe(4000);
    expect(toastDuration({ duration: 4000, actions: undo })).toBe(4000);
    expect(toastDuration({ actions: undo }, 8000)).toBeUndefined();
    show([{ id: "plain", text: "Copied", duration: 4000 }, { id: "undo", text: "Deleted", duration: 4000, actions: undo }], { undoWindowMs: 8000, countdown: true });
    expect(root.querySelector<HTMLElement>(".mini-toast.acts .tbar")!.style.getPropertyValue("--toast-ms")).toBe("8000ms");
    wait(4000 + LEAVE);
    expect(dismissed).toEqual(["plain"]);
    show([{ id: "undo", text: "Deleted", duration: 4000, actions: undo }], { undoWindowMs: 8000 });
    wait(4000 - LEAVE - 1);
    expect(dismissed).toEqual(["plain"]);
    wait(1 + LEAVE);
    expect(dismissed).toEqual(["plain", "undo"]);
  });

  it("dismisses once when the timer and the close button both fire", () => {
    show([{ id: 1, text: "Saved", duration: 1000 }]);
    wait(900);
    act(() => { card().querySelector<HTMLButtonElement>("button.tx")!.click(); });
    wait(5000);
    expect(dismissed).toEqual([1]);
  });
});

describe("ToastStack: hidden window and why a toast left (Tide's second step)", () => {
  let state: DocumentVisibilityState = "visible";
  beforeEach(() => {
    state = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  });
  afterEach(() => { delete (document as { visibilityState?: unknown }).visibilityState; });
  const setVisibility = (v: DocumentVisibilityState) => act(() => { state = v; document.dispatchEvent(new Event("visibilitychange")); });

  it("with pauseWhenHidden, waits while the window is hidden and resumes with the time that was left", () => {
    show([{ id: 1, text: "Saved", duration: 5000 }], { pauseWhenHidden: true, countdown: true });
    wait(2000);
    setVisibility("hidden");
    expect(card().classList.contains("paused")).toBe(true);
    wait(60_000);
    expect(dismissed).toEqual([]);
    setVisibility("visible");
    wait(2999);
    expect(dismissed).toEqual([]);
    wait(1 + LEAVE);
    expect(reasons).toEqual([[1, "timeout"]]);
  });

  it("starts paused when the window is already hidden", () => {
    state = "hidden";
    show([{ id: 1, text: "Saved", duration: 1000 }], { pauseWhenHidden: true });
    wait(10_000);
    expect(dismissed).toEqual([]);
    setVisibility("visible");
    wait(1000 + LEAVE);
    expect(dismissed).toEqual([1]);
  });

  it("without pauseWhenHidden a hidden window does not hold the timer", () => {
    show([{ id: 1, text: "Saved", duration: 1000 }], { pauseOnHover: true });
    setVisibility("hidden");
    wait(1000 + LEAVE);
    expect(dismissed).toEqual([1]);
  });

  it("tells the owner whether the timer ran out or the person closed it", () => {
    show([{ id: "t", text: "Timed", duration: 1000 }, { id: "c", text: "Closed", duration: 60_000 }, { id: "e", text: "Esc", duration: 60_000 }]);
    act(() => { root.querySelectorAll<HTMLButtonElement>("button.tx")[1]!.click(); }); // order is newest first: "e", "c", "t"
    act(() => { card(0).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    wait(1000 + LEAVE);
    expect(reasons).toEqual(expect.arrayContaining([["c", "closed"], ["e", "closed"], ["t", "timeout"]]));
    expect(reasons).toHaveLength(3);
  });
});
