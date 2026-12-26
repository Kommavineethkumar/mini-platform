// @vitest-environment happy-dom
// The report of a session (report.ts), its page (reportPaper.ts) and its table (reportTable.ts): the recap's own rules, what stays private,
// and that nothing a person typed becomes code or a formula.
import { describe, expect, it } from "vitest";
import { boardOf, KINDS, LANES, veil, voteId, type Card, type Entry, type Item } from "../src/model";
import { recapParts } from "../src/recapOrder";
import { FIRST_CHOICES, LOOKS, partsIn, PARTS, readChoices, reportOf, suggestedOpening, type ReportSource } from "../src/report";
import { esc, INK, reportHtml, reportPage } from "../src/reportPaper";
import { cell, reportCsv } from "../src/reportTable";
import { recapText } from "../src/recapOrder";
import { sizeId, sizeLine, sizesOf, type Scale } from "../src/sizes";
import { contrastRatio as contrast } from "../../../ui/kit/src/contrast";

const ana = { id: "u1", name: "Ana" }, ben = { id: "u2", name: "Ben" };
const T0 = 1_700_000_000_000;
let at = 0;
const card = (id: string, text: string, lane = "ideas", more: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane, by: ana, at: T0 + at++, ...more } });
const vote = (c: string, by = ana): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at: T0 } });

function source(entries: Entry<Item>[], more: Partial<ReportSource> = {}): ReportSource {
  const kind = more.kind ?? "brainstorm", board = boardOf(entries, kind, "u1");
  return {
    title: "Open studio", kind, board: more.veiled ? veil(board) : board, veiled: false, entries, day: "16 December 2026", namesOff: false, faceDown: 0,
    open: (id) => id.startsWith("q"), answers: () => [], tasks: new Map(), actions: [], sealed: new Map(), weighed: false, themes: [], parked: [], looking: null, next: "", ...more,
  };
}
const sample = () => [
  card("d1", "Open on the first weekend", "decided"), card("t1", "Ask the bakery", "shortlist", { label: "action" }), card("q1", "Do we need a permit?", "ideas", { label: "question" }),
  card("i1", "Lantern walk", "ideas", { by: ben }), vote("d1"), vote("d1", ben), vote("i1"),
];
const open = { ...FIRST_CHOICES };

describe("sizes in a report", () => {
  const size = (c: string, scale: Scale, s: string): Entry<Item> => ({ id: sizeId(c), value: { t: "size", card: c, scale, size: s, people: 2, by: ana, at: T0 } });
  const entries = [...sample(), size("d1", "points", "5"), size("t1", "points", "8"), size("i1", "days", "0.5")];
  it("adds them up among the numbers and by lane, and says each on its card", () => {
    const r = reportOf(source(entries, { sizes: sizesOf(entries) }));
    expect(r.numbers.filter((x) => /point|day/.test(x.words))).toEqual([{ value: "13", words: "points" }, { value: "½", words: "day" }]);
    expect(r.lanes.map((l) => [l.id, l.size])).toEqual([["ideas", "½ day"], ["shortlist", "8 points"], ["decided", "5 points"]]);
    expect(r.actions[0]?.size).toBe("8 points");
    expect(reportHtml(r, "", open)).toContain("<b>5 points</b>");
  });
  it("gives a spreadsheet numbers to add up, and no column when nothing has a size", () => {
    const csv = reportCsv(reportOf(source(entries, { sizes: sizesOf(entries) })), { writers: false }), [head = "", ...rows] = csv.split("\r\n");
    expect(head).toContain('"Points","Days"');
    expect(head).not.toContain('"Size"');
    expect(rows.find((x) => x.includes("Lantern walk"))).toContain('"0.5"');
    expect(reportCsv(reportOf(source(sample())), { writers: false })).not.toContain("Points");
  });
  it("is in the copied summary, in its head and under each card", () => {
    const s = source(entries), sizes = sizesOf(entries);
    const text = recapText("Open studio", "brainstorm", s.board, "16 December", { sized: "13 points · ½ day", details: (c) => [sizeLine(sizes.get(c))].filter(Boolean) });
    expect(text).toContain("4 cards · 3 votes · 13 points · ½ day");
    expect(text).toContain("Open on the first weekend (2 votes)\n  - Size: 5 points");
  });
});

