// Looking at a linked note (part of "How your notes connect"): which note a link means, what of it is drawn, and where the card goes.
import { describe, expect, it } from "vitest";
import { LEAST, MOST, bodyOf, headingLine, linkAt, placeOf, tagsOf, targetOf } from "../src/connections/peek";

const note = (id: string, text: string, updatedAt = 1) => ({ id, text, pinned: false, createdAt: 1, updatedAt });

describe("what a link leads to", () => {
  const notes = [note("a", "# Menu\nold", 1), note("b", "# menu\nnew", 2), note("c", "# Trip\n\n## Way there ##\nx\n```\n# Costs\n```\n### Costs"), note("d", "# Trip #plan\ny"), { ...note("e", "# Gone\n"), trashedAt: 5 }];
  it("is the note pressing it opens: any capitals, of two the one edited last, never one in Trash", () => {
    expect(targetOf(notes, " MENU ")?.note.id).toBe("b");
    expect(targetOf(notes, "Gone")).toBeNull(); expect(targetOf(notes, "Nothing")).toBeNull(); expect(targetOf(notes, "")).toBeNull();
  });
  it("starts at the heading it names, when the note has it; a title that holds a # comes first", () => {
    expect(targetOf(notes, "Trip#way there")).toMatchObject({ note: { id: "c" }, line: 2 });
    expect(targetOf(notes, "Trip#Costs")).toMatchObject({ line: 7 });
    expect(targetOf(notes, "Trip#Hotels")).toEqual({ note: notes[2] });
    expect(targetOf(notes, "Trip #plan")).toEqual({ note: notes[3] });
    expect(targetOf(notes, "#Costs")).toBeNull();
    expect(headingLine("a\n## **Bold** words", "bold words")).toBe(1); expect(headingLine("# A", "")).toBe(-1);
  });
  it("is found from the caret anywhere in its brackets, not beside them and not in code", () => {
    const text = "See [[Trip|the way]] or `[[Menu]]`.";
    expect(linkAt(text, 4, 4)?.title).toBe("Trip"); expect(linkAt(text, 20, 20)?.title).toBe("Trip"); expect(linkAt(text, 11, 14)?.title).toBe("Trip");
    expect(linkAt(text, 3, 3)).toBeUndefined(); expect(linkAt(text, 2, 8)).toBeUndefined(); expect(linkAt(text, 28, 28)).toBeUndefined();
  });
});

describe("what is drawn", () => {
  it("leaves out the title the card says, and every line keeps its number", () => {
    expect(bodyOf("\n# Title\n\n- [ ] one")).toEqual({ text: "\n\n\n- [ ] one", cut: false, empty: false });
    expect(bodyOf("# Title\n \n")).toMatchObject({ empty: true, cut: false }); expect(bodyOf("")).toMatchObject({ empty: true });
  });
  it("keeps a picture at the top and a first line longer than a title", () => {
    expect(bodyOf("![Boat](Pictures/boat.png)\nwords").text).toBe("![Boat](Pictures/boat.png)\n");
    expect(bodyOf("![Boat](Pictures/boat.png)").text).toBe("![Boat](Pictures/boat.png)");
    const long = "word ".repeat(30).trim();
    expect(bodyOf(`${long}\nmore`).text).toBe(`${long}\nmore`);
  });
  it("draws the start of a long note, or from a heading far down in it", () => {
    const lines = ["# Long", ...Array.from({ length: 3000 }, (_, i) => `line number ${i}`), "## Late", "the end"], text = lines.join("\n");
    const start = bodyOf(text), late = bodyOf(text, 3001);
    expect(start.cut).toBe(true); expect(start.text.length).toBeLessThanOrEqual(MOST);
    expect(late.cut).toBe(false); expect(late.text.split("\n")[3001]).toBe("## Late"); expect(late.text.trim()).toBe("## Late\nthe end");
    const one = bodyOf(`# T\n${"x".repeat(MOST * 2)}`);
    expect(one.cut).toBe(true);
    const wall = bodyOf("y".repeat(MOST * 2)); expect(wall.cut).toBe(true); expect(wall.text.length).toBe(MOST);
  });
  it("says the first tags and how many more", () => { expect(tagsOf("#a #b #c #d #e")).toEqual({ tags: ["a", "b", "c"], more: 2 }); expect(tagsOf("none")).toEqual({ tags: [], more: 0 }); });
});

describe("where the card goes", () => {
  const view = { w: 900, h: 700 }, link = (top: number, left = 200) => ({ left, top, right: left + 90, bottom: top + 20 }), size = { w: 380, h: 300 };
  it("under the link, over it where only there is room, and never on it", () => {
    expect(placeOf(link(100), size, view)).toMatchObject({ above: false, edge: 126 });
    const over = placeOf(link(600), size, view);
    expect(over).toMatchObject({ above: true, edge: 106 });
    for (let top = 0; top <= 680; top += 20) { const s = placeOf(link(top), size, view); if (s) expect(s.edge + s.tall).toBeLessThanOrEqual(692); if (s?.above) expect(700 - s.edge).toBeLessThan(top); }
  });
  it("stays in the window at 300 px, and on its side while it is open", () => {
    const s = placeOf(link(100, 250), { w: 284, h: 300 }, { w: 300, h: 600 });
    expect(s?.left).toBe(8);
    expect(placeOf(link(300), { w: 380, h: 80 }, view, "above")?.above).toBe(true);
  });
  it("is no card where neither side has room", () => { expect(placeOf(link(80), size, { w: 700, h: 80 + 20 + LEAST })).toBeNull(); });
});
