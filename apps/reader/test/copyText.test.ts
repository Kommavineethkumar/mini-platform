// Copy as paragraphs (src/view/copyText.ts): the selected lines joined as the reading model has them, on hand-set pages and
// on real PDFs read by pdf.js.
import { describe, expect, it } from "vitest";
import type { PdfDocument } from "../src/pdf";
import { buildModel, type TextRun } from "../src/reading/model";
import { type DrawnLine, type DrawnPage, copyHtml, copyText, endsShort } from "../src/view/copyText";
import { bytesModel, openFixture, fixtureModel } from "./pdf-node";
import { synthPdf } from "./synth-pdf";

interface Set { t: string; x?: number; y: number; w?: number; pick?: string }
/** A page of lines set by hand, 12 pt, about half an em a letter, with the model read from the same words. All selected unless `pick` says less. */
function page(lines: Set[], n = 1): DrawnPage {
  const runs: TextRun[] = lines.map((l) => ({ str: l.t, transform: [12, 0, 0, 12, l.x ?? 72, l.y], width: l.w ?? l.t.length * 6, fontName: "Times-Roman" }));
  const model = buildModel([{ pageNumber: n, width: 612, height: 792, items: runs }]);
  return { blocks: model.blocks, lines: lines.map((l): DrawnLine => ({ full: l.t, picked: l.pick ?? l.t, box: { left: l.x ?? 72, right: (l.x ?? 72) + (l.w ?? l.t.length * 6), top: 792 - l.y - 12, bottom: 792 - l.y } })) };
}
const body: Set[] = [
  { t: "The vents were found by chance in the spring of that year, when a tow-", y: 600, w: 440 },
  { t: "ed camera passed over a field of black smoke. Nobody on the ship had", y: 586, w: 440 },
  { t: "expected life down there.", y: 572 },
  { t: "It took a second dive to be sure of what the first had seen, and a third", y: 544, w: 440 },
  { t: "to bring any of it back.", y: 530 },
];

describe("a passage", () => {
  it("copies as paragraphs: lines joined, the cut word whole, a blank line between paragraphs", () => {
    expect(copyText([page(body)])).toBe("The vents were found by chance in the spring of that year, when a towed camera passed over a field of black smoke. Nobody on the ship had expected life down there.\n\nIt took a second dive to be sure of what the first had seen, and a third to bring any of it back.");
  });
  it("keeps to what was selected, with its quotes and stops", () => {
    const some = body.map((l, i) => ({ ...l, pick: i === 1 ? "“black smoke. Nobody on the ship had" : i === 2 ? "expected life down there.”" : "" }));
    expect(copyText([page(some)])).toBe("“black smoke. Nobody on the ship had expected life down there.”");
  });
  it("one line, or none, is left to the plain copy", () => {
    expect(copyText([page(body.map((l, i) => ({ ...l, pick: i ? "" : "found by chance" })))])).toBeNull();
    expect(copyText([])).toBeNull();
  });
  it("words that are said twice are taken where they were selected", () => {
    const twice: Set[] = [
      { t: "We went down again and looked for the vent, which had moved a little, as", y: 600, w: 440 }, { t: "vents will. The end.", y: 586 },
      { t: "We went down again and looked for the vent, which had moved a little, as", y: 550, w: 440 }, { t: "vents will? The end!", y: 536 },
    ];
    const pick = (from: number) => copyText([page(twice.map((l, i) => ({ ...l, pick: i >= from && i < from + 2 ? l.t : "" })))]);
    expect(pick(2)).toContain("vents will? The end!");
    expect(pick(0)).toContain("vents will. The end.");
  });
});

describe("a double-spaced document", () => {
  const spaced: Set[] = ["The board met in the long room and heard the report of the har-", "bour master, who had not been asked to speak and said so at", "length. It was agreed to thank him.", "The next item was the lamp. Nobody could say who had last seen", "it lit, and the matter was left over."].map((t, i) => ({ t, y: 700 - i * 26, w: [400, 400, 210, 400, 230][i] ?? 0 }));
  it("is not a paragraph a line: full lines run on, a cut word closes, and a short line ends its paragraph", () => {
    expect(page(spaced).blocks).toHaveLength(5); // what the reading model makes of lines this far apart
    expect(copyText([page(spaced)])).toBe("The board met in the long room and heard the report of the harbour master, who had not been asked to speak and said so at length. It was agreed to thank him.\n\nThe next item was the lamp. Nobody could say who had last seen it lit, and the matter was left over.");
  });
  it("a first line set in starts a paragraph, however full the line before it", () => {
    const indented = spaced.map((l, i) => (i === 2 ? { ...l, w: 400 } : i === 3 ? { ...l, x: 96, w: 376 } : l));
    expect(copyText([page(indented)])).toContain("thank him.\n\nThe next item");
  });
});