describe("what is in a report", () => {
  it("puts each card where the recap puts it, and every card under its lane", () => {
    const s = source(sample()), r = reportOf(s), parts = recapParts("brainstorm", s.board, { open: s.open });
    expect(r.decided?.cards.map((c) => c.id)).toEqual(parts[0]?.cards.map((x) => x.c.id));
    expect(r.actions.map((a) => a.id)).toEqual(["t1"]);
    expect(r.open.map((c) => c.id)).toEqual(["q1"]);
    expect(r.top.map((t) => [t.text, t.votes, t.share])).toEqual([["Open on the first weekend", 2, 1], ["Lantern walk", 1, 0.5]]);
    expect(r.lanes.flatMap((l) => l.cards).length).toBe(4);
    expect(partsIn(r).map((p) => p.part)).toEqual(["numbers", "decisions", "actions", "open", "top", "people", "cards"]);
    expect(suggestedOpening(r)).toBe("Ana and Ben put 4 cards on the board. We decided on “Open on the first weekend” and there is 1 action to follow up. 1 question is still open.");
  });

  it("says how long the session ran, once that is worth saying", () => {
    const ran = (ms: number) => reportOf(source(sample(), { ran: ms }));
    expect(ran(47 * 60_000).numbers[0]).toEqual({ value: "47 min", words: "long" });
    expect(suggestedOpening(ran(47 * 60_000))).toMatch(/^Ana and Ben put 4 cards on the board in 47 min\./);
    expect(ran(20_000).numbers.some((x) => x.words === "long")).toBe(false);
  });

  it("goes by the lanes of the board it is given, whatever the kind and however many there are", () => {
    for (const kind of KINDS) {
      const [first] = LANES[kind];
      if (!first) throw new Error("no lane");
      const s = source([card("c1", "One", first.id)], { kind }), more = { ...s.board, lanes: [...s.board.lanes, { lane: { ...first, id: "own", title: "Our own" }, cards: s.board.lanes[0]?.cards ?? [] }] };
      expect(reportOf({ ...s, board: more }).lanes.map((l) => l.title)).toContain("Our own");
    }
  });

  it("says who does what by when, from the action item and from the Board", () => {
    const entries = sample(), item = { t: "todo" as const, card: "t1", owner: ben, due: "2026-12-19", by: ana, at: T0 };
    const actions = [{ id: "ai:t1", card: "t1", text: "Ask the bakery", lane: "shortlist", owner: ben, due: "2026-12-19", task: null, sending: null, item, at: T0 }];
    expect(reportOf(source(entries, { actions })).actions).toEqual([{ id: "t1", text: "Ask the bakery", owner: "Ben", due: expect.stringMatching(/19/), done: false }]);
    const tasks = new Map([["t1", { done: false, holder: "Cy", column: "Doing", words: "Cy · Doing" }]]);
    expect(reportOf(source(entries, { tasks })).actions[0]).toMatchObject({ owner: "Cy", state: "Doing", done: false });
  });

  it("reads kept choices strictly", () => {
    expect(readChoices(null)).toEqual(FIRST_CHOICES);
    expect(readChoices("{")).toEqual(FIRST_CHOICES);
    expect(readChoices(JSON.stringify({ look: "bold", colour: "<b>", off: ["top", "nothing"], writers: 1 }))).toEqual({ ...FIRST_CHOICES, look: "bold", off: ["top"] });
  });
});

