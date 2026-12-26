// @vitest-environment happy-dom
// Typing into a sticky or a text box (textFit.ts): it grows to hold the words, easing taller and never shorter, at once
// with reduced motion; the editor's words sit where the board draws them; a double-click puts the caret where it
// pressed; Enter opens the editor on one selected sticky; and a new sticky takes the colour last given to a sticky.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FILL, defaultFillOf } from "../src/kinds";
import { FIT_MS, fitEase } from "../src/motion";
import { STICKY_COLOUR_KEY, recallStickyColour, rememberStickyColour } from "../src/stickyColour";
import { caretAt, editorLayout, endGrow, grownFor, growTo, heightFor, labelPad, linesOf, setEditorField, shapeHeightFor, shownHeight, sizeEditor } from "../src/textFit";
import { LINE, TEXT_SIZE } from "../src/textLayout";
import type { ShapeId } from "../src/model";
import { requireFixture } from "./fixtures/requireFixture";

/** Every letter 10 units wide: easy to reason about. */
const measure = (t: string) => t.length * 10;
const STEP = TEXT_SIZE * LINE;
const ID = "a:1" as ShapeId;

describe("how tall a box must be to hold its words", () => {
  it("leaves a sticky alone until its words need more room, then grows by whole lines", () => {
    expect(heightFor("sticky", "", 160, 160, measure)).toBe(160);
    expect(heightFor("sticky", "short words", 160, 160, measure)).toBe(160);
    const long = Array.from({ length: 20 }, () => "word").join(" ");
    const n = linesOf("sticky", long, 160, measure).length;
    expect(n).toBeGreaterThan(6);
    expect(heightFor("sticky", long, 160, 160, measure)).toBe(Math.ceil(n * STEP + labelPad(160) * 2));
  });

  it("counts wrapped lines in a text box, not only new lines, and never shrinks it", () => {
    const wraps = "one two three four five six seven eight";
    expect(heightFor("text", wraps, 100, 40, measure)).toBe(Math.ceil(linesOf("text", wraps, 100, measure).length * STEP) + 8);
    expect(heightFor("text", "a", 100, 300, measure)).toBe(300);
  });

  it("makes room for every line of a shape's label, by the same whole number over and under, and never less than it had", () => {
    const words = "check the stock and say how long it takes", lines = linesOf("rect", words, 120, measure).length;
    expect(lines).toBeGreaterThan(3);
    const h = shapeHeightFor("rect", words, 120, 80, measure);
    expect(h).toBeGreaterThanOrEqual(lines * STEP);
    expect(h - lines * STEP).toBeLessThan(16);
    expect(((h - 80) / 2) % 1).toBe(0);
    for (const text of ["", "short", "two short"]) expect(shapeHeightFor("rect", text, 120, 80, measure)).toBe(80);
    expect(shapeHeightFor("rect", words, 120, 400, measure)).toBe(400);
    // A diamond is as wide as its words only near its middle, so it needs more.
    expect(shapeHeightFor("diamond", words, 120, 80, measure)).toBeGreaterThanOrEqual(2 * lines * STEP);
  });
});

describe("the editor lines up with the drawn words", () => {
  it("centres a sticky's words as the board's label does", () => {
    const l = editorLayout("sticky", "hi", 160, 160, measure);
    expect(l.centre).toBe(true);
    expect(l.side).toBe(labelPad(160));
    // One line, centred: the line box sits half the spare height down, as render.ts `label` places its middle.
    expect(l.top).toBeCloseTo((160 - STEP) / 2);
  });

  it("starts a text box's words at its corner, lifted by the field's half leading", () => {
    const l = editorLayout("text", "hi", 200, 40, measure);
    expect(l).toEqual({ side: 0, top: -((LINE - 1) / 2) * TEXT_SIZE, centre: false });
  });
});

describe("where a double-click puts the caret", () => {
  it("goes between the letters nearest the press, on the line under it", () => {
    // A text box 100 wide: "hello world" wraps to "hello" and "world".
    expect(caretAt("text", "hello world", 100, 60, measure, { x: 21, y: 5 })).toBe(2);
    expect(caretAt("text", "hello world", 100, 60, measure, { x: 31, y: STEP + 5 })).toBe(6 + 3);
    // Past the end of the last line: after the last letter.
    expect(caretAt("text", "hello world", 100, 60, measure, { x: 500, y: 500 })).toBe(11);
  });

  it("follows a sticky's centred lines and its new lines", () => {
    const w = 160, h = 160, text = "ab\ncd", l = editorLayout("sticky", text, w, h, measure);
    const left = l.side + (w - l.side * 2 - 20) / 2;
    expect(caretAt("sticky", text, w, h, measure, { x: left + 11, y: l.top + STEP + 2 })).toBe(4);
    expect(caretAt("sticky", text, w, h, measure, { x: left - 30, y: l.top + 2 })).toBe(0);
  });

  it("is at the start of an empty box", () => {
    expect(caretAt("sticky", "", 160, 160, measure, { x: 80, y: 80 })).toBe(0);
  });
});

