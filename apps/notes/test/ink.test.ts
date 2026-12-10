// Circle it in Notes, the pure part: what a block is, finding it again, cutting it and putting it back exactly.
import { describe, expect, it } from "vitest";
import { blockAtLine, blockAtOffset, blockId, blockLabel, cutBlock, findBlock, noteBlocks, uncutBlock } from "../src/ink";
import { plainBlock } from "../src/inkView";

/** Item `i`, or the test fails here. */
const at = <T,>(a: readonly T[], i: number): T => { const v = a[i]; if (v === undefined) throw new Error(`nothing at ${i}`); return v; };

const NOTE = [
  "# Harbour plan",            // 0 heading
  "",
  "Ship the rail contrast fix.", // 2 paragraph, two lines
  "It waits on the review.",
  "- Line 14: review the Dusk contrast", // 4 item
  "- [ ] Book the harbour venue", // 5 item (task)
  "",
  "```js",                     // 7 code
  "const fares = [14, 17];",
  "```",
  "> a quote",                 // 10 quote, two lines
  "> goes on",
  "| a | b |",                 // 12 table
  "| - | - |",
  "| 1 | 2 |",
  "Ferry fares: 14 and 17",    // 15 paragraph
].join("\n");

describe("noteBlocks", () => {
  it("finds the blocks the preview draws, each with its lines and place", () => {
    const b = noteBlocks(NOTE);
    expect(b.map((x) => [x.kind, x.line, x.lines])).toEqual([
      ["heading", 0, 1], ["paragraph", 2, 2], ["item", 4, 1], ["item", 5, 1], ["code", 7, 3], ["quote", 10, 2], ["table", 12, 3], ["paragraph", 15, 1],
    ]);
    for (const x of b) expect(NOTE.slice(x.start, x.end)).toBe(x.text);
    expect(b[1]?.text).toBe("Ship the rail contrast fix.\nIt waits on the review.");
  });

  it("finds a block by offset and by line, and none on a blank line", () => {
    const b = noteBlocks(NOTE);
    expect(blockAtOffset(b, NOTE.indexOf("Dusk"))?.kind).toBe("item");
    expect(blockAtOffset(b, NOTE.indexOf("\n\n") + 1)).toBeNull();
    expect(blockAtLine(b, 3)?.line).toBe(2);
    expect(blockAtLine(b, 8)?.kind).toBe("code");
    expect(blockAtLine(b, 1)).toBeNull();
    expect(noteBlocks("")).toEqual([]);
  });

  it("labels a block in a few plain words", () => {
    const b = noteBlocks(NOTE);
    expect(blockLabel(at(b, 0))).toBe("Harbour plan");
    expect(blockLabel(at(b, 2))).toBe("Line 14: review the Dusk contrast");
    expect(blockLabel(at(b, 3))).toBe("Book the harbour venue");
    expect(blockLabel(at(b, 4))).toBe("const fares = [14, 17]; ```");
    expect(blockLabel({ kind: "paragraph", text: "x".repeat(80) }, 20)).toHaveLength(20);
    expect(blockLabel({ kind: "paragraph", text: "a‮b\u0007c" })).toBe("a b c");
  });

  it("gives a block's text without its marks to carry", () => {
    const b = noteBlocks(NOTE);
    expect(plainBlock(at(b, 2))).toBe("Line 14: review the Dusk contrast");
    expect(plainBlock(at(b, 3))).toBe("Book the harbour venue");
    expect(plainBlock(at(b, 4))).toBe("const fares = [14, 17];");
    expect(plainBlock(at(b, 5))).toBe("a quote\ngoes on");
  });
});

describe("findBlock", () => {
  it("finds a block again by its id, also after text before it moved, and not once it changed", () => {
    const b = at(noteBlocks(NOTE), 2);
    const id = blockId(b);
    expect(findBlock(NOTE, id)?.text).toBe(b.text);
    const moved = `New first line\n${NOTE}`;
    expect(findBlock(moved, id)?.start).toBe(b.start + "New first line\n".length);
    expect(findBlock(NOTE.replace("Dusk", "Dawn"), id)).toBeNull();
    expect(findBlock(NOTE, "nonsense")).toBeNull();
  });
});

describe("cutBlock and uncutBlock", () => {
  it("cut takes the block and one line break out, and putting it back gives the note exactly as it was", () => {
    for (const b of noteBlocks(NOTE)) {
      const { text, piece } = cutBlock(NOTE, b);
      expect(text.length).toBeLessThan(NOTE.length - b.text.length + 1);
      expect(uncutBlock(text, piece)).toBe(NOTE);
    }
  });

  it("cuts the last block with the line break before it", () => {
    const b = at(noteBlocks("one\ntwo"), 0);
    expect(b.text).toBe("one\ntwo");
    const t = "first\n\nlast";
    const last = at(noteBlocks(t), 1);
    expect(cutBlock(t, last).text).toBe("first\n");
  });

  it("a paragraph between empty lines takes one of them with it, a list item takes none", () => {
    const t = "title\n\nmiddle\n\nend";
    const cut = cutBlock(t, at(noteBlocks(t), 1));
    expect(cut.text).toBe("title\n\nend");
    expect(uncutBlock(cut.text, cut.piece)).toBe(t);
    const first = cutBlock(t, at(noteBlocks(t), 0));
    expect(first.text).toBe("middle\n\nend");
    expect(uncutBlock(first.text, first.piece)).toBe(t);
    const list = "- a\n- b\n- c";
    expect(cutBlock(list, at(noteBlocks(list), 1)).text).toBe("- a\n- c");
  });

  it("will not put a piece back past the end of a note that got shorter", () => {
    expect(uncutBlock("ab", { at: 5, removed: "x" })).toBeNull();
  });
});