describe("what stays private", () => {
  it("says nothing of hidden votes: no count, no place, no order", () => {
    const s = source(sample(), { veiled: true }), r = reportOf(s), html = reportHtml(r, suggestedOpening(r), open), csv = reportCsv(r, { writers: true });
    expect(r.top).toEqual([]);
    expect(r.lanes[0]?.cards.map((c) => c.id)).toEqual(["q1", "i1"]);
    expect(html).not.toMatch(/\d+ votes?|Most votes/);
    expect(new Set(html.match(/--v:[\d.]+/g))).toEqual(new Set(["--v:0.34"]));
    expect(csv).not.toContain("Votes");
  });

  it("names writers only when asked, never a voter, and never who wrote a card without a name", () => {
    const entries = [...sample(), card("x", "We never finish on time", "ideas", { by: undefined, anon: true }), vote("x", { id: "u3", name: "Cy" })], r = reportOf(source(entries));
    const tiles = (writers: boolean) => reportHtml(r, "", { ...open, writers, off: PARTS.filter((p) => p !== "cards") });
    expect(tiles(false)).not.toMatch(/Ana|Ben|Anonymous|Cy/);
    expect(tiles(true)).toMatch(/Ana/);
    expect(tiles(true)).toMatch(/Anonymous/);
    expect(tiles(true)).not.toMatch(/Cy/);
    // On such a board the people are named without how much each wrote, and not in that order.
    expect(r.people).toEqual([{ name: "Ana", initials: "A", line: "" }, { name: "Ben", initials: "B", line: "" }, { name: "Cy", initials: "C", line: "" }]);
    expect(r.unnamed).toBe(1);
    expect(reportCsv(r, { writers: false })).not.toMatch(/Ana|Ben|Anonymous/);
  });
});

describe("the page", () => {
  it("shows typed words as words, in every look, and links only to web pages", () => {
    const evil = `"><img src=x onerror=alert(1)><script>x</script>`;
    const entries = [card("e1", `${evil} javascript:alert(1) https://example.com/a?b=1&c="x`), card("e2", evil, "decided", { by: { id: "z", name: evil } })];
    const r = reportOf(source(entries, { title: evil, answers: () => [evil], looking: evil, day: evil }));
    for (const look of LOOKS) {
      const box = document.createElement("div");
      box.innerHTML = reportHtml(r, evil, { ...open, look, writers: true });
      expect(box.querySelectorAll("script, img, [onerror]").length).toBe(0);
      expect([...box.querySelectorAll("a")].every((a) => /^https?:\/\//.test(a.getAttribute("href") ?? "") && a.rel === "noopener noreferrer")).toBe(true);
      expect(box.querySelector("h1")?.textContent).toContain("<script>");
    }
    expect(reportPage(r, "", open, `en"><script>`)).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(reportPage(r, "", open)).toContain("default-src 'none'");
    expect(esc(`<a href='"'>`)).not.toMatch(/[<>"']/);
  });

  it("draws a card's own picture, once, and leaves it out when asked", () => {
    const src = "data:image/webp;base64,UklGRg==", r = reportOf(source([card("p1", "Lamps", "decided", { media: { k: "picture", src, w: 4, h: 3 } })]));
    expect(reportHtml(r, "", open).split(src).length).toBe(2);
    expect(reportHtml(r, "", { ...open, pictures: false })).not.toContain(src);
  });

  it("keeps the words in each colour easy to read, on paper and on a dark screen", () => {
    for (const ink of Object.values(INK)) {
      for (const ground of ["#ffffff", ink.wash]) expect(contrast(ink.a, ground)).toBeGreaterThanOrEqual(4.5);
      for (const ground of ["#16181d", ink.night.wash]) expect(contrast(ink.night.a, ground)).toBeGreaterThanOrEqual(4.5);
      for (const deep of [ink.deep, ink.night.deep]) expect(contrast("#ffffff", deep)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the table", () => {
  it("keeps a cell that looks like a formula as words", () => {
    for (const x of ["=1+1", "+1", "-1", "@x", " =1", "'=1", "\t=1", "＝1", "|x"]) expect(cell(x)).toBe(`"'${x}"`);
    expect(cell('say "hi",\r\nthen')).toBe('"say ""hi"",\nthen"');
    expect(cell(-2)).toBe('"-2"');
  });

  it("has a row for each card and only the columns something is in", () => {
    const r = reportOf(source(sample())), rows = reportCsv(r, { writers: false }).slice(1).trimEnd().split("\r\n");
    expect(rows[0]).toBe('"Lane","Card","Label","Votes","Written on"');
    expect(rows).toHaveLength(5);
    expect(rows[1]).toMatch(/^"Ideas","Lantern walk","","1","\d{4}-\d\d-\d\d \d\d:\d\d"$/);
  });
});
