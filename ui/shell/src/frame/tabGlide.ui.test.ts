// @vitest-environment happy-dom
// The switcher over a narrow stage: the chosen tab's fill slides from the tab that had it (tabGlide.ts), only as the answer to a
// press, and nothing of it stays.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, markActed } from "@mini/kit";
import { useTabGlide } from "./tabGlide";

let root: HTMLElement, frames: string[];
function Strip({ on }: { on: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useTabGlide(ref, on);
  return h("div", { ref, class: "pane-switch" }, ["a", "b", "c"].map((k) => h("button", { key: k, role: "tab", "aria-selected": k === on, "data-k": k }, k)));
}
const show = (on: string) => act(() => render(h(Strip, { on }), root));
const strip = () => root.querySelector<HTMLElement>(".pane-switch");

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  root = document.createElement("div"); document.body.append(root);
  (HTMLElement.prototype as { animate?: unknown }).animate = (f: { transform: string }[]) => { frames.push(f[0]?.transform ?? ""); return { onfinish: null, cancel() {} }; };
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return "abc".indexOf(this.dataset.k ?? "a") * 100; });
  applyMotion("full");
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete (HTMLElement.prototype as { animate?: unknown }).animate; applyMotion("system"); vi.restoreAllMocks(); vi.useRealTimers(); });

it("slides from the tab that had it, and gives the tab its own fill back", () => {
  show("a");
  expect(frames).toEqual([]);
  markActed();
  show("c");
  expect(frames).toEqual(["translateX(-200px) scaleX(1)"]);
  expect([strip()?.querySelectorAll(".ps-mark").length, strip()?.hasAttribute("data-gliding")]).toEqual([1, true]);
  markActed();
  show("b"); // before the first came to rest
  expect(strip()?.querySelectorAll(".ps-mark")).toHaveLength(1);
  vi.advanceTimersByTime(800);
  expect([strip()?.querySelectorAll(".ps-mark").length, strip()?.hasAttribute("data-gliding")]).toEqual([0, false]);
});

it("stays put under reduced motion, and when nobody pressed anything", () => {
  show("a");
  applyMotion("reduced");
  markActed();
  show("b");
  applyMotion("full");
  vi.advanceTimersByTime(5000);
  vi.setSystemTime(Date.now() + 5000);
  const now = performance.now();
  vi.spyOn(performance, "now").mockReturnValue(now + 60_000);
  show("c");
  expect(frames).toEqual([]);
});
