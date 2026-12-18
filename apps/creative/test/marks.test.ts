// @vitest-environment happy-dom
// Session marks (Labs): each session's glyph field is its own and always the same, fills one cell per card, and tells
// time by its glow; how full a session was is kept on this device for the list.
import { afterEach, describe, expect, it } from "vitest";
import { hashOf, KIND_GLYPHS, litCount, MARK_CELLS, markOf, marksLab, MARKS_KEPT, MARKS_KEY, markWhen, onNow, rememberCards, rememberedCards } from "../src/marks";
import { KINDS } from "../src/model";

afterEach(() => { localStorage.clear(); });

describe("session marks", () => {
  it("is on only when the setting is exactly true", () => {
    expect(marksLab({ labsMarks: true })).toBe(true);
    expect(marksLab({ labsMarks: "true" })).toBe(false);
    expect(marksLab({})).toBe(false);
    expect(marksLab(null)).toBe(false);
  });

  it("draws the same mark for the same session, and a different one for another", () => {
    const a = markOf("s1", "brainstorm");
    expect(markOf("s1", "brainstorm")).toEqual(a);
    expect(markOf("s2", "brainstorm")).not.toEqual(a);
    expect(markOf("s1", "meeting")).not.toEqual(a);
    expect(hashOf("s1")).toBe(hashOf("s1"));
  });

  it("is a mirrored 5 by 5 field whose cells each light once, in an order of their own", () => {
    const glyphs = markOf("abc", "build");
    expect(glyphs).toHaveLength(25);
    const orders = new Set(glyphs.map((g) => g.order));
    expect([...orders].sort((x, y) => x - y)).toEqual(Array.from({ length: MARK_CELLS }, (_, i) => i));
    for (const g of glyphs) {
      const twin = glyphs.find((o) => o !== g && o.cell === g.cell);
      if (g.x === 20) expect(twin).toBeUndefined();
      else expect(twin && { x: 40 - twin.x, y: twin.y, shape: twin.shape, size: twin.size }).toEqual({ x: g.x, y: g.y, shape: g.shape, size: g.size });
    }
    expect(glyphs.map((g) => g.order).slice(0, 5)).not.toEqual([0, 0, 1, 1, 2]);
  });

  it("uses only its kind's glyphs", () => {
    for (const kind of KINDS) {
      for (let i = 0; i < 20; i++) {
        for (const g of markOf(`s${i}`, kind)) expect(KIND_GLYPHS[kind]).toContain(g.shape);
      }
    }
  });

  it("lights one cell for each card, up to the whole face, and all of it when the count is not known", () => {
    expect(litCount(0)).toBe(0);
    expect(litCount(3)).toBe(3);
    expect(litCount(3.7)).toBe(3);
    expect(litCount(400)).toBe(MARK_CELLS);
    expect(litCount(-2)).toBe(0);
    expect(litCount(undefined)).toBe(MARK_CELLS);
    expect(litCount(Number.NaN)).toBe(MARK_CELLS);
  });

  it("tells where the session is in time, by the list's own rule for now", () => {
    const now = 1000;
    expect(onNow({ starts: 900, ends: 1100 }, now)).toBe(true);
    expect(onNow({ starts: 900, ends: 1000 }, now)).toBe(false);
    expect(onNow({}, now)).toBe(false);
    expect(markWhen({ starts: 900, ends: 1100 }, now, true)).toBe("live");
    expect(markWhen({ starts: 1200, ends: 1300 }, now, false)).toBe("soon");
    expect(markWhen({ starts: 100, ends: 200 }, now, false)).toBe("over");
    expect(markWhen({}, now, false)).toBe("still");
  });

  it("keeps how many cards each session had, for the most recent sessions only", () => {
    expect(rememberedCards("s1")).toBeUndefined();
    rememberCards("s1", 4, 10);
    expect(rememberedCards("s1")).toBe(4);
    rememberCards("s1", 0, 11);
    expect(rememberedCards("s1")).toBe(0);
    rememberCards("s1", -1, 12);
    rememberCards("s1", Number.NaN, 12);
    expect(rememberedCards("s1")).toBe(0);
    for (let i = 0; i < MARKS_KEPT + 5; i++) rememberCards(`k${i}`, i, 100 + i);
    const kept = JSON.parse(localStorage.getItem(MARKS_KEY) ?? "{}");
    expect(Object.keys(kept)).toHaveLength(MARKS_KEPT);
    expect(rememberedCards("s1")).toBeUndefined();
    expect(rememberedCards(`k${MARKS_KEPT + 4}`)).toBe(MARKS_KEPT + 4);
  });

  it("starts afresh when what is kept is not its own", () => {
    localStorage.setItem(MARKS_KEY, "[1,2]");
    expect(rememberedCards("s1")).toBeUndefined();
    localStorage.setItem(MARKS_KEY, "{not json");
    expect(rememberedCards("s1")).toBeUndefined();
    rememberCards("s1", 2, 1);
    expect(rememberedCards("s1")).toBe(2);
    localStorage.setItem(MARKS_KEY, JSON.stringify({ s1: ["2", 1] }));
    expect(rememberedCards("s1")).toBeUndefined();
  });
});
