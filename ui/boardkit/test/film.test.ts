import { describe, expect, it } from "vitest";
import { check, CLOSEUPS, compose, drawCloseup, drawCode, FILM_MAX, filmGuide, filmOf, mergeScenes, noticed, readCloseup, readScenes, shorten, trips, validFilm } from "../src/index";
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
