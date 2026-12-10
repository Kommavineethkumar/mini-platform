import { describe, expect, it } from "vitest";
import * as geometry from "./geometry";
import { clearSeams, clipTo, fallbackSize, hasArea, hostTransform, overlaps, placeIn, sameGeom, zFor } from "./geometry";

const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });

/** Apply `translate(b) matrix(a,b,c,d,e,f)` with a transform origin to a local point, like CSS does. */
function apply(t: string, origin: string, px: number, py: number) {
  const tr = t.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/)!;
  const bx = Number(tr[1]), by = Number(tr[2]);
  const [ox, oy] = origin.split(" ").map((s) => parseFloat(s)) as [number, number];
  const m = t.match(/matrix\(([^)]+)\)/);
  const [a, b, c, d, e, f] = m ? m[1]!.split(",").map(Number) as [number, number, number, number, number, number] : [1, 0, 0, 1, 0, 0];
  // O + translate + M(p - O)
  const qx = px - ox, qy = py - oy;
  return { x: ox + bx + a * qx + c * qy + e, y: oy + by + b * qx + d * qy + f };
}

describe("placeIn", () => {
  it("places relative to the layer and rounds edges", () => {
    expect(placeIn(box(250.4, 90.6, 400.2, 300), box(0, 0, 1440, 900))).toEqual({ x: 250, y: 91, w: 401, h: 300 });
    expect(placeIn(box(260, 100, 50, 50), box(10, 20, 1000, 1000))).toEqual({ x: 250, y: 80, w: 50, h: 50 });
  });
  it("neighbouring slots stay flush", () => {
    const l = placeIn(box(10, 0, 300.5, 10), box(0, 0, 999, 999));
    const r = placeIn(box(310.5, 0, 300.5, 10), box(0, 0, 999, 999));
    expect(l.x + l.w).toBe(r.x);
  });
  it("a collapsed slot has no area", () => {
    expect(hasArea(placeIn(box(10, 10, 0, 300), box(0, 0, 9, 9)))).toBe(false);
    expect(hasArea({ x: 0, y: 0, w: 300, h: 200 })).toBe(true);
  });
});

describe("hostTransform", () => {
  it("is a plain translate without a lifted pane", () => {
    expect(hostTransform({ x: 12, y: 34, w: 100, h: 50 })).toEqual({ transform: "translate(12px, 34px)", origin: "0px 0px" });
    expect(hostTransform({ x: 1, y: 2, w: 3, h: 4 }, { box: { x: 0, y: 0, w: 1, h: 1 }, matrix: "none" }).transform).toBe("translate(1px, 2px)");
  });
  it("follows a dragged pane's transform around the pane's centre", () => {
    // Pane at (100,50) 400x300, body (slot) starts 30px below its top. Dragged by (40,-20) and rotated 90°.
    const pane = { x: 100, y: 50, w: 400, h: 300 };
    const slot = { x: 100, y: 80, w: 400, h: 270 };
    const matrix = "matrix(0, 1, -1, 0, 40, -20)";
    const t = hostTransform(slot, { box: pane, matrix });
    // Where the pane itself draws its point (100, 80) (slot's top-left): C + M(p - C) + translate.
    const cx = 300, cy = 200;
    const want = { x: cx + (0 * (100 - cx) + -1 * (80 - cy)) + 40, y: cy + (1 * (100 - cx) + 0 * (80 - cy)) - 20 };
    const got = apply(t.transform, t.origin, 0, 0);
    expect(got.x).toBeCloseTo(want.x, 5);
    expect(got.y).toBeCloseTo(want.y, 5);
    // The slot's bottom-right corner too.
    const want2 = { x: cx + -1 * (350 - cy) + 40, y: cy + 1 * (500 - cx) - 20 };
    const got2 = apply(t.transform, t.origin, 400, 270);
    expect(got2.x).toBeCloseTo(want2.x, 5);
    expect(got2.y).toBeCloseTo(want2.y, 5);
  });
  it("a pure translate of the pane moves the host by the same amount", () => {
    const t = hostTransform({ x: 10, y: 60, w: 200, h: 100 }, { box: { x: 10, y: 30, w: 200, h: 130 }, matrix: "matrix(1, 0, 0, 1, 25, 5)" });
    const got = apply(t.transform, t.origin, 0, 0);
    expect(got).toEqual({ x: 35, y: 65 });
  });
});

