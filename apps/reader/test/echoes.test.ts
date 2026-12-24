// Where your notes quote this PDF (Labs: `labsEchoes`), the parts that need no page: what is read of Notes' answer, the pencil,
// and where a bracket and its slip stand.
import { describe, expect, it } from "vitest";
import { echoesOf } from "../../notes/src/about/echoes";
import { bracketWords, ECHO_MAX, inOrder, marksOf, readEchoes, rowLabel, type Echo, type Mark } from "../src/echoes/model";
import { bracket, PENCIL_W } from "../src/echoes/pencil";
import { bracketsOf, MARGIN_MIN, slipPlace } from "../src/echoes/place";

const row = (id: string, quotes: unknown, title: unknown = `Note ${id}`) => ({ id, title, kind: "note", pinned: false, createdAt: 1, updatedAt: 1, snippet: "never shown", quotes });
const answer = (...notes: unknown[]) => ({ subject: { kind: "document" }, sections: [{ id: "cites", title: "Notes that cite it", total: notes.length, notes }] });
const mark = (key: string, over: Partial<Echo> & { at?: number; text?: string | null } = {}): Mark => {
  const { at = 1, text = "some words", ...echo } = over;
  return { echo: { key, noteId: key.split(".")[0] ?? key, title: "Budget", quote: "some words", page: 1, ...echo }, page: at, text };
};

describe("what Notes answered", () => {
  it("reads quotes, their page and the words beside them, and takes what Notes really builds", () => {
    const quotes = echoesOf("Lease\n\nAsk about this\n\n> Late reports cost extra.\n\n> — Source: Lease · legal/lease.pdf, page 2 · via Reader", "legal/lease.pdf");
    expect(readEchoes(answer(row("n_1", quotes, "Lease")))).toEqual([{ key: "n_1.0", noteId: "n_1", title: "Lease", quote: "Late reports cost extra.", page: 2, around: "Ask about this" }]);
  });
  it("is empty for an older Notes, which has no quotes, and for anything odd", () => {
    for (const odd of [null, undefined, "x", [], {}, { sections: {} }, { sections: [null, { notes: "x" }] }, answer({ id: "n_1", title: "x" }), answer(row("n 1", [{ text: "a" }])), answer(row("n_1", "x")), answer(row("n_1", [null, 4, {}, { text: "…" }, { page: 0 }, { page: 1.5 }, { page: "3" }]))]) expect(readEchoes(odd)).toEqual([]);
  });
  it("cuts what is long, takes out what cannot be seen, and keeps each note and quote once", () => {
    const [e, ...rest] = readEchoes(answer(row("n_1", [{ text: `a\u202e\u0000b ${"q".repeat(5000)}`, page: 1, around: "w".repeat(5000) }, { text: "Same words", page: 1 }, { text: "same  words!", page: 1 }], "t".repeat(500)), row("n_1", [{ text: "again" }])));
    expect(e?.quote?.startsWith("a b q")).toBe(true);
    expect([e?.quote?.length, e?.around?.length, e?.title.length]).toEqual([ECHO_MAX.quote, ECHO_MAX.around, ECHO_MAX.title]);
    expect(rest).toHaveLength(1);
    const many = readEchoes(answer(...Array.from({ length: 90 }, (_, i) => row(`n_${i}`, Array.from({ length: 40 }, (_x, k) => ({ text: `quote ${i} ${k}` }))))));
    expect(many).toHaveLength(ECHO_MAX.echoes);
  });
});

