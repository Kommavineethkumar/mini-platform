import { describe, expect, it } from "vitest";
import { check, CLOSEUP_MAX, CLOSEUPS, compose, drawCloseup, drawCode, FILM_MAX, filmGuide, filmOf, readCloseup, readScenes, validFilm } from "../src/index";
import type { BoardDoc, Closeup, CloseupKind } from "../src/index";
import { fixtures } from "./boards";
import { films } from "./films";

const measure = (t: string, size: number): number => t.length * size * 0.55;
const read = (v: unknown): Closeup => { const c = readCloseup(v); if (typeof c === "string") throw new Error(c); return c; };
const texts = (svg: string): string[] => [...svg.matchAll(/<text x="([-\d.]+)"/g)].map((m) => m[1]);
const long = "word ".repeat(400), odd = "<b>&\"'".repeat(80);

describe("films about work of many kinds", () => {
  it.each(films)("$work: reads with nothing left out, and draws", ({ board, scenes }) => {
    expect(check(board)).toEqual([]);
    const r = readScenes(scenes, board);
    expect(r.wrong).toEqual([]);
    expect(r.scenes).toHaveLength(scenes.length);
    // Another name for a field may be put right. Nothing may be cut or left out.
    expect(r.fixed.filter((f) => !f.includes(" was read as "))).toEqual([]);
    expect(validFilm(r.scenes)).toBeNull();
    expect(compose(board, r.scenes)).toEqual(r.scenes);
    for (const s of r.scenes) for (const dark of [false, true]) for (const still of [false, true]) {
      if (s.code) expect(drawCode(s.code, { font: "x", dark }, measure).svg).not.toMatch(/NaN|undefined|Infinity/);
      if (!s.closeup) continue;
      const d = drawCloseup(s.closeup, { font: "x", dark, still }, measure);
      expect(d.svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(d.words).not.toMatch(/NaN|undefined|Infinity|…/);
      expect(d.svg.includes("animation")).toBe(!still);
    }
  });
  it("use every general kind, and the guide is short enough for a small model", () => {
    const used = new Set(films.flatMap((f) => readScenes(f.scenes, f.board).scenes.map((s) => s.closeup?.is)));
    for (const is of ["steps", "compare", "quote", "parts", "bars", "table"]) expect(used).toContain(is);
    expect(filmGuide().length).toBeLessThan(4200);
    expect(filmGuide()).not.toMatch(/ClickHouse|Postgres|SQL|\brows of\b|query/i);
  });
});

describe("what models really send for a close-up", () => {
  it.each<[string, unknown, object]>([
    ["steps as text with arrows", { is: "steps", items: "Open -> Zoom out -> It closes" }, { items: [{ name: "Open" }, { name: "Zoom out" }, { name: "It closes" }] }],
    ["steps as numbered lines", { is: "process", steps: "1. Open\n2. Close" }, { is: "steps", items: [{ name: "Open" }, { name: "Close" }] }],
    ["a timeline of text", { is: "timeline", events: ["08:11 Certificate ends", "08:52: Site is back"] }, { is: "steps", items: [{ when: "08:11", name: "Certificate ends" }, { when: "08:52", name: "Site is back" }] }],
    ["steps as objects", { type: "Timeline", items: [{ date: "May 3", title: "Posters", description: "In 40 shops" }, { date: "Jun 5", title: "Fair" }], now: "fair" }, { items: [{ when: "May 3", name: "Posters", note: "In 40 shops" }, { when: "Jun 5", name: "Fair" }], pick: 2 }],
    ["a step whose key is too long to stand in front", { is: "steps", items: { "Open the order map from the menu": "All photos load", "Zoom out": "It closes" } }, { items: [{ name: "Open the order map from the menu", note: "All photos load" }, { name: "Zoom out", note: "It closes" }] }],
    ["before and after as fields", { is: "before_after", before: "Seven screens\nPhone first", after: ["Three screens"] }, { is: "compare", items: [["Before", ["Seven screens", "Phone first"]], ["After", ["Three screens"]]] }],
    ["sides without a kind", { left: { title: "Farm", points: ["Cheap"] }, right: { title: "Hotel", points: ["Close"] }, pick: "farm" }, { is: "compare", items: [["Farm", ["Cheap"]], ["Hotel", ["Close"]]], pick: "Farm" }],
    ["sides made of facts", { is: "compare", items: { Farm: { Price: "$4,100" }, Hotel: { Price: "$6,900" } } }, { items: [["Farm", ["Price: $4,100"]], ["Hotel", ["Price: $6,900"]]] }],
    ["a comparison of bare numbers", { is: "compare", items: { Now: 41, After: 2 } }, { is: "bars", items: [["Now", 41], ["After", 2]] }],
    ["stars for the words that matter", { is: "quote", text: "Ends with **90 days** of notice." }, { text: "Ends with 90 days of notice.", mark: ["90 days"] }],
    ["another shape of quote mark", { is: "excerpt", quote: "“The owner’s duty”", mark: "OWNER'S" }, { is: "quote", text: "The owner’s duty", mark: ["OWNER'S"] }],
    ["amounts with their unit", { is: "pie", items: { Hall: "$3,200", Food: "$1.9k" } }, { is: "parts", items: [["Hall", 3200], ["Food", 1900]], unit: "$" }],
    ["one part and the total", { is: "parts", whole: "Asked", items: { Answered: 412 }, total: "2,000" }, { items: [["Answered", 412], ["The rest", 1588]] }],
    ["parts that hold things", { is: "outline", whole: "Report", items: { Visits: "212,000 visits; up 9%", Money: [] } }, { is: "parts", items: [["Visits", ["212,000 visits", "up 9%"]], ["Money", []]] }],
    ["changes up and down", { is: "bars", items: { Service: "+12", Price: "-$8", Rooms: "−3" } }, { items: [["Service", 12], ["Price", -8], ["Rooms", -3]] }],
    ["metres, which are not millions", { is: "bars", items: { Farm: "800 m", Lake: "2,400 m" } }, { items: [["Farm", 800], ["Lake", 2400]], unit: "m" }],
    ["millions, however short", { is: "bars", items: { A: "$2.3m", B: "4M" } }, { items: [["A", 2.3e6], ["B", 4e6]] }],
    ["bars as lines of text", { is: "chart", items: "Hall: 3200\nFood: 1900" }, { is: "bars", items: [["Hall", 3200], ["Food", 1900]] }],
    ["a table whose first heading was left out", { is: "table", columns: ["Price", "Train"], rows: [["Farm", "$4", "2 h"], ["Hotel", "$6", "1 h"]], pick: "Hotel" }, { columns: ["", "Price", "Train"], pick: 2 }],
  ])("reads %s", (_name, sent, want) => { expect(read(sent)).toMatchObject(want); });
  it("takes a kind that was given as a field of the scene, or as text", () => {
    const one = (x: object) => readScenes([{ say: "x", ...x }]).scenes[0].closeup;
    expect(one({ timeline: ["Open", "Close"] })).toEqual({ is: "steps", items: [{ name: "Open" }, { name: "Close" }] });
    expect(one({ quote: "Ninety days." })).toEqual({ is: "quote", text: "Ninety days." });
    expect(one({ bars: { items: { A: 1, B: 2 }, unit: "$" } })).toMatchObject({ is: "bars", unit: "$" });
    expect(one({ closeup: '{"is": "bars", "items": {"A": 1, "B": 2}}' })).toMatchObject({ is: "bars" });
  });
  it("tells what found no room or could not be read", () => {
    const told = (closeup: unknown): string => readScenes([{ say: "x", closeup }]).fixed.join(" ");
    expect(told({ is: "steps", items: Array.from({ length: 11 }, (_, i) => `Step no ${i}`) })).toContain("first 8 steps");
    expect(told({ is: "bars", items: { Farm: 1, Lodge: "Not known", Hotel: 2 } })).toContain('"Lodge" has no number');
    expect(told({ is: "quote", text: "Ninety days.", mark: "thirty" })).toContain("not in the quote");
  });
  it.each(["steps", "compare", "parts", "quote", "bars", "table"])("answers an empty %s with an example", (is) => { expect(readCloseup({ is })).toContain(CLOSEUPS[is as CloseupKind].example); });
});

describe("whatever a shared room holds", () => {
  const wild: Record<CloseupKind, object> = {
    steps: { items: Array.from({ length: 900 }, () => ({ when: long, name: odd, note: long })), pick: 7 },
    compare: { items: Array.from({ length: 90 }, (_, i) => [`${i}${long}`, Array(500).fill(odd)]), pick: 1 },
    quote: { text: long.repeat(9), mark: [long, "word word"], from: long },
    parts: { whole: odd, items: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${i}${odd}`, Array(90).fill(long)])) },
    bars: { items: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${i}${long}`, i % 2 ? 1e300 : -1e300])), unit: odd, limit: { name: long, at: 1e300 } },
    table: { columns: Array(300).fill(long), rows: Array.from({ length: 300 }, () => Array(300).fill(odd)), use: [long], pick: 3 },
    lanes: { count: 1e300, safe: 1e300, label: long, into: odd }, batches: { total: 1e300, size: 1, unit: long }, sample: { take: 1e300, oneIn: 1e300, unit: odd },
  };
  it.each(Object.entries(wild))("a %s keeps to its size, and nothing in it is markup", (is, v) => {
    const c = read({ is, ...v });
    // Read twice it is the same: what the room keeps is what is drawn.
    expect(readCloseup(c)).toEqual(c);
    expect(JSON.stringify(c).length).toBeLessThan(9000);
    for (const dark of [false, true]) {
      const d = drawCloseup(c, { font: odd, dark, still: true }, measure);
      expect(d.svg).not.toMatch(/NaN|undefined|Infinity|<b>/);
      expect(d.svg.length).toBeLessThan(60_000);
      expect(d.h).toBeLessThan(1000);
      for (const x of texts(d.svg)) { expect(Number(x)).toBeGreaterThanOrEqual(12); expect(Number(x)).toBeLessThanOrEqual(628); }
    }
  });
  it("is read quickly, however it is written", () => {
    const blank = " ".repeat(4000), t = performance.now();
    for (const is of Object.keys(CLOSEUPS)) for (const items of [blank, `a${blank}b`, `a${":".repeat(4000)}`, { a: `x${blank}y`, b: `${"1,".repeat(2000)}` }]) readCloseup({ is, items, text: `**${blank}`, take: "1".repeat(4000) });
    expect(performance.now() - t).toBeLessThan(2000);
  });
  it("many small amounts become one, so that the shares stay true", () => {
    const c = read({ is: "parts", items: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Item ${i}`, 10])) }) as { items: [string, number][] };
    expect(c.items).toHaveLength(CLOSEUP_MAX.parts);
    expect(c.items.at(-1)).toEqual(["5 others", 50]);
  });
  it("a quote is cut around the words that matter", () => {
    const c = read({ is: "quote", text: `${long}Ninety days. ${long}`, mark: "ninety days" }) as { text: string; mark?: string[] };
    expect(c.text.length).toBeLessThanOrEqual(CLOSEUP_MAX.quote);
    expect(c.mark).toEqual(["ninety days"]);
    expect(c.text).toContain("Ninety days");
  });
});

it("draws small numbers and close numbers as they are", () => {
  const w = (items: object, unit?: string) => drawCloseup(read({ is: "bars", items, unit }), { font: "x" }, measure).words;
  expect(w({ "2025": 4.18, "2026": 4.24 })).toBe("2025: 4.18. 2026: 4.24.");
  expect(w({ A: 0.03, B: 0.045 }, "%")).toBe("A: 0.03%. B: 0.045%.");
  expect(w({ A: 3, B: -8 }, "$")).toBe("A: $3. B: -$8.");
});
it("a table says nothing of how records are kept, unless that is the point", () => {
  const t = { is: "table", columns: ["Place", "Price"], rows: [["Farm", "$4"]] };
  expect(drawCloseup(read(t), { font: "x" }, measure).words).toBe("Place, Price. Farm, Price $4.");
  expect(drawCloseup(read({ ...t, by: "column" }), { font: "x" }, measure).words).toContain("Each column is kept together.");
});
it("words that run from right to left start at the right side of a quote", () => {
  expect(drawCloseup(read({ is: "quote", text: "بعد تسعين يوما", mark: "تسعين" }), { font: "x" }, measure).svg).toMatch(/<text x="616.0"[^>]* direction="rtl"/);
});

describe("a film from the cards alone", () => {
  const board = (name: string): BoardDoc => fixtures.find((f) => f.name === name)?.board as unknown as BoardDoc;
  it("keeps every check when a board has more cards than a film has scenes", () => {
    for (const f of fixtures) { const b = f.board as unknown as BoardDoc, shown = filmOf(b).flatMap((s) => s.show ?? []); expect(shown).toEqual(expect.arrayContaining((b.checks?.items ?? []).map((c) => c.id))); }
  });
  it("never lets go of what the agent wrote", () => {
    const b = board("pay"), last = b.checks?.items.at(-1)?.id as string;
    const film = compose(b, readScenes([{ say: "The end of it.", show: last }, { say: "One more thing.", show: "reports" }], b).scenes);
    expect(film).toHaveLength(FILM_MAX.scenes);
    expect(film.map((s) => s.say)).toEqual(expect.arrayContaining(["The end of it.", "One more thing."]));
  });
  it("sets options with the same facts side by side", () => {
    expect(filmOf(board("office")).find((s) => s.closeup)?.closeup).toMatchObject({ is: "table", columns: ["", "Monthly rent", "Desks", "Meeting rooms", "Travel time", "Move-in"] });
    expect(filmOf(board("trip")).some((s) => s.closeup)).toBe(false);
  });
});

describe("the exact words of a quote", () => {
  it.each([
    "x**2 + y**2", "a == b or c == d", "f(**kwargs, **more)", "(a+b)**2 + (c+d)**2", "(a)**(b)**(c)", "if (a === b === c)", "a ** b ** c", "snake_**case**_name",
  ])("stay as they are: %s", (text) => {
    expect(read({ is: "quote", text })).toEqual({ is: "quote", text });
  });
  it.each<[string, string, string[]]>([
    ["Ends with **90 days**.", "Ends with 90 days.", ["90 days"]],
    ["(==only here==), and **there**", "(only here), and there", ["there", "only here"]],
    ["**All of it**", "All of it", ["All of it"]],
    ["y = x**2, **always**", "y = x**2, always", ["always"]],
    ["==a **b** c==", "a b c", ["b", "a b c"]],
  ])("lose only the marks around words: %s", (sent, text, mark) => {
    const c = read({ is: "quote", text: sent }) as { text: string; mark?: string[] };
    expect(c.text).toBe(text);
    expect([...(c.mark ?? [])].sort()).toEqual([...mark].sort());
    expect(readCloseup(c)).toEqual(c);
  });
});

describe("amounts, however they are written", () => {
  const told = (closeup: object): { c: Closeup; notes: string } => { const notes: string[] = [], c = readCloseup(closeup, (n) => notes.push(n)); if (typeof c === "string") throw new Error(c); return { c, notes: notes.join("; ") }; };
  const bar = (a: unknown, b: unknown = 7) => { const { c, notes } = told({ is: "bars", items: { A: a, B: b } }); return { n: (c as { items: [string, number][] }).items.find(([k]) => k === "A")?.[1], unit: (c as { unit?: string }).unit, notes }; };
  it.each<[unknown, number]>([
    ["1.234,50 €", 1234.5], ["1,234.50 €", 1234.5], ["2.000 €", 2000], ["€2.000", 2000], ["2.000 EUR", 2000], ["1.234.567", 1234567], ["1.234.567,89", 1234567.89], ["12,34,567", 1234567],
    ["12,5 kg", 12.5], ["0,125", 0.125], ["0.125", 0.125], ["1234,56", 1234.56], ["1,234", 1234], ["2.000", 2], ["1 234,50 €", 1234.5], ["1\u202f234\u202f567", 1234567], ["1'234.50", 1234.5],
    ["$2.345 million", 2345000], ["$1.9k", 1900], [".5", 0.5], ["$.50", 0.5], ["1.5e-7", 1.5e-7], ["€-5", -5], ["-€5", -5], [0.0004, 0.0004], ["about 3.5.", 3.5],
  ])("%s is %d", (sent, n) => { expect(bar(sent).n).toBeCloseTo(n, 10); });
  it("goes by how the others in the list are written", () => {
    expect(bar("$3.459", "$3.50")).toMatchObject({ n: 3.459, notes: "" });
    expect(bar("$3.459", "$1,200")).toMatchObject({ n: 3.459 });
    expect(bar("2.000", "1.200,50")).toMatchObject({ n: 2000 });
    expect(bar("2.000", "3.000 €")).toMatchObject({ n: 2000 });
    expect((told({ is: "bars", items: { A: "2.000", B: "3.000" }, unit: "€" }).c as { items: unknown }).items).toEqual([["A", 2000], ["B", 3000]]);
  });
  it("tells how it read what could be read in two ways, and says nothing where there is only one", () => {
    expect(bar("2.000").notes).toContain('"2.000" was read as 2');
    expect(bar("2.000 €").notes).toContain('"2.000 €" was read as 2000');
    for (const clear of ["1.234,50 €", "1,234", "$1,234", "12,5", "0.125", "1.234.567", "$2.345 million"]) expect(bar(clear).notes).toBe("");
  });
  it("leaves out what is no one number, and tells", () => {
    for (const sent of ["1.2.3", "2027.03.14", "1,2,3"]) { const { c, notes } = told({ is: "bars", items: { A: sent, B: 1, C: 2 } }); expect((c as { items: unknown[] }).items).toHaveLength(2); expect(notes).toContain('"A" has no number'); }
  });
  it("keeps a currency sign that stands behind", () => {
    const items = { Rent: "1.234,50 €", Food: "2.000 €" };
    expect(read({ is: "parts", items })).toEqual({ is: "parts", items: [["Rent", 1234.5], ["Food", 2000]], unit: "€" });
    expect(drawCloseup(read({ is: "parts", items }), { font: "x" }, measure).words).toBe("In all, €3,234.50: Rent €1,234.50, 38%; Food €2,000, 62%.");
    expect(read({ is: "bars", items: { A: "5 €/month", B: "6 €/month" } })).toMatchObject({ unit: "€/month" });
  });
  it("draws a very small number as it is, and never as 0", () => {
    const w = (items: object, unit?: string) => drawCloseup(read({ is: "bars", items, unit }), { font: "x" }, measure).words;
    expect(w({ A: 0.00000015, B: 0.0004 })).toBe("A: 0.00000015. B: 0.0004.");
    expect(w({ A: -0.00045678, B: 0 }, "$")).toBe("A: -$0.000457. B: $0.");
    expect(w({ A: 1e-300, B: 0.5 })).toBe("A: 1e-300. B: 0.5.");
  });
  it("reads a share in oneIn as one in so many", () => {
    const sample = (oneIn: unknown) => told({ is: "sample", take: 200, oneIn });
    expect(sample("2%").c).toMatchObject({ oneIn: 50 });
    expect(sample("2%").notes).toContain('"2%" was read as 1 in 50');
    expect(sample("0,5 percent").c).toMatchObject({ oneIn: 200 });
    expect(sample("1 in 50").c).toMatchObject({ oneIn: 50 });
    expect(sample("1 in 50 (2%)").c).toMatchObject({ oneIn: 50 });
    expect(told({ is: "lanes", count: 3, safe: "80%" }).notes).toContain("safe");
    expect(sample("1/1,000").c).toMatchObject({ oneIn: 1000 });
    for (const no of ["60%", "0%", "-2%", 0.02, "%"]) expect(readCloseup({ is: "sample", take: 200, oneIn: no })).toContain(CLOSEUPS.sample.example);
    expect(readCloseup({ is: "sample", take: "5%", oneIn: 50 })).toContain(CLOSEUPS.sample.example);
    expect(readCloseup({ is: "batches", total: 900, size: "10%" })).toContain(CLOSEUPS.batches.example);
  });
  it("tells each amount that is not in the whole", () => {
    expect(told({ is: "parts", items: { Hall: 300, Food: 200, Refund: -50, Gift: 0 } }).notes).toMatch(/"Refund" is below 0.*"Gift" is 0/);
    expect(told({ is: "parts", items: { Hall: 300, Food: 200 }, total: 400 }).notes).toContain("total");
    expect(told({ is: "parts", items: { Hall: 300, Food: 200 }, total: "a lot" }).notes).toContain("total");
    expect(told({ is: "parts", items: [["Hall", 300], ["Food", 200], ["", 100]] }).notes).toContain("without a name");
    expect(told({ is: "parts", items: Array.from({ length: 45 }, (_, i) => [`P${i}`, 1]) }).notes).toContain("first 40");
    expect(told({ is: "bars", items: { A: 1, B: 2 }, limit: "soon" }).notes).toContain("limit");
    expect(readScenes([{ say: "x", closeup: { is: "parts", items: { Hall: 300, Food: 200, Refund: -50 } } }]).fixed.join()).toContain('Scene 1: "Refund"');
  });
});
