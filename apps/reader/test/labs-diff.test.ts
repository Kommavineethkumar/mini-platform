// "What changed between two PDFs" (Labs): what counts as a change, what the layout does that never is one, moved and edited
// passages, the way it reads either way round, and that it stays bounded on long documents.
import { describe, expect, it, vi } from "vitest";
import { clipSegments, compareModels, comparisonText, diffWords, leftOut, segmentsText, shownAt, spaced, summary, swapped, type Comparison } from "../src/labs/diff";
import { unitsOf } from "../src/labs/units";
import { modelOf, must } from "./labs-kit";

const compare = (older: string[][], newer: string[][], opts = {}): Promise<Comparison> => compareModels(modelOf(...older), modelOf(...newer), opts);
const brief = (c: Comparison) => c.changes.map((x) => [x.kind, segmentsText(x.segments)]);

const TERM = "This agreement starts on the effective date and runs for twelve months unless either party ends it.";
const FEES = "The customer shall pay the supplier a monthly fee of $500 within 30 days of each invoice.";
const LAW = "The laws of England and Wales govern this agreement and any dispute about it.";
const NOTICE = "Notices must be in writing and sent to the address each party gives the other for that purpose.";

describe("words inside a passage", () => {
  it("shows what was taken out and what was put in, in reading order", () => {
    expect(segmentsText(must(diffWords(FEES, FEES.replace("$500", "$750").replace("30 days", "14 days"))).segments))
      .toBe("The customer shall pay the supplier a monthly fee of [removed: $500] [added: $750] within [removed: 30] [added: 14] days of each invoice.");
  });
  it("gives the changed words' places in both texts", () => {
    const d = must(diffWords("Pay in ten days.", "Pay in five working days."));
    expect(d.removed.map(([a, b]) => "Pay in ten days.".slice(a, b))).toEqual(["ten"]);
    expect(d.added.map(([a, b]) => "Pay in five working days.".slice(a, b))).toEqual(["five working"]);
  });
  it.each([
    ["curly quotes and apostrophes", "the \"Supplier\" and the supplier's staff", "the “Supplier” and the supplier’s staff"],
    ["ligatures", "the office of the first affiliate", "the oﬃce of the ﬁrst aﬃliate"],
    ["a hyphen at a line's end", "an agreement about non-disclosure", "an agree-ment about nondisclosure"],
    ["spacing", "a  party , or both ( together )", "a party, or both (together)"],
    ["dashes", "pages 4–6 – see below", "pages 4-6 - see below"],
    ["a word the layout split", "anyone may read it", "any one may read it"],
  ])("ignores %s", (_what, a, b) => { expect(diffWords(a, b)).toBeNull(); });
  it.each([
    ["a number", "within 30 days", "within 3 days"],
    ["a minus sign", "a change of -5 points", "a change of 5 points"],
    ["a capital that turns a word into a term", "each party", "each Party"],
    ["a word added at the very end", "The fee is fixed", "The fee is fixed annually"],
  ])("does not ignore %s", (_what, a, b) => { expect(diffWords(a, b)).not.toBeNull(); });
  it("takes a lone short word between two edits into one edit, but never a number", () => {
    expect(segmentsText(must(diffWords("the red of day", "the blue of night")).segments)).toBe("the [removed: red of day] [added: blue of night]");
    expect(segmentsText(must(diffWords("red 12 day", "blue 12 night")).segments)).toBe("[removed: red] [added: blue] 12 [removed: day] [added: night]");
  });
  it("shows a pair too long to compare word by word as replaced", () => {
    expect(must(diffWords("a b c d e", "a x y z e", 4)).segments).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b c d" }, { kind: "ins", text: "x y z" }, { kind: "same", text: "e" }]);
  });
  it("compares a script written without spaces character by character", () => {
    expect(must(diffWords("本合同有效期为一年。", "本合同有效期为两年。")).segments.filter((s) => s.kind !== "same")).toEqual([{ kind: "del", text: "一" }, { kind: "ins", text: "两" }]);
  });
  it("cuts long unchanged stretches down to a few words beside each edit", () => {
    const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ");
    const s = clipSegments([{ kind: "same", text: long }, { kind: "del", text: "x" }, { kind: "same", text: long }, { kind: "ins", text: "y" }, { kind: "same", text: "end" }], 3);
    expect(s.map((x) => x.text)).toEqual(["… w37 w38 w39", "x", "w0 w1 w2 … w37 w38 w39", "y", "end"]);
    expect([spaced("a", ","), spaced("(", "a"), spaced("a", "b")]).toEqual([false, false, true]);
  });
});

