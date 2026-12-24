import { describe, expect, it } from "vitest";
import { check, CLOSEUPS, compose, drawCloseup, drawCode, FILM_MAX, filmGuide, filmOf, filmOfSteps, mergeScenes, noticed, readCloseup, readScenes, shorten, trips, validFilm } from "../src/index";
import type { BoardDoc, Closeup } from "../src/index";
import { fixtures, orders } from "./boards";

const measure = (t: string, size: number): number => t.length * size * 0.55;
const doc = (b: unknown): BoardDoc => b as BoardDoc;
const board = doc(orders()), ids = [...board.picture.parts.map((p) => p.id), ...(board.checks?.items ?? []).map((c) => c.id)];
const one = (x: unknown) => readScenes([x], board);

describe("a film with nothing written", () => {
  it.each(fixtures)("$name explains itself from its cards", ({ board: b }) => {
    const film = filmOf(doc(b));
    expect(check(b)).toEqual([]);
    expect(validFilm(film)).toBeNull();
    expect(film[0]).toMatchObject({ title: "The goal" });
    expect(film.length).toBeGreaterThan(1);
    for (const s of film) expect(s.say).toMatch(/[.!?…。]$/);
  });
  it("tells the parts in the order things move, also when the links go round", () => {
    const b = doc({ title: "T", goal: "G", picture: { parts: ["c", "a", "b"].map((id) => ({ id, kind: "store", title: id })), links: [["a", "b"], ["b", "c"], ["c", "b"]] } });
    expect(filmOf(b).slice(1).map((s) => s.show?.[0])).toEqual(["a", "c", "b"]);
  });
  it("fills in what a short film leaves out, at its place, and leaves a full one alone", () => {
    const last = board.picture.parts.at(-1)?.id as string;
    const film = compose(board, readScenes([{ show: last, say: "It ends here." }], board).scenes);
    expect(film.find((s) => s.show?.[0] === last)?.say).toBe("It ends here.");
    expect(film[0].id).toBe("auto-goal");
    expect(new Set(film.map((s) => s.show?.[0])).size).toBe(film.length);
    const five = readScenes(["One.", "Two.", "Three.", "Four.", "Five."], board).scenes;
    expect(compose(board, five)).toEqual(five);
  });
});

