// @vitest-environment happy-dom
// Flow TAB-21 (frame/sidebar/Tape.tsx): while the film scrolls, a chip at its top says the time of the frame being passed,
// and it goes once the film is still.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TAPE_KEY } from "../../state/deskTape";
import { __resetTapeForTests } from "../../state/deskTapeStore";
import { labTape } from "../../state/labs";
import type { ViewItem } from "../../state/layout";
import { apps, focusedId, layout, winW } from "../../state/store";
import { PASSING_MS, TapeList } from "./Tape";

/** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (d: number, hh: number, m = 0) => new Date(2026, 11, d, hh, m).getTime();
const pane = (col: number, appId: string, name: string) => ({ col, appId, viewId: "main", app: name });
const MOMENTS = [
  { id: "y", at: at(8, 16, 10), until: at(8, 16, 40), mode: 1, weights: [1], workspace: "", panes: [pane(0, "term", "Terminal")] },
  { id: "a", at: at(9, 10), until: at(9, 11), mode: 1, weights: [1], workspace: "", panes: [pane(0, "notes", "Notes")] },
  { id: "c", at: at(9, 14, 30), until: at(9, 14, 50), mode: 1, weights: [1], workspace: "", panes: [pane(0, "term", "Terminal")] },
];

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  root = document.createElement("div");
  root.style.overflowY = "auto";
  document.body.appendChild(root);
  localStorage.clear();
  localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: MOMENTS }));
  winW.value = 1400;
  apps.value = [app("notes", "Notes"), app("term", "Terminal")];
  layout.value = { mode: 1, items: [v("t", "term")] };
  focusedId.value = "t";
  __resetTapeForTests();
  labTape.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); labTape.value = false; __resetTapeForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Lay the frames out as if scrolled: each frame's bottom edge, top first; the scroller's top is at 100. */
function lay(bottoms: number[]) {
  vi.spyOn(root, "getBoundingClientRect").mockReturnValue({ top: 100, bottom: 400, left: 0, right: 200, width: 200, height: 300, x: 0, y: 100, toJSON: () => ({}) } as DOMRect);
  [...root.querySelectorAll<HTMLElement>("[data-at]")].forEach((f, i) => {
    vi.spyOn(f, "getBoundingClientRect").mockReturnValue({ top: (bottoms[i] ?? 0) - 40, bottom: (bottoms[i] ?? 0), left: 0, right: 200, width: 200, height: 40, x: 0, y: (bottoms[i] ?? 0) - 40, toJSON: () => ({}) } as DOMRect);
  });
}
const scroll = () => act(() => { root.dispatchEvent(new Event("scroll")); });
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

describe("the passing chip on the film", () => {
  it("is not there while the film is still", () => {
    act(() => render(h(TapeList, {}), root));
    expect(root.querySelector(".tp-when")).toBeNull();
  });

  it("says the time of the first frame still in view, the day for another day, and goes when the film stops", () => {
    act(() => render(h(TapeList, {}), root));
    // Newest first: 14:30, 10:00, then yesterday's 16:10. The 14:30 frame has scrolled out above the top.
    lay([90, 140, 180]);
    scroll();
    const chip = must(root.querySelector<HTMLElement>(".tp-when"));
    expect(chip.getAttribute("aria-hidden")).toBe("true");
    expect(chip.textContent).toBe(clock(at(9, 10)));
    lay([20, 60, 130]);
    scroll();
    expect(root.querySelector(".tp-when")?.textContent).toBe(`Yesterday ${clock(at(8, 16, 10))}`);
    act(() => { vi.advanceTimersByTime(PASSING_MS + 10); });
    expect(root.querySelector(".tp-when")).toBeNull();
  });

  it("stops listening when the Tape goes", () => {
    act(() => render(h(TapeList, {}), root));
    act(() => render(null, root));
    lay([]);
    scroll();
    expect(root.querySelector(".tp-when")).toBeNull();
  });
});