describe("lining two documents up", () => {
  it("finds nothing in the same text", async () => {
    const c = await compare([[TERM, FEES], [LAW]], [[TERM, FEES], [LAW]]);
    expect(c).toEqual({ changes: [], renumbered: 0, moved: 0 });
    expect(summary(c, "newer")).toBe("No changes to the words");
  });
  it("ignores where lines and pages break, hyphenation, page numbers and running heads", async () => {
    const cut = (t: string, at: string) => t.replace(at, "\n").replace("\n", `${at.trimEnd()}\n`);
    const older = [["Master agreement", TERM, FEES.slice(0, 41).trim(), "Page 1 of 3"], ["Master agreement", FEES.slice(41).trim(), LAW, "Page 2 of 3"], ["Master agreement", NOTICE, "Page 3 of 3"]];
    const newer = [[cut(TERM, "effective "), FEES.replace("supplier a", "sup-\nplier a"), LAW, NOTICE]];
    expect(older[0]?.[2]).toBe("The customer shall pay the supplier a mon");
    // The first version breaks "monthly" over the page with a hyphen, as a typesetter would.
    must(older[0])[2] = `${must(older[0])[2]}-`;
    const c = await compare(older, newer);
    expect(brief(c)).toEqual([]);
  });
  it("pairs an edited paragraph with its earlier self and lists added and removed ones where they stand", async () => {
    const c = await compare([[TERM, FEES, NOTICE], [LAW]], [[TERM.replace("twelve", "twenty four"), FEES], ["Either party may assign its rights with the other's consent.", LAW]]);
    expect(brief(c)).toEqual([
      ["changed", "This agreement starts on the effective date and runs for [removed: twelve] [added: twenty four] months unless either party ends it."],
      ["removed", `[removed: ${NOTICE}]`],
      ["added", "[added: Either party may assign its rights with the other's consent.]"],
    ]);
    expect(summary(c, "newer")).toBe("3 changes on 2 pages");
    const [changed, removed, added] = c.changes.map((x) => must(x));
    expect(changed?.newer).toMatchObject({ page: 1, label: "1" });
    expect(must(changed?.newer).marks.map(([a, b]) => must(changed?.newer).text.slice(a, b))).toEqual(["twenty four"]);
    expect(removed?.older).toMatchObject({ page: 1, text: NOTICE });
    // A removed passage has no place of its own in the newer one: the passage before the spot stands in.
    expect(shownAt(must(removed), "newer")).toMatchObject({ page: 1, text: FEES });
    expect(added?.newer).toMatchObject({ page: 2 });
  });
  it("does not report a passage that only moved, and pairs one that moved and was edited", async () => {
    const same = await compare([[TERM, FEES, LAW, NOTICE]], [[NOTICE, TERM, FEES, LAW]]);
    expect(same).toMatchObject({ changes: [], moved: 1 });
    const edited = await compare([[TERM, FEES, LAW, NOTICE]], [[NOTICE.replace("in writing", "by email"), TERM, FEES, LAW]]);
    expect(brief(edited)).toEqual([["changed", "Notices must be [removed: in writing] [added: by email] and sent to the address each party gives the other for that purpose."]]);
  });
  it("handles lines said more than once without inventing changes", async () => {
    const c = await compare([["Not used.", TERM, "Not used.", LAW, "Not used."]], [["Not used.", TERM, "Not used.", LAW, "Not used.", "Not used."]]);
    expect(brief(c)).toEqual([["added", "[added: Not used.]"]]);
  });
  it("treats a paragraph split in two, or two run together, as layout, edited or not", async () => {
    const both = `${TERM} ${LAW}`;
    expect((await compare([[FEES, both, NOTICE]], [[FEES, TERM, LAW, NOTICE]])).changes).toEqual([]);
    expect((await compare([[FEES, TERM, LAW, NOTICE]], [[FEES, both, NOTICE]])).changes).toEqual([]);
    const c = await compare([[FEES, both, NOTICE]], [[FEES, TERM.replace("twelve", "six"), LAW, NOTICE]]);
    expect(c.changes).toHaveLength(1);
    expect(c.changes[0]?.segments.filter((s) => s.kind !== "same")).toEqual([{ kind: "del", text: "twelve" }, { kind: "ins", text: "six" }]);
  });
  it("counts clauses that only changed their number instead of listing them", async () => {
    const c = await compare([["# 4.1 Fees and payment", FEES, "# 4.2 Governing law", LAW]], [["# 5.1 Fees and payment", FEES, "# 5.2 Governing law", LAW]]);
    expect(c).toMatchObject({ changes: [], renumbered: 2 });
  });
  it("ignores the page numbers of a contents list", async () => {
    const c = await compare([["Fees and payment ............ 4", TERM]], [["Fees and payment ................. 11", TERM]]);
    expect(c.changes).toEqual([]);
  });
  it("answers for an empty side", async () => {
    expect(brief(await compare([[]], [[LAW]]))).toEqual([["added", `[added: ${LAW}]`]]);
    expect(shownAt(must((await compare([[LAW]], [[]])).changes[0]), "newer")).toBeUndefined();
  });
});

