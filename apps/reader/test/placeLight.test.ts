// @vitest-environment happy-dom
// Pins as places in the Reader, the light (design hub sidebar.html#places, "you land exactly there, with the paragraph lit";
// "PDFs (a page and rectangle)"): a spot kept with words selected in the page view keeps the box round them on their page, and
// going back to it in the document as it was lights that box for a moment, then fades it, only while Gravity is on. It only
// shows, and the person's own key, click, touch or wheel ends it at once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSpot, readPlaces, resolveSpot, spotAt, type PdfSpot } from "../src/place";
import {
  GRAVITY_COMMAND, PLACE_LIT_FADE_MS, PLACE_LIT_MS, endPlaceLight, gravityLab, isPageRect, lightPlace, placeLightShows, placeLights,
  rectOnPage, watchGravity, type PageRect,
} from "../src/placeLight";

const DOC = { size: 5000, mtime: 1000, pages: 5 };
const PAGE = { left: 100, top: 200, width: 600, height: 800 };
const LIT: PageRect = { page: 3, x: 0.1, y: 0.25, w: 0.5, h: 0.05, rot: 0 };
const spot = (lit?: PageRect | null, view: "page" | "reflow" = "page"): PdfSpot =>
  spotAt({ page: 3, y: 0.2, view }, { fit: "width", zoom: 1 }, DOC, "Durable queues keep every audit write", 10, lit);

describe("the rectangle a spot keeps", () => {
  it("is the box round the selection's lines on the page they start on, as fractions of the page", () => {
    const r = rectOnPage([
      { left: 160, top: 400, width: 300, height: 20 },
      { left: 130, top: 420, width: 400, height: 20 },
    ], PAGE, 3, 90);
    expect(r).toEqual({ page: 3, x: 0.05, y: 0.25, w: 0.6667, h: 0.05, rot: 90 });
  });

  it("does not save a stale selection when only the gap between selected lines is visible", () => {
    const left = { left: 200, top: 300, width: 50, height: 20 };
    const right = { left: 550, top: 300, width: 50, height: 20 };
    const gap = { left: 300, top: 280, width: 200, height: 100 };
    expect(rectOnPage([left, right], PAGE, 1, 0, gap)).toBeNull();
    const seeingRight = { ...gap, left: 500 };
    expect(rectOnPage([left, right], PAGE, 1, 0, seeingRight)).toEqual(rectOnPage([left, right], PAGE, 1, 0));
  });

  it("clips lines to the page, and keeps nothing when no line is on it, it is a stray click, or it is scrolled out of view", () => {
    // A line running off the page's right edge is cut at the edge; one on the next page is left out.
    expect(rectOnPage([{ left: 600, top: 300, width: 400, height: 20 }, { left: 120, top: 1100, width: 50, height: 20 }], PAGE, 1, 0))
      .toMatchObject({ x: 0.8333, w: 0.1667 });
    expect(rectOnPage([{ left: 0, top: 0, width: 50, height: 50 }], PAGE, 1, 0)).toBeNull();
    expect(rectOnPage([{ left: 200, top: 300, width: 0.5, height: 0.5 }], PAGE, 1, 0)).toBeNull();
    expect(rectOnPage([], PAGE, 1, 0)).toBeNull();
    expect(rectOnPage([{ left: 200, top: 300, width: 50, height: 20 }], { ...PAGE, width: 0 }, 1, 0)).toBeNull();
    // On screen in the pane, it is kept; scrolled away, the person is not there now, so it is not.
    const pane = { left: 0, top: 0, width: 1000, height: 600 };
    expect(rectOnPage([{ left: 200, top: 300, width: 50, height: 20 }], PAGE, 1, 0, pane)).not.toBeNull();
    expect(rectOnPage([{ left: 200, top: 700, width: 50, height: 20 }], PAGE, 1, 0, pane)).toBeNull();
  });

  it("is kept with a page view's spot only, and a stray one read back never costs the spot", () => {
    expect(spot(LIT).lit).toEqual(LIT);
    expect(spot(null).lit).toBeUndefined();
    expect(spot(LIT, "reflow").lit).toBeUndefined();
    expect(spot({ ...LIT, page: 9 }).lit).toBeUndefined(); // not a page of this document
    expect(isPageRect({ ...LIT, rot: 45 })).toBe(false);
    expect(isPageRect({ ...LIT, x: 0.8, w: 0.5 })).toBe(false);
    const stray = { ...spot(null), lit: { page: "x" } };
    expect(isSpot(stray)).toBe(true);
    expect(readPlaces({ v: 1, pins: [{ path: "a.pdf", title: "A", at: 1, spot: spot(LIT) }] }).pins[0]?.spot?.lit).toEqual(LIT);
  });
});

