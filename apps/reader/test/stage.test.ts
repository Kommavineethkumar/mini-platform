// The words on the pad while presenting (Labs, `labsPhonePresent`).
import { describe, expect, it } from "vitest";
import { PAD_LINE_MAX, parsePhonePad } from "@mini/types/phonePad";
import type { Excerpt } from "../src/study/model";
import { nextHeading, ownNotes, padOf, QUOTE_MAX, type Shown } from "../src/stage/pad";
import { modelOf } from "./labs-kit";

const card = (id: string, page: number, quote: string, note = "", extra: Partial<Excerpt> = {}): Excerpt =>
  ({ id, page, quote, note, rects: [], rot: 0, parent: null, chapter: "", hue: "amber", at: 1, ...extra });
const outline = [{ title: "Aims", page: 1, level: 1, source: "pdf" as const }, { title: "Methods", page: 3, level: 1, source: "pdf" as const }];
const shown = (over: Partial<Shown> = {}): Shown => ({ title: "Deal", page: 2, pages: 4, outline, model: null, excerpts: null, minutes: 0, black: false, ...over });

describe("the pad", () => {
  it("says where the talk is, with only what is true to press", () => {
    expect(padOf(shown())).toEqual({
      title: "Deal", line: "Aims", step: { at: 2, of: 4 }, back: true, next: true, notes: "Page 2 of 4\n\nNext: Methods",
      buttons: [{ id: "black", label: "Black screen", on: false }, { id: "first", label: "First page" }, { id: "end", label: "End" }],
    });
    expect(padOf(shown({ page: 1 }))).toMatchObject({ back: false, next: true });
    expect(padOf(shown({ page: 4 }))).toMatchObject({ back: true, next: false, notes: "Page 4 of 4" });
  });
  it("adds the minutes once there is one, and keeps them whatever the chapter's length", () => {
    expect(padOf(shown({ minutes: 12 }))).toMatchObject({ line: "Aims · 12 min", notes: "Page 2 of 4 · 12 min\n\nNext: Methods" });
    const long = padOf(shown({ minutes: 12, outline: [{ title: "word ".repeat(40), page: 1, level: 1, source: "pdf" }] }));
    expect(long.line?.length).toBeLessThanOrEqual(PAD_LINE_MAX);
    expect(long.line).toMatch(/… · 12 min$/);
    // With no chapter the pad is headed by the title, and the minutes stand in the notes.
    expect(padOf(shown({ minutes: 12, outline: [] }))).not.toHaveProperty("line");
  });
  it("passes the SDK's own check unchanged, odd titles included", () => {
    const pad = padOf(shown({ title: "  \n ", minutes: 3, excerpts: [card("a", 2, "q", "two\nlines")] }));
    expect(pad.title).toBe("PDF");
    expect(parsePhonePad(pad)).toEqual(pad);
  });
});

describe("the notes", () => {
  it("are the person's own for this page, their words before the excerpt's, cards with words first", () => {
    const list = [card("a", 2, "Fees are due.", "", { at: 1 }), card("b", 2, "Term is a year.", "Say why", { at: 2 }), card("c", 3, "Later", "Not yet"), card("d", 2, "Hers", "Her note", { from: "Asha" })];
    expect(ownNotes(list, 2)).toBe("Say why\n“Term is a year.”\n\n“Fees are due.”");
    expect(padOf(shown({ excerpts: list })).notes).toBe("Page 2 of 4\n\nSay why\n“Term is a year.”\n\n“Fees are due.”");
  });
  it("quote only the start of a long excerpt", () => {
    expect(ownNotes([card("a", 1, "w".repeat(900))], 1)).toHaveLength(QUOTE_MAX + 2);
  });
  it("fall back to the next page's heading: the bookmark there, else one found on the page, else nothing", () => {
    expect(padOf(shown({ excerpts: [] })).notes).toContain("Next: Methods");
    const model = modelOf(["First page words here."], ["# Costs and terms", "The words of the second page run on for a while."]);
    const at = { page: 1, pages: 2, model };
    expect(nextHeading({ ...at, outline: [] })).toBe("Costs and terms");
    expect(nextHeading({ ...at, model: null, outline: [] })).toBe("");
    expect(nextHeading({ ...at, page: 2, outline: [] })).toBe("");
  });
});
