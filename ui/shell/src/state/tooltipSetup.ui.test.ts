// @vitest-environment happy-dom
// The shell's tooltip set-up (state/tooltipSetup.ts): kit mode everywhere, native-page obstacles only in the desktop window,
// read only when a tooltip is about to open.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { IconButton, TOOLTIP_REST_MS, setTooltipMode, setTooltipObstacles } from "@mini/kit";
import { installTooltips, nativePageRects } from "./tooltipSetup";

const here = dirname(fileURLToPath(import.meta.url));
afterEach(() => { setTooltipMode("native"); setTooltipObstacles(null); document.body.replaceChildren(); document.getElementById("mini-overlay-root")?.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

const frame = (native: boolean, r: { left: number; top: number; width: number; height: number }) => {
  const f = document.createElement("iframe");
  if (native) f.setAttribute("data-native", "");
  f.getBoundingClientRect = () => ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON() { return this; } }) as DOMRect;
  document.body.appendChild(f);
  return f;
};

describe("the shell's tooltip set-up", () => {
  it("lists the native pages' rects and nothing else", () => {
    frame(true, { left: 10, top: 80, width: 600, height: 500 });
    frame(false, { left: 0, top: 0, width: 5, height: 5 });
    expect(nativePageRects().map((r) => [r.left, r.top, r.width, r.height])).toEqual([[10, 80, 600, 500]]);
  });

  it("avoids only visible native frames without checkVisibility", () => {
    for (const state of ["visible", "parked", "covered", "hidden", "empty"]) {
      const f = frame(true, { left: 20, top: 48, width: state === "empty" ? 0 : 600, height: 400 });
      Object.defineProperty(f, "checkVisibility", { value: undefined });
      const host = document.createElement("div");
      host.className = "fl-host";
      if (state === "parked") host.dataset.hidden = "1";
      if (state === "covered") host.classList.add("fl-covered");
      if (state === "hidden") f.style.visibility = "hidden";
      document.body.appendChild(host);
      host.appendChild(f);
    }
    expect(nativePageRects().map(r => [r.left, r.top, r.width, r.height])).toEqual([[20, 48, 600, 400]]);
  });

  it("leaves out a parked native page, which keeps its last place but is not on screen", () => {
    vi.spyOn(HTMLElement.prototype, "checkVisibility").mockImplementation(function (this: HTMLElement) { return !this.closest("[data-hidden], .fl-covered"); });
    frame(true, { left: 10, top: 80, width: 600, height: 500 });
    for (const park of [(host: HTMLElement) => host.setAttribute("data-hidden", ""), (host: HTMLElement) => host.classList.add("fl-covered")]) {
      const host = document.createElement("div");
      document.body.appendChild(host);
      host.appendChild(frame(true, { left: 0, top: 44, width: 1000, height: 700 }));
      park(host);
    }
    expect(nativePageRects().map((r) => [r.left, r.top, r.width, r.height])).toEqual([[10, 80, 600, 500]]);
  });

  it("main.tsx switches to the kit tooltip once, at start-up, and only the desktop window gets obstacles", () => {
    const src = readFileSync(join(here, "..", "main.tsx"), "utf8");
    expect(src.match(/installTooltips\(/g)?.length).toBe(1);
    expect(src).toMatch(/installTooltips\(isDesktop\(\)\)/);
  });

  it.each([
    { desktop: true, x: 12, width: 1000, expected: [38, 12] },
    { desktop: true, x: 960, width: 1000, expected: [874, 12] },
    { desktop: true, x: 70, width: 160, expected: null },
    { desktop: false, x: 12, width: 1000, expected: [8, 40] },
  ])("top-bar tooltip placement at $x in a $width px window, desktop=$desktop", ({ desktop, x, width, expected }) => {
    vi.useFakeTimers();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    const root = document.createElement("div");
    document.body.appendChild(root);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("mini-tooltip") ? new DOMRect(0, 0, 80, 24) : new DOMRect(x, 14, 20, 20);
    });
    frame(true, { left: 0, top: 44, width: width / 2, height: 700 });
    frame(true, { left: width / 2, top: 44, width: width / 2, height: 700 });
    installTooltips(desktop);
    act(() => { render(h(IconButton, { icon: "plus", label: "Add" }), root); });
    const b = root.querySelector("button") as HTMLButtonElement;
    act(() => { b.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); });
    act(() => { vi.advanceTimersByTime(TOOLTIP_REST_MS); });
    const tip = document.querySelector<HTMLElement>('[role="tooltip"]');
    expect(tip ? [parseFloat(tip.style.left), parseFloat(tip.style.top)] : null).toEqual(expected);
    expect(b.getAttribute("title")).toBe(expected ? null : "Add");
    act(() => {
      if (x === 12) b.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
      else window.dispatchEvent(new Event("blur"));
    });
    expect(document.querySelector(".mini-tooltip")).toBeNull();
    expect(b.hasAttribute("title")).toBe(false);
    act(() => { render(null, root); });
    act(() => { vi.advanceTimersByTime(1000); });
  });
});