describe("figures that layout could hide", () => {
  const words = async (a: string[][], b: string[][]) => { const c = await compare(a, b); return { edits: c.changes.map((x) => x.segments.filter((s) => s.kind !== "same").map((s) => s.text)), renumbered: c.renumbered }; };
  it.each([
    ["a passage that opens with a count", "30 days of notice is needed to leave.", "60 days of notice is needed to leave.", ["30", "60"]],
    ["a decimal that opens a passage", "1.5 million people live there now.", "2.5 million people live there now.", ["1.5", "2.5"]],
    ["a reference to another section", "Section 3 of the Act applies to this.", "Section 4 of the Act applies to this.", ["3", "4"]],
    ["a heading that counts", "# 30 Day trial of the service", "# 60 Day trial of the service", ["30", "60"]],
  ])("lists %s", async (_what, a, b, edit) => {
    expect(await words([[TERM, a, LAW]], [[TERM, b, LAW]])).toEqual({ edits: [edit], renumbered: 0 });
  });
  it.each([["Clause 4. Fees are due monthly in advance.", "Clause 5. Fees are due monthly in advance."], ["(b) the supplier keeps records", "(c) the supplier keeps records"], ["2.3 The supplier keeps records.", "2.4 The supplier keeps records."]])(
    "still counts a clause that only moved down: %s", async (a, b) => { expect(await words([[TERM, a, LAW]], [[TERM, b, LAW]])).toEqual({ edits: [], renumbered: 1 }); });
  it("lists a price set after a row of dots, however many dots", async () => {
    const list = (n: number, dots: string) => [TERM, `Membership ${dots} ${n}`, `Student ${dots} 20`, LAW];
    expect((await words([list(40, "........")], [list(45, "............")])).edits).toEqual([["40", "45"]]);
    expect((await words([list(40, "........")], [list(40, "............")])).edits).toEqual([]);
  });
  it("lists a total at the foot of every page, and still ignores a foot that counts pages", async () => {
    const letters = ["Rent", "Water", "Power", "Heat"];
    const doc = (totals: number[], from: number) => totals.map((t, i) => [`${letters[i]} is charged for the month as the lease says.`, `Report 2026, sheet ${from + i}`].concat(t ? [`Total due: ${t}`] : []));
    expect((await words(doc([500, 320, 410, 90], 1), doc([500, 320, 470, 90], 1))).edits).toEqual([["410", "470"]]);
    expect((await words(doc([0, 0, 0, 0], 1), doc([0, 0, 0, 0], 7))).edits).toEqual([]);
  });
});

describe("what was not compared", () => {
  it("counts pages with no text, either way round, and says so with the list", async () => {
    const c = await compare([[TERM], []], [[TERM], [], [], [LAW]]);
    expect(c.blank).toEqual({ older: 1, newer: 2 });
    expect(swapped(c).blank).toEqual({ older: 2, newer: 1 });
    const said = "No text was found on 1 page of the earlier version and 2 pages of the later version, so nothing on them was compared.";
    expect(leftOut(c)).toEqual([said]);
    expect(comparisonText(c, { older: "a", newer: "b" }, "newer")).toContain(said);
  });
  it("does not call what follows the cut of a very long PDF a change", async () => {
    const audit = "Records are open to audit on two working days of warning.", press = "Nobody speaks to newspapers without written consent.";
    const c = await compare([[TERM, FEES, LAW, NOTICE, audit]], [[press, TERM, FEES, LAW, NOTICE, audit]], { limits: { units: 4 } });
    expect(c.capped).toEqual({ olderPages: 1, newerPages: 1 });
    expect(brief(c)).toEqual([["added", `[added: ${press}]`]]);
  });
  it("gives no count of pages when some changes are not listed", async () => {
    const c = await compare([[TERM], [LAW]], [["Alpha beta gamma."], ["Delta epsilon zeta."]], { limits: { changes: 1 } });
    expect(summary(c, "newer")).toBe("4 changes");
  });
});

