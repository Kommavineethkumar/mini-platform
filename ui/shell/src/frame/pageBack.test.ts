// @vitest-environment happy-dom
// The keyboard goes back to the web page when something over it closes (frame/pageBack.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { personActed } from "@mini/kit";

const h = vi.hoisted(() => ({ post: vi.fn(), call: vi.fn(async () => null), press: null as (() => void) | null, reasons: null as any, held: null as any, focused: null as any, mode: "main" }));
vi.mock("../state/occlusion", () => { h.reasons = signal<string[]>([]); h.held = signal(false); return { occlusionReasons: h.reasons, desktopHeld: h.held, postDesktop: h.post }; });
vi.mock("../state/store", () => { h.focused = signal<{ id: string } | null>({ id: "v1" }); return { focused: h.focused, get windowMode() { return { kind: h.mode }; } }; });
vi.mock("../state/popWindows", () => ({ desktopWindowId: () => "win_2" }));
vi.mock("../state/toolbar", () => ({ toolbarCall: h.call, toolbarStates: { peek: () => ({ v1: {} }) } }));
vi.mock("../state/menusCore", () => ({ onNativePagePress: (fn: () => void) => { h.press = fn; return () => { h.press = null; }; } }));
import { bandPressed, installPageBack, pageBack, pageKeyed } from "./pageBack";

const PAGE = { type: "window", op: "pageKeyboard", instance: "v1" };
const key = (k: string, el: Element = document.body) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
const click = (el: Element = document.body) => el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
const show = (...r: string[]) => { h.reasons.value = r; };
const add = <K extends keyof HTMLElementTagNameMap>(tag: K, focus = true) => { const el = document.body.appendChild(document.createElement(tag)); if (focus) el.focus(); return el; };
let stop = () => {};
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); document.body.replaceChildren(); show(); h.held.value = false; h.focused.value = { id: "v1" }; stop = installPageBack(); });
afterEach(() => { vi.runAllTimers(); stop(); vi.useRealTimers(); });

describe("what the shell opened over the page", () => {
  const asked = () => h.call.mock.calls.map((c) => (c as unknown[])[2]);

  it("asks the Browser once a menu opened with the pointer closes, by Escape or a press beside it", () => {
    click(); show("menu-backdrop"); key("Escape"); show();
    vi.runAllTimers();
    expect(asked()).toEqual([{ id: "focusPage" }]);
    // The press that closes it may be counted only after the menu has gone.
    click(); show("menu-backdrop"); show(); click();
    vi.runAllTimers();
    expect(asked()).toHaveLength(2);
  });

  it("leaves the keyboard with the control a key opened it from", () => {
    add("button"); key("Enter"); show("menu-backdrop"); key("Escape"); show();
    vi.runAllTimers();
    expect(h.call).not.toHaveBeenCalled();
  });

  it("asks after a key in the page, and softly after a key in an app's frame", () => {
    key("a"); pageKeyed(); show("palette"); key("Escape"); show();
    vi.runAllTimers();
    key("a"); window.dispatchEvent(new Event("blur")); show("palette"); key("Escape"); show();
    vi.runAllTimers();
    expect(asked()).toEqual([{ id: "focusPage" }, { id: "focusPage", soft: true }]);
  });

  it("counts a dialog that a menu's row opens as that menu's", () => {
    click(); show("menu-backdrop"); key("Enter"); show(); show("dialog-backdrop"); vi.advanceTimersByTime(50);
    expect(h.call).not.toHaveBeenCalled();
    key("Escape"); show(); vi.runAllTimers();
    expect(asked()).toEqual([{ id: "focusPage" }]);
  });

  it("does nothing when another view came to the front or the person pressed something since", () => {
    click(); show("menu-backdrop"); show(); h.focused.value = { id: "v2" }; vi.runAllTimers();
    h.focused.value = { id: "v1" }; h.held.value = true;
    click(); show("menu-backdrop"); show(); vi.advanceTimersByTime(40); key("x"); h.held.value = false; vi.runAllTimers();
    click(); show("toast"); show(); vi.runAllTimers();
    expect(h.call).not.toHaveBeenCalled();
  });
});

describe("pageBack", () => {
  it("waits until the page is on screen again, and tries once more for one that is slow to show", () => {
    h.held.value = true;
    pageBack("v1", "focus"); vi.advanceTimersByTime(100);
    expect(h.post).not.toHaveBeenCalled();
    h.held.value = false; vi.advanceTimersByTime(40);
    expect(h.post.mock.calls).toEqual([[PAGE]]);
    vi.runAllTimers();
    expect(h.post).toHaveBeenCalledTimes(2);
  });

  it("does not wait for a notification that stays up beside the page", () => {
    h.held.value = true; show("toast");
    pageBack("v1", "focus");
    expect(h.post).toHaveBeenCalledWith(PAGE);
  });

  it("never takes the keyboard from a field, nor for a view that is not in front", () => {
    add("input"); pageBack("v1", "focus");
    document.body.replaceChildren(); pageBack("v2", "focus");
    vi.runAllTimers();
    expect(h.post).not.toHaveBeenCalled();
  });

  it("does not try again once the person has pressed something", () => {
    pageBack("v1", "focus"); key("Tab"); vi.runAllTimers();
    expect(h.post).toHaveBeenCalledTimes(1);
  });

  it("gives a page that just came up the keyboard only when no control has it", () => {
    add("button"); pageBack("v1", "shown"); vi.runAllTimers();
    expect(h.post).not.toHaveBeenCalled();
    const frame = add("iframe", false); frame.dataset.item = "v1"; frame.tabIndex = 0; frame.focus();
    pageBack("v1", "shown");
    expect(h.post).toHaveBeenCalledWith(PAGE);
  });

  it("takes the keyboard from the page for a menu that opens on it, in the window the page is in", () => {
    const frame = add("iframe", false); frame.dataset.item = "v1"; frame.tabIndex = 0;
    pageBack("v1", "leave");
    expect(h.post.mock.calls).toEqual([[{ type: "runtime.focus", windowId: "main" }]]);
    h.mode = "pop"; pageBack("v1", "leave"); h.mode = "main";
    expect(h.post).toHaveBeenLastCalledWith({ type: "runtime.focus", windowId: "win_2" });
    pageBack("v2", "leave"); add("input"); pageBack("v1", "leave");
    expect(h.post).toHaveBeenCalledTimes(2);
  });

  it("goes back to the band's button that a key pressed", () => {
    const b = add("button"), other = add("button", false);
    key("Enter", b);
    expect(bandPressed(b)).toBe(true);
    other.focus(); pageBack("v1", "button");
    expect(document.activeElement).toBe(b);
    expect(h.post).not.toHaveBeenCalled();
    click(b);
    expect(bandPressed(b)).toBe(false);
  });

  it("a key or a press in the page is a press here: what it changes in the sidebar is followed by the eye", () => {
    add("input"); key("a", document.activeElement as Element);
    expect(personActed()).toBe(false);
    pageKeyed();
    expect(personActed()).toBe(true);
  });
});
