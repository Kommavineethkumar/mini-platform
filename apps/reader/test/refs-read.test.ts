// The reference list of a PDF, from words at places on its pages: numbered and by author and year, hanging lines, columns, page
// breaks, and where each entry is cited first. And the pages that are no reference list.
import { describe, expect, it } from "vitest";
import { joinRef } from "../src/refs/entries";
import { column, H, listOf, type Sheet } from "./refs-kit";

const PROSE = "The harbour keeps a record of every tide and the wall is measured twice a year by hand.";
const FILL = (n: number) => Array.from({ length: n }, () => PROSE);
const text = (sheets: Sheet[]) => listOf(sheets).then((l) => l?.refs.map((r) => r.text));

const NUMBERED = [
  "# References",
  "[1] Ann Lee and Bob Ray. Attention for tides. In Advances in Harbour",
  ">Systems, pages 5998–6008, 2017.",
  "[2] Cy Dow. Quay walls we knew. arXiv preprint arXiv:1607.",
  ">06450, 2016.",
  "[3] Dee Fox, Eli Gow, and Fay Hun. Self-",
  ">attention in the north. Coast, 12(3):4–9, 2019.",
];

describe("a numbered list", () => {
  it("has one entry for each number, its lines joined, and the first place it is cited", async () => {
    const list = await listOf([
      { words: column(["# Tides", `${PROSE} Walls move [2, 3].`, "", `Tides rise [1–3] as was shown. ${PROSE}`, "", "In the range [0, 1] nothing is cited."], 60, 700) },
      { words: column(NUMBERED, 60, 700) },
    ]);
    expect(list?.refs.map((r) => [r.label, r.parts.title, r.parts.year, r.page])).toEqual([["1", "Attention for tides", "2017", 2], ["2", "Quay walls we knew", "2016", 2], ["3", "Self-attention in the north", "2019", 2]]);
    expect(list?.refs[1]?.parts.arxiv).toBe("1607.06450");
    expect(list?.refs.map((r) => r.cited && [r.cited.page, r.cited.text.slice(...(r.cited.marks[0] ?? [0, 0]))])).toEqual([[1, "[1–3]"], [1, "[2, 3]"], [1, "[2, 3]"]]);
  });
  it("reads “1.” with its number set apart, and a line that opens with another number", async () => {
    const sheet = { words: [...column(["# 7 References"], 60, 720), ...[["1.", "Lee, A., Ray, B.: Attention for tides. Coast (2017)"], ["2.", "Dow, C.: Quay walls we knew. In: Harbours, pp. 3–9."], ["", "12. Springer, Berlin (2018)"], ["3.", "Fox, D.: The north sea and its walls. Coast (2019)"]].flatMap(([n, t], i) => [...(n ? [{ x: 60, y: 690 - i * 12, text: n }] : []), { x: 90, y: 690 - i * 12, text: t }])] };
    const list = await listOf([sheet]);
    expect(list?.refs.map((r) => [r.label, r.text])).toEqual([["1", "Lee, A., Ray, B.: Attention for tides. Coast (2017)"], ["2", "Dow, C.: Quay walls we knew. In: Harbours, pp. 3–9. 12. Springer, Berlin (2018)"], ["3", "Fox, D.: The north sea and its walls. Coast (2019)"]]);
  });
  it("follows two columns and the next page, past the page number and the running head, and stops at the appendix", async () => {
    const entry = (n: number) => [`[${n}] Ann Lee${n} and Bob Ray. Tides of the`, `>harbour part ${n} of many. Coast, ${1990 + n}.`];
    const run = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => entry(a + i)).flat();
    const head = { x: 250, y: H - 30, text: "Tides and walls" };
    const list = await listOf([
      { words: [head, ...column(FILL(12), 60, 700), { x: 298, y: 30, text: "1" }] },
      { words: [head, ...column(["# References", ...run(1, 8), "[9] Ann Lee9 and Bob Ray. Tides of the"], 50, 700), ...column([">harbour part 9 of many. Coast, 1999.", ...run(10, 17)], 320, 700), { x: 298, y: 30, text: "2" }] },
      { words: [head, ...column(run(18, 19), 50, 700), ...column(run(20, 21), 320, 700), ...column(["# A Proofs", ...FILL(4)], 50, 600), { x: 298, y: 30, text: "3" }] },
    ]);
    expect(list?.refs.map((r) => r.label)).toEqual(Array.from({ length: 21 }, (_, i) => String(i + 1)));
    expect(list?.refs[8]?.text).toBe("Ann Lee9 and Bob Ray. Tides of the harbour part 9 of many. Coast, 1999.");
    expect(list?.refs[20]?.text).toBe("Ann Lee21 and Bob Ray. Tides of the harbour part 21 of many. Coast, 2011.");
  });
  it("takes “(2)” for a citation only where round brackets name most of the list", async () => {
    const list = (body: string[]) => listOf([{ words: column(["# Tides", ...body], 60, 700) }, { words: column(NUMBERED, 60, 700) }]);
    expect((await list(["Walls move (1, 2) and tides rise (3).", "", PROSE]))?.refs.map((r) => r.cited?.page)).toEqual([1, 1, 1]);
    expect((await list(["The sum is (2).", "", PROSE]))?.refs.map((r) => r.cited)).toEqual([undefined, undefined, undefined]);
  });
});

