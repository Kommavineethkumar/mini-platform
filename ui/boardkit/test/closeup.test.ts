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