describe("when going back lights it", () => {
  it("only in the document as it was, for a page view's spot with a rectangle, on a page turned as it was", () => {
    const s = spot(LIT);
    const exact = resolveSpot(s, DOC);
    expect(placeLights(exact, s, 0)).toEqual(LIT);
    expect(placeLights(exact, s, 90)).toBeNull(); // turned another way now: the box would be in the wrong place
    expect(placeLights(resolveSpot(s, { ...DOC, mtime: 2000 }), s, 0)).toBeNull(); // the document changed under it
    expect(placeLights(exact, spot(null), 0)).toBeNull(); // only the top of the view: nothing was pointed at
    expect(placeLights(exact, { ...s, lit: { ...LIT, w: 2 } }, 0)).toBeNull();
  });
});

describe("the light", () => {
  const drawn: unknown[] = [];
  const draw = (l: unknown) => { drawn.push(l); };
  beforeEach(() => { vi.useFakeTimers(); drawn.length = 0; gravityLab.set(true); delete document.documentElement.dataset.motion; });
  afterEach(() => { endPlaceLight(true); gravityLab.set(false); vi.useRealTimers(); delete document.documentElement.dataset.motion; });

  it("shows for a moment, fades, then goes, and only shows", () => {
    lightPlace(LIT, draw);
    expect(drawn).toEqual([LIT]);
    expect(placeLightShows()).toBe(true);
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(drawn.at(-1)).toEqual({ ...LIT, out: true });
    vi.advanceTimersByTime(PLACE_LIT_FADE_MS);
    expect(drawn.at(-1)).toBeNull();
    expect(placeLightShows()).toBe(false);
  });

  it("goes at once on the person's key, click, touch or wheel, when Gravity goes off, and under reduced motion", () => {
    for (const ev of [new KeyboardEvent("keydown", { key: "j" }), new MouseEvent("mousedown"), new WheelEvent("wheel")]) {
      drawn.length = 0;
      lightPlace(LIT, draw);
      window.dispatchEvent(ev);
      expect(drawn).toEqual([LIT, null]);
      expect(placeLightShows()).toBe(false);
    }
    drawn.length = 0;
    lightPlace(LIT, draw);
    gravityLab.set(false);
    expect(drawn).toEqual([LIT, null]);

    gravityLab.set(true);
    document.documentElement.dataset.motion = "reduced";
    drawn.length = 0;
    lightPlace(LIT, draw);
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(drawn).toEqual([LIT, null]); // no fade: it simply goes
    // Nothing listens once it is gone.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j" }));
    expect(drawn).toEqual([LIT, null]);
  });

  it("a new light replaces the one before, and a view that went is not drawn in again", () => {
    const other: unknown[] = [];
    lightPlace(LIT, draw);
    lightPlace({ ...LIT, page: 4 }, (l) => { other.push(l); }, () => false);
    expect(drawn).toEqual([LIT, null]);
    vi.advanceTimersByTime(PLACE_LIT_MS + PLACE_LIT_FADE_MS);
    expect(other).toEqual([{ ...LIT, page: 4 }]);
  });
});

describe("the shell's word on the switch", () => {
  it("follows labs.gravity and nothing else", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = watchGravity({ on: (_ev, f) => { fn = f; return () => { fn = undefined; }; } });
    gravityLab.set(false);
    fn?.({ name: "view.params", args: { on: true } });
    expect(gravityLab.on).toBe(false);
    fn?.({ name: GRAVITY_COMMAND, args: { on: true } });
    expect(gravityLab.on).toBe(true);
    fn?.({ name: GRAVITY_COMMAND, args: { on: "yes" } });
    expect(gravityLab.on).toBe(false);
    off();
    expect(fn).toBeUndefined();
  });
});
