// "See what a reference points to" (Labs): which words refer to something, which of them mean another document, and the one
// caption, heading, note or entry each points to, with nothing offered when that is not certain.
import { describe, expect, it } from "vitest";
import { findReferences, indexReferences, referencesIn } from "../src/labs/references";
import { findTerms, indexTerms } from "../src/labs/terms";
import { fixtureModel } from "./pdf-node";
import { buildModel, type PageInput, type ReadingModel } from "../src/reading/model";
import { modelOf, must, pageOf } from "./labs-kit";

const refs = (text: string) => referencesIn(text).map((r) => [text.slice(r.start, r.end), r.names[0]]);
const found = async (m: ReadingModel) => new Map((await findReferences(m)).map((t) => [t.term, must(t.definitions[0])]));
const names = async (...pages: string[][]) => [...(await found(modelOf(...pages))).keys()];
const LONG = "This paragraph is long enough to be read as running text and not as anything else.";
/** Small print at the foot of a page, one line each. */
const foot = (...lines: string[]): PageInput["items"] => lines.map((str, i) => ({ str, transform: [8, 0, 0, 8, 72, 300 - i * 30], width: str.length * 4, fontName: "Times-Roman" }));

describe("what refers to something", () => {
  it.each([
    ["As Table 3 shows, and see Fig. 2.", [["Table 3", "Table 3"], ["Fig. 2", "Figure 2"]]],
    ["under section 4.2(b) and clause 12.1.", [["section 4.2", "Section 4.2"], ["clause 12.1", "Clause 12.1"]]],
    ["Tables 3 and 4, and Figures 1, 2 or 5", [["Tables 3", "Table 3"], ["4", "Table 4"], ["Figures 1", "Figure 1"], ["2", "Figure 2"], ["5", "Figure 5"]]],
    ["see Appendix B, Annex 1 and SCHEDULE 2", [["Appendix B", "Appendix B"], ["Annex 1", "Annex 1"], ["SCHEDULE 2", "Schedule 2"]]],
    ["(see footnote 7) and §4.1", [["footnote 7", "Footnote 7"], ["§4.1", "Section 4.1"]]],
    ["as shown before [12], and in [3, 7]", [["[12]", "[12]"], ["3", "[3]"], ["7", "[7]"]]],
    ["Table 3 in [12]", [["[12]", "[12]"]]],
    ["clause 4 and section 12 of the Act", [["clause 4", "Clause 4"]]],
    ["section 4 and section 5 apply", [["section 4", "Section 4"], ["section 5", "Section 5"]]],
    ["Smith[4] says so", [["[4]", "[4]"]]],
    ["clause 4 to the extent it applies; section 4 of this report", [["clause 4", "Clause 4"], ["section 4", "Section 4"]]],
    ["Sections 4.2(a) and 4.3; section 13 or 15(d) of this Agreement; Table 3 in the Appendix", [["Sections 4.2", "Section 4.2"], ["section 13", "Section 13"], ["Table 3", "Table 3"]]],
    ["Section I sets this out, and in 2019, Table 3 shows it", [["Section I", "Section I"], ["Table 3", "Table 3"]]],
    ["the Companies Act 2006, section 12, but clause 4 and section 4 apply", [["clause 4", "Clause 4"], ["section 4", "Section 4"]]],
  ])("reads %s", (text, want) => { expect(refs(text)).toEqual(want); });
  it.each([
    "section 12 of the Companies Act", "Companies Act 2006, section 12", "Article 6 GDPR", "Table 3 in Patel (2020)", "see [12, Section 4]", "Smith's Table 3", "Smith et al. (2019), Table 3", "Schedule 2 to the Act",
    "section 12 and section 13 of the Act", "section 12(1) or (2) of the Act", "the Companies Act 2006 (section 12)", "Section 7 CCPA",
    "Section 13 or 15(d) of the Securities Exchange Act", "Sections 13(a) and 15(d) of the Act", "section 12(3) and (4), Companies Act 2006", "section 12 Companies Act 2006", "Article 6 and Article 9 GDPR",
    "section 12 under the Companies Act", "clause 4 (Payment terms) of the Lease", "Treas. Reg. § 1.4", "Companies Act 2006, section 12 and section 13", "Smith's Table 3 and Table 4", "(Smith, 2019, Table 3)", "Smith (2019, Table 3)",
    "in the range [0, 1]", "In this section I describe", "the study notes 3 outcomes", "it charts 5 years",
    "a timetable 3 days long", "x[12] = row_2[1]", "schedule a meeting", "the exhibit a visitor saw", "in 2019 [2019]", "section heads", "tables 3x the size".replace("3x", "33xx"),
  ])("leaves %s alone", (text) => { expect(refs(text)).toEqual([]); });
  it("tries the whole of a label first, and then the part that has a caption", () => {
    expect(referencesIn("Figure 2a").map((r) => r.names)).toEqual([["Figure 2a", "Figure 2"]]);
    expect(referencesIn("Table 2-1").map((r) => r.names)).toEqual([["Table 2-1"]]);
    expect(referencesIn("Tables 3-5").map((r) => r.names)).toEqual([["Table 3-5", "Table 3"]]);
    expect(referencesIn("Appendix A.2").map((r) => r.names)).toEqual([["Appendix A.2", "Section A.2"]]);
  });
});

