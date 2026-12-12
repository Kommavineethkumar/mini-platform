// Circle it in Notes, the pure part: what a block is, finding it again, cutting it and putting it back exactly.
import { describe, expect, it } from "vitest";
import { blockAtLine, blockAtOffset, blockForRange, blockId, blockLabel, cutBlock, findBlock, followRange, noteBlocks, uncutBlock } from "../src/ink";
import { makeInkActs, plainBlock } from "../src/inkView";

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

  it.each([
    ["```js", "const final = 2;"],
    ["````js", "```"], // a shorter fence is code content
    ["~~~js", "```"], // the wrong delimiter is code content
  ])("keeps the final line of unfinished code picked or followed from Notes", (opener, final) => {
    const content = `const first = 1;\n${final}`;
    const text = `${opener}\n${content}`;
    const b = at(noteBlocks(text), 0);
    const ink = makeInkActs({ text: () => text, noteId: () => "n_fixture", ta: () => null, preview: () => null,
      refusal: () => null, edit: () => {}, announce: () => {} });
    expect(b.kind).toBe("code");
    expect(ink.pick({ id: blockId(b), select: false })).toEqual({ ok: true, text: content });
    expect(ink.follow({ id: blockId(b) })).toMatchObject({ ok: true, text: content });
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

// An arrow's cable follows its paragraph through the note's edits (Patch cables): one edited stretch at a time.
describe("followRange and blockForRange", () => {
  const T = "Intro line.\n\nShip the rail fix.\nIt waits.\n\nLast one.";
  const start = T.indexOf("Ship"), end = T.indexOf("waits.") + 6;
  const follow = (after: string) => { const r = followRange(T, after, start, end); return r ? blockForRange(after, r)?.text ?? null : null; };

  it("keeps the block as it is when nothing changed, and moves it with text before it", () => {
    expect(followRange(T, T, start, end)).toEqual({ start, end });
    expect(follow(`New first.\n\n${T}`)).toBe("Ship the rail fix.\nIt waits.");
  });

  it("follows edits inside it, typing at its start and at its end", () => {
    expect(follow(T.replace("rail", "harbour rail"))).toBe("Ship the harbour rail fix.\nIt waits.");
    expect(follow(T.replace("Ship the", "Now ship the"))).toBe("Now ship the rail fix.\nIt waits.");
    expect(follow(T.replace("It waits.", "It waits on review."))).toBe("Ship the rail fix.\nIt waits on review.");
    expect(follow(T.replace("Ship", "Then ship"))).toBe("Then ship the rail fix.\nIt waits.");
  });

  it("is not fooled by edits after it or a new paragraph typed after it", () => {
    expect(follow(T.replace("Last one.", "Last two."))).toBe("Ship the rail fix.\nIt waits.");
    expect(follow(T.replace("It waits.", "It waits.\n\nA new one."))).toBe("Ship the rail fix.\nIt waits.");
  });

  it("follows a paragraph typed over in place, and is gone when the paragraph is deleted", () => {
    expect(follow(T.replace("Ship the rail fix.\nIt waits.", "All new words."))).toBe("All new words.");
    expect(followRange(T, T.replace("Ship the rail fix.\nIt waits.\n\n", ""), start, end)).toBeNull();
  });
});
