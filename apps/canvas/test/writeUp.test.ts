// A board written up as a note (writeUp.ts): what stands where becomes headings, lists, quotes and links in reading order, with sources
// as Notes writes them, arrows only between things with words, and only what the person kept.
import { describe, expect, it } from "vitest";
import type { SourceRef } from "@mini/sdk";
import { citesOf } from "../../notes/src/sources/parse";
import type { WordsBoard } from "../src/boardWords";
import type { BoxShape, Connector, Shape, ShapeId } from "../src/model";
import { sourceOf } from "../src/shapeSource";
import { Layout } from "../src/spatial";
import { chosen, rowsOf, writeUp, writeUpText, type WriteUp, type WriteUpOptions } from "../src/writeUp";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
const box = (kind: BoxShape["kind"], text: string, x: number, y: number, o: Partial<BoxShape> = {}): BoxShape => ({ kind, parent: { id: "root", pos: "V" }, x, y, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none", text, ...o });
const frame = (text: string, x: number, y: number, o: Partial<BoxShape> = {}) => box("frame", text, x, y, { w: 260, h: 400, ...o });
const inside = (id: ShapeId): Partial<BoxShape> => ({ parent: { id, pos: "V" } });
const arrow = (from: ShapeId, to: ShapeId, o: Partial<Connector> = {}): Shape => ({ kind: "connector", parent: { id: "root", pos: "Y" }, from: { shape: from, side: "auto" }, to: { shape: to, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o } as Shape);
const PAGE: SourceRef = { kind: "page", url: "https://tideline.example/beans_(2026)", title: "Beans [new]", quote: "roasted within 48 hours" };
const PDF: SourceRef = { kind: "document", path: "papers/cells.pdf", page: 3, title: "Cells", quote: "ATP" };

const boardOf = (shapes: Record<string, Shape>): WordsBoard => {
  const l = new Layout(new Map(Object.entries(shapes) as [ShapeId, Shape][]));
  return { doc: l.doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: (id) => sourceOf(l.doc.get(id), false), frameName: () => "Frame 1" };
};
const all = (shapes: Record<string, Shape>, o: WriteUpOptions = { title: "My space" }) => writeUp(boardOf(shapes), Object.keys(shapes) as ShapeId[], o);
const text = (w: WriteUp | null, order?: string[], max?: number) => { const u = must(w); return writeUpText(u.title, chosen(u, order ?? u.parts.map((p) => p.id)), u.origins, max).text; };

describe("frames and what is in them", () => {
  it("are headings from left to right, with notes as list items and text boxes as paragraphs", () => {
    const w = all({
      "a:9": frame("Later", 900, 0), "a:8": box("sticky", "Next year", 20, 20, inside("a:9")),
      "a:1": frame("Now", 0, 0), "a:3": box("sticky", "Second\nwith more", 20, 160, inside("a:1")), "a:2": box("sticky", "First", 20, 40, inside("a:1")), "a:4": box("text", "Why it matters.", 20, 280, inside("a:1")),
      "a:5": frame("Then", 300, 30),
      "a:6": box("ellipse", "", 1300, 0),
    });
    expect(text(w)).toBe("## Now\n\n- First\n- Second\n  with more\n\nWhy it matters.\n\n## Then\n\n## Later\n\n- Next year");
    expect(must(w)).toMatchObject({ title: "My space", wordless: 1 });
    expect(must(w).parts.map((p) => [p.title, p.count])).toEqual([["Now", 3], ["Then", 0], ["Later", 1]]);
  });

  it("nest as smaller headings, after what the outer frame holds itself, and an empty one with no name is nothing", () => {
    expect(text(all({
      "a:1": frame("Outer", 0, 0, { w: 900 }), "a:2": frame("Inner", 20, 20, inside("a:1")), "a:3": box("sticky", "deep", 10, 10, inside("a:2")),
      "a:4": box("sticky", "beside", 600, 40, inside("a:1")), "a:5": frame("", 1200, 0), "a:6": frame("", 300, 20, { ...inside("a:1"), w: 100, h: 100 }),
    }))).toBe("## Outer\n\n- beside\n\n### Inner\n\n- deep");
  });

  it("name the note when one is all there is, and leave no heading over it", () => {
    const shapes = { "a:1": frame("Coffee", 0, 0), "a:2": box("sticky", "beans", 20, 20, inside("a:1")), "a:3": box("sticky", "elsewhere", 900, 0) };
    const w = must(writeUp(boardOf(shapes), ["a:1"]));
    expect([w.title, text(w)]).toEqual(["Coffee", "- beans"]);
  });
});

describe("what stands outside the frames", () => {
  it("comes first; a board from another app is named by its title, and the line that says where it came from is left out", () => {
    const w = must(all({
      "a:1": box("text", "Harbours", 0, 0, { w: 480, h: 30 }), "a:2": box("text", "From Notes · 24 December 2026", 0, 40, { w: 480, h: 30 }),
      "a:3": frame("Walls", 0, 120), "a:4": box("sticky", "quay", 20, 20, inside("a:3")), "a:5": box("sticky", "loose", 600, 700),
    }));
    expect([w.title, text(w)]).toEqual(["Harbours", "- loose\n\n## Walls\n\n- quay"]);
    // A board with a name of its own keeps it, and the title heads what is under it.
    expect(text(all({ "a:1": box("text", "Harbours", 0, 0, { h: 30 }), "a:3": frame("Walls", 0, 120) }, { title: "Trip", named: true }))).toBe("## Harbours\n\n## Walls");
  });

  it("says a name once when the first frame is called what the note is", () => {
    const shapes = { "a:1": frame("Tides", 0, 0), "a:2": box("sticky", "high", 20, 20, inside("a:1")), "a:3": frame("Next", 600, 0) };
    expect(text(all(shapes, { title: "Tides", named: true }))).toBe("- high\n\n## Next");
    expect(text(all(shapes, { title: "Tides", named: true }), ["a:3", "a:1"])).toBe("## Next\n\n## Tides\n\n- high");
  });
  it("is a part of its own for each short text box above a column", () => {
    const w = all({
      "a:1": box("text", "To do", 0, 0, { h: 30 }), "a:2": box("sticky", "wash", 0, 50), "a:3": box("sticky", "dry", 0, 160),
      "a:4": box("text", "Doing", 320, 0, { h: 30 }), "a:5": box("sticky", "iron", 320, 50), "a:6": box("sticky", "fold", 320, 160),
    }, { title: "Chores", named: true });
    expect(text(w)).toBe("## To do\n\n- wash\n- dry\n\n## Doing\n\n- iron\n- fold");
  });
});

describe("sources, links and quotes", () => {
  const w = must(all({
    "a:1": box("sticky", "roasted within 48 hours\n\nBeans [new] · tideline.example", 0, 0, { source: PAGE }), "a:2": box("sticky", "cooled fast", 0, 120, { source: { ...PAGE, quote: "cooled fast" } }),
    "a:3": box("sticky", "ATP", 0, 240, { source: PDF }), "a:4": box("sticky", "Beans [new]\ntideline.example", 0, 360, { source: { ...PAGE, quote: undefined } }),
    "a:5": box("sticky", "from my note", 0, 480, { source: { kind: "note", id: "n_1", title: "Ideas" } }), "a:6": box("sticky", "me too", 0, 600, { source: { kind: "note", id: "n_1", title: "Ideas" } }),
  }));
  it("are quotes over one source line for each place, a link, and one line for the note the words came from", () => {
    expect(text(w)).toBe([
      "> roasted within 48 hours", "> cooled fast", "> — Source: [Beans (new)](https://tideline.example/beans_%282026%29) · via Browser",
      "> ATP", "> — Source: Cells · papers/cells.pdf, page 3 · via Reader",
      "- [Beans (new)](https://tideline.example/beans_%282026%29)\n- from my note\n- me too", "> — Source: Ideas · via Notes",
    ].join("\n\n"));
  });
  it("take the marks off a passage put here from another app, and keep the person's own words beside it, not in it", () => {
    const from = { source: PAGE };
    expect(text(all({ "a:1": box("sticky", "“roasted within 48 hours”", 0, 0, from), "a:2": box("sticky", "Check this\n\n“cooled\n\nfast”\n\nand why", 0, 120, from) }))).toBe([
      "> roasted within 48 hours", "> — Source: [Beans (new)](https://tideline.example/beans_%282026%29) · via Browser", "Check this",
      "> cooled\n>\n> fast", "> — Source: [Beans (new)](https://tideline.example/beans_%282026%29) · via Browser", "and why",
    ].join("\n\n"));
  });
  it("read back in Notes as the same places, each quote with its own words", () => {
    expect(citesOf(text(w)).map((c) => [c.place.kind, c.quotes.map((q) => q.text)])).toEqual([["page", ["roasted within 48 hours", "cooled fast"]], ["document", ["ATP"]]]);
  });
});

describe("ticks, votes and mind maps", () => {
  it("keep the ticks and bullets on a sticky, and count votes behind the words", () => {
    expect(rowsOf("Before we go\n[x] Pack\n☐ Tickets\nboth ways\n- Water")).toEqual([{ text: "Before we go", depth: 0 }, { text: "Pack", depth: 1, tick: true }, { text: "Tickets\nboth ways", depth: 1, tick: false }, { text: "Water", depth: 1 }]);
    expect(text(all({ "a:1": box("sticky", "✓ Done\n[ ] Not yet", 0, 0) }))).toBe("- [x] Done\n- [ ] Not yet");
    expect(text(all({ "a:1": box("sticky", "Idea\nmore\n\n3 votes", 0, 0), "a:2": box("sticky", "Other", 0, 120), "a:3": box("sticky", "2 votes", 0, 240) }, { votes: new Map([["a:2", 1]]) }))).toBe("- Idea (3 votes)\n  more\n- Other (1 vote)\n- 2 votes");
  });
  it("write a mind map as one list with a level for each branch, and no arrows for its lines", () => {
    const node = (t: string, x: number, y: number) => box("pill", t, x, y, { mind: { dir: "right" } });
    const line = (a: ShapeId, z: ShapeId) => arrow(a, z);
    expect(text(all({ "a:1": node("Trip", 0, 100), "a:2": node("Food", 300, 0), "a:3": node("Beds", 300, 200), "a:4": node("Fish", 600, 0), "a:5": line("a:1", "a:2"), "a:6": line("a:1", "a:3"), "a:7": line("a:2", "a:4") }))).toBe("- Trip\n  - Food\n    - Fish\n  - Beds");
  });
});

describe("arrows", () => {
  const shapes = {
    "a:1": frame("Now", 0, 0), "a:2": box("sticky", "Ask\nAda", 20, 20, inside("a:1")), "a:3": box("rect", "Decide", 20, 160, inside("a:1")), "a:4": box("rect", "", 20, 280, inside("a:1")),
    "a:5": frame("Then", 600, 0), "a:6": box("rect", "Build", 20, 20, inside("a:5")),
    "a:10": arrow("a:2", "a:3", { text: "soon" }), "a:11": arrow("a:3", "a:4"), "a:12": arrow("a:3", "a:6"), "a:13": arrow("a:2", "a:3", { toHead: "none" }),
    "a:14": arrow("a:6", "a:5", { fromHead: "arrow", toHead: "none" }), "a:15": arrow("a:1", "a:5", { fromHead: "arrow" }),
    "a:16": arrow("a:3", "a:6", { to: { x: 1, y: 1 } }),
  };
  it("are lines only between two things with words, with their label, whichever way they point", () => {
    const w = must(all(shapes));
    expect(text(w)).toBe("## Now\n\n- Ask\n  Ada\n- Decide\n\n- Now ↔ Then\n- Ask → Decide: soon\n- Decide → Build\n\n## Then\n\n- Build\n\n- Then → Build");
  });
  it("go with the part their other end is in when that is left out", () => {
    expect(text(all(shapes), ["a:1"])).toBe("## Now\n\n- Ask\n  Ada\n- Decide\n\n- Ask → Decide: soon");
  });
  it("count between two selected shapes though the line itself is not selected", () => {
    expect(text(writeUp(boardOf(shapes), ["a:2", "a:3"]))).toContain("- Ask → Decide: soon");
  });
});

describe("what the person keeps", () => {
  const shapes = { "a:1": frame("Now", 0, 0), "a:2": box("sticky", "one", 20, 20, inside("a:1")), "a:5": frame("Then", 600, 0), "a:6": box("sticky", "two", 20, 20, inside("a:5")), "a:7": box("sticky", "loose", 0, 900) };
  it("comes in their order, and what is outside the frames has a heading only after another part", () => {
    expect(text(all(shapes))).toBe("- loose\n\n## Now\n\n- one\n\n## Then\n\n- two");
    expect(text(all(shapes), ["a:5", "loose"])).toBe("## Then\n\n- two\n\n## Outside the frames\n\n- loose");
    expect(text(all(shapes), [])).toBe("");
  });
  it("is nothing without words, and leaves out what is hidden in Layers", () => {
    expect(all({ "a:1": box("rect", "", 0, 0), "a:2": frame("", 300, 0) }, {})).toBeNull();
    expect(writeUp(boardOf(shapes), [])).toBeNull();
    expect(text(all({ ...shapes, "a:5": frame("Then", 600, 0, { hidden: true }) }))).toBe("- loose\n\n## Now\n\n- one");
  });
  it("is cut at the size of a note between two notes, and says how many are left", () => {
    const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`b:${i}`, box("sticky", `${i} ${"x".repeat(90)}`, 0, i * 120)]));
    const got = text(all(many), undefined, 1000), left = 50 - (got.match(/^- /gm)?.length ?? 0);
    expect(got.length).toBeLessThan(1100);
    expect(left).toBeGreaterThan(30);
    expect(got.endsWith(`${left} more notes on the board did not fit here.`)).toBe(true);
  });
});
