import { describe, expect, it } from "vitest";
import { buildModel, normalizeSpans, styleFromFontName, type PageInput, type TextRun } from "../src/reading/model";
import { fixtureModel } from "./pdf-node";

/** A run at (x, y) with an explicit glyph height; width ~ 0.5em per character like a proportional font. */
const run = (str: string, x: number, y: number, h = 12, fontName = "Times-Roman"): TextRun => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.5, fontName });
const page = (items: TextRun[], extra: Partial<PageInput> = {}): PageInput => ({ pageNumber: 1, width: 612, height: 792, items, ...extra });
const types = (m: ReturnType<typeof buildModel>) => m.blocks.map((b) => b.type);

describe("real PDFs through pdf.js and the reading model", () => {
  it("finds heading, prose, code, list, table, equation, quote and caption", async () => {
    const { model } = await fixtureModel("structured-fixture.pdf");
    expect(model!.pages).toHaveLength(1);
    expect(types(model!)).toEqual(["heading", "paragraph", "code", "list", "table", "equation", "quote", "small"]);
    expect(model!.headings[0]).toMatchObject({ text: "Structured Reflow Fixture", level: 2, page: 1 });
    const code = model!.blocks.find((b) => b.type === "code")!;
    expect(code.type === "code" && code.code).toBe("def add(a, b):\n  return a + b\nprint(add(2, 3))"); // indentation rebuilt from x offsets
    const table = model!.blocks.find((b) => b.type === "table")!;
    const rows = table.type === "table" ? table.rows.map((r) => r.map((c) => c.spans.map((x) => x.t).join(""))) : [];
    expect(rows[0]).toEqual(["Feature", "Status", "Notes"]);
    expect(rows[1]).toEqual(["Code", "Ready", "Monospace"]);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(model!.text).toContain("E = mc^2");
  });

  it("reads two columns left then right, with the spanning title first", async () => {
    const { model } = await fixtureModel("two-column-fixture.pdf");
    const texts = model!.blocks.map((b) => b.text);
    expect(texts[0]).toMatch(/Spanning Title/);
    const left = texts.findIndex((t) => t.startsWith("Left column sentence 8"));
    const rightFirst = texts.findIndex((t) => t.startsWith("Right column sentence 1"));
    expect(left).toBeGreaterThan(0);
    expect(rightFirst).toBeGreaterThan(left);
  });
});

