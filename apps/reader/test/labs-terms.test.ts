// "Terms explained" (Labs): what counts as the document defining a term, short forms checked letter by letter, terms defined
// twice, and looking a term up where it is used.
import { describe, expect, it } from "vitest";
import { definitionsIn, findTerms, indexTerms, longForm, searchTerms } from "../src/labs/terms";
import { buildModel, type PageInput } from "../src/reading/model";
import { modelOf, must } from "./labs-kit";

const names = (text: string, glossary = false, lead = "") => definitionsIn(text, glossary, lead).map((f) => f.term);
const says = (text: string) => definitionsIn(text).map((f) => text.slice(f.from, f.to));

describe("what defines a term", () => {
  it.each([
    ["“Confidential Information” means any information marked as such.", ["Confidential Information"]],
    ["\"Fees\" shall mean the sums in schedule 2.", ["Fees"]],
    ["In this policy, “data subject” refers to a living person.", ["data subject"]],
    ["“Affiliate” or “Group Company” means a company under common control.", ["Affiliate", "Group Company"]],
    ["“Control”, in relation to a company, means the power to direct it.", ["Control"]],
    ["Acme Limited (the “Supplier”) and Beta LLP (“Customer”) agree as follows.", ["Supplier", "Customer"]],
    ["Acme and Beta (each a “Party” and together the “Parties”) agree.", ["Party", "Parties"]],
    ["the work in schedule 1 (hereinafter referred to as the \"Services\")", ["Services"]],
    ["The “Term.” means twelve months.", ["Term"]],
  ])("reads %s", (text, want) => { expect(names(text)).toEqual(want); });
  it.each([
    "She said “yes” and left.", "a so-called “expert” (see “Notes” on page 4 for more detail)", "(“the sum of all fears”)", "Success means different things to different people.",
    "the film (“Heat”, directed by Michael Mann in Los Angeles)", "“If you agree” means nothing here? ".slice(0, 14), "He means “well”.", "“a stitch in time” means little.",
  ])("leaves %s alone", (text) => { expect(names(text)).toEqual([]); });
  it("takes an unquoted name only in a definitions section or set in bold", () => {
    const text = "Business Day means a day other than a Saturday or Sunday.";
    expect(names(text)).toEqual([]);
    expect(names(text, true)).toEqual(["Business Day"]);
    expect(names(text, false, "Business Day")).toEqual(["Business Day"]);
    expect(names("This clause means that nothing is due.", true)).toEqual([]);
  });
  it("shows the document's own sentence and nothing else", () => {
    expect(says("First. “Fees” means the sums in schedule 2. Last.")).toEqual(["“Fees” means the sums in schedule 2."]);
    expect(says("It begins. Acme Ltd. of 1 High Street (the “Supplier”) sells tools. It ends.")).toEqual(["Acme Ltd. of 1 High Street (the “Supplier”) sells tools."]);
  });
});

describe("short forms", () => {
  it.each([
    ["SLA", "under the Service Level Agreement", "Service Level Agreement"], ["GDPR", "the General Data Protection Regulation", "General Data Protection Regulation"],
    ["DoD", "the Department of Defense", "Department of Defense"], ["HTML", "in HyperText Markup Language", "HyperText Markup Language"], ["KPIs", "Key Performance Indicators", "Key Performance Indicators"],
    ["R&D", "our research and development", "research and development"], ["UK", "the United Kingdom", "United Kingdom"], ["PDF", "a portable document format", "portable document format"],
  ])("reads %s off %s", (short, before, long) => { expect(longForm(short, before)).toBe(long); });
  it.each([["SLA", "the Service Agreement"], ["ABC", "all of this"], ["USA", "in the United Kingdom"], ["II", "see Part"], ["SLA", "Service Level Agreement. See also"], ["EU", "the member states"], ["Ltd", "Light trading division"]])(
    "does not read %s off %s", (short, before) => { expect(longForm(short, before)).toBe(""); });
  it("reads them either way round in a sentence", () => {
    expect(definitionsIn("The Service Level Agreement (SLA) sets targets.")).toMatchObject([{ term: "SLA", short: true, long: "Service Level Agreement" }]);
    expect(definitionsIn("The SLA (Service Level Agreement) sets targets.")).toMatchObject([{ term: "SLA", short: true, long: "Service Level Agreement" }]);
    expect(names("Payment is due (NET) and late (see clause 4) sums bear interest (APR).")).toEqual([]);
  });
});

