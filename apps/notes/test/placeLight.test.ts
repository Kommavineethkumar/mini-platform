// Gravity, Pins as places in Notes: which returns light the paragraph, and which lines make that paragraph (placeLight.ts).
import { describe, expect, it } from "vitest";
import { isSpot, resolveSpot, spotAt } from "../src/place";
import { litRange, placeLights } from "../src/placeLight";

const NOTE = "Queue notes\nIntro.\n\n## Ring buffers\nA ring buffer drops the oldest entry when full.\nWriters never block.\n\n## Durable queues\nFsync every batch of 64 entries.\nMore words here.";
const at = (t: string, w: string) => t.indexOf(w);
const slice = (t: string, r: { from: number; to: number }) => t.slice(r.from, r.to);

describe("the paragraph a place lights", () => {
  it("is the run of lines around the spot, with no blank line between", () => {
    expect(slice(NOTE, litRange(NOTE, at(NOTE, "Writers")))).toBe("A ring buffer drops the oldest entry when full.\nWriters never block.");
    expect(slice(NOTE, litRange(NOTE, at(NOTE, "More words")))).toBe("Fsync every batch of 64 entries.\nMore words here.");
  });

  it("stops at a heading, and a heading is a paragraph of its own", () => {
    expect(slice(NOTE, litRange(NOTE, at(NOTE, "Durable")))).toBe("## Durable queues");
    expect(slice(NOTE, litRange(NOTE, at(NOTE, "Fsync")))).not.toContain("##");
  });

  it("covers every paragraph a selection runs over, and stays inside the text", () => {
    expect(slice(NOTE, litRange(NOTE, at(NOTE, "Intro"), at(NOTE, "drops")))).toBe("Queue notes\nIntro.\n\n## Ring buffers\nA ring buffer drops the oldest entry when full.\nWriters never block.");
    expect(litRange("", 0)).toEqual({ from: 0, to: 0 });
    expect(slice(NOTE, litRange(NOTE, 99_999))).toBe("Fsync every batch of 64 entries.\nMore words here.");
  });
});

describe("which returns light", () => {
  it("a spot found by its words, under its heading or where the words are now", () => {
    const s = spotAt(NOTE, at(NOTE, "Writers"));
    const r = resolveSpot(NOTE, s);
    expect(r).toMatchObject({ found: "exact", words: true });
    expect(placeLights(r, s)).toBe(true);
    const renamed = NOTE.replace("## Ring buffers", "## Circular buffers");
    const n = resolveSpot(renamed, s);
    expect(n.found).toBe("near");
    expect(placeLights(n, s)).toBe(true);
  });

  it("never a spot that moved, fell back to its heading or to the top of the note", () => {
    const s = spotAt(NOTE, at(NOTE, "Writers"));
    const heading = resolveSpot(NOTE.replace("A ring buffer drops the oldest entry when full.\nWriters never block.", "Rewritten."), s);
    expect(heading.found).toBe("heading");
    expect(placeLights(heading, s)).toBe(false);
    const gone = NOTE.replace("## Ring buffers\nA ring buffer drops the oldest entry when full.\nWriters never block.\n", "");
    expect(placeLights(resolveSpot(gone, s), s)).toBe(false);
    const top = spotAt("Shopping\nmilk", 0);
    const fallback = resolveSpot("Totally different", top);
    expect(fallback).toMatchObject({ pos: 0, found: "exact" });
    expect(fallback.words).toBeUndefined();
    expect(placeLights(fallback, top)).toBe(false);
  });

  it("never a spot that was only the top of the view, which is kept and read back as such", () => {
    const s = spotAt(NOTE, at(NOTE, "Fsync"), at(NOTE, "Fsync"), 5, true);
    expect(s.view).toBe(true);
    expect(isSpot(s)).toBe(true);
    expect(isSpot({ ...s, view: false })).toBe(false);
    expect("view" in spotAt(NOTE, at(NOTE, "Fsync"))).toBe(false);
    expect(placeLights(resolveSpot(NOTE, s), s)).toBe(false);
  });
});
