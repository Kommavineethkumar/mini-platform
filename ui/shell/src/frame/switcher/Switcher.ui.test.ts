// @vitest-environment happy-dom
// "Switch apps" (Switcher.tsx): the cards, going to one, two side by side, a kept pair, and Back and Forward over the places.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { pairOnScreen, pairs, pairShare } from "../../state/appPairs";
import { resetOpenAppsForTest, wireOpenApps } from "../../state/openApps";
import { savedLayouts } from "../../state/savedLayouts";
import { apps, boot, focusedId, layout, openView, toasts, winH, winW } from "../../state/store";
import { closeSwitcher, openSwitcher, switcherKey, switcherOpen } from "../../state/switcher";
import { canGoBack, canGoForward, DWELL_MS, goBack, goForward, resetTrailForTest, wireTrail } from "../../state/trail";
import { must } from "../../testSupport";
import { placeSmall } from "./livePreviews";
import { Switcher } from "./Switcher";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], entry: { ui: "ui.js" }, views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>(".aps-field input"));
const cards = () => [...root.querySelectorAll<HTMLElement>(".aps-card")].map((c) => c.dataset.app);
const marked = () => root.querySelector<HTMLElement>(".aps-card[data-on]")?.dataset.app;
const key = (k: string, o: KeyboardEventInit = {}) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const type = (v: string) => act(() => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); });
const press = (words: string) => act(() => { must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === words)).click(); });
const show = (pick: string | null = null) => act(() => { openSwitcher(pick); render(h(Switcher, {}), root); });
const panes = () => layout.value.items.filter((i) => i.slot === "pane").map((i) => i.appId);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 10, 10, 15, 0) });
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  resetOpenAppsForTest(); resetTrailForTest();
  boot.value = { state: "ready" } as never;
  winW.value = 1440; winH.value = 900;
  savedLayouts.value = [];
  apps.value = [app("notes", "Notes"), app("canvas", "Canvas"), app("builder", "Builder"), app("board", "Board")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  wireOpenApps();
  for (const appId of ["notes", "canvas", "builder"]) { openView({ appId }); vi.advanceTimersByTime(1000); }
});
afterEach(() => {
  act(() => { closeSwitcher(); render(null, root); }); root.remove();
  resetOpenAppsForTest(); resetTrailForTest(); layout.value = { mode: 1, items: [] }; savedLayouts.value = []; toasts.value = [];
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("the cards", () => {
  it("are the open apps, the last used first, with the one before this marked", () => {
    show();
    expect(cards()).toEqual(["builder", "canvas", "notes"]);
    expect(marked()).toBe("canvas");
  });
  it("Enter goes to the marked one and closes", () => {
    show(); key("Enter");
    expect(panes()).toEqual(["canvas"]);
    expect(switcherOpen.value).toBe(false);
  });
  it("the key goes on to the next card while it is up", () => {
    show(); act(() => switcherKey());
    expect(marked()).toBe("notes");
  });
  it("typing also finds an app that is not open", () => {
    show(); type("boa");
    expect(cards()).toEqual(["board"]);
    key("Enter");
    expect(panes()).toEqual(["board"]);
  });
  it("Delete closes the marked app", () => {
    show(); key("Delete");
    expect(cards()).toEqual(["builder", "notes"]);
  });
});

describe("side by side", () => {
  it("Space chooses the two sides, and the mark stays where it was put", () => {
    show(); key(" ");
    expect(marked()).toBe("canvas");
    key("End"); key(" ");
    expect(root.querySelector(".aps-tray-n")?.textContent).toBe("Canvas + Notes");
    key("Enter");
    expect(panes()).toEqual(["canvas", "notes"]);
    expect(layout.value.mode).toBe(2);
  });
  it("the line between them takes the arrow keys, and Open and keep keeps the widths", () => {
    show("canvas"); key("End"); key(" ");
    const grip = must(root.querySelector<HTMLElement>(".aps-grip"));
    for (let k = 0; k < 2; k++) act(() => { grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(grip.getAttribute("aria-valuetext")).toBe("60 / 40");
    press("Open and keep");
    expect(pairs.value.map((p) => [p.name, pairShare(p)])).toEqual([["Canvas + Notes", 0.6]]);
    expect(pairOnScreen.value?.share).toBe(0.6);
  });
  it("a kept pair opens again in one press", () => {
    show("canvas"); key("End"); key(" "); press("Open and keep");
    act(() => { render(null, root); openView({ appId: "builder" }); layout.value = { mode: 1, items: layout.value.items.filter((i) => i.appId === "builder") }; });
    show();
    act(() => must(root.querySelector<HTMLElement>(".aps-pair-go")).click());
    expect(panes()).toEqual(["canvas", "notes"]);
  });
  it("Shift+Enter puts the marked app beside the one in front", () => {
    show(); key("Enter", { shiftKey: true });
    expect(panes()).toEqual(["builder", "canvas"]);
  });
});

it("Back and Forward walk the places, and a new place ends what was ahead", () => {
  act(() => { wireTrail(); vi.advanceTimersByTime(DWELL_MS + 10); });
  for (const appId of ["notes", "board"]) act(() => { layout.value = { mode: 1, items: [{ id: `v-${appId}`, appId, viewId: "main", slot: "pane" }] }; vi.advanceTimersByTime(DWELL_MS + 10); });
  const go = (f: () => boolean) => { act(() => { f(); vi.advanceTimersByTime(DWELL_MS + 10); }); return panes()[0]; };
  expect(go(goBack)).toBe("notes");
  expect(go(goBack)).toBe("builder");
  expect(canGoBack.value).toBe(false);
  expect(go(goForward)).toBe("notes");
  act(() => { layout.value = { mode: 1, items: [{ id: "v-c", appId: "canvas", viewId: "main", slot: "pane" }] }; vi.advanceTimersByTime(DWELL_MS + 10); });
  expect(canGoForward.value).toBe(false);
});

describe("a frame drawn on its card", () => {
  const port = { left: 0, top: 0, right: 1000, bottom: 600 }, o = { x: 0, y: 0 };
  it("fills the card from its top", () => {
    expect(placeSmall({ left: 100, top: 50, right: 420, bottom: 250 }, port, 1280, 800, 8, o)).toEqual({ transform: "translate(100px, 50px) scale(0.25)", clip: "inset(0px 0px 0px 0px round 32px)" });
  });
  it("is cut where the list ends, and not drawn past it", () => {
    expect(placeSmall({ left: 100, top: 500, right: 420, bottom: 700 }, port, 1280, 800, 8, o)?.clip).toBe("inset(0px 0px 400px 0px round 32px)");
    expect(placeSmall({ left: 100, top: 700, right: 420, bottom: 900 }, port, 1280, 800, 8, o)).toBeNull();
  });
});
