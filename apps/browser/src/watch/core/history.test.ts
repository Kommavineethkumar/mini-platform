// How a watched page's history is kept and told: which versions stay, how large they get, and the words for what changed.
import { describe, expect, it } from "vitest";
import { changesOf, changesSay, changeText, priceChange } from "./changes";
import { keepFitting, HISTORY_BYTES, HISTORY_DAYS, joined, pack, unpack, type Version, VERSIONS_KEPT } from "./history";
import { DAY, HOUR, MEMORY_CHARS, type Watch } from "./types";

const NOW = Date.UTC(2026, 11, 24, 12), any = { rule: { kind: "change" } } as Watch;
const v = (at: number, lines: string[], o: Partial<Version> = {}): Version => ({ at, lines, via: "fetch", ...o });
const size = (h: unknown) => new TextEncoder().encode(JSON.stringify(h)).length;
const prose = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i} is about the concert hall, its rooms and the people who play there.`);

describe("what is kept", () => {
  it("comes back as it went in, with every line stored once", () => {
    const base = prose(200), list = Array.from({ length: 30 }, (_, i) => v(NOW - (30 - i) * HOUR, [...base.slice(0, 50), `Seats left in row ${i}`, ...base.slice(50)], i ? {} : { base: true }));
    const h = pack(list);
    expect(unpack(JSON.parse(JSON.stringify(h)))).toEqual(list);
    expect(h.lines).toHaveLength(230);
    expect(size(h)).toBeLessThan(size(list[0]?.lines) * 1.6);
  });
  it("reads nothing that is not a history, and never fails on it", () => {
    for (const raw of [undefined, null, 3, "x", [], {}, { v: 2 }, { v: 1, lines: "x", versions: [] }, { v: 1, lines: ["a"], versions: [null, {}, { at: 1 }, { at: 1, via: "fetch", runs: "x" }] }]) expect(unpack(raw)).toEqual([]);
    expect(unpack({ v: 1, lines: ["a"], versions: [{ at: 1, via: "fetch", runs: [0, 5, 9, 1] }] })).toEqual([{ at: 1, via: "fetch", lines: ["a"] }]);
  });
  it("keeps every recent step, fewer of the older ones, and the first", () => {
    let list: Version[] = [];
    // A page that changes every hour for a quarter of a year.
    const hours = 90 * 24;
    for (let i = 0; i < hours; i++) { const h = keepFitting([...list, v(NOW - (hours - i) * HOUR, ["Tide table", `High water at mark ${i}`])], NOW - (hours - i) * HOUR); list = unpack(h); }
    expect(list).toHaveLength(VERSIONS_KEPT);
    expect(list[0]).toMatchObject({ at: NOW - hours * HOUR, base: true });
    expect(list.slice(-20).map((x) => NOW - x.at)).toEqual(Array.from({ length: 20 }, (_, i) => (20 - i) * HOUR));
    const ages = list.map((x) => (NOW - x.at) / DAY), between = (a: number, b: number) => ages.filter((d) => d >= a && d < b).length;
    for (const [a, b] of [[0, 2], [2, 8], [8, 30], [30, 90]] as const) expect(between(a, b)).toBeGreaterThanOrEqual(5);
    // Every step that went is counted at the one after it, so nothing disappears without a word.
    expect(list.reduce((n, x) => n + (x.skipped ?? 0), 0) + list.length).toBe(hours);
  });
  it("drops what is older than a year, but never the last change", () => {
    const old = [v(NOW - 500 * DAY, ["a"]), v(NOW - 450 * DAY, ["b"]), v(NOW - 400 * DAY, ["c"])];
    expect(unpack(keepFitting([...old, v(NOW - 10 * DAY, ["d"]), v(NOW, ["e"])], NOW)).map((x) => x.lines[0])).toEqual(["d", "e"]);
    expect(unpack(keepFitting(old, NOW)).map((x) => [x.lines[0], x.base])).toEqual([["b", true], ["c", undefined]]);
    expect(HISTORY_DAYS).toBeGreaterThanOrEqual(366);
  });
  it("stays within its room when every version is another long page, and within one stored value in any script", () => {
    const page = (i: number, letter: string) => Array.from({ length: 300 }, (_, k) => `${i} ${k} ${letter.repeat(180)}`);
    let list: Version[] = [];
    for (let i = 0; i < 30; i++) { const h = keepFitting([...list, v(NOW - (30 - i) * DAY, page(i, "ж"))], NOW); expect(size(h)).toBeLessThanOrEqual(HISTORY_BYTES); list = unpack(h); }
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.at(-1)?.at).toBe(NOW - DAY);
    const longest = (c: string) => Array.from({ length: MEMORY_CHARS / 100 }, (_, i) => `${i} `.padEnd(100, c));
    const two = keepFitting([v(NOW - DAY, longest("字")), v(NOW, longest("水"))], NOW);
    expect(unpack(two)).toHaveLength(2);
    expect(size(two)).toBeLessThan(1_048_576);
    // Nothing that fits: no history rather than a check that cannot be saved.
    expect(keepFitting([v(1, Array.from({ length: 120_000 }, (_, i) => String.fromCodePoint(0x4e00 + i))), v(2, ["a".repeat(900_000)])], NOW)).toBeNull();
  });
  it("puts two histories of one page together", () => {
    const a = [v(1, ["a"], { base: true }), v(2, ["b"])], b = [v(2, ["b"], { base: true }), v(5, ["c"], { told: true })];
    expect(joined(a, b)).toEqual([v(1, ["a"], { base: true }), v(2, ["b"]), v(5, ["c"], { told: true })]);
    expect(joined(a, [v(9, ["z"], { via: "page", base: true })]).at(-1)?.base).toBe(true);
  });
});

describe("what changed, in words", () => {
  const text = prose(4), say = (was: string[], now: string[], w: Watch = any) => changesSay(changesOf(w, { lines: was }, { lines: now }));
  it("says what became of a line, what is new and what is gone", () => {
    expect(say([...text, "Sold out"], [...text, "Buy tickets"])).toBe("“Sold out” became “Buy tickets”");
    expect(say([...text, "Tickets cost €22 at the door"], [...text, "Tickets cost €24 at the door"])).toBe("“Tickets cost €22 at the door” became “Tickets cost €24 at the door”");
    expect(say(text, ["Registration for the summer school is open now", ...text])).toBe("New: “Registration for the summer school is open now”");
    expect(say(["Registration for the summer school is open now", ...text], text)).toBe("Gone: “Registration for the summer school is open now”");
    expect(say(text, ["Registration for the summer school is open now", ...text, "The library is closed on Fridays in January"])).toBe("New: “Registration for the summer school is open now”, and 1 more change");
  });
  it("starts a long line near what is different in it", () => {
    const line = (d: string) => `All of the concerts in the large hall and in the garden begin at half past seven unless the ticket says ${d} for the evening in question.`;
    expect(say([...text, line("something else entirely")], [...text, line("another hour")])).toBe("“…the ticket says something else entirely for the evening in…” became “…the ticket says another hour for the evening in question.”");
  });
  it("marks the words that differ and leaves the rest of the line alone", () => {
    const { list } = changesOf(any, { lines: [...text, "Doors open at 18:30 in the west wing"] }, { lines: [...text, "Doors open at 19:00 in the west wing"] });
    expect(list).toEqual([{ kind: "became", was: "Doors open at 18:30 in the west wing", now: "Doors open at 19:00 in the west wing", pieces: [{ text: "Doors open at" }, { text: "18:30", is: "was" }, { text: "19:00", is: "now" }, { text: "in the west wing" }] }]);
  });
  it("does not speak of the page's own clock, and says so when nothing else differs", () => {
    expect(say([...text, "Updated 3 minutes ago"], [...text, "Updated 5 hours ago"])).toBe("Only dates, counters or single words are different");
  });
  it("counts every figure in a part of a page", () => {
    const part = { ...any, part: { says: "84.91" } } as unknown as Watch;
    expect(say(["USD to INR", "84.91", "Updated 2 min ago"], ["USD to INR", "85.02", "Updated 1 min ago"], part)).toBe("“84.91” became “85.02”");
  });
  it("tells a cell of a table that is kept, and of new posts only what is new", () => {
    expect(say(["Team Points", "Rovers 41", "United 39"], ["Team Points", "Rovers 41", "United 42"], { ...any, table: {} } as unknown as Watch)).toBe("“United 39” became “United 42”");
    const posts = { rule: { kind: "posts" } } as Watch;
    expect(say(["Third", "Second", "First"], ["Fifth", "Fourth", "Third"], posts)).toBe("New: “Fifth”, and 1 more change");
    expect(changesOf(posts, { lines: ["Third", "Second", "First"] }, { lines: ["Fifth", "Fourth", "Third"] }).list.map((c) => c.kind)).toEqual(["new", "new"]);
  });
  it("tells a gate or a time as what it was and what it is", () => {
    const flight = { rule: { kind: "details" } } as Watch;
    expect(say(["Gate", "B12", "Departs 10:15"], ["Gate", "C4", "Departs 11:05"], flight)).toBe("“Gate B12” became “Gate C4”, and 1 more change");
  });
  it("says a price as a price, once, and what else is different", () => {
    const eur = (n: number, out = false) => ({ at: 1, n, u: "EUR", ...(out ? { out: true as const } : {}) });
    const of = (was: ReturnType<typeof eur>, now: ReturnType<typeof eur>, a: string[], b: string[]) => changesSay(changesOf(any, { lines: a, price: was }, { lines: b, price: now }), now);
    expect(of(eur(59), eur(49), [...text, "€59.00"], [...text, "€49.00"])).toMatch(/^The price went down to €49.*, from €59[^,]*$/);
    expect(of(eur(49), eur(1099), [...text, "€49.00"], ["Now with a second battery in the box", ...text, "€1,099.00"])).toMatch(/^The price went up to €1,099.*, from €49.*, and 1 more change$/);
    expect(of(eur(49), eur(49, true), [...text, "€49.00", "Add to basket"], [...text, "€49.00", "Tell me when it is back"])).toBe("Sold out");
    expect(priceChange(eur(49), eur(49, true))).toBe("Sold out");
    expect(priceChange(eur(49, true), eur(49))).toMatch(/^Can be bought again, at €49/);
    expect(priceChange(eur(59, true), eur(49))).toMatch(/^Can be bought again. The price went down to €49.*, from €59/);
    expect(priceChange(eur(59), { at: 2, n: 60, u: "USD" })).toMatch(/^The price is .*60.* now. It was €59/);
    expect(priceChange(eur(59), eur(59))).toBeUndefined();
    expect(priceChange(undefined, eur(59))).toBeUndefined();
  });
  it("is plain text to paste: the page, its address, the time and every line whole", () => {
    const at = new Date(2026, 11, 24, 18, 33).getTime(), page = { title: "Winter concerts", url: "https://hall.example/winter" }, long = `The hall is closed for repairs ${"and more repairs ".repeat(12)}until spring`;
    const [title, url, when, gap, ...rest] = changeText(page, changesOf(any, { lines: [...text, "Sold out", "Free parking is behind the hall this winter"] }, { lines: [...text, "Buy tickets", long] }), { at }).split("\n");
    expect([title, url, gap]).toEqual([page.title, page.url, ""]);
    for (const part of ["2026", "24", "33"]) expect(when).toContain(part);
    expect(rest).toEqual(["“Sold out” became “Buy tickets”", `New: “${long}”`, "Gone: “Free parking is behind the hall this winter”"]);
    const eur = (n: number) => ({ at: 1, n, u: "EUR" });
    expect(changeText(page, changesOf(any, { lines: [...text, "€59"], price: eur(59) }, { lines: [...text, "€49"], price: eur(49) }), { at, price: eur(49) }).split("\n").slice(4)).toEqual([expect.stringMatching(/^The price went down to €49.*, from €59/)]);
  });
  it("compares two long pages that share nothing quickly", () => {
    const a = Array.from({ length: 2000 }, (_, i) => `First edition, item ${i}, ${"abcdefgh"[i % 8]}`), b = Array.from({ length: 2000 }, (_, i) => `Later issue number ${i} and ${"stuvwxyz"[i % 8]} besides`);
    const from = performance.now(); changesOf(any, { lines: a }, { lines: b });
    expect(performance.now() - from).toBeLessThan(4000);
  });
});