describe("what models really send", () => {
  it.each<[string, unknown, object]>([
    ["only words", "Eight readers share the work.", { say: "Eight readers share the work." }],
    ["another name for the words", { narration: "It reads by date." }, { say: "It reads by date." }],
    ["one card as text", { show: ids[0], say: "Here." }, { show: [ids[0]] }],
    ["cards in one text", { show: `${ids[0]}, ${ids[1]}`, say: "Here." }, { show: [ids[0], ids[1]] }],
    ["a card by its title", { cards: [board.picture.parts[0].title.toUpperCase()], say: "Here." }, { show: [ids[0]] }],
    ["a source as text", { say: "x", source: "https://www.clickhouse.com/docs/en" }, { source: { name: "clickhouse.com", url: "https://www.clickhouse.com/docs/en" } }],
    ["Mermaid in a fence", { say: "x", mermaid: "```mermaid\nflowchart LR\n a-->b\n```" }, { diagram: "flowchart LR\n a-->b" }],
    ["Mermaid without its first line", { say: "x", diagram: "a-->b" }, { diagram: "flowchart LR\na-->b" }],
    ["code in a fence", { say: "x", code: "```sql\nSELECT 1\n```" }, { code: "SELECT 1" }],
    ["numbers in words", { say: "x", closeup: { type: "batch", total: "2.3 million rows", size: "50k" } }, { closeup: { is: "batches", total: 2_300_000, size: 50_000 } }],
  ])("reads %s", (_name, sent, want) => {
    const r = one(sent);
    expect(r.wrong).toEqual([]);
    expect(r.scenes[0]).toMatchObject(want);
  });
  it("reads a list sent as text, with chatter around it", () => {
    expect(readScenes('Here you go: [{"say":"A."},{"say":"B."}] Enjoy!').scenes.map((s) => s.say)).toEqual(["A.", "B."]);
    expect(readScenes({ scenes: [{ say: "A." }] }).scenes).toHaveLength(1);
  });
  it("cuts a long text at a sentence instead of sending it back", () => {
    const r = one({ say: `${"This is a sentence. ".repeat(20)}` });
    expect(r.wrong).toEqual([]);
    expect(r.scenes[0].say.length).toBeLessThanOrEqual(FILM_MAX.say);
    expect(r.scenes[0].say).toMatch(/sentence\.$/);
  });
  it("keeps the scene when only a part of it is wrong, and says how to put that right", () => {
    const r = one({ say: "Good words.", show: "nothing-like-it", closeup: { is: "hologram" }, diagram: "a picture of it" });
    expect(r.scenes).toEqual([{ id: "s1", say: "Good words." }]);
    expect(r.wrong.join(" ")).toContain(ids[0]);
    expect(r.wrong.join(" ")).toContain("steps, compare");
    expect(r.wrong).toHaveLength(3);
  });
  it("never keeps a link that is not a plain https page", () => {
    for (const u of ["javascript:alert(1)", "http://a.b", "data:text/html,x", 'https://a.b/"x']) expect(one({ say: "x", source: { name: "Docs", url: u } }).scenes[0].source).toEqual({ name: "Docs" });
  });
  it("answers anything at all without throwing, and what it keeps can be played", () => {
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const bits: (() => unknown)[] = [() => null, () => rnd(1e9), () => "", () => "x".repeat(rnd(900)), () => [rnd(9), null], () => ({}), () => ({ is: Object.keys(CLOSEUPS)[rnd(Object.keys(CLOSEUPS).length)], text: "a **b** c", pick: rnd(4), count: rnd(99), rows: [[1], null, {}], columns: ["a", 2, null], items: { a: "3", b: -1, c: 1e20 }, total: "9e99", size: 0, take: 1 }), () => "flowchart LR\n a-->b", () => true, () => ids[rnd(ids.length)]];
    const keys = ["id", "say", "text", "title", "show", "simple", "more", "weighed", "source", "code", "closeup", "diagram", "extra"];
    for (let i = 0; i < 3000; i++) {
      const scenes = Array.from({ length: rnd(16) }, () => Object.fromEntries(keys.filter(() => rnd(2)).map((k) => [k, bits[rnd(bits.length)]()])));
      const r = readScenes(rnd(4) ? scenes : JSON.stringify(scenes), board);
      expect(validFilm(r.scenes)).toBeNull();
      expect(validFilm(compose(board, r.scenes))).toBeNull();
      for (const s of r.scenes) if (s.closeup) expect(drawCloseup(s.closeup, { font: "x" }, measure).svg).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
});

describe("close-ups", () => {
  it.each(Object.entries(CLOSEUPS))("the guide's example of %s can be copied", (is, c) => {
    const read = readCloseup(JSON.parse(c.example)) as Closeup;
    expect(read).toMatchObject({ is });
    for (const look of [{ font: "x" }, { font: "x", dark: true, still: true }]) {
      const d = drawCloseup(read, look, measure);
      expect(d.svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(d.svg.includes("<style>")).toBe(!("still" in look));
      expect(d.words.length).toBeGreaterThan(10);
    }
    expect(filmGuide()).toContain(c.example);
  });
  it("works out what an agent would get wrong", () => {
    expect(trips(2_300_000, 50_000)).toBe(46);
    expect(Math.round(noticed(3000, 1000))).toBe(95);
    expect(Math.round(noticed(100, 1000))).toBe(10);
    expect(drawCloseup({ is: "lanes", count: 12, safe: 10 }, { font: "x" }, measure).words).toContain("2 too many");
  });
  it("writes every text as text", () => {
    const evil = '<img src=x onerror="a">';
    const all: Closeup[] = [{ is: "table", columns: [evil, "b"], rows: [[evil, evil]] }, { is: "bars", items: [[evil, 1], ["b", 2]], unit: evil }, { is: "lanes", count: 2, label: evil, into: evil }, { is: "batches", total: 9, size: 3, unit: evil }, { is: "sample", take: 9, oneIn: 3, unit: evil }];
    for (const c of all) expect(drawCloseup(c, { font: '"><script>' }, measure).svg).not.toMatch(/<img|<script/);
    expect(drawCode(evil, { font: "x" }, measure).svg).not.toContain("<img");
  });
});

describe("a film in a shared room", () => {
  it("is refused when it is not one", () => {
    const ok = [{ id: "a", say: "x" }];
    expect(validFilm(ok)).toBeNull();
    for (const bad of [null, {}, [{ id: "a" }], [...ok, ...ok], [{ id: "a", say: "x".repeat(261) }], [{ id: "a", say: "x", source: { name: "n", url: "javascript:1" } }], [{ id: "a", say: "x", closeup: { is: "no" } }], [{ id: "a", say: "x", show: [{}] }]]) expect(validFilm(bad)).not.toBeNull();
  });
});
it("changes a scene in place and adds a new one at the end", () => {
  const have = readScenes(["1", "2", "3"]).scenes, after = (sent: unknown) => mergeScenes(have, readScenes(sent)).scenes.map((s) => s.say);
  expect(after([{ id: "s1", say: "one" }, { say: "4" }])).toEqual(["one", "2", "3", "4"]);
  expect(after("4")).toEqual(["1", "2", "3", "4"]);
  expect(after(["a", "b", "c", "d"])).toEqual(["a", "b", "c", "d"]);
  const ids = mergeScenes(have, readScenes(["4", "5"])).scenes.map((s) => s.id);
  expect(new Set(ids).size).toBe(5);
  // One scene a call, as some models do; the same title again changes that scene; a full film says so.
  let film = mergeScenes([], readScenes({ title: "One", say: "1" })).scenes;
  for (const t of ["Two", "Three"]) film = mergeScenes(film, readScenes({ title: t, say: t })).scenes;
  film = mergeScenes(film, readScenes({ title: "two", say: "again" })).scenes;
  expect(film.map((s) => s.say)).toEqual(["1", "again", "Three"]);
  const full = readScenes(Array.from({ length: 12 }, (_, i) => `${i}`)).scenes;
  expect(mergeScenes(full, readScenes("more"))).toEqual({ scenes: full, left: 1 });
});
it("shortens at a word when there is no sentence", () => { expect(shorten("alpha beta gamma delta", 14)).toBe("alpha beta…"); });

describe("the ids of a film", () => {
  const part = (id: string, facts?: object) => ({ id, kind: "option", title: `The ${id.slice(-6)} card`, ...(facts ? { facts } : {}) });
  const on = (parts: object[]): BoardDoc => doc({ title: "T", goal: "G", picture: { parts } });
  const ids = (film: { id: string }[]): string[] => film.map((s) => s.id);
  const same = "a-long-name-that-many-cards-start-with", facts = { Price: "$1", Train: "2 h" };
  it.each<[string, BoardDoc, unknown[]]>([
    ["two cards whose long ids start alike", on([part(`${same}1`), part(`${same}2`)]), []],
    ["long ids in letters that take two places each", on([part("𝒜".repeat(39) + "1"), part("𝒜".repeat(39) + "2")]), []],
    ["a card named like the table of options", on([part("side", facts), part("other", facts)]), []],
    ["cards named like the goal and the direction", { ...on([part("goal"), part("decision")]), decision: { title: "Go" } } as BoardDoc, []],
    ["an agent's scene that has an automatic id and shows no card", on([part("menu"), part("hall")]), [{ id: "auto-menu", say: "The menu." }]],
    ["an agent's scene that has the id of the table", on([part("a", facts), part("b", facts)]), [{ id: "auto-side", say: "Both." }]],
  ])("are its own, and the same the next time: %s", (_name, b, sent) => {
    const written = readScenes(sent, b).scenes, film = compose(b, written);
    expect(validFilm(film)).toBeNull();
    expect(new Set(ids(film)).size).toBe(film.length);
    expect(film).toEqual(expect.arrayContaining(written));
    expect(ids(compose(b, readScenes(sent, b).scenes))).toEqual(ids(film));
    expect(validFilm(filmOf(b))).toBeNull();
  });
  it("do not change when another card comes to the board", () => {
    const before = ids(filmOf(on([part(`${same}1`)]))), after = ids(filmOf(on([part(`${same}2`), part(`${same}1`)])));
    expect(after).toEqual(expect.arrayContaining(before));
  });
  it("tell the table from a card with that name, so the card is still told", () => {
    const film = filmOf(on([part("side", facts), part("other", facts)]));
    expect(film.find((s) => s.closeup)?.id).toBe("auto-side");
    expect(film.some((s) => s.show?.join() === "side" && !s.closeup)).toBe(true);
  });
  it("stay as the agent wrote them, also beside a scene that has none", () => {
    const sent = readScenes([{ say: "First." }, { id: "s1", say: "Named." }]);
    expect(sent.scenes.find((s) => s.say === "Named.")?.id).toBe("s1");
    expect(new Set(ids(sent.scenes)).size).toBe(2);
    const film = mergeScenes(readScenes(["1", "2", "3"]).scenes, readScenes([{ say: "New." }, { id: "s4", say: "Named." }])).scenes;
    expect(film.find((s) => s.say === "Named.")?.id).toBe("s4");
    expect(validFilm(film)).toBeNull();
  });
  it("are put right where a film that was kept has one twice", () => {
    const twice = [{ id: "a", say: "1" }, { id: "a", say: "2" }];
    for (const film of [mergeScenes(twice, readScenes("3")).scenes, compose(board, twice), compose(board, [...twice, ...twice, ...twice])]) expect(validFilm(film)).toBeNull();
    expect(mergeScenes(twice, readScenes("3")).scenes[0].id).toBe("a");
    expect(validFilm(filmOfSteps("G", [{ id: "x", text: "One", status: "done" }, { id: "x", text: "Two", status: "done" }]))).toBeNull();
  });
});

describe("what is meant to break it", () => {
  const nest = (n: number, wrap: (x: unknown) => unknown): unknown => { let v: unknown = "x"; for (let i = 0; i < n; i++) v = wrap(v); return v; };
  const deep: [string, (x: unknown) => unknown][] = [["lists", (x) => [x]], ["objects", (x) => ({ a: x })], ["lists of objects", (x) => [{ a: x }]], ["objects with lists", (x) => ({ a: [x, 1] })]];
  it.each(deep)("nested %s are read to a few levels and never throw", (_name, wrap) => {
    const some = nest(2000, wrap);
    for (const is of [...Object.keys(CLOSEUPS), "no"]) for (const key of ["items", "text", "rows", "columns", "pick", "mark", "limit", "total", "by", "unit", "count", "oneIn"]) expect(() => readCloseup({ is, items: { a: 1, b: 2 }, columns: ["a", "b"], rows: [["1", "2"]], [key]: some })).not.toThrow();
    for (const is of Object.keys(CLOSEUPS)) expect(() => validFilm([{ id: "a", say: "x", closeup: { is, items: some } }])).not.toThrow();
    for (const v of [some, nest(50_000, wrap)]) for (const k of ["id", "say", "title", "show", "more", "source", "code", "closeup", "diagram"]) expect(() => readScenes([{ say: "x", [k]: v }], board)).not.toThrow();
    expect(typeof validFilm([{ id: "a", say: "x", closeup: { is: "steps", items: nest(50_000, wrap) } }])).toBe("string");
  });
  it("a value that cannot be written as text is no reason to throw", () => {
    const odd = { toString: 1, valueOf: 1 }, ring: Record<string, unknown> = { id: "a", say: "x" };
    ring.self = ring;
    for (const v of [[ring], [{ id: "a", say: "x", closeup: 1n }], [{ id: "a", get say() { throw new Error("no"); } }]]) expect(typeof validFilm(v)).toBe("string");
    for (const x of [odd, [odd], [[odd]]]) for (const k of ["show", "say", "more", "id", "title", "source", "code", "diagram"]) expect(() => readScenes([{ say: "x", [k]: x }], board)).not.toThrow();
    for (const is of Object.keys(CLOSEUPS)) for (const k of ["by", "pick", "items", "is"]) expect(() => readCloseup({ is, columns: ["a", "b"], rows: [["1", "2"]], [k]: odd })).not.toThrow();
  });
  it("long runs of blanks take no longer than other text", () => {
    const blank = " ".repeat(200_000), lines = "\n".repeat(200_000), t = performance.now();
    for (const b of [blank, lines, `a${blank}b`, `1${blank}b`]) {
      readScenes([{ say: `a${b}b`, show: `a${b}b`, code: `\`\`\`${b}b`, diagram: `\`\`\`${b}b`, more: b, title: b, source: b }], board);
      for (const is of Object.keys(CLOSEUPS)) for (const items of [b, [b, b], { a: b, c: b }, { a: [b], c: { d: b } }]) readCloseup({ is, items, text: b, unit: b, total: b, take: b, oneIn: b, limit: b, whole: b, columns: [b, b], rows: [[b, b]] });
    }
    expect(performance.now() - t).toBeLessThan(1500);
  });
});
