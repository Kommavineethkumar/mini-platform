// @vitest-environment happy-dom
// The tiles follow a dragged window at once, and glide when the widget catalog comes in beside them.
import { afterEach, expect, it, vi } from "vitest";
import { GridCtl } from "../src/ui/gridctl";
import type { Store } from "../src/store";

let width = 1000, resized: () => void = () => {};
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; width = 1000; delete document.documentElement.dataset.motion; });

function grid() {
  vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
  const box = document.body.appendChild(document.createElement("div"));
  Object.defineProperty(box, "clientWidth", { get: () => width });
  const ctl = new GridCtl({} as Store);
  ctl.attach(box);
  return { box, ctl };
}

it("glides when a panel takes room beside the grid", () => {
  const { box, ctl } = grid();
  width = 696; resized();
  expect(box.classList.contains("noanim")).toBe(false);
  expect(ctl.metrics().width).toBe(696);
  ctl.detach();
});

it("follows the window at once, and a scroll bar too", () => {
  const { box, ctl } = grid();
  vi.stubGlobal("innerWidth", window.innerWidth - 300);
  width = 700; resized();
  expect(box.classList.contains("noanim")).toBe(true);
  box.classList.remove("noanim");
  width = 688; resized();
  expect(box.classList.contains("noanim")).toBe(true);
  ctl.detach();
});

it("takes its places at once with reduced motion", () => {
  const { box, ctl } = grid();
  document.documentElement.dataset.motion = "reduced";
  width = 696; resized();
  expect(box.classList.contains("noanim")).toBe(true);
  ctl.detach();
});