describe("stacking and helpers", () => {
  it("pane frames sit under every shell overlay, sidebar frames over the sidebar", () => {
    expect(zFor("pane")).toBeLessThan(3); // grips
    expect(zFor("pane")).toBeLessThan(20); // occlusion pictures
    expect(zFor("sidebar")).toBeGreaterThan(6); // the sidebar
    expect(zFor("sidebar")).toBeLessThan(20);
    expect(zFor("sheet")).toBeGreaterThan(45); // the sidebar sheet
    expect(zFor("lifted")).toBeGreaterThan(50); // a dragged pane
    expect(zFor("over")).toBeGreaterThan(4); // the tablet slide-over's own pane, over the grips and the pane under it
    expect(zFor("over")).toBeLessThan(zFor("sidebar"));
  });
  it("overlaps ignores hairlines", () => {
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 })).toBe(true);
  });
  it("fallback size is the main area, or a sane default", () => {
    expect(fallbackSize({ x: 238, y: 48, w: 1000, h: 800 })).toEqual({ x: 238, y: 48, w: 1000, h: 800 });
    expect(fallbackSize(null)).toEqual({ x: 0, y: 0, w: 960, h: 640 });
  });
  it("sameGeom compares everything that is written", () => {
    const g = { r: { x: 1, y: 2, w: 3, h: 4 }, t: "a", o: "b", z: 1 };
    expect(sameGeom(undefined, g)).toBe(false);
    expect(sameGeom(g, { ...g })).toBe(true);
    expect(sameGeom(g, { ...g, z: 7 })).toBe(false);
    expect(sameGeom(g, { ...g, r: { ...g.r, w: 9 } })).toBe(false);
  });
});

describe("frameRadius", () => {
  it("follows a bare pane's four live corners, collapsing to one value when they agree", () => {
    const { frameRadius } = geometry;
    expect(frameRadius({ radius: "14px", bare: true, tl: "14px", tr: "14px", br: "14px", bl: "14px" })).toBe("14px");
    expect(frameRadius({ radius: "14px", bare: true, tl: "14px", tr: "0px", br: "0px", bl: "14px" })).toBe("14px 0 0 14px");
    expect(frameRadius({ radius: "0px", bare: true, tl: "0px", tr: "0px", br: "0px", bl: "0px" })).toBe("0");
  });
  it("keeps only the bottom corners under a header, square where the pane meets a neighbour", () => {
    const { frameRadius } = geometry;
    // A first column: rounded outer corners, square on the seam.
    expect(frameRadius({ radius: "14px", bare: false, tl: "14px", tr: "0px", br: "0px", bl: "14px" })).toBe("0 0 0 14px");
    // A middle column, or a column over a dock: no corners at all.
    expect(frameRadius({ radius: "0px", bare: false, br: "0px", bl: "0px" })).toBe("0");
  });
  it("draws no corners over a lone view, whatever the pane says", () => {
    expect(geometry.frameRadius({ radius: "14px", bare: true, tl: "14px", tr: "14px", br: "14px", bl: "14px" }, true)).toBe("0");
  });
});

