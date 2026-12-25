// A board's words leave with their sources (boardWords.ts): the note's Markdown, with source lines as Notes writes them, and the
// Agent's attachments.
import { describe, expect, it } from "vitest";
import type { SourceRef } from "@mini/sdk";
import { parseLaunch } from "../../agent/src/core/launch";
import { codeMarkdown } from "../../notes/src/code/block";
import { docCitation, parseCapture } from "../../notes/src/capture/capture";
import { provenanceLine } from "../../notes/src/core";
import { askParams } from "../src/askSources";
import { agentParams, boardWords, ownWords, sourceLine, type WordsBoard } from "../src/boardWords";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { sourceOf } from "../src/shapeSource";
import { Layout } from "../src/spatial";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
const box = (kind: BoxShape["kind"], text: string, x: number, y: number, o: Partial<BoxShape> = {}): BoxShape => ({ kind, parent: { id: "root", pos: "V" }, x, y, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none", text, ...o });
const PAGE: SourceRef = { kind: "page", url: "https://tideline.example/beans_(2026)", title: "Beans [new]", quote: "roasted within 48 hours" };
const PDF: SourceRef = { kind: "document", path: "papers/cells.pdf", page: 3, title: "Cells", quote: "ATP" };
const boardOf = (shapes: Record<string, Shape>): WordsBoard => {
  const l = new Layout(new Map(Object.entries(shapes) as [ShapeId, Shape][]));
  return { doc: l.doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: (id) => sourceOf(l.doc.get(id), false), frameName: () => "Frame 1" };
};

describe("a source line", () => {
  it("is what Notes itself writes", () => {
    expect(sourceLine(PAGE)).toBe("> — Source: [Beans (new)](https://tideline.example/beans_%282026%29) · via Browser");
    expect(sourceLine(PAGE)).toBe(provenanceLine({ url: "https://tideline.example/beans_(2026)", title: "Beans [new]", app: "Browser" }));
    expect(sourceLine(PDF)).toBe("> — Source: Cells · papers/cells.pdf, page 3 · via Reader");
    expect(sourceLine(PDF)).toBe(docCitation(must(parseCapture({ capture: { title: "Cells", path: "papers/cells.pdf", page: 3, app: "Reader" } }))));
    expect(sourceLine({ kind: "document", path: "a.pdf" })).toBe("> — Source: a.pdf · via Reader");
    expect(sourceLine({ kind: "page", url: "https://www.tideline.example/" })).toBe("> — Source: [tideline.example](https://www.tideline.example/) · via Browser");
    const code = { kind: "file" as const, path: "src/a.ts", line: 3, to: 5, title: "run [x]" };
    expect(sourceLine(code)).toBe("> — Source: run (x) · src/a.ts, lines 3–5 · via Editor");
    expect(sourceLine(code)).toBe(codeMarkdown({ code: "a", source: code, via: "Editor" }).split("\n").at(-1));
    expect(sourceLine({ kind: "note", id: "n1", title: "Ideas" })).toBe("> — Source: Ideas · via Notes");
    expect(sourceLine({ kind: "chat", id: "c1" })).toBe("> — Source: A chat · via Agent");
  });
});

describe("a shape's own words", () => {
  it("leave out the line that says where they came from, and nothing a person wrote", () => {
    expect(ownWords("roasted\n\nBeans [new] · tideline.example", PAGE)).toBe("roasted");
    expect(ownWords("Beans [new]\ntideline.example", PAGE)).toBe("");
    expect(ownWords("roasted\nand cooled", PAGE)).toBe("roasted\nand cooled");
    expect(ownWords("one\ntwo", null)).toBe("one\ntwo");
  });
});

describe("the note", () => {
  const board = boardOf({
    "a:1": box("frame", "Coffee", 0, 200, { w: 600, h: 400 }),
    "a:2": box("sticky", "Second", 20, 160, { parent: { id: "a:1", pos: "W" } }),
    "a:3": box("sticky", "First\nwith a second line", 20, 20, { parent: { id: "a:1", pos: "V" } }),
    "a:4": box("sticky", "roasted within 48 hours\n\nBeans [new] · tideline.example", 260, 20, { parent: { id: "a:1", pos: "X" }, source: PAGE }),
    "a:5": box("text", "Offsite", 0, 0),
    "a:6": box("sticky", "Beans [new]\ntideline.example", 300, 0, { source: { ...PAGE, quote: undefined } }),
    "a:7": box("frame", "", 900, 200),
    "a:8": { kind: "connector", parent: { id: "root", pos: "Y" }, from: { shape: "a:5", side: "auto" }, to: { shape: "a:6", side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" },
  });

  it("has frames as headings, notes as bullets, passages as quotes with their source, in reading order", () => {
    const w = must(boardWords(board, [...board.doc.keys()], { title: "Design", max: 90_000 }));
    expect(w.title).toBe("Design");
    expect(w.markdown).toBe([
      "Offsite",
      "> — Source: [Beans (new)](https://tideline.example/beans_%282026%29) · via Browser",
      "## Coffee",
      "- First\n  with a second line",
      "> roasted within 48 hours",
      "> — Source: [Beans (new)](https://tideline.example/beans_%282026%29) · via Browser",
      "- Second",
    ].join("\n\n"));
    expect([w.shapes, w.left]).toEqual([5, 0]);
    expect(w.sources).toHaveLength(1);
  });

  it("is named by the one frame, or by the text that heads a selection, and says it once", () => {
    const frame = must(boardWords(board, ["a:1"], { max: 90_000 }));
    expect(frame.title).toBe("Coffee");
    expect(frame.markdown.startsWith("- First")).toBe(true);
    const picked = must(boardWords(board, ["a:5", "a:2"], { max: 90_000 }));
    expect([picked.title, picked.markdown]).toEqual(["Offsite", "- Second"]);
    expect(must(boardWords(board, ["a:2", "a:3"], { max: 90_000 }))).toMatchObject({ title: "Ideas from the board", markdown: "- First\n  with a second line\n- Second" });
  });

  it("is nothing without words, and says how many did not fit", () => {
    expect(boardWords(board, ["a:7"], { max: 90_000 })).toBeNull();
    expect(boardWords(board, ["a:8"], { max: 90_000 })).toBeNull();
    expect(boardWords(board, [], { max: 90_000 })).toBeNull();
    const many = boardOf(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`b:${i}`, box("sticky", "x".repeat(100), 0, i * 200)])));
    const w = must(boardWords(many, [...many.doc.keys()], { max: 1000 }));
    expect(w.left).toBe(30 - w.shapes);
    expect(w.markdown.endsWith(`${w.left} more notes on the board did not fit here.`)).toBe(true);
    expect(w.markdown.length).toBeLessThan(1100);
  });

  it("goes to the Agent as an outline and the places it came from, each with its source, and sends nothing", () => {
    const own = boardOf({ "a:1": box("sticky", "roasted", 0, 0, { source: PAGE }), "a:2": box("sticky", "ATP", 0, 200, { source: PDF }), "a:3": box("sticky", "again", 0, 400, { source: { ...PAGE, quote: "again" } }) });
    const p = agentParams(must(boardWords(own, ["a:1", "a:2", "a:3"], { max: 30_000 })));
    expect(Object.keys(p)).toEqual(["source", "attachments"]);
    expect(p.attachments.map((a) => [a.kind, a.title])).toEqual([["text", "Canvas · Ideas from the board"], ["page", "Beans [new] · tideline.example"], ["file", "Cells, p. 3"]]);
    expect(p.attachments[1]).toMatchObject({ url: PAGE.url, text: "roasted within 48 hours\n\nagain", from: PAGE });
    expect(p.attachments[2]).toMatchObject({ from: PDF });
    const launch = parseLaunch(p);
    expect([launch.attachments.length, launch.send, launch.prefill]).toEqual([3, false, ""]);
  });

  it("goes as a set to answer from when it came from somewhere, and as it always did when it did not (askSources.ts)", () => {
    const own = boardOf({ "a:1": box("sticky", "mine", 0, 0), "a:2": box("sticky", "ATP", 0, 200, { source: PDF }), "a:3": box("sticky", "roasted", 0, 400, { source: PAGE }) });
    const ask = askParams(must(boardWords(own, ["a:1", "a:2", "a:3"], { max: 30_000 })), "Cells"), launch = parseLaunch(ask.params);
    expect([ask.left, launch.askedIn, launch.send]).toEqual(["", { app: "canvas", title: "Cells" }, false]);
    // The shapes' own words are whole, so only the sources say how much of them there is.
    expect(launch.attachments.map((a) => [a.label, a.part, a.from?.kind])).toEqual([["Canvas · Ideas from the board", undefined, undefined], ["Cells", "quote", "document"], [PAGE.title, "quote", "page"]]);
    expect(launch.attachments[0]?.text).toContain("- mine");
    const many = boardOf(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`b:${i}`, box("sticky", `n${i}`, 0, i * 200, { source: { kind: "page", url: `https://a.example/${i}`, quote: `n${i}` } })])));
    expect(askParams(must(boardWords(many, [...many.doc.keys()], { max: 30_000 })), "B").left).toBe("2 sources did not fit: a question takes 5.");
    const plain = must(boardWords(own, ["a:1"], { max: 30_000 }));
    expect(askParams(plain, "Cells")).toEqual({ params: agentParams(plain), left: "" });
  });
});
