// @vitest-environment happy-dom
// Settings › Shortcuts › Gestures on a surface (frame/useShellGestures.ts): what is taken, what runs, and what is left alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";

const ran = vi.hoisted(() => [] as string[]);
vi.mock("./commandsLoader", () => ({ runCommandSoon: (name: string) => { ran.push(name); return true; }, withCommands: () => {}, loadCommands: async () => ({}) }));

import { gesturePrefs } from "../state/gestures";
import { EMPTY_GESTURES, setPress, setSwipe } from "../state/gesturesModel";
import { focusedId, layout } from "../state/store";
import { paneNameGestures, usePinch, useSwipe } from "./useShellGestures";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

function Surface() {
  const ref = useRef<HTMLElement>(null);
  const swipe = useSwipe(ref, "sidebar.swipe");
  usePinch(ref);
  return h("aside", { ref, ...swipe }, h("div", { class: "row" }, "row"), h("header", { ...paneNameGestures("b") }, h("span", { class: "name" }, "Notes"), h("button", { type: "button" }, "More")));
}
let root: HTMLElement;
const q = (s: string) => must(root.querySelector<HTMLElement>(s));
const wheel = (init: { deltaX?: number; deltaY?: number; ctrlKey?: boolean }) => {
  const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: init.deltaX ?? 0, deltaY: init.deltaY ?? 0 });
  // happy-dom drops ctrlKey from WheelEvent's init (ui/kit/src/zoom.test.tsx).
  Object.defineProperty(e, "ctrlKey", { value: !!init.ctrlKey });
  act(() => { q(".row").dispatchEvent(e); });
  return e;
};
const press = (sel: string, type: string, button = 0) => act(() => { q(sel).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button })); });

beforeEach(() => {
  ran.length = 0;
  gesturePrefs.value = EMPTY_GESTURES;
  layout.value = { mode: 2, items: [{ id: "a", appId: "x", viewId: "main", slot: "pane" }, { id: "b", appId: "y", viewId: "main", slot: "pane" }] };
  focusedId.value = "a";
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Surface, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); gesturePrefs.value = EMPTY_GESTURES; layout.value = { mode: 1, items: [] }; focusedId.value = null; });

describe("a swipe", () => {
  it("switches workspaces until it is set to something else", () => {
    expect(wheel({ deltaX: 60 }).defaultPrevented).toBe(true);
    expect(ran).toEqual(["workspaceNext"]);
  });
  it("runs what it is set to", () => {
    gesturePrefs.value = setSwipe(EMPTY_GESTURES, "sidebar.swipe", "room");
    wheel({ deltaX: -60 });
    expect(ran).toEqual(["rooms.previous"]);
  });
  it("takes nothing when it is set to do nothing", () => {
    gesturePrefs.value = setSwipe(EMPTY_GESTURES, "sidebar.swipe", null);
    expect(wheel({ deltaX: 60 }).defaultPrevented).toBe(false);
    expect(ran).toEqual([]);
  });
});

describe("a pinch", () => {
  it("is heard only once an action is assigned", () => {
    expect(wheel({ deltaY: 80, ctrlKey: true }).defaultPrevented).toBe(false);
    act(() => { gesturePrefs.value = setPress(EMPTY_GESTURES, "shell.pinch", "focusMode"); });
    expect(wheel({ deltaY: 80, ctrlKey: true }).defaultPrevented).toBe(true);
    expect(ran).toEqual(["focusMode"]);
  });
});

describe("a press on a pane's name", () => {
  it("does nothing by default", () => {
    press(".name", "dblclick"); press(".name", "auxclick", 1);
    expect(ran).toEqual([]);
    expect(focusedId.value).toBe("a");
  });
  it("focuses that pane, then runs the action", () => {
    gesturePrefs.value = setPress(EMPTY_GESTURES, "pane.middle", "closeView");
    press(".name", "auxclick", 1);
    expect(focusedId.value).toBe("b");
    expect(ran).toEqual(["closeView"]);
  });
  it("leaves the controls beside the name alone", () => {
    gesturePrefs.value = setPress(EMPTY_GESTURES, "pane.double", "closeView");
    press("button", "dblclick");
    expect(ran).toEqual([]);
  });
});