describe("onSheet", () => {
  const sheet = { x: 100, y: 50, w: 800, h: 600 };
  const square = { radius: "0px", bare: false, tl: "0px", tr: "0px", br: "0px", bl: "0px" };
  it("rounds only the slot corners that lie on the sheet's corners", () => {
    const { onSheet, frameRadius } = geometry;
    // A left column under its head: its bottom-left is the sheet's, its right edge is a seam.
    const left = onSheet(square, { x: 100, y: 110, w: 400, h: 540 }, sheet, "28px");
    expect(frameRadius(left)).toBe("0 0 0 28px");
    // A lone pane, one pixel off by rounding: both bottom corners.
    expect(frameRadius(onSheet(square, { x: 101, y: 110, w: 799, h: 539 }, sheet, "28px"))).toBe("0 0 28px 28px");
    // A bare pane filling the sheet: all four.
    expect(frameRadius(onSheet({ ...square, bare: true }, sheet, sheet, "28px"))).toBe("28px");
  });
  it("leaves the pane's corners alone off the sheet's corners, with no sheet, or on a square sheet", () => {
    const { onSheet } = geometry;
    const own = { radius: "10px", bare: false, br: "10px", bl: "10px" };
    expect(onSheet(own, { x: 100, y: 110, w: 400, h: 300 }, sheet, "28px")).toEqual({ ...own, tl: "10px", tr: "10px" });
    expect(onSheet(own, sheet, null, "28px")).toBe(own);
    expect(onSheet(own, sheet, sheet, "0px")).toBe(own);
  });
});

describe("placeIn keeps neighbours flush", () => {
  it("never leaves a sub-pixel gap or overlap between adjacent boxes on a 1 px seam", () => {
    const layer = box(0.3, 0, 1440, 900);
    for (const split of [400.25, 400.5, 400.75, 613.333]) {
      const a = placeIn(box(10.2, 50, split - 10.2, 600), layer);
      const seam = placeIn(box(split, 50, 1, 600), layer);
      const b = placeIn(box(split + 1, 50, 900 - split, 600), layer);
      expect(a.x + a.w).toBe(seam.x);
      expect(seam.x + seam.w).toBe(b.x);
    }
  });
});

describe("clipTo cuts a pane's frame to the stage", () => {
  const stage = { x: 64, y: 10, w: 316, h: 780 };
  it("leaves a slot inside the stage alone", () => {
    expect(clipTo({ x: 64, y: 10, w: 316, h: 400 }, stage)).toBeNull();
    expect(clipTo({ x: 64.3, y: 10, w: 316, h: 780.4 }, stage)).toBeNull();
    expect(clipTo({ x: 64, y: 694, w: 316, h: 444 }, null)).toBeNull();
  });
  it("cuts a stacked pane that runs past the stage's bottom (390: the paper reached the window's bottom)", () => {
    expect(clipTo({ x: 64, y: 694, w: 316, h: 444 }, stage)).toEqual({ box: { x: 64, y: 694, w: 316, h: 96 }, inset: "0px 0px 348px 0px" });
  });
  it("cuts a pane scrolled above the stage's top", () => {
    expect(clipTo({ x: 64, y: -90, w: 316, h: 300 }, stage)).toEqual({ box: { x: 64, y: 10, w: 316, h: 200 }, inset: "100px 0px 0px 0px" });
  });
});

describe("clearSeams keeps app pages off a wide seam", () => {
  // Poster at 1280: panes 269-774 and 775-1280 with the 1px gap at 774; the grip is 11px wide, centred on the gap.
  const grip = { x: 768.890625, y: 0, w: 11, h: 800 };
  const left = { x: 269, y: 72, w: 505, h: 728 };
  const right = { x: 775, y: 72, w: 505, h: 728 };

  it("trims both neighbours back to the 10px bar's edges", () => {
    expect(clearSeams(left, [grip], 10)).toEqual({ x: 269, y: 72, w: 500, h: 728 });
    expect(clearSeams(right, [grip], 10)).toEqual({ x: 779, y: 72, w: 501, h: 728 });
  });

  it("leaves slots alone at the shell's 1px seam, so classic and the other frames are unchanged", () => {
    expect(clearSeams(left, [grip], 1)).toBe(left);
    expect(clearSeams(right, [grip], 1)).toBe(right);
    expect(clearSeams(left, [], 10)).toBe(left);
  });

  it("ignores a seam that does not run along the slot", () => {
    expect(clearSeams(left, [{ ...grip, y: 900 }], 10)).toBe(left);
    expect(clearSeams({ x: 0, y: 72, w: 200, h: 728 }, [grip], 10)).toEqual({ x: 0, y: 72, w: 200, h: 728 });
  });
});