describe("what it points to", () => {
  it("finds captions, not sentences that open with the same words", async () => {
    const m = await found(modelOf(["Table 3: Revenue by region, 2024.", "Table 3 shows that revenue grew in every region of the country."], ["Figure 2. How a claim moves through the office", "Table 4", LONG]));
    expect(m.get("Table 3")).toMatchObject({ page: 1, text: "Table 3: Revenue by region, 2024.", on: "Table 3: Revenue by region, 2024." });
    expect(m.get("Figure 2")?.page).toBe(2);
    expect(m.get("Table 4")).toMatchObject({ text: `Table 4: ${LONG}`, on: "Table 4" });
  });
  it("gives a heading with its first lines, and a heading straight over another the words under that one", async () => {
    const m = await found(modelOf(["# 4 Payment", "# 4.1 Fees", LONG, "# 4.2 Late payment", "Interest runs from the due date until the day the sum is paid in full."], ["# Appendix B: Rates", "All rates are in pounds and do not include tax of any kind."]));
    expect(m.get("Section 4.2")).toMatchObject({ long: "4.2 Late payment", text: "Interest runs from the due date until the day the sum is paid in full." });
    expect(m.get("Clause 4.2")).toBeTruthy();
    expect(m.get("Section 4")).toMatchObject({ long: "4 Payment", text: LONG });
    expect(m.get("Appendix B")).toMatchObject({ page: 2, long: "Appendix B: Rates" });
  });
  it("finds numbered clauses that are plain paragraphs, also when several are set as one", async () => {
    const m = await found(modelOf(["12.1 The Supplier shall deliver the goods to the address given in the order. 12.2 The Buyer shall inspect them within ten working days."]));
    expect(m.get("Clause 12.1")?.text).toBe("12.1 The Supplier shall deliver the goods to the address given in the order.");
    expect(m.get("Clause 12.2")).toMatchObject({ on: "12.2 The Buyer shall inspect them within ten working days." });
  });
  it("says the page an entry is on when the passage before it runs over from the page before", async () => {
    const m = await found(modelOf(["# References", "[1] Smith, J. On rates and how they are set in the north,"], ["and in the south. [2] Jones, K. On fees. 2020."]));
    expect([m.get("[1]")?.page, m.get("[2]")]).toMatchObject([1, { page: 2, label: "2", on: "[2] Jones, K. On fees. 2020." }]);
  });
  it("offers nothing for a number that is only the start of a line, or a label found twice", async () => {
    expect(await names(["4.2 GHz radios are used across the whole of the site and in every vehicle that visits it."])).toEqual([]);
    expect(await names(["Table 1: First of the two"], ["Table 1: Second of the two"])).toEqual([]);
    expect(await names(["Table 1: First of the two"], ["Table 1 (continued)"])).toEqual(["Table 1"]);
    expect(await names(["The rest is set out in the notes and in the", "Section 4.2 Agreement that both sides signed."])).toEqual([]);
  });
  it("does not take a schedule's numbers for those of the clauses before it", async () => {
    const clauses = [`1. ${LONG}`, "2. The Buyer shall pay the price within thirty days of the date of the invoice.", `3. ${LONG}`], schedule = ["# Schedule 1", "# 1 Definitions", LONG, "# 2 Prices", LONG];
    expect(await names(clauses, schedule)).toEqual(["Schedule 1"]);
    // Steps set out in a report do not take its own headings away, and neither does a sentence that ends in "note." or "section.".
    expect(await names(["# 1 Method", LONG, "1. Open the box.", "2. Read the note.", "# 2 Results", LONG])).toEqual(expect.arrayContaining(["Section 1", "Section 2"]));
  });
  it("sets a table of contents aside", async () => {
    const m = await found(modelOf(["Contents", "4.1 Fees ........ 2", "4.2 Late payment 2", "Table 3: Revenue by region 2"], ["# 4.1 Fees", LONG, "# 4.2 Late payment", LONG, "Table 3: Revenue by region"]));
    expect(["Section 4.1", "Section 4.2", "Table 3"].map((k) => m.get(k)?.page)).toEqual([2, 2, 2]);
    expect(await names(["Contents", "Table 3: Revenue by region 2", LONG])).toEqual([]);
    // The second page of one has no heading of its own.
    expect(await names(["Contents", "4.1 Fees 3"], ["4.2 Late payment 3", "4.3 Tax 4", "4.4 Refunds 5", "4.5 Notice 6"], [LONG])).toEqual([]);
    // A caption that happens to end in a number is still a caption.
    expect(await names(["Table 3: Revenue in 2024", LONG])).toEqual(["Table 3"]);
  });
  it("reads the entries of a reference list, one by one or run together, and a numbered list under that heading", async () => {
    const m = await found(modelOf(["# References", "[1] Smith, J. On rates. 2019. [2] Jones, K. On fees. 2020.", "[3] Patel, R. On time. 2021."]));
    expect([...m].map(([k, d]) => [k, d.text])).toEqual([["[1]", "[1] Smith, J. On rates. 2019."], ["[2]", "[2] Jones, K. On fees. 2020."], ["[3]", "[3] Patel, R. On time. 2021."]]);
    expect(await names(["1. Open the box.", "2. Read the note."], ["# References", "1. Smith, J. On rates.", "2. Jones, K. On fees."])).toEqual(expect.arrayContaining(["[1]", "[2]"]));
    expect(await names(["[4] showed that this holds for most of the cases that were looked at."])).toEqual([]);
  });
  it("finds a footnote in the small print, and nothing when every page starts again at 1", async () => {
    const page = (n: number, ...notes: string[]) => pageOf([LONG, LONG, LONG], n, foot(...notes));
    const one = await found(buildModel([page(1, "6 See the annual report for 2020.", "7 Figures are rounded to the nearest pound.", "8Costs leave out the regions, whose accounts were still open.")]));
    expect(one.get("Footnote 7")).toMatchObject({ page: 1, text: "7 Figures are rounded to the nearest pound." });
    expect(one.get("Footnote 8")).toMatchObject({ text: "8 Costs leave out the regions, whose accounts were still open.", on: "8Costs leave out the regions, whose accounts were still open." });
    const again = await found(buildModel([page(1, "1 See the annual report."), page(2, "1 Rounded to the nearest pound.")]));
    expect(again.get("Footnote 1")).toBeUndefined();
  });
  it("does not take a footnote for a note to the accounts", async () => {
    const small = foot("5 Restated.", "6 Rounded to the nearest pound.");
    const m = await found(buildModel([pageOf(["# Notes to the financial statements", LONG, LONG, LONG], 1, small)]));
    expect([m.has("Footnote 5"), m.has("Note 5")]).toEqual([true, false]);
  });
  it("gives up on a number that opens something on every page without weighing each against the rest", async () => {
    const pages = Array.from({ length: 3000 }, (_, i) => [`1.1 Item for the week that ended on day ${i % 900}`, `1.2 Other ${LONG}`]);
    const from = Date.now();
    expect(await names(...pages)).toEqual([]);
    expect(Date.now() - from).toBeLessThan(4000);
  });
  it("reads a real PDF without inventing targets, and stops when it is cancelled", async () => {
    for (const f of ["structured-fixture.pdf", "two-column-fixture.pdf", "long-fixture.pdf"]) {
      const { doc, model } = await fixtureModel(f);
      const all = await findReferences(must(model));
      for (const t of all) { const d = must(t.definitions[0]); expect(must(model).blocks.find((b) => b.id === d.blockId)?.page, `${f}: ${t.term}`).toBe(d.page); expect(d.on).not.toBe(""); }
      await doc.destroy();
    }
    await expect(findReferences(modelOf(["Table 1: One"]), { cancelled: () => true })).rejects.toThrow("Cancelled");
    expect(await findReferences(modelOf([]))).toEqual([]);
  });
});

