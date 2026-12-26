// A sheet on paper: every row on one page and one only, headings on each, words broken and never lost, columns that fit, and an end
// to how many pages there are.
import { writeFileSync } from "node:fs";
import { newTable, Work } from "@mini/tables/file";
import { describe, expect, it } from "vitest";
import { broken, columnsOn, MOST_PAGES, PAPER_CSS, type PaperHow, paperOf, paperPages, PRINT_CSS, pageCss, SMALLEST } from "../src/out/paper";
import { type OutSheet, tableOut } from "../src/out/sheets";

const measure = (t: string, bold: boolean) => t.length * (bold ? 7 : 6.4);
const A4: PaperHow = { wide: false, size: "a4", fit: true };
const make = async (n: number, more = 0): Promise<OutSheet> => {
  const s = await (await newTable({ columns: ["No", "What", "Date", "Amount", ...Array.from({ length: more }, (_, i) => `More words here ${i}`)], rows: Array.from({ length: n }, (_, i) => [`N${i}`, i % 7 ? `Thing number ${i}` : `A longer thing that needs more than a line of its own on the paper, number ${i}, and then some more words after it`, `2026-03-${String(1 + (i % 28)).padStart(2, "0")}`, `$${(i * 13.7).toFixed(2)}`, ...Array.from({ length: more }, (_, k) => `word ${k} and ${i}`)]) }, { dayFirst: true })).sheet(0);
  return tableOut(s, Array.from({ length: n }, (_, i) => i));
};
const pages = (s: OutSheet, how: PaperHow) => paperPages(s, how, { title: "Spending <2026>", sub: "26 Dec 2026 · rows" }, measure, new Work());

describe("words on paper", () => {
  it("break between words, at line ends, and inside a word only when it is wider than the column", () => {
    const wide = (t: string) => t.length;
    expect(broken("one two three", 7, wide)).toEqual(["one two", "three"]);
    expect(broken("a\nb", 7, wide)).toEqual(["a", "b"]);
    expect(broken("abcdefghijkl mn", 5, wide)).toEqual(["abcde", "fghij", "kl mn"]);
    expect(broken("", 5, wide)).toEqual([""]);
  });
});

describe("pages", () => {
  it("hold every row once, with the headings, the title and the number on each", async () => {
    const s = await make(200), p = await pages(s, A4);
    expect(p.pages.length).toBeGreaterThan(3);
    expect(p.pages.map((x) => x.from)).toEqual([0, ...p.pages.slice(0, -1).map((x) => x.to)]);
    expect([p.pages.at(-1)?.to, p.rows, p.cut]).toEqual([200, 200, 0]);
    const all = p.pages.map((_, i) => p.html(i));
    all.forEach((html, i) => { expect(html).toContain('<th scope="col">What</th>'); expect(html).toContain(`Page ${i + 1} of ${all.length}`); expect(html).toContain("Spending &#60;2026&#62;"); });
    for (let r = 0; r < 200; r++) expect(all.filter((h) => h.includes(`<td>N${r}</td>`))).toHaveLength(1);
    // What stands on a page fits it.
    const high = all.map((h) => [...h.matchAll(/<tr[^>]*height:([\d.]+)px/g)].reduce((n, m) => n + Number(m[1]), 0));
    expect(Math.max(...high)).toBeLessThan(1123 - 36 * 3.78 - 26 + 1);
    if (process.env.LOOK) writeFileSync(`${process.env.LOOK}/paper.html`, `<!doctype html><meta charset="utf-8"><style>${pageCss(A4).replaceAll("body>:not(.tables-print){display:none!important}", "")}body{margin:0}${PAPER_CSS}${PRINT_CSS}</style>${all.slice(0, 2).join("")}`);
  });
  it("make the type smaller for many columns, and go on side by side when even that is not enough", async () => {
    const some = await make(20, 6), fits = columnsOn(some, 688, true, measure), free = columnsOn(some, 688, false, measure), lots = columnsOn(await make(20, 40), 688, true, measure);
    expect([fits.sets.length, fits.type < 12, Math.round(fits.widths.reduce((a, b) => a + b, 0)) <= 689]).toEqual([1, true, true]);
    expect([free.type, free.sets.length > 1, free.sets.every((x) => x[0] === 0)]).toEqual([12, true, true]);
    expect([lots.type, new Set(lots.sets.flat()).size]).toEqual([SMALLEST, 44]);
    for (const { sets, widths } of [free, lots]) for (const set of sets) expect(set.reduce((n, c) => n + widths[c], 0)).toBeLessThan(690);
    const p = await pages(some, { ...A4, fit: false });
    expect(p.pages.length % p.sets).toBe(0);
    if (process.env.LOOK) { const wide: PaperHow = { ...A4, wide: true }, q = await pages(some, wide); writeFileSync(`${process.env.LOOK}/paper-wide.html`, `<!doctype html><meta charset="utf-8"><style>${pageCss(wide).replaceAll("body>:not(.tables-print){display:none!important}", "")}body{margin:0}${PAPER_CSS}${PRINT_CSS}</style>${q.html(0)}`); }
  });
  it("end somewhere, and say how many rows are on them", async () => {
    const p = await pages(await make(12_000), A4);
    expect(p.pages).toHaveLength(MOST_PAGES);
    expect([p.rows < 12_000, p.rows]).toEqual([true, p.pages.at(-1)?.to]);
  });
  it("cut a cell only where it is longer than a page, and count it", async () => {
    const s = await (await newTable({ columns: ["What"], rows: [["short"], ["word ".repeat(9000)]] })).sheet(0), p = await pages(tableOut(s, [0, 1]), A4);
    expect([p.cut, p.rows]).toEqual([1, 2]);
  });
  it("are of the size people have there", () => expect(["en-US", "en-GB", "ta-IN", "de"].map(paperOf)).toEqual(["letter", "a4", "a4", "a4"]));
});