describe("where the marks stand", () => {
  const echo = (key: string, o: Partial<Echo> = {}): Echo => ({ key, noteId: key, title: key, quote: "words", page: 2, ...o });
  it("at the words, else at the top of the page the note names, and nowhere while the words are looked for", () => {
    const found = echo("a"), gone = echo("b"), waiting = echo("c"), lost = echo("d", { page: undefined }), page = echo("e", { quote: undefined, page: 3 }), past = echo("f", { quote: undefined, page: 9 });
    const marks = marksOf([found, gone, waiting, lost, page, past], new Map([["a", { page: 4, text: "words" }], ["b", null], ["d", null]]), 5);
    expect(marks.map((m) => [m.echo.key, m.page, m.text])).toEqual([["a", 4, "words"], ["b", 2, null], ["e", 3, null]]);
  });
  it("counts notes, not quotes", () => {
    expect(rowLabel([mark("n1.0"), mark("n1.1"), mark("n2.0")])).toBe("Quoted in 2 notes");
    expect(rowLabel([mark("n1.0")])).toBe("Quoted in 1 note");
    expect(rowLabel([mark("n1.0", { quote: undefined, text: null })])).toBe("Named in 1 note");
    expect(bracketWords([mark("n1.0"), mark("n2.0")])).toBe("In 2 of your notes: “some words”");
    expect(bracketWords([mark("n1.0", { quote: undefined, text: null })])).toBe("In your note “Budget”, about page 1");
  });
  it("goes through them by page, a page's own first, then as the words stand", () => {
    const all = [mark("c.0", { at: 2 }), mark("b.0", { text: "second" }), mark("a.0", { text: "first" }), mark("d.0", { text: null })];
    expect(inOrder(all, () => "firstthensecond").map((m) => m.echo.key)).toEqual(["d.0", "a.0", "b.0", "c.0"]);
  });
});

describe("the pencil", () => {
  it("is the same for the same mark, never quite the same for two, and stays in its own width", () => {
    expect(bracket("a.0", 80)).toBe(bracket("a.0", 80));
    expect(bracket("a.0", 80)).not.toBe(bracket("b.0", 80));
    for (const h of [14, 40, 300, 1200]) for (const key of ["a.0", "n_kx93.4", "z"]) {
      const d = bracket(key, h), all = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      expect(d).not.toContain("NaN");
      expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...all.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(PENCIL_W + 0.2);
      expect(Math.max(...all.filter((_, i) => i % 2 === 1))).toBeLessThanOrEqual(h);
    }
  });
});

