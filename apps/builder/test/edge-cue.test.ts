// @vitest-environment happy-dom
// Visual pass at 390×800 and a third pane: Builder's tool row scrolled sideways and cut "Readiness" / "Bot" with no cue.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createRef, h, render } from "preact";
import { act } from "preact/test-utils";
import { markEdges, revealCurrent, useEdgeCue } from "../src/ui/edgeCue";

const strip = (scrollLeft: number, clientWidth: number, scrollWidth: number) => {
  const el = document.createElement("nav");
  Object.defineProperties(el, { scrollLeft: { value: scrollLeft }, clientWidth: { value: clientWidth }, scrollWidth: { value: scrollWidth } });
  markEdges(el);
  return [el.hasAttribute("data-more-start"), el.hasAttribute("data-more-end")];
};

describe("Builder tool row edge cue", () => {
  it("marks the ends that hide more tools", () => {
    expect(strip(0, 300, 520)).toEqual([false, true]);
    expect(strip(100, 300, 520)).toEqual([true, true]);
    expect(strip(220, 300, 520)).toEqual([true, false]);
    expect(strip(0, 600, 520)).toEqual([false, false]);
  });
  it("fades a marked end in the narrow layout", () => {
    const css = readFileSync(`${__dirname}/../src/styles.css`, "utf8");
    expect(css).toMatch(/\.bd-side\[data-more-end\] \{[^}]*mask-image/);
  });
});

describe("Builder tool row keeps the current tool in view", () => {
  // A 390px strip holding 520px of tabs; the current tab sits at [left, left+width) in strip coordinates at scroll 0.
  const rig = (scrollLeft: number, tabLeft: number, tabWidth = 70) => {
    const el = document.createElement("nav");
    const cur = document.createElement("button");
    cur.setAttribute("aria-current", "page");
    el.append(cur);
    let sl = scrollLeft;
    Object.defineProperties(el, { clientWidth: { value: 390 }, scrollWidth: { value: 520, configurable: true }, scrollLeft: { get: () => sl, set: (v: number) => { sl = v; } } });
    el.getBoundingClientRect = () => ({ left: 0, right: 390, width: 390, top: 0, bottom: 40, height: 40, x: 0, y: 0, toJSON() {} }) as DOMRect;
    cur.getBoundingClientRect = () => ({ left: tabLeft - sl, right: tabLeft + tabWidth - sl, width: tabWidth, top: 0, bottom: 40, height: 40, x: 0, y: 0, toJSON() {} }) as DOMRect;
    return { el, cur, left: () => sl };
  };
  it("scrolls a tool hidden at the right end into the clear, past the fade", () => {
    const t = rig(0, 400); // [400, 470) in a 390 strip
    revealCurrent(t.el);
    expect(t.left()).toBe(470 - (390 - 32)); // right edge sits 32px inside the strip
    expect(t.el.hasAttribute("data-more-start")).toBe(true);
  });
  it("scrolls a tool under the left fade into the clear", () => {
    const t = rig(130, 140); // 10px from the left edge, under the fade
    revealCurrent(t.el);
    expect(t.left()).toBe(140 - 32);
  });
  it("leaves the strip alone when the tool is already clear, or the strip does not scroll", () => {
    const a = rig(50, 150); revealCurrent(a.el); expect(a.left()).toBe(50);
    const b = rig(0, 20); Object.defineProperty(b.el, "scrollWidth", { value: 390 }); revealCurrent(b.el); expect(b.left()).toBe(0);
  });
  it("never scrolls past either end", () => {
    const t = rig(0, 5); revealCurrent(t.el); expect(t.left()).toBe(0);
    const u = rig(130, 500); revealCurrent(u.el); expect(u.left()).toBe(130);
  });
});

describe("Builder tool row that comes on screen later", () => {
  it("is marked once it shows, as when the code pages open from the chat", () => {
    const ref = createRef<HTMLElement>();
    const width = (name: "clientWidth" | "scrollWidth", px: number) => Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => px });
    const was = [Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"), Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth")];
    width("clientWidth", 300); width("scrollWidth", 520);
    const View = ({ open }: { open: boolean }) => { useEdgeCue(ref, "code", open); return open ? h("nav", { ref }) : null; };
    const root = document.createElement("div");
    act(() => { render(h(View, { open: false }), root); });
    act(() => { render(h(View, { open: true }), root); });
    expect(root.querySelector("nav")?.hasAttribute("data-more-end")).toBe(true);
    act(() => { render(null, root); });
    (["clientWidth", "scrollWidth"] as const).forEach((n, i) => { const d = was[i]; if (d) Object.defineProperty(HTMLElement.prototype, n, d); else Reflect.deleteProperty(HTMLElement.prototype, n); });
  });
});