describe("either way round, as text, and bounded", () => {
  it("reads the other way round exactly as comparing the other way round does", async () => {
    const a = [[TERM, FEES, NOTICE], [LAW]], b = [[TERM.replace("twelve", "twenty four"), FEES], ["Either party may assign its rights.", LAW]];
    const flipped = swapped(await compare(a, b)), back = await compare(b, a);
    expect(new Set(brief(flipped).map(String))).toEqual(new Set(brief(back).map(String)));
    expect(shownAt(must(flipped.changes[0]), "older")).toMatchObject({ page: 1 });
    expect(swapped(flipped)).toEqual(await compare(a, b));
  });
  it("writes the list as plain text that needs no colour", async () => {
    const c = await compare([[TERM, NOTICE]], [[TERM.replace("twelve", "six")]]);
    const text = comparisonText(c, { older: "Draft 1", newer: "Draft 2" }, "newer");
    expect(text).toContain("What changed from “Draft 1” to “Draft 2”\n2 changes on 1 page");
    expect(text).toContain("1. Changed (page 1)");
    expect(text).toContain("[removed: twelve] [added: six]");
    expect(text).toContain(`2. Removed (page 1 of the earlier version)\n   ${NOTICE}`);
  });
  it("says when it left pages or changes out", async () => {
    const topics = ["Fees", "Term", "Law", "Notices", "Audit", "Staff", "Insurance", "Data", "Loss", "Delay", "Assignment", "Survival"];
    const many = topics.map((w) => [`${w} are dealt with in a schedule about ${w.toLowerCase()}.`]);
    const c = await compare(many, [[LAW]], { limits: { units: 5, changes: 3 } });
    expect(c.capped).toEqual({ olderPages: 5, changes: 3 });
    expect(summary(c, "newer")).toMatch(/^6 changes/);
  });
  it("lets the pane breathe and stops when it is no longer wanted", async () => {
    const page = (n: number, w: string) => Array.from({ length: 12 }, (_, i) => `Clause ${n}.${i} says that ${w}${n * 12 + i} applies to item${i * 7 + n} in region${n % 9}.`);
    const a = Array.from({ length: 60 }, (_, n) => page(n, "rule")), b = Array.from({ length: 60 }, (_, n) => page(n, n % 5 ? "rule" : "policy"));
    let t = 0;
    const pause = vi.fn(async () => {});
    const c = await compare(a, b, { now: () => (t += 5), pause });
    expect(c.changes).toHaveLength(12 * 12);
    expect(pause.mock.calls.length).toBeGreaterThan(20);
    let calls = 0;
    await expect(compare(a, b, { cancelled: () => ++calls > 10 })).rejects.toMatchObject({ name: "AbortError" });
  });
  it("compares a few hundred dense pages in a few seconds", async () => {
    const words = ["supplier", "customer", "services", "payment", "notice", "liability", "insurance", "records", "audit", "delivery", "premises", "personnel"];
    const say = (seed: number) => Array.from({ length: 40 }, (_, i) => words[(seed * 31 + i * i * 7 + i * seed) % words.length]).join(" ");
    const doc = (edit: boolean) => Array.from({ length: 300 }, (_, p) => Array.from({ length: 12 }, (_, i) => `${say(p * 12 + i)} item${p * 12 + i}${edit && (p * 12 + i) % 9 === 0 ? " amended" : ""}.`));
    const older = modelOf(...doc(false)), newer = modelOf(...doc(true));
    expect(unitsOf(newer).length).toBeGreaterThan(3000);
    const t = Date.now();
    const c = await compareModels(older, newer);
    expect(c.changes).toHaveLength(400);
    expect(Date.now() - t).toBeLessThan(15_000);
  }, 60_000);
});
