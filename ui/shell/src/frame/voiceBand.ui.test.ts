// @vitest-environment happy-dom
// While Voice owns the top band it covers all of it, so the shell's own bar underneath is gone as a whole: nothing in
// it shows through the glass, takes focus or is read out. It comes back the moment Voice folds away.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { takeover } from "./voice/hostState";
import { sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement;
const band = () => root.querySelector<HTMLElement>("header.topband")!;

beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); vi.stubGlobal("innerWidth", 1400);
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarSheet.value = false;
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => { takeover.value = "rest"; }); act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("leaves the bar alone at rest", () => {
  expect(band().hasAttribute("inert")).toBe(false);
  expect(band().getAttribute("aria-hidden")).toBeNull();
  expect(band().dataset.voice).toBeUndefined();
});

for (const mode of ["bar", "stage"] as const) {
  it(`takes the whole bar out while Voice is up (${mode})`, () => {
    act(() => { takeover.value = mode; });
    expect(band().dataset.voice).toBe("up");
    expect(band().getAttribute("aria-hidden")).toBe("true");
    expect(band().hasAttribute("inert")).toBe(true);
    // The sidebar button sits under the band too: it is inside the inert bar, not a live control behind the glass.
    expect(band().querySelector('[aria-label="Hide sidebar"]')!.closest("[inert]")).toBe(band());
    act(() => { takeover.value = "rest"; });
    expect(band().hasAttribute("inert")).toBe(false);
    expect(band().dataset.voice).toBeUndefined();
  });
}

it("hides the covered bar so its controls do not ghost through the Voice band", () => {
  const css = readFileSync(resolve(process.cwd(), "src/frame/voice/voice.css"), "utf8");
  const rule = /\.topband\[data-voice="up"\][^{]*\{([^}]*)\}/.exec(css);
  expect(rule?.[1]).toMatch(/visibility:\s*hidden/);
});