describe("reading model on synthetic pages", () => {
  it("styles come from the font name", () => {
    expect(styleFromFontName("ABCDEF+Minion-BoldItalic")).toMatchObject({ bold: true, italic: true, serif: true });
    expect(styleFromFontName("Helvetica-Oblique")).toMatchObject({ italic: true, serif: false });
    expect(styleFromFontName("Menlo-Regular").mono).toBe(true);
    expect(styleFromFontName(undefined)).toMatchObject({ bold: false, serif: true });
  });

  it("joins wrapped lines into one paragraph and rejoins a hyphenated word", () => {
    const m = buildModel([page([run("This sentence is wrapped with an inter-", 72, 700), run("national word and keeps going.", 72, 686), run("Second paragraph starts after a gap.", 72, 640)])]);
    expect(m.blocks.map((b) => b.text)).toEqual(["This sentence is wrapped with an international word and keeps going.", "Second paragraph starts after a gap."]);
  });

  it.each([
    ["a word with its own letters", ["Die geplante Ver-", "änderung gilt ab Mai."], "Die geplante Veränderung gilt ab Mai."],
    ["a Russian word", ["Решение прави-", "тельства вступило в силу."], "Решение правительства вступило в силу."],
    ["a hyphen that belongs", ["The road from Saint-", "Malo closed in the COVID-", "19 years."], "The road from Saint-Malo closed in the COVID-19 years."],
    ["Chinese, which has no spaces", ["本合同自二〇二六年五月一日起生", "效，有效期为一年。", "期满后自动续约。"], "本合同自二〇二六年五月一日起生效，有效期为一年。期满后自动续约。"],
    ["Japanese with a word in Latin letters", ["この契約は五月に始まり、Mini", "の利用は無料である。"], "この契約は五月に始まり、Mini の利用は無料である。"],
    ["Korean, which has them", ["이 계약은 오월에", "시작한다."], "이 계약은 오월에 시작한다."],
  ])("joins the lines of %s", (_what, lines, text) => {
    expect(buildModel([page(lines.map((l, i) => run(l, 72, 700 - i * 14)))]).blocks.map((b) => b.text)).toEqual([text]);
  });

  it("keeps a lead in larger type, set wider than the body, in one paragraph", () => {
    const body = (n: number) => run(`Body line number ${n} of ordinary running text here, long enough to be the body.`, 72, 600 - n * 14, 11);
    const m = buildModel([page([run("Four short pages to practise on, one thing", 72, 700, 13), run("to do in each of them.", 72, 680, 13), run("Another one.", 72, 640, 13), ...[0, 1, 2, 3].map(body)])]);
    expect(m.blocks.map((b) => b.text).slice(0, 2)).toEqual(["Four short pages to practise on, one thing to do in each of them.", "Another one."]);
  });

  it("makes a larger line a heading and keeps body text as paragraphs", () => {
    const body = (n: number) => run(`Body line number ${n} of ordinary running text here.`, 72, 600 - n * 14);
    const m = buildModel([page([run("A Big Title", 72, 720, 26), ...[0, 1, 2, 3, 4, 5].map(body)])]);
    expect(types(m)[0]).toBe("heading");
    expect(m.headings[0]).toMatchObject({ text: "A Big Title", level: 1 });
    expect(m.blocks[1].type).toBe("paragraph");
  });

  it("reads a sentence that starts with a word code uses as text, and code in an ordinary font as code", () => {
    const belowTitle = (...lines: string[]) => buildModel([page([run("Water", 72, 720, 20), ...lines.map((l, i) => run(l, 72, 680 - i * 14))])]).blocks.slice(1);
    for (const first of ["For water that falls in spring the soil needs time and", "If rain is late [4], the roots (see below) go deeper and", "With a few leaves on top the ground stays wet for", "Return to the garden after rain and look at how it"]) {
      expect(belowTitle(first, "short again")).toMatchObject([{ type: "paragraph" }]);
    }
    for (const code of [["for each in range(10):", "total = total + each"], ["SELECT name FROM plants WHERE age", "ORDER BY name"], ["import numpy as np", "x = np.zeros(3)"], ["if (a > b) return the_first(a, b);", "return b;"]]) {
      expect(belowTitle(...code)).toMatchObject([{ type: "code" }]);
    }
  });

  it("detects bulleted and numbered lists, with wrapped item text", () => {
    const m = buildModel([page([run("• first item", 72, 700), run("• second item", 72, 686), run("continues here", 90, 672), run("1. one", 72, 640), run("2. two", 72, 626)])]);
    const lists = m.blocks.filter((b) => b.type === "list");
    expect(lists).toHaveLength(2);
    expect(lists[0].type === "list" && lists[0].ordered).toBe(false);
    expect(lists[0].text).toContain("second item continues here");
    expect(lists[1].type === "list" && lists[1].ordered).toBe(true);
  });

  it.each([["•", "•", false], ["1.", "1.", true]] as const)(
    "removes a %s list marker whose font style is different from the item", (marker, prefix, ordered) => {
      const m = buildModel([page([
        run(marker, 72, 695, 12, "Times-Bold"),
        run(" styled item", 84, 695, 12, "Times-Italic"),
        run(" continues", 155, 695),
      ])]);
      expect(m.blocks[0]).toMatchObject({
        type: "list", ordered,
        text: `${prefix} styled item continues`,
        items: [[{ t: "styled item", i: true }, { t: " continues" }]],
      });
    },
  );

  it("drops page numbers and a running head that repeats across pages", () => {
    const pages = [1, 2, 3, 4].map((n): PageInput => page([
      run("Chapter One: Beginnings", 72, 770, 9), run(String(n), 300, 30, 9),
      run(`Real content for page ${n} that must be kept in the text.`, 72, 600),
    ], { pageNumber: n }));
    const m = buildModel(pages);
    expect(m.text).not.toMatch(/Chapter One/);
    expect(m.text).not.toMatch(/^\d$/m);
    expect(m.pages.map((p) => p.text)).toEqual([1, 2, 3, 4].map((n) => `Real content for page ${n} that must be kept in the text.`));
  });

  it("uses printed page labels and gives every block a stable id", () => {
    const input = [page([run("Preface text goes here for the reader.", 72, 600)], { label: "iv" })];
    const a = buildModel(input), b = buildModel(input);
    expect(a.pages[0].label).toBe("iv");
    expect(a.blocks[0].id).toBe(b.blocks[0].id);
    expect(a.blocks[0].id).toMatch(/^p1-b0-[a-z0-9]+$/);
  });

  it("an empty page and a page with only whitespace yield no blocks and no crash", () => {
    const m = buildModel([page([]), page([run("   ", 72, 700)], { pageNumber: 2 })]);
    expect(m.blocks).toEqual([]);
    expect(m.textLength).toBe(0);
  });

  it("normalizeSpans merges, collapses and trims", () => {
    expect(normalizeSpans([{ t: "  a " }, { t: " b" }, { t: " c  ", b: true }])).toEqual([{ t: "a b" }, { t: " c", b: true }]);
  });
});
