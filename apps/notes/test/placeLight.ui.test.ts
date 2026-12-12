// @vitest-environment happy-dom
// Gravity, Pins as places in Notes: the light itself (placeLight.ts), on a hand-made text box and preview.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gravityLab } from "../src/gravityFront";
import { readSpotPosition, showSpot } from "../src/placeView";
import { endPlaceLight, lightPlace, PLACE_LIT_FADE_MS, PLACE_LIT_MS } from "../src/placeLight";

const TEXT = "Title\n\n## Bulk\nFirst line.\nSecond line.\n\nLast part.";
const caretTop = (_ta: HTMLTextAreaElement, pos: number) => TEXT.slice(0, pos).split("\n").length * 20 - 20;
let ta: HTMLTextAreaElement;
let preview: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  gravityLab.set(true);
  document.body.innerHTML = "";
  ta = document.createElement("textarea");
  ta.value = TEXT;
  ta.style.lineHeight = "20px";
  ta.getBoundingClientRect = () => ({ left: 0, top: 100, right: 400, bottom: 400, width: 400, height: 300, x: 0, y: 100, toJSON() {} }) as DOMRect;
  preview = document.createElement("div");
  preview.innerHTML = '<h1 data-line="0" data-block-line="0">Title</h1><h2 data-line="2" data-block-line="2">Bulk</h2><p data-block-line="3">First line. Second line.</p><p data-block-line="6">Last part.</p>';
  document.body.append(ta, preview);
});
afterEach(() => { endPlaceLight(); gravityLab.set(false); vi.useRealTimers(); document.documentElement.removeAttribute("data-motion"); });

const box = () => document.querySelector<HTMLElement>(".notes-place-lit");
const lit = () => preview.querySelector("[data-place-lit]");
const pos = TEXT.indexOf("Second");

describe("going back to a note's place lights its paragraph", () => {
  it("lights the preview block and draws a box over the text box's lines, then fades both", () => {
    expect(lightPlace(TEXT, pos, pos, ta, preview, caretTop)).toBe(true);
    expect(lit()?.textContent).toBe("First line. Second line.");
    expect(lit()?.getAttribute("data-place-lit")).toBe("on");
    const b = box();
    if (!b) throw new Error("missing lit box");
    expect(b.getAttribute("aria-hidden")).toBe("true");
    // Lines 3 and 4 (20px each), from the text box's top at 100, two pixels out on each side.
    expect([b.style.top, b.style.height]).toEqual(["158px", "44px"]);
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(lit()?.getAttribute("data-place-lit")).toBe("out");
    expect(box()?.getAttribute("data-place-lit")).toBe("out");
    vi.advanceTimersByTime(PLACE_LIT_FADE_MS);
    expect(lit()).toBeNull();
    expect(box()).toBeNull();
  });

  it("goes at once with reduced motion", () => {
    document.documentElement.dataset.motion = "reduced";
    lightPlace(TEXT, pos, pos, ta, preview, caretTop);
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(lit()).toBeNull();
    expect(box()).toBeNull();
  });

  it("ends when the person types, and at once when Gravity goes off", () => {
    lightPlace(TEXT, pos, pos, ta, preview, caretTop);
    ta.dispatchEvent(new Event("input"));
    expect(box()?.getAttribute("data-place-lit")).toBe("out");
    vi.advanceTimersByTime(PLACE_LIT_FADE_MS);
    expect(box()).toBeNull();
    lightPlace(TEXT, pos, pos, ta, preview, caretTop);
    expect(lit()).not.toBeNull();
    gravityLab.set(false);
    expect(lit()).toBeNull();
    expect(box()).toBeNull();
  });

  it("a new light replaces the one before, and a paragraph scrolled out of the text box gets no box", () => {
    lightPlace(TEXT, pos, pos, ta, preview, caretTop);
    const far = (_ta: HTMLTextAreaElement, p: number) => caretTop(_ta, p) + 1000;
    expect(lightPlace(TEXT, TEXT.indexOf("Last"), TEXT.indexOf("Last"), ta, preview, far)).toBe(true);
    expect(box()).toBeNull();
    expect(preview.querySelectorAll("[data-place-lit]")).toHaveLength(1);
    expect(lit()?.textContent).toBe("Last part.");
  });

  it("lights nothing when neither view can show it", () => {
    ta.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
    expect(lightPlace(TEXT, pos, pos, ta, null, caretTop)).toBe(false);
    expect(box()).toBeNull();
  });
});

describe("remembering a point in a Notes preview", () => {
  const NOTE = "Start here.\n\nThe paragraph I want to return to.";
  const rect = (top: number) => ({ top } as DOMRect);
  const paragraphs = () => {
    preview.innerHTML = '<p data-block-line="0">Start here.</p><p data-block-line="2">The paragraph I want to return to.</p>';
    const [first, current] = preview.querySelectorAll("p");
    if (!first || !current) throw new Error("Expected two preview paragraphs");
    return [first, current] as const;
  };

  it("remembers the paragraph at the top of a scrolled note without headings", () => {
    const [first, current] = paragraphs();
    preview.scrollTop = 100;
    preview.getBoundingClientRect = () => rect(100);
    first.getBoundingClientRect = () => rect(0);
    current.getBoundingClientRect = () => rect(105);
    const offset = NOTE.indexOf("The paragraph");
    expect(readSpotPosition(NOTE, null, preview)).toEqual({ pos: offset, end: offset, view: true });
  });

  it("restores a saved paragraph in the preview itself, not the top or the app's outer frame", () => {
    const [first, current] = paragraphs();
    preview.scrollTop = 20;
    preview.getBoundingClientRect = () => rect(100);
    first.getBoundingClientRect = () => rect(80);
    current.getBoundingClientRect = () => rect(230);
    current.scrollIntoView = vi.fn();
    const offset = NOTE.indexOf("The paragraph");
    showSpot(NOTE, offset, offset, null, preview);
    expect(preview.scrollTop).toBe(150);
    expect(current.scrollIntoView).not.toHaveBeenCalled();
  });
});