describe("the whole document", () => {
  it("gives each term its page, and shows both when a document defines it twice", async () => {
    const terms = await findTerms(modelOf(
      ["This agreement is between Acme Limited (the “Supplier”) and Beta.", "“Fees” means the sums in schedule 2."],
      ["The Supplier issues invoices for the Fees."],
      ["In this schedule, “Fees” means the monthly charge only.", "“Fees” means the sums in schedule 2."],
    ));
    expect(terms.map((t) => [t.term, t.definitions.map((d) => [d.page, d.text])])).toEqual([
      ["Supplier", [[1, "This agreement is between Acme Limited (the “Supplier”) and Beta."]]],
      ["Fees", [[1, "“Fees” means the sums in schedule 2."], [3, "“Fees” means the monthly charge only."]]],
    ]);
  });
  it("goes on into the list a definition opens, and keeps a name's sentence short round the name", async () => {
    const long = `${"The parties to this deed, their heirs and everyone they appoint, ".repeat(8)}`;
    const terms = await findTerms(modelOf(["“Losses” means all of these:", "(a) fines and penalties;", "(b) legal costs.", "Nothing else counts.", `${long}and Acme Limited (the “Supplier”) agree to all of it.`]));
    expect(terms[0]?.definitions[0]?.text).toBe("“Losses” means all of these: (a) fines and penalties; (b) legal costs.");
    expect(terms[0]?.definitions[0]?.on).toBe("“Losses” means all of these:");
    const text = terms[1]?.definitions[0]?.text ?? "";
    expect(text.length).toBeLessThan(330);
    expect(text).toMatch(/^….*Acme Limited \(the “Supplier”\)/);
  });
  it("reads a glossary set as a table", async () => {
    const row = (y: number, a: string, b: string): PageInput["items"] => [a, b].map((str, i) => ({ str, transform: [12, 0, 0, 12, i ? 260 : 72, y], width: str.length * 5.4, fontName: "Times-Roman" }));
    const page: PageInput = { pageNumber: 1, width: 612, height: 1000, items: [
      { str: "Definitions", transform: [24, 0, 0, 24, 72, 700], width: 140, fontName: "Helvetica-Bold" },
      ...row(660, "Term", "Meaning of the term"), ...row(644, "Working Day", "a day the office is open"), ...row(628, "Permit", "leave given in writing"),
    ] };
    expect((await findTerms(buildModel([page]))).map((t) => [t.term, t.definitions[0]?.text])).toEqual([["Working Day", "a day the office is open"], ["Permit", "leave given in writing"]]);
  });
});

describe("looking a term up", () => {
  const terms = async () => findTerms(modelOf(["Acme (the “Supplier”) and Beta (“Service”) and Gamma (“Service Credit”) and Delta (“Services”) agree. The Service Level Agreement (SLA) applies."]));
  it("finds uses as written, whole words, the longest name, plurals and possessives", async () => {
    const index = indexTerms(await terms()), found = (t: string) => index.uses(t).map((u) => [t.slice(u.start, u.end), u.term.term]);
    expect(found("The Supplier's Service Credits and the Services, under each SLA.")).toEqual([["Supplier's", "Supplier"], ["Service Credits", "Service Credit"], ["Services", "Services"], ["SLA", "SLA"]]);
    expect(found("a supplier, a Suppliership, eSLA and SLAB")).toEqual([]);
    expect(index.at("The Supplier pays", 5)?.term.term).toBe("Supplier");
    expect(index.at("The Supplier pays", 2)).toBeNull();
    expect(indexTerms([]).uses("The Supplier")).toEqual([]);
  });
  it("searches names first, then what they mean", async () => {
    const list = await terms();
    expect(searchTerms(list, "").map((t) => t.term)).toEqual(["Service", "Service Credit", "Services", "SLA", "Supplier"]);
    expect(searchTerms(list, "credit")[0]?.term).toBe("Service Credit");
    expect(searchTerms(list, "level").map((t) => t.term)).toContain("SLA");
    expect(searchTerms(list, "zebra")).toEqual([]);
    expect(must(list.find((t) => t.term === "SLA")).definitions[0]?.long).toBe("Service Level Agreement");
  });
});
