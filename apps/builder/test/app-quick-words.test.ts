// @vitest-environment node
// One typed line read as a record (core/app/quickWords.ts). Today is Thursday 24 December 2026 in all of these.
import { describe, expect, it } from "vitest";
import { quickWords, type QuickRead } from "../src/core/app/quickWords";
import { RECORD_LIMITS, recordTools, tablesOf } from "../src/core/app/records";

const NOW = new Date(2026, 11, 24, 10, 30);
const tables = tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify({
  customers: { one: "customer", title: "name", fields: { name: "text!", company: "text", email: "email", phone: "text", stage: "choice: New | Talking | Customer | Past", contactNext: "date", vip: "yesno", about: "long" } },
  visits: { one: "visit", title: "what", fields: { what: "text!", customer: "link!: customers", at: "datetime", price: "number", hours: "number", site: "url", tags: "list" } },
  risks: { one: "risk", title: "risk", fields: { risk: "text!", chance: "choice: Low | Medium | High", harm: "choice: Low | Medium | High", raised: "date", dueOn: "date" }, labels: { dueOn: "Due" } },
  people: { one: "person", many: "people", title: "name", fields: { name: "text!", birthday: "date" } },
  checks: { one: "check", title: "result", fields: { customer: "link!: customers", on: "date!", result: "choice: Fine | Not safe" } },
  orders: { one: "order", title: "item", fields: { item: "text!", sent: "date", amount: "number", twice: "worked: amount plus amount", due: "worked: amount days after sent" } },
  days: { one: "day", title: "day", fields: { day: "date!", meals: "long" } },
})}</script>`);
const read = quickWords(recordTools(RECORD_LIMITS));
const as = (table: string, typed: string, app = "Customer list"): QuickRead | null =>
  read(tables.find((t) => t.name === table)!, typed, { app, now: NOW, names: (t) => (t === "customers" ? ["Ana Ruiz", "Bo Lind", "Bo Lind", "Zoë Marchetti"] : []) });
const values = (table: string, typed: string) => as(table, typed)?.values;
const said = (table: string, typed: string) => as(table, typed)?.said.map((s) => `${s.label} ${s.value}`);

describe("the pieces of a line", () => {
  it("the first names the record, the others go to the field they are a value of, and each is said", () => {
    expect(as("customers", "Ana Ruiz, call Friday, Talking")).toEqual({
      values: { name: "Ana Ruiz", contactNext: "2026-12-25", stage: "Talking" }, name: "Ana Ruiz",
      said: [{ label: "Contact next", value: "Fri 25 December" }, { label: "Stage", value: "Talking" }],
      missing: [], named: false, fits: true, matched: 2,
    });
  });
  it("an email, a phone, a field by its name, a yes or no, and the rest as notes", () => {
    expect(values("customers", "Ana Ruiz; ana@cedar.example; +34 555 014 220; company Cedar Bakery; VIP; likes tea")).toEqual({
      name: "Ana Ruiz", email: "ana@cedar.example", phone: "+34 555 014 220", company: "Cedar Bakery", vip: true, about: "likes tea",
    });
    expect(values("customers", "Ana, not vip, stage: past, phone 555 0142")).toEqual({ name: "Ana", vip: false, stage: "Past", phone: "555 0142" });
  });
  it("a link, a number by its unit or its sign, a website and tags", () => {
    expect(values("visits", "Measure windows, for zoe marchetti, 3 hours, $1,250.50, www.blue.example/a, #urgent #upstairs, tomorrow at 3pm")).toEqual({
      what: "Measure windows", customer: "Zoë Marchetti", hours: 3, price: 1250.5, site: "https://www.blue.example/a", tags: ["urgent", "upstairs"], at: "2026-12-25T15:00",
    });
  });
  it("a number that could be either of two, and a name two records share, are not guessed", () => {
    expect(as("visits", "Measure, Bo Lind, 40")).toMatchObject({ values: { what: "Measure, Bo Lind, 40" }, missing: [{ name: "customer" }], fits: false });
  });
  it("a field that works itself out is never filled in, whatever the line says", () => {
    expect(values("orders", "Chairs, 40, tomorrow")).toEqual({ item: "Chairs", amount: 40, sent: "2026-12-25" });
    expect(Object.keys(values("orders", "Chairs, twice 80, due friday") ?? {})).not.toContain("twice");
    expect(Object.keys(values("orders", "Chairs, twice 80, due friday") ?? {})).not.toContain("due");
  });
  it("words around a day stay when they say something of their own", () => {
    expect(values("customers", "Ana Ruiz, send the quote Friday")).toEqual({ name: "Ana Ruiz", contactNext: "2026-12-25", about: "send the quote Friday" });
    expect(values("risks", "Roof, friday look again")).toEqual({ risk: "Roof, friday look again", dueOn: "2026-12-25" });
  });
  it("a second value for a field that has one is kept as words", () => {
    expect(values("customers", "Ana, Talking, Past, today, tomorrow")).toEqual({ name: "Ana", stage: "Talking", contactNext: "2026-12-24", about: "Past, tomorrow" });
  });
});

describe("names", () => {
  it("keep a comma that belongs to them", () => {
    expect(values("customers", "Birch, Inc., Talking")).toEqual({ name: "Birch, Inc.", stage: "Talking" });
    expect(values("customers", "Ana Ruiz, Jr., PhD, New")).toEqual({ name: "Ana Ruiz, Jr., PhD", stage: "New" });
    expect(values("customers", '"Smith, Jones and Friday", Past')).toEqual({ name: "Smith, Jones and Friday", stage: "Past" });
    expect(values("customers", "\u201cRuiz, Ana\u201d")).toEqual({ name: "Ruiz, Ana" });
  });
  it("take what fits nowhere where there are no notes", () => {
    expect(values("risks", "Roof, north side, High")).toEqual({ risk: "Roof, north side", chance: "High" });
  });
  it("give away an address and a day said in full, not a word that is a part of them", () => {
    expect(values("customers", "Ana Ruiz ana@cedar.example")).toEqual({ name: "Ana Ruiz", email: "ana@cedar.example" });
    expect(values("risks", "Fix the roof by 3 Jan")).toEqual({ risk: "Fix the roof", dueOn: "2027-01-03" });
    expect(values("risks", "Black Friday")).toEqual({ risk: "Black Friday" });
    expect(values("customers", "Ana Sun")).toEqual({ name: "Ana Sun" });
    expect(values("customers", "Friday")).toEqual({ name: "Friday" });
  });
});

describe("days in words", () => {
  const day = (words: string, table = "customers", field = "contactNext") => values(table, `Ana, ${words}`)?.[field];
  it.each([
    ["today", "2026-12-24"], ["tomorrow", "2026-12-25"], ["Friday", "2026-12-25"], ["thursday", "2026-12-24"], ["next Thursday", "2026-12-31"], ["on Mon", "2026-12-28"],
    ["next week", "2026-12-28"], ["next month", "2027-01-01"], ["in 3 days", "2026-12-27"], ["in two weeks", "2027-01-07"], ["in 2 months", "2027-02-24"],
    ["3 Jan", "2027-01-03"], ["Jan 3rd", "2027-01-03"], ["January 3, 2028", "2028-01-03"], ["24 December", "2026-12-24"], ["23 Dec", "2027-12-23"], ["29 February", "2028-02-29"],
    ["2027-01-03", "2027-01-03"], ["3.1.2027", "2027-01-03"], ["31/1/2027", "2027-01-31"], ["1/31/2027", "2027-01-31"],
  ])("%s", (words, iso) => {
    expect(day(words)).toBe(iso);
  });
  it("one that was: said with its year, yesterday, last Friday, or for a birthday the last time it came", () => {
    expect(day("3 Jan 2020")).toBe("2020-01-03");
    expect(day("yesterday")).toBe("2026-12-23");
    expect(day("last Friday")).toBe("2026-12-18");
    expect(day("2 weeks ago")).toBe("2026-12-10");
    expect(day("3 Jan", "people", "birthday")).toBe("2026-01-03");
    expect(said("customers", "Ana, 3 Jan 2020")).toEqual(["Contact next Fri 3 January 2020"]);
  });
  it("goes to the field its words name", () => {
    expect(values("risks", "Roof, due Friday")).toEqual({ risk: "Roof", dueOn: "2026-12-25" });
    expect(values("risks", "Roof, raised yesterday, Friday")).toEqual({ risk: "Roof", raised: "2026-12-23", dueOn: "2026-12-25" });
  });
  it.each(["31 Feb", "3/4/2027", "2027-13-01", "marketing 3", "Friday at 3pm", "99/99/9999", "maybe", "25:00"])("%s is no day for this field, so its words stay", (words) => {
    expect(values("customers", `Ana, ${words}`)).toEqual({ name: "Ana", about: words });
  });
});

describe("a word that fits two choices", () => {
  it("goes to the first and says which; said twice, to both; and to the one that is named", () => {
    expect(said("risks", "Roof, High")).toEqual(["Chance High"]);
    expect(values("risks", "Roof, High, high")).toEqual({ risk: "Roof", chance: "High", harm: "High" });
    expect(values("risks", "Roof, harm high, Low")).toEqual({ risk: "Roof", harm: "High", chance: "Low" });
  });
});

describe("what a line is for", () => {
  it.each([
    "customer Ana Ruiz", "new customer Ana Ruiz", "add a customer Ana Ruiz", "Customer list Ana Ruiz", "customer list: Ana Ruiz", "add to customer list Ana Ruiz", "add to my customer list: Ana Ruiz",
    "Add Ana Ruiz to customer list", "add Ana Ruiz to customers", "customers: Ana Ruiz", "add to customers, Ana Ruiz",
  ])("%s", (typed) => {
    expect(as("customers", typed)).toMatchObject({ named: true, values: { name: "Ana Ruiz" } });
  });
  it.each(["customers in Berlin", "customer", "customer li", "customer list", "customerly Ana", "Ana Ruiz", "add to customer list:"])("%s does not name it, or adds nothing", (typed) => {
    expect(as("customers", typed)?.named ?? false).toBe(false);
  });
  it("an app's name is plain text, whatever is in it", () => {
    expect(as("customers", "a.*(b)[ Ana", "A.*(b)[")).toMatchObject({ named: true, values: { name: "Ana" } });
    expect(as("customers", "axx Ana", "A.*(b)[")).toMatchObject({ named: false });
  });
  it("fits only where the pieces found a field", () => {
    expect(as("customers", "Ana Ruiz, Talking")?.fits).toBe(true);
    expect(as("customers", "dinner with Sam, bring wine, friday")?.fits).toBe(false);
    expect(as("customers", "Ana Ruiz")?.fits).toBe(false);
    // Nearly every table has a day: one alone says nothing about where the line belongs, unless its words do.
    expect(as("customers", "visit Measure windows, Friday")?.fits).toBe(false);
    expect(as("customers", "Ana Ruiz, call Friday")?.fits).toBe(true);
    expect(as("people", "Ana Ruiz, call Friday, Talking")?.fits).toBe(false);
  });
});

describe("what is missing or cannot be", () => {
  it("a field that must be given is said, with the rest read", () => {
    expect(as("visits", "Measure windows, 2027-01-08")).toMatchObject({ values: { what: "Measure windows", at: "2027-01-08T09:00" }, missing: [{ name: "customer" }] });
  });
  it("a record that goes by a day, a link or a choice reads every piece", () => {
    expect(as("days", "Friday, soup")).toMatchObject({ name: "", values: { day: "2026-12-25", meals: "soup" } });
    expect(as("days", "soup, Friday")).toMatchObject({ said: [{ label: "Day", value: "Fri 25 December" }, { label: "Meals", value: "soup" }] });
    expect(as("days", "soup")).toMatchObject({ values: { meals: "soup" }, name: "", missing: [{ name: "day" }] });
    expect(as("checks", "check Ana Ruiz, Friday")).toMatchObject({ values: { customer: "Ana Ruiz", on: "2026-12-25" }, name: "", missing: [], named: true });
    expect(as("checks", "check nothing we know")).toBeNull();
  });
  it.each(["", "   ", ",,;", "!!!", '""'])("nothing to read in %j", (typed) => {
    expect(as("customers", typed)).toBeNull();
  });
  it("text that is meant for something else only ever becomes a value", () => {
    const bad = as("customers", "<img src=x onerror=alert(1)>\u0000, javascript:alert(1), __proto__, constructor: x, $& $1");
    expect(bad?.values).toEqual({ name: "<img src=x onerror=alert(1)>", about: "javascript:alert(1), __proto__, constructor: x, $& $1" });
    expect(values("visits", "x, javascript:alert(1), https://a.example/ b")).toEqual({ what: "x, javascript:alert(1), https://a.example/ b" });
  });
  it("answers at once for a line made to take long", () => {
    const from = Date.now();
    for (const s of ["a ".repeat(250), "1,".repeat(250), "add ".repeat(125), "x".repeat(500), `${"3 jan ".repeat(80)}`, `"${"a, ".repeat(160)}`]) as("customers", `Ana, ${s}`);
    expect(Date.now() - from).toBeLessThan(1000);
  });
});