describe("a list by author and year", () => {
  const HANGING = ["# Bibliography", "Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis of", ">decision under risk. Econometrica, 47(2), 263–291.", "Lee, A. (2019a). Tides of the northern harbour. Coast, 3, 1–9.", "Lee, A. (2019b). Tides of the southern harbour. Coast, 4, 1–9.", "Smith, J., Ray, B., & Fox, D. (2020). Walls that move in the night.", ">Coast, 5, 1–9."];
  it("is cut where a line hangs out, and cited by name and year", async () => {
    const list = await listOf([{ words: column(["# Tides", "Walls move (Smith et al., 2020; Lee, 2019b). As Kahneman and Tversky (1979) showed, people fear a loss.", "", PROSE], 60, 700) }, { words: column(HANGING, 60, 700) }]);
    expect(list?.refs.map((r) => r.text)).toEqual([`${HANGING[1]} ${HANGING[2]?.slice(1)}`, HANGING[3], HANGING[4], `${HANGING[5]} ${HANGING[6]?.slice(1)}`]);
    expect(list?.refs.map((r) => r.cited?.text.slice(...(r.cited.marks[0] ?? [0, 0])))).toEqual(["Kahneman and Tversky (1979)", undefined, "Lee, 2019b", "Smith et al., 2020"]);
  });
  it("is cut at the gaps where every line starts at the margin", async () => {
    const flat = ["# References", "Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis of", "decision under risk. Econometrica, 47(2), 263–291.", "", "Lee, A. (2019). Tides of the harbour. Coast, 3, 1–9.", "", "Smith, J. (2020). Walls that move in the", "night and the day. Coast, 5, 1–9."];
    expect(await text([{ words: column(flat, 60, 700) }])).toEqual([`${flat[1]} ${flat[2]}`, flat[4], `${flat[6]} ${flat[7]}`]);
  });
  it("is cut by what a line says where neither tells", async () => {
    const flat = ["# References", "Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis of", "Decision under risk. Econometrica, 47(2), 263–291.", "Lee, A. (2019). Tides of the harbour. Coast, 3, 1–9.", "Smith, J. (2020). Walls that move in the", "Northern night and the day. Coast, 5, 1–9."];
    expect(await text([{ words: column(flat, 60, 700) }])).toEqual([`${flat[1]} ${flat[2]}`, flat[3], `${flat[4]} ${flat[5]}`]);
  });
  it("keeps an entry whole when a column opens with the rest of it", async () => {
    const left = ["# References", ...Array.from({ length: 6 }, (_, i) => [`Lee, A. (${1990 + i}). Tides of the harbour`, `>and its walls, part ${i}. Coast.`]).flat(), "Moe, B. (2001). Walls that move in the"];
    const right = [">night and in the day. Coast.", ...Array.from({ length: 6 }, (_, i) => [`Ray, C. (${1990 + i}). Harbours of the north`, `>and their walls, part ${i}. Coast.`]).flat()];
    const list = await text([{ words: [...column(left, 50, 700), ...column(right, 320, 700)] }]);
    expect(list).toHaveLength(13);
    expect(list?.[6]).toBe("Moe, B. (2001). Walls that move in the night and in the day. Coast.");
  });
  it("gives no place to two works one name wrote in one year", async () => {
    const list = await listOf([{ words: column(["# Tides", "Walls move (Lee, 2019) at night.", "", PROSE], 60, 700) }, { words: column(["# References", "Lee, A. (2019). Tides of the northern harbour. Coast, 3, 1–9.", "Lee, A. (2019). Tides of the southern harbour. Coast, 4, 1–9."], 60, 700) }]);
    expect(list?.refs.map((r) => r.cited)).toEqual([undefined, undefined]);
  });
  it("reads a dash as the names above it", async () => {
    const list = await listOf([{ words: column(["# References", "Ostrom, Elinor. 1990. Governing the Commons. Cambridge.", "———. 2005. Understanding Institutional Diversity. Princeton."], 60, 700) }]);
    expect(list?.refs[1]?.parts).toMatchObject({ authors: ["Ostrom, Elinor"], year: "2005", title: "Understanding Institutional Diversity" });
  });
});

