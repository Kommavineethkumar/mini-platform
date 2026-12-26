// @vitest-environment happy-dom
// The edge glides to a width set by a key or a double-click on the grip; the width itself is set at once, and a drag stays 1:1.
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sidebarResizing, sidebarWidth } from "../../state/store";
import { sidebarWidthPx, stepSidebarWidth, useSidebarWidthVar } from "./widthVar";

let root: HTMLElement;
let frames: FrameRequestCallback[] = [];
let now = 1000;
const tick = (ms: number) => { now += ms; const run = frames; frames = []; for (const f of run) f(now); };
const edge = () => (root.firstElementChild as HTMLElement).style.getPropertyValue("--sbw");
function Shell() {
  const ref = useRef<HTMLDivElement>(null);
  useSidebarWidthVar(ref, true);
  return h("div", { ref, class: "shell", style: { "--sbw": sidebarWidthPx() } as any });
}

beforeEach(() => {
  document.documentElement.dataset.motion = "full";
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  sidebarWidth.value = 320; sidebarResizing.value = false;
  root = document.createElement("div"); document.body.append(root);
  act(() => render(h(Shell, {}), root));
  frames = [];
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete document.documentElement.dataset.motion; vi.unstubAllGlobals(); });

it("glides to the width that was set, and keeps the way there through a render", () => {
  stepSidebarWidth(274);
  expect(sidebarWidth.value).toBe(274); expect(edge()).toBe("320px");
  tick(0); tick(70);
  const half = Number.parseFloat(edge());
  expect(half).toBeLessThan(320); expect(half).toBeGreaterThan(274); expect(sidebarWidthPx()).toBe(`${half}px`);
  tick(200);
  expect(edge()).toBe("274px"); expect(sidebarWidthPx()).toBe("274px"); expect(frames).toHaveLength(0);
});

it("a second press carries on from where the edge is", () => {
  stepSidebarWidth(274); tick(0); tick(70);
  const at = edge();
  stepSidebarWidth(320);
  expect(edge()).toBe(at);
  tick(0); tick(200);
  expect(edge()).toBe("320px");
});

it("a width that is dragged or set by anything else is there at once, also on the way", () => {
  sidebarWidth.value = 300;
  expect(edge()).toBe("300px");
  stepSidebarWidth(274); tick(0); tick(70);
  sidebarWidth.value = 240;
  expect(edge()).toBe("240px"); expect(frames).toHaveLength(0);
});

it("does not glide with less motion", () => {
  for (const level of ["reduced", "off"]) {
    document.documentElement.dataset.motion = level === "off" ? "reduced" : level;
    document.documentElement.toggleAttribute("data-motion-off", level === "off");
    stepSidebarWidth(level === "off" ? 320 : 274);
    expect(edge()).toBe(level === "off" ? "320px" : "274px");
  }
  document.documentElement.removeAttribute("data-motion-off");
});
