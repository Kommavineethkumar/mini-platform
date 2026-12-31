// One surface in Canvas, the pure parts: the param that opens a board on a sticky, what a board is called elsewhere, when a board
// cannot hold a linked sticky, the sticky a note becomes, and what a delete here says of the note.
import { describe, expect, it } from "vitest";
import { buildTree, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { STICKY_H, STICKY_W, boardWhere, deletedWords, openLabel, separateWords, stickyHeight, stickyShape, surfaceRefusal, surfaceShapeParam, textOfShape } from "../src/surface";

const ok = { team: false, copy: false, readOnly: false, status: "open", full: false };

describe("One surface in Canvas", () => {
  it("reads only a well-formed shape id from the view params", () => {
    expect(surfaceShapeParam({ surfaceShape: "ab1:12" })).toBe("ab1:12");
    expect(surfaceShapeParam({ surfaceShape: "ab1:x" })).toBeNull();
    expect(surfaceShapeParam({ surfaceShape: "../ab1:1" })).toBeNull();
    expect(surfaceShapeParam({ surfaceShape: 3 })).toBeNull();
    expect(surfaceShapeParam(null)).toBeNull();
  });

  it("names the board for the other side", () => {
    expect(boardWhere("Launch")).toBe("Launch canvas");
    expect(boardWhere("Launch canvas")).toBe("Launch canvas");
    expect(boardWhere("  ")).toBe("Personal canvas");
    expect(boardWhere(undefined)).toBe("Personal canvas");
  });

  it("only a personal board that can change now holds a linked sticky", () => {
    expect(surfaceRefusal(ok)).toBeNull();
    expect(surfaceRefusal({ ...ok, team: true })).toMatch(/team/);
    expect(surfaceRefusal({ ...ok, copy: true })).toMatch(/copy/);
    expect(surfaceRefusal({ ...ok, readOnly: true })).toMatch(/view only/);
    expect(surfaceRefusal({ ...ok, status: "loading" })).toMatch(/not open/);
    expect(surfaceRefusal({ ...ok, full: true })).toMatch(/full/);
  });

  it("makes a sticky at the top level, centred, in front, tall enough for its lines", () => {
    const doc: Doc = new Map<ShapeId, Shape>([["a:1" as ShapeId, { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent" }]]);
    const s = stickyShape(doc, buildTree(doc), { x: 500, y: 300 }, "Plan\nfirst line");
    expect(s).toMatchObject({ kind: "text", x: 500 - STICKY_W / 2, y: 300 - STICKY_H / 2, w: STICKY_W, h: STICKY_H, fill: "progress", stroke: "progress", text: "Plan\nfirst line" });
    expect(s.parent.id).toBe("root");
    expect(s.parent.pos > "V").toBe(true);
    expect(stickyHeight("x\n".repeat(40))).toBeGreaterThan(STICKY_H);
    // Lines that wrap take their room too: the last words of the note were cut off at the bottom.
    const wraps = `${"Water the roses twice a week and the beans once. ".repeat(6)}`;
    expect(stickyHeight(wraps)).toBeGreaterThan(stickyHeight("Water the roses\n".repeat(6)));
    expect(stickyHeight(wraps, 0, 440)).toBeLessThan(stickyHeight(wraps, 0, 220));
    const withSticky: Doc = new Map([...doc, ["a:2" as ShapeId, s]]);
    expect(textOfShape(withSticky, "a:2")).toBe("Plan\nfirst line");
    expect(textOfShape(withSticky, "a:1")).toBeUndefined();
    expect(textOfShape(withSticky, "a:9")).toBeUndefined();
  });

  it("centres a tall note linked from Notes at the requested Canvas insertion point", () => {
    const doc: Doc = new Map();
    const at = { x: 480, y: 420 };
    const text = Array.from({ length: 32 }, (_, i) => `Review item ${i + 1}`).join("\n");
    const sticky = stickyShape(doc, buildTree(doc), at, text) as BoxShape;
    expect(sticky.h).toBeGreaterThan(STICKY_H);
    expect(Math.abs(sticky.x + sticky.w / 2 - at.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(sticky.y + sticky.h / 2 - at.y)).toBeLessThanOrEqual(0.5);
    expect(sticky.text).toBe(text);
  });

  it("a delete here says the note stays", () => {
    expect(deletedWords(["Notes"])).toBe("Removed from this board only. It is still in Notes, which no longer follows this sticky. Undo puts it back, linked as before.");
    expect(deletedWords([])).toMatch(/the other place/);
    expect(deletedWords(["Notes", "Personal board"])).toBe("Removed from this board only. It is still in Notes and Personal board, which no longer follow this sticky. Undo puts it back, linked as before.");
    expect(separateWords(["Notes"])).toBe("Separate now: Notes keeps its own copy and no longer follows this sticky.");
    expect(separateWords(["Notes", "Personal board"])).toBe("Separate now: Notes and Personal board keep their own copy and no longer follow this sticky.");
    expect(openLabel({ app: "dev.mini.notes", appName: "Notes", where: "Notes" })).toBe("Open in Notes");
    expect(openLabel({ app: "dev.mini.teamboard", appName: "Team board", where: "Personal board" })).toBe("Open on Personal board");
  });
});
