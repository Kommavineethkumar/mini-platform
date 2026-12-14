import { describe, expect, it } from "vitest";
import { OVERLAY_COORD_MAX, OVERLAY_RADIUS_MAX, OVERLAY_RECTS_MAX } from "@mini/types";
import { parseOverlayEvent, parseOverlayReport, placeAppRects } from "./appOverlay";

const box = { x: 10, y: 20, w: 100, h: 50 };

describe("parseOverlayReport: what an app may send", () => {
  it("takes finite boxes, defaults the radius and modal", () => {
    expect(parseOverlayReport({ rects: [{ ...box, r: 8 }, box] })).toEqual({ rects: [{ ...box, r: 8 }, { ...box, r: 0 }], modal: false });
    expect(parseOverlayReport({ rects: [box], modal: true })?.modal).toBe(true);
  });

  it("reads an empty list as a clear, and never modal without boxes", () => {
    expect(parseOverlayReport({ rects: [] })).toEqual({ rects: [], modal: false });
    expect(parseOverlayReport({ rects: [], modal: true })).toEqual({ rects: [], modal: false });
  });

  it("refuses anything malformed, whole", () => {
    for (const bad of [
      null, 7, "x", [], {}, { rects: "no" }, { rects: {} }, { rects: [null] }, { rects: [5] }, { rects: [box], modal: "yes" },
      { rects: [{ ...box, x: Number.NaN }] }, { rects: [{ ...box, y: Number.POSITIVE_INFINITY }] },
      { rects: [{ ...box, w: Number.NEGATIVE_INFINITY }] }, { rects: [{ ...box, h: "5" }] }, { rects: [{ x: 1, y: 1, w: 5 }] },
      { rects: [{ ...box, r: Number.NaN }] }, { rects: [{ ...box, r: -1 }] }, { rects: [{ ...box, r: "4" }] },
      // one bad box refuses the others too
      { rects: [box, { ...box, w: 0 }] },
    ]) expect(parseOverlayReport(bad)).toBeNull();
  });

  it("refuses empty, negative and oversized boxes", () => {
    expect(parseOverlayReport({ rects: [{ ...box, w: 0 }] })).toBeNull();
    expect(parseOverlayReport({ rects: [{ ...box, h: -4 }] })).toBeNull();
    expect(parseOverlayReport({ rects: [{ ...box, w: OVERLAY_COORD_MAX + 1 }] })).toBeNull();
    expect(parseOverlayReport({ rects: [{ ...box, x: OVERLAY_COORD_MAX + 1 }] })).toBeNull();
    expect(parseOverlayReport({ rects: [{ ...box, y: -OVERLAY_COORD_MAX - 1 }] })).toBeNull();
    expect(parseOverlayReport({ rects: [{ ...box, r: OVERLAY_RADIUS_MAX + 1 }] })).toBeNull();
    expect(parseOverlayReport({ rects: [{ ...box, x: -OVERLAY_COORD_MAX, w: OVERLAY_COORD_MAX, r: OVERLAY_RADIUS_MAX }] })).not.toBeNull();
  });

  it("refuses more boxes than the limit", () => {
    expect(parseOverlayReport({ rects: Array.from({ length: OVERLAY_RECTS_MAX }, () => box) })?.rects).toHaveLength(OVERLAY_RECTS_MAX);
    expect(parseOverlayReport({ rects: Array.from({ length: OVERLAY_RECTS_MAX + 1 }, () => box) })).toBeNull();
    expect(parseOverlayReport({ rects: Array.from({ length: 100_000 }, () => box) })).toBeNull();
  });
});

describe("parseOverlayEvent: who may send it", () => {
  const win = {};
  const data = { mini: 1, type: "overlay.rects", rects: [box] };
  it("takes the frame's own window, from a sandboxed or the host origin", () => {
    expect(parseOverlayEvent({ source: win, origin: "null", data }, win, "http://h")?.rects).toHaveLength(1);
    expect(parseOverlayEvent({ source: win, origin: "http://h", data }, win, "http://h")?.rects).toHaveLength(1);
  });
  it("ignores another window, another origin, no window and other messages", () => {
    expect(parseOverlayEvent({ source: {}, origin: "null", data }, win, "http://h")).toBeNull();
    expect(parseOverlayEvent({ source: win, origin: "http://evil", data }, win, "http://h")).toBeNull();
    expect(parseOverlayEvent({ source: null, origin: "null", data }, null, "http://h")).toBeNull();
    expect(parseOverlayEvent({ source: win, origin: "null", data: { ...data, mini: 2 } }, win)).toBeNull();
    expect(parseOverlayEvent({ source: win, origin: "null", data: { ...data, type: "occlude" } }, win)).toBeNull();
    expect(parseOverlayEvent({ source: win, origin: "null", data: "overlay.rects" }, win)).toBeNull();
  });
});

describe("placeAppRects: into the shell's viewport, inside the frame", () => {
  const frame = { left: 300, top: 40, width: 400, height: 300, scale: 1 };
  it("offsets by the frame's edge", () => {
    expect(placeAppRects([{ x: 10, y: 20, w: 100, h: 50, r: 8 }], frame)).toEqual([{ x: 310, y: 60, w: 100, h: 50, r: 8 }]);
  });
  it("scales by the frame's own scale", () => {
    expect(placeAppRects([{ x: 10, y: 20, w: 100, h: 50, r: 8 }], { ...frame, scale: 2 })).toEqual([{ x: 320, y: 80, w: 200, h: 100, r: 16 }]);
  });
  it("treats a bad scale as one", () => {
    for (const scale of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(placeAppRects([{ x: 10, y: 20, w: 100, h: 50, r: 0 }], { ...frame, scale })[0]).toMatchObject({ x: 310, y: 60, w: 100, h: 50 });
    }
  });
  it("clips to the frame on every side", () => {
    expect(placeAppRects([{ x: -50, y: -50, w: 1000, h: 1000, r: 0 }], frame)).toEqual([{ x: 300, y: 40, w: 400, h: 300, r: 0 }]);
    expect(placeAppRects([{ x: 350, y: 250, w: 200, h: 200, r: 0 }], frame)).toEqual([{ x: 650, y: 290, w: 50, h: 50, r: 0 }]);
  });
  it("drops a box with nothing inside the frame, so it cannot shield or uncover anything outside", () => {
    expect(placeAppRects([{ x: 500, y: 0, w: 50, h: 50, r: 0 }, { x: -80, y: 10, w: 80, h: 20, r: 0 }, { x: 0, y: 400, w: 50, h: 50, r: 0 }], frame)).toEqual([]);
  });
  it("keeps the radius within half the short side", () => {
    expect(placeAppRects([{ x: 0, y: 0, w: 40, h: 20, r: 1000 }], frame)[0]?.r).toBe(10);
  });
  it("gives nothing for a frame with no size", () => {
    expect(placeAppRects([{ x: 0, y: 0, w: 40, h: 20, r: 0 }], { ...frame, width: 0, height: 0 })).toEqual([]);
  });
});