describe("the bracket in the margin", () => {
  const page = { w: 600, h: 800 };
  /** A line of words in px. */
  const box = (x: number, y: number, w: number) => ({ x: x / 600, y: y / 800, w: w / 600, h: 14 / 800 });
  const one = (lines: ReturnType<typeof box>[], words: ReturnType<typeof box>[] | null, o = {}) => bracketsOf([{ mark: mark("a.0"), lines }], words, page, o)[0];
  it("stands left of the column its words are in, also when they begin in the middle of a line", () => {
    const words = [box(72, 100, 200), box(275, 100, 200), box(72, 118, 400)];
    const b = one([box(275, 100, 200), box(72, 118, 100)], words);
    expect(b).toMatchObject({ tick: false, right: 67, top: 100 });
    expect(b?.height).toBeCloseTo(32);
    expect(b?.press).toBeLessThan(72);
  });
  it("stands in the gutter for a right column, and at the page's margin where the gutter is too narrow", () => {
    const wide = [box(60, 100, 220), box(320, 100, 220)], tight = [box(60, 100, 246), box(328, 100, 220)];
    expect(one([box(320, 100, 220)], wide)).toMatchObject({ tick: false, right: 315 });
    expect(bracketsOf([{ mark: mark("a.0"), lines: [box(328, 100, 220)] }], [box(60, 100, 255), box(328, 100, 220)], page)[0]).toMatchObject({ tick: false, right: 55 });
    expect(one([box(328, 100, 220)], tight)?.right).toBe(323);
  });
  it("is a tick on the page's edge where the margin is narrow or not known, and never reaches the words", () => {
    for (const x of [2, 8, 20, MARGIN_MIN - 1]) {
      const b = one([box(x, 100, 300)], [box(x, 100, 300)]);
      expect(b?.tick).toBe(true);
      expect(b?.right).toBeLessThan(x);
      expect(b?.press).toBeLessThan(x);
      expect(b?.height).toBe(14);
    }
    expect(one([box(100, 100, 300)], null)).toMatchObject({ tick: true, right: -2 });
    expect(one([box(100, 100, 300)], [box(100, 100, 300)], { turned: true })?.tick).toBe(true);
    expect(one([box(MARGIN_MIN, 100, 300)], [box(MARGIN_MIN, 100, 300)])?.tick).toBe(false);
  });
  it("stands clear of Study's marks, which are right beside the words", () => {
    const words = [box(72, 100, 300)];
    // Study's dot is centred 14 px from the words, and takes a press up to 13 px round that.
    expect(one([box(72, 100, 300)], words, { dots: true })).toMatchObject({ tick: false, right: 48, press: 50 });
    const tight = one([box(36, 100, 300)], [box(36, 100, 300)], { dots: true });
    expect(tight).toMatchObject({ tick: true, right: 9 });
    expect(tight?.press).toBeLessThanOrEqual(36 - 14 - 5);
  });
  it("in the reading view counts the white space beside the text column", () => {
    const whole = [{ x: 0, y: 0, w: 1, h: 1 }];
    expect(one([box(0, 100, 300)], whole, { outer: 80 })).toMatchObject({ tick: false, right: -5 });
    expect(one([box(0, 100, 300)], whole, { outer: 20 })).toMatchObject({ tick: true, right: -11, press: -1 });
  });
  it("stands at the top for the page as a whole, left of all its words", () => {
    expect(one([], [box(250, 20, 100), box(72, 100, 400)])).toMatchObject({ top: 12, height: 22, right: 67, tick: false });
  });
  it("is one for notes on the same words and for passages over each other, and two where each can be pressed", () => {
    const words = [box(72, 100, 400), box(72, 118, 400), box(72, 200, 400)];
    const all = bracketsOf([{ mark: mark("a.0"), lines: [box(72, 100, 400), box(72, 118, 400)] }, { mark: mark("b.0"), lines: [box(72, 100, 400), box(72, 118, 400)] }, { mark: mark("c.0"), lines: [box(72, 118, 90)] }, { mark: mark("d.0"), lines: [box(72, 200, 90)] }], words, page);
    expect(all.map((b) => b.marks.map((m) => m.echo.key))).toEqual([["a.0", "b.0", "c.0"], ["d.0"]]);
  });
});

describe("the slip", () => {
  const area = { x: 0, y: 50, w: 900, h: 700 };
  it("lies in the margin where there is room for it, and else over the page under the words", () => {
    expect(slipPlace({ x: 300, y: 200, w: 26, h: 40 }, false, 120, area)).toEqual({ kind: "margin", w: 264, x: 34, y: 198 });
    expect(slipPlace({ x: 90, y: 200, w: 26, h: 40 }, false, 120, area)).toEqual({ kind: "page", w: 264, x: 90, y: 244 });
  });
  it("goes over the words when there is no room under them, and always stays in the pane", () => {
    expect(slipPlace({ x: 90, y: 660, w: 26, h: 40 }, false, 120, area)).toMatchObject({ y: 536 });
    for (const y of [0, 60, 400, 745]) for (const h of [80, 320, 900]) for (const x of [-20, 40, 880]) {
      const p = slipPlace({ x, y, w: 26, h: 300 }, false, h, area);
      expect(p.y).toBeGreaterThanOrEqual(area.y);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(900);
    }
  });
  it("comes up at the foot of a narrow pane, or at its top when the words are at the foot", () => {
    const narrow = { x: 0, y: 50, w: 360, h: 600 };
    expect(slipPlace({ x: 0, y: 200, w: 18, h: 14 }, true, 120, narrow)).toEqual({ kind: "foot", w: 344, x: 8, y: 522 });
    expect(slipPlace({ x: 0, y: 600, w: 18, h: 14 }, true, 120, narrow)).toMatchObject({ y: 58 });
  });
});