describe("breaks that were meant", () => {
  const letter: Set[] = [
    { t: "Ada Marsh", y: 700 }, { t: "12 Long Harbour Street", y: 686 }, { t: "Bristol", y: 672 },
    ...body.map((l) => ({ ...l, y: l.y - 40, pick: "" })),
  ];
  it("an address keeps its lines, on a page whose text shows how wide a line can be", () => {
    expect(copyText([page(letter)])).toBe("Ada Marsh\n12 Long Harbour Street\nBristol");
  });
  it("a line that stops short of the next column is one; one that fills its column is not", () => {
    const col = (t: string, x: number, y: number, w: number): DrawnLine => ({ full: t, picked: t, box: { left: x, right: x + w, top: y, bottom: y + 12 } });
    const wide = [0, 1, 2].map((i) => col("a full line of text right across the page", 72, 700 + i * 14, 460));
    const full = col("fills the first column", 72, 100, 205), short = col("ends here", 72, 100, 60), next = col("and goes on", 72, 114, 200);
    const right = [col("the other column", 300, 100, 210), col("the other column", 300, 114, 210)];
    expect(endsShort(full, next, [full, next, ...right, ...wide])).toBe(false);
    expect(endsShort(short, next, [short, next, ...right, ...wide])).toBe(true);
  });
  it("a narrower block, a quotation or a list, is measured by its own lines and not by the page's", () => {
    const quote: Set[] = ["The sea is not so deep as we were told, nor", "is it so dark, and what lives there does not", "care for our lamps, or for the noise that we", "make when we come."].map((t, i) => ({ t, x: 90, y: 480 - i * 14, w: i === 3 ? 110 : 270 }));
    expect(copyText([page([...body.map((l) => ({ ...l, pick: "" })), ...quote])])).toBe(quote.map((l) => l.t).join(" "));
  });
  it("says nothing without boxes (a turned page) or for writing that runs from the right", () => {
    const a: DrawnLine = { full: "x", picked: "x" };
    expect(endsShort(a, a, [a])).toBe(false);
    const he: DrawnLine = { full: "שלום", picked: "שלום", box: { left: 0, right: 10, top: 0, bottom: 10 } };
    expect(endsShort(he, { ...he }, [{ ...he, box: { left: 0, right: 500, top: 0, bottom: 10 } }])).toBe(false);
  });
});

describe("what the model does not hold", () => {
  it("a page number between is kept on a line of its own, and nothing selected is lost", () => {
    const p = page(body);
    p.lines.splice(3, 0, { full: "Chapter 4 · 117", picked: "Chapter 4 · 117" });
    const got = copyText([p]) ?? "";
    expect(got.split("\n")).toContain("Chapter 4 · 117");
    expect(got.replace(/[\s-]/g, "")).toBe(p.lines.map((l) => l.picked).join("").replace(/[\s-]/g, ""));
  });
  it("a sentence that runs over the page goes on; a new one starts a paragraph", () => {
    const first = page([{ t: "She read the letter through to the very end of the page and turned it", y: 300, w: 440 }, { t: "over to find that the rest had been", y: 286 }]);
    expect(copyText([first, page([{ t: "cut away.", y: 700 }], 2)])).toMatch(/had been cut away\.$/);
    expect(copyText([first, page([{ t: "Chapter two", y: 700 }], 2)])).toMatch(/had been\n\nChapter two$/);
  });
});

it("as formatted text, a paragraph each with its breaks, and nothing in it read as markup", () => {
  expect(copyHtml("A <b> & c\n\n1. x\n2. y")).toBe("<p>A &lt;b&gt; &amp; c</p><p>1. x<br>2. y</p>");
});

describe("real PDFs", () => {
  /** The page's lines as its text layer would draw them. */
  async function drawn(doc: PdfDocument, n: number): Promise<DrawnLine[]> {
    const { items } = await (await doc.getPage(n)).getTextContent();
    const out: DrawnLine[] = [];
    let open: DrawnLine | null = null;
    for (const it of items) {
      const [, , , h = 0, x = 0, y = 0] = it.transform ?? [], str = it.str ?? "", w = it.width ?? 0;
      if (!open) { open = { full: "", picked: "" }; out.push(open); }
      open.full += str; open.picked += str;
      if (str.trim()) open.box = { left: Math.min(open.box?.left ?? x, x), right: Math.max(open.box?.right ?? 0, x + w), top: 800 - y - h, bottom: 800 - y };
      if (it.hasEOL) open = null;
    }
    return out;
  }
  it("two columns set row by row in the file, so a selection runs across them: copied line by line as the page gives it", async () => {
    const { model } = await fixtureModel("two-column-fixture.pdf");
    const lines = await drawn(await openFixture("two-column-fixture.pdf"), 1);
    const got = copyText([{ lines, blocks: model?.pages[0]?.blocks ?? [] }]) ?? "";
    expect(got.replace(/\s/g, "")).toBe(lines.map((l) => l.picked).join("").replace(/\s/g, ""));
  });
  it("a list keeps its items, code its lines and a table its cells", async () => {
    const { model } = await fixtureModel("structured-fixture.pdf");
    const got = copyText([{ lines: await drawn(await openFixture("structured-fixture.pdf"), 1), blocks: model?.pages[0]?.blocks ?? [] }]) ?? "";
    expect(got).toContain("def add(a, b):\n  return a + b\nprint(add(2, 3))");
    expect(got).toContain("Feature\tStatus\tNotes\nCode\tReady\tMonospace");
    expect(got).toMatch(/\n\n• A wrapped list item starts here and continues with useful detail\s/);
  });
  it("plain pages of a made-up PDF lose none of their words", async () => {
    const lines = ["Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu", "xi omicron pi rho sigma tau upsilon phi chi psi omega and round again."];
    const bytes = synthPdf([{ lines }]);
    const { doc, model } = await bytesModel(bytes);
    const got = copyText([{ lines: await drawn(doc, 1), blocks: model?.pages[0]?.blocks ?? [] }]) ?? "";
    expect(got.replace(/\s+/g, " ")).toBe(lines.join(" "));
  });
});
