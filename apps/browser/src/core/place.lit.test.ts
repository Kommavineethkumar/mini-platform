// @vitest-environment happy-dom
// Pins as places, the paragraph pointed at and the paragraph lit (design hub sidebar.html#places: "click a paragraph, press Pin
// this place, scroll away, then click the pin: you land exactly there, with the paragraph lit"). The page scripts run in a page
// made in happy-dom, which lays nothing out, so where the person pointed is given by a stand-in for `elementFromPoint`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureSpotScript, isSpot, PLACE_LIT_ATTR, PLACE_LIT_FADE_MS, PLACE_LIT_MS, pagePoint, readSpot, restoreSpotScript, type Spot } from "./place";

const indirectEval = Reflect.get(globalThis, "eval") as (s: string) => unknown;
const run = (script: string): unknown => indirectEval(script);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a spot"); return v; };
const page = (html: string) => { document.body.innerHTML = html; };
const ARTICLE = `
  <h1>Bulk API</h1>
  <p id="retries">Retries: the client sends the whole batch again.</p>
  <ul><li><p id="partial">Partial failures are listed per item.</p></li></ul>
  <div id="bare"><span>ok</span></div>`;
const lights = () => document.querySelectorAll(`[${PLACE_LIT_ATTR}]`);
const pointAt = (el: Element | null) => vi.spyOn(document, "elementFromPoint").mockReturnValue(el);

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = "";
  document.querySelectorAll(`[${PLACE_LIT_ATTR}]`).forEach((n) => { n.remove(); });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("keeping the paragraph the person pointed at", () => {
  it("keeps the block under the point, marked as picked, not the one at the top of the view", () => {
    page(ARTICLE);
    const at = pointAt(document.querySelector("#partial"));
    const spot = must(readSpot(run(captureSpotScript({ x: 120, y: 340 })), 5));
    expect(at).toHaveBeenCalledWith(120, 340);
    expect(spot).toMatchObject({ near: "Partial failures are listed per item.", nearTop: 0, pick: true, at: 5 });
  });

  it("a word inside the paragraph counts as the paragraph", () => {
    page(`<p>Note: <em>Partial failures</em> are listed per item.</p>`);
    pointAt(document.querySelector("em"));
    expect(readSpot(run(captureSpotScript({ x: 1, y: 1 })), 1)).toMatchObject({ near: "Note: Partial failures are listed per item.", pick: true });
  });

  it("with nothing that has words under the point, it keeps where the page is, as without a point", () => {
    page(ARTICLE);
    pointAt(document.querySelector("#bare span"));
    const spot = must(readSpot(run(captureSpotScript({ x: 1, y: 1 })), 1));
    expect(spot.pick).toBeUndefined();
    pointAt(null);
    expect(must(readSpot(run(captureSpotScript({ x: 1, y: 1 })), 1)).pick).toBeUndefined();
  });

  it("a point that is not a point is left out of the script", () => {
    expect(pagePoint({ x: 12.4, y: -3 })).toEqual({ x: 12, y: 0 });
    expect(pagePoint({ x: Number.NaN, y: 1 })).toBeNull();
    expect(pagePoint("12,4")).toBeNull();
    expect(captureSpotScript({ x: "1);alert(1" as unknown as number, y: 1 })).toContain("AT=null");
  });

  it("pick is kept only with its block, and a kept spot with a stray pick is not a spot", () => {
    expect(readSpot({ x: 0, y: 0, pick: true }, 1)).toEqual({ x: 0, y: 0, at: 1 });
    expect(must(readSpot({ x: 0, y: 0, near: "Partial failures", nearTop: 4, pick: "yes" }, 1)).pick).toBeUndefined();
    expect(isSpot({ x: 0, y: 0, at: 1, near: "Partial failures", nearTop: 4, pick: true })).toBe(true);
    expect(isSpot({ x: 0, y: 0, at: 1, pick: true })).toBe(false);
    expect(isSpot({ x: 0, y: 0, at: 1, near: "Partial failures", nearTop: 4, pick: 1 })).toBe(false);
  });
});

describe("going back lights the paragraph", () => {
  const spot = (extra: Partial<Spot>): Spot => ({ x: 0, y: 0, at: 1, ...extra });

  it("lights the paragraph that was pointed at, then fades it and takes it away", () => {
    vi.useFakeTimers();
    page(ARTICLE);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const r = run(restoreSpotScript(spot({ near: "Retries: the client sends", nearTop: 200, pick: true }), false, true));
    expect(r).toMatchObject({ near: "found", moved: false, lit: true });
    expect(lights()).toHaveLength(1);
    const host = lights()[0] as HTMLElement;
    expect(host.getAttribute("aria-hidden")).toBe("true");
    expect(host.style.pointerEvents).toBe("none");
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(lights()).toHaveLength(1); // fading
    vi.advanceTimersByTime(PLACE_LIT_FADE_MS);
    expect(lights()).toHaveLength(0);
  });

  it("lights the paragraph that holds a kept passage, and a second return replaces the first light", () => {
    page(ARTICLE);
    const sel = spot({ sel: "Partial failures are listed per item." });
    expect(run(restoreSpotScript(sel, false, true))).toMatchObject({ sel: "found", lit: true });
    expect(run(restoreSpotScript(sel, false, true))).toMatchObject({ lit: true });
    expect(lights()).toHaveLength(1);
  });

  it("never lights the block that only sat at the top of the view", () => {
    page(ARTICLE);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    expect(run(restoreSpotScript(spot({ near: "Retries: the client sends", nearTop: 0 }), false, true))).toMatchObject({ near: "found", lit: false });
    expect(lights()).toHaveLength(0);
  });

  it("lights nothing when the spot moved, or without the switch", () => {
    page(ARTICLE);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    expect(run(restoreSpotScript(spot({ sel: "A passage the page lost", near: "Retries: the client sends", nearTop: 0, pick: true }), true, true))).toMatchObject({ moved: true, lit: false });
    expect(run(restoreSpotScript(spot({ near: "Retries: the client sends", nearTop: 0, pick: true }), false, false))).toMatchObject({ moved: false, lit: false });
    expect(lights()).toHaveLength(0);
  });

  it("with reduced motion the light does not fade: it goes at once when its time is up", () => {
    vi.useFakeTimers();
    page(ARTICLE);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: q.includes("reduce"), media: q } as unknown as MediaQueryList));
    run(restoreSpotScript(spot({ near: "Retries: the client sends", nearTop: 0, pick: true }), false, true));
    expect(lights()).toHaveLength(1);
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(lights()).toHaveLength(0);
  });

  it("the page's own text is left as it was", () => {
    page(ARTICLE);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const before = document.body.innerHTML;
    run(restoreSpotScript(spot({ near: "Retries: the client sends", nearTop: 0, pick: true }), false, true));
    expect(document.body.innerHTML).toBe(before);
  });
});
