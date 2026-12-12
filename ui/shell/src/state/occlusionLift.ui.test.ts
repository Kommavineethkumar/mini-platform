// @vitest-environment happy-dom
// The overlay boxes a lifted shell reports (CONTRACT § 5): which elements count, where they are, and whether a
// backdrop or the focus makes the overlay modal or keyboard-owning. happy-dom has no layout, so each element's box is
// set by hand.
import { afterEach, describe, expect, it } from "vitest";
import { backdropHeld, liftable, measureOverlays, occlude } from "./occlusion";

function el(cls: string, box: { x: number; y: number; w: number; h: number } | null, radius = ""): HTMLElement {
  const e = document.createElement("div");
  e.className = cls;
  if (radius) e.style.borderTopLeftRadius = radius;
  const b = box ?? { x: 0, y: 0, w: 0, h: 0 };
  e.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(e);
  return e;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("measureOverlays", () => {
  it("is empty with nothing open", () => {
    expect(measureOverlays(document, null)).toEqual({ rects: [], modal: false, keyboard: false });
  });

  it("reports each open surface with its corner radius, and skips closed ones and other elements", () => {
    el("mini-menu", { x: 10.123, y: 20, w: 200, h: 120 }, "10px");
    el("mini-toast", { x: 500, y: 600, w: 300, h: 44 });
    el("mini-dialog", null); // display: none
    el("palette standalone", { x: 0, y: 0, w: 100, h: 100 }); // its own window, never over a page
    el("pane", { x: 0, y: 0, w: 800, h: 600 });
    const r = measureOverlays(document, null);
    expect(r.rects).toEqual([{ x: 10.12, y: 20, w: 200, h: 120, r: 10 }, { x: 500, y: 600, w: 300, h: 44, r: 0 }]);
    expect(r.modal).toBe(false);
    expect(r.keyboard).toBe(false);
  });

  it("keeps the page live under Lasso, the activity island and the floating sidebar on lift-capable desktops", () => {
    const release = ["lasso", "island", "sidebar-sheet"].map(occlude);
    try {
      expect(liftable.value).toBe(true);
      const boxes = ["ls", "island-card", "sidebar sheet"].map((cls, i) => el(cls, { x: i * 100, y: 0, w: 90, h: 80 }));
      expect(measureOverlays(document, null).rects.map(r => r.x)).toEqual([0, 100, 200]);
      expect(measureOverlays(document, boxes[0] ?? null)).toMatchObject({ modal: false, keyboard: true });
      for (const cls of ["isl-scrim", "sb-scrim"]) {
        const scrim = el(cls, { x: 0, y: 0, w: 800, h: 600 });
        expect(measureOverlays(document, null)).toMatchObject({ modal: true, keyboard: true });
        scrim.remove();
      }
    } finally { for (const drop of release) drop(); }
  });

  it("remeasures during a slide and stops for an idle or continuously animating surface", () => {
    const sheet = el("sidebar sheet", { x: 0, y: 8, w: 220, h: 600 });
    let iterations = 1;
    let next = 0;
    const schedule = () => { next++; };
    Object.defineProperty(sheet, "getAnimations", { value: () => [{ playState: "running", effect: { getTiming: () => ({ iterations }) } }] });
    measureOverlays(document, null, schedule);
    expect(next).toBe(1);
    iterations = Infinity;
    measureOverlays(document, null, schedule);
    expect(next).toBe(1);
  });

  it("a visible backdrop makes it modal, which also takes the keyboard", () => {
    el("mini-scrim", { x: 0, y: 0, w: 800, h: 600 });
    el("mini-dialog", { x: 200, y: 100, w: 400, h: 300 });
    expect(measureOverlays(document, null)).toMatchObject({ modal: true, keyboard: true });
  });

  it("a hidden backdrop does not", () => {
    el("mini-menu-backdrop", null);
    expect(measureOverlays(document, null).modal).toBe(false);
  });

  it("the focus inside a box takes the keyboard without making it modal", () => {
    const pop = el("collab-pop", { x: 0, y: 0, w: 280, h: 200 });
    const input = document.createElement("input");
    pop.appendChild(input);
    expect(measureOverlays(document, input)).toMatchObject({ modal: false, keyboard: true });
    expect(measureOverlays(document, document.body).keyboard).toBe(false);
  });

  it("reports at most 64 boxes", () => {
    for (let i = 0; i < 70; i++) el("mini-toast", { x: i, y: 0, w: 10, h: 10 });
    expect(measureOverlays(document, null).rects.length).toBe(64);
  });
});

// The address dropdown now holds the backdrop kind and draws a click shield (`.bb-shield`) over the page under its panel, so the desktop keeps
// the page live and routes every click outside the panel to the shell: modal is true (it was false when the dropdown had no shield).
it("keeps the page live under the hosted Browser address box: its click shield makes the overlay modal and it owns the keyboard", () => {
  const address = el("bb-addr", { x: 300, y: 6, w: 560, h: 208 });
  const input = document.createElement("input");
  address.appendChild(input);
  const release = occlude("address-backdrop");
  try {
    expect(liftable.value).toBe(true);
    expect(backdropHeld.value).toBe(true);
    // Without the shield in the page the hold would report nothing modal: the shield is what the desktop reads.
    expect(measureOverlays(document, input)).toEqual({
      rects: [{ x: 300, y: 6, w: 560, h: 208, r: 0 }], modal: false, keyboard: true,
    });
    const shield = el("bb-shield", { x: 0, y: 48, w: 1200, h: 752 });
    expect(measureOverlays(document, input)).toEqual({
      rects: [{ x: 300, y: 6, w: 560, h: 208, r: 0 }], modal: true, keyboard: true, // the shield is no box of its own, and starts below the band (y 48)
    });
    expect(measureOverlays(document, document.body).keyboard).toBe(true); // modal: the shell owns the keyboard
    shield.remove();
    expect(measureOverlays(document, document.body).keyboard).toBe(false);
    const releaseLayout = occlude("layout");
    try { expect(liftable.value).toBe(false); }
    finally { releaseLayout(); }
    expect(liftable.value).toBe(true);
  } finally { release(); }
  expect(liftable.value).toBe(false);
});