describe("the box growing while it is typed into", () => {
  afterEach(() => endGrow());

  it("eases from its height to the new one over a short time", () => {
    expect(fitEase(100, 140, 0)).toBe(100);
    const mid = requireFixture(fitEase(100, 140, FIT_MS / 2), "fit midpoint");
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(140);
    expect(fitEase(100, 140, FIT_MS)).toBeNull();
    expect(fitEase(140, 140, 0)).toBeNull();
  });

  it("is drawn easing taller, then at its new height, and is remembered for the text that made it", () => {
    growTo(ID, 160, 160, "a", 0, false);
    expect(shownHeight(ID, 0)).toEqual({ h: 160, easing: false });
    growTo(ID, 160, 200, "a longer text", 1000, false);
    const mid = requireFixture(shownHeight(ID, 1000 + FIT_MS / 2), "height midpoint");
    expect(mid.easing).toBe(true);
    expect(mid.h).toBeGreaterThan(160);
    expect(mid.h).toBeLessThan(200);
    expect(shownHeight(ID, 1000 + FIT_MS)).toEqual({ h: 200, easing: false });
    expect(grownFor(ID, "a longer text")).toBe(200);
    expect(grownFor(ID, "other text")).toBeNull();
    expect(shownHeight("a:2" as ShapeId, 0)).toBeNull();
  });

  it("says how much higher a shape that grows from its middle starts", () => {
    growTo(ID, 80, 80, "a", 0, true, true);
    expect(shownHeight(ID, 0)).toEqual({ h: 80, up: 0, easing: false });
    growTo(ID, 80, 120, "a few lines", 0, true, true);
    expect(shownHeight(ID, 0)).toEqual({ h: 120, up: 20, easing: false });
  });

  it("is there at once with reduced motion", () => {
    growTo(ID, 160, 160, "", 0, true);
    growTo(ID, 160, 220, "many lines", 10, true);
    expect(shownHeight(ID, 10)).toEqual({ h: 220, easing: false });
  });

  it("keeps the words still while the box catches up: the field never scrolls a new line into view", () => {
    const field = document.createElement("textarea");
    field.dataset.shape = ID;
    document.body.append(field);
    setEditorField(field);
    try {
      growTo(ID, 50, 50, "one line", 0, false);
      // A line typed past the bottom of the box: the browser scrolls the field to show the caret.
      field.scrollTop = 20;
      growTo(ID, 50, 71, "one line and a second one", 10, false);
      expect(field.scrollTop, "the first line does not lift").toBe(0);
      // Typing more on that line while the box is still easing taller: the same.
      field.scrollTop = 12;
      growTo(ID, 50, 71, "one line and a second one, longer", 20, false);
      expect(field.scrollTop).toBe(0);
      // Each paint sizes the field with the box and keeps it at the top.
      field.scrollTop = 8;
      sizeEditor(ID, 60);
      expect(field.style.height).toBe("60px");
      expect(field.scrollTop).toBe(0);
      // Another box's field is left alone.
      field.scrollTop = 8;
      sizeEditor("a:2" as ShapeId, 60);
      expect(field.scrollTop).toBe(8);
    } finally { setEditorField(null); field.remove(); }
  });

    it("is drawn from the board again once the editor closes", () => {
    growTo(ID, 160, 220, "x", 0, false);
    endGrow();
    expect(shownHeight(ID, 0)).toBeNull();
  });
});

describe("a new sticky's colour", () => {
  beforeEach(() => localStorage.removeItem(STICKY_COLOUR_KEY));
  afterEach(() => localStorage.removeItem(STICKY_COLOUR_KEY));

  it("is the usual one until a sticky is given another", () => {
    expect(recallStickyColour()).toBeNull();
    expect(DEFAULT_FILL.sticky).toEqual({ fill: "progress", stroke: "none" });
  });

  it("is the colour last given to a sticky on this device, and nothing else changes", () => {
    rememberStickyColour("ok");
    expect(localStorage.getItem(STICKY_COLOUR_KEY)).toBe("ok");
    expect(DEFAULT_FILL.sticky).toEqual({ fill: "ok", stroke: "none" });
    expect({ ...DEFAULT_FILL.sticky }).toEqual({ fill: "ok", stroke: "none" });
    // What a graph import or export counts as a sticky's usual colour stays put.
    expect(defaultFillOf("sticky")).toEqual({ fill: "progress", stroke: "none" });
    expect(DEFAULT_FILL.rect).toEqual(defaultFillOf("rect"));
  });

  it("ignores a stored value that is not a colour", () => {
    localStorage.setItem(STICKY_COLOUR_KEY, "chartreuse");
    expect(recallStickyColour()).toBeNull();
    rememberStickyColour("none");
    expect(localStorage.getItem(STICKY_COLOUR_KEY)).toBe("chartreuse");
  });
});