describe("what goes with an entry", () => {
  it("takes the address the PDF links, whole", async () => {
    const list = await listOf([{ words: column(NUMBERED, 60, 700), links: [{ rect: [70, 684, 300, 696], url: "https://doi.org/10.1000/tides.2017" }, { rect: [70, 100, 300, 110], url: "https://elsewhere.example/" }] }]);
    expect(list?.refs.map((r) => r.parts.doi)).toEqual(["10.1000/tides.2017", undefined, undefined]);
  });
  it("keeps the lists of a book's chapters apart", async () => {
    const chapter = (n: number): Sheet[] => [{ words: column([`# Chapter ${n}`, `Walls of part ${n} move [1] and rise [2].`, "", PROSE], 60, 700) }, { words: column(["# References", `[1] Ann Lee. Tides of part ${n}. Coast, 2017.`, `[2] Bob Ray. Walls of part ${n}. Coast, 2018.`], 60, 700) }];
    const list = await listOf([...chapter(1), ...chapter(2)]);
    expect(list?.lists).toBe(2);
    expect(list?.refs.map((r) => [r.label, r.cited?.page])).toEqual([["1", 1], ["2", 1], ["1", 3], ["2", 3]]);
  });
  it("finds none in a contents page, in a heading with no list, or without a heading", async () => {
    expect(await listOf([{ words: column(["# Contents", "Tides", "Walls", "References", "Appendix"], 60, 700) }, { words: column(FILL(10), 60, 700) }])).toBeNull();
    expect(await listOf([{ words: column(["# References", ...FILL(6)], 60, 700) }])).toBeNull();
    expect(await listOf([{ words: column(NUMBERED.slice(1), 60, 700) }])).toBeNull();
    expect(await listOf([{ words: [] }])).toBeNull();
  });
});

describe("two lines of an entry", () => {
  it.each([
    ["https://doi.org/10.1145/", "3292500.3330701", true, "https://doi.org/10.1145/3292500.3330701"],
    ["https://www.harbour.example/tides", "Accessed 4 May 2020", true, "https://www.harbour.example/tides Accessed 4 May 2020"],
    ["https://www.harbour.example/tides", "2020.", true, "https://www.harbour.example/tides 2020."],
    ["pages 5998-", "6008, 2017", true, "pages 5998-6008, 2017"],
    ["the govern-", "ment of tides", true, "the government of tides"],
    ["Ann Lee-", "Ray and others", true, "Ann Lee-Ray and others"],
    ["Attention for", "tides", false, "Attention for tides"],
  ])("%s | %s", (a, b, full, want) => { expect(joinRef(a, b, full)).toBe(want); });
  it("keeps a hyphen the PDF writes elsewhere", () => {
    expect(joinRef("cross-", "border trade", true, "all cross-border trade")).toBe("cross-border trade");
    expect(joinRef("co-", "operation of ports", true, "their cooperation was")).toBe("cooperation of ports");
  });
});