describe("looking one up", () => {
  const doc = modelOf(["The “Supplier” means Acme. Table 3 sets out what the Supplier is paid. See Tables 3 and 9, and Figure 2a.", "Table 3: Payments to the Supplier", "Figure 2: The parts"], ["Table 3 again."]);
  it("answers only for what this PDF has, and never on the target itself", async () => {
    const index = indexReferences(await findReferences(doc));
    const text = "Table 3 sets out more. See Tables 3 and 9, and Figure 2a.";
    expect(index.uses(text).map((u) => [text.slice(u.start, u.end), u.term.term])).toEqual([["Table 3", "Table 3"], ["Tables 3", "Table 3"], ["Figure 2a", "Figure 2"]]);
    expect(index.uses("Table 3: Payments to the Supplier")).toEqual([]);
    expect(index.uses("Table 3")).toEqual([]);
    expect(index.at(text, 2)?.term.reference).toBe(true);
    expect(index.at(text, 12)).toBeNull();
  });
  it("shares one index with the terms, a reference first where the two overlap", async () => {
    const refsIndex = indexReferences(await findReferences(doc)), terms = indexTerms(await findTerms(doc)), both = must(refsIndex.with)(terms);
    expect(both.uses("The Supplier reads Table 3 today.").map((u) => u.term.term)).toEqual(["Supplier", "Table 3"]);
    expect([...both.first(must(doc.pages[1])).values()].flat(2).map((u) => u.term.term)).toEqual(["Table 3"]);
    const clash = indexTerms([{ key: "x", term: "Table 3", short: false, definitions: [] }]);
    expect(must(refsIndex.with)(clash).uses("see Table 3 now").map((u) => u.term.reference)).toEqual([true]);
  });
  it("is not held up by a long run of spaces in a line of the PDF", () => {
    const from = Date.now();
    expect(refs(`Tables 1,${" ".repeat(50_000)}x`)).toEqual([["Tables 1", "Table 1"]]);
    expect(Date.now() - from).toBeLessThan(1000);
  });
  it("answers nothing, for a PDF that has nothing to point to", () => { expect(indexReferences([]).uses("see Table 3")).toEqual([]); });
});
