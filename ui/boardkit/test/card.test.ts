import { describe, expect, it } from "vitest";
import { cardSvg, cardWords, CATALOG, KINDS } from "../src/index";
import type { CardFace } from "../src/index";
import { paint } from "../src/paint";
import { fixtures } from "./boards";

/** Wide enough to be strict: a letter of a script with no spaces is as wide as its size. */
const measure = (t: string, size: number, weight: number): number => [...t].reduce((n, c) => n + ((c.codePointAt(0) ?? 0) > 0x2e80 ? 1 : 0.56), 0) * size * (weight > 500 ? 1.05 : 1);
const look = { font: "Inter, sans-serif", dark: false, now: Date.UTC(2027, 2, 20), lang: "en" };
const svg = (card: CardFace, w = 180) => cardSvg(card, { w }, measure, look);
const un = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
/** Every line of words on the card with where it starts and ends. The object's own letters are left out. */
const lines = (s: string) => [...s.matchAll(/<text ([^>]*font-family="Inter, sans-serif"[^>]*)>([^<]*)</g)].map((m) => {
  const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]])), t = un(m[2]), w = measure(t, Number(a["font-size"]), Number(a["font-weight"])), x = Number(a.x);
  const end = a["text-anchor"] === "end", rtl = a.direction === "rtl";
  return end !== rtl ? { t, x1: x - w, x2: x } : { t, x1: x, x2: x + w };
});
const part = (more: Partial<CardFace>): CardFace => ({ as: "part", id: "a", kind: "part", title: "Reader", ...more }) as CardFace;

describe("a card as drawn", () => {
  it("draws words as words, never as markup", () => {
    const evil = '<img src=x onerror="alert(1)">', s = svg(part({ title: evil, note: evil, value: evil, by: evil, source: evil, why: evil, tag: evil.slice(0, 16), facts: { "<b>": "<i>" } })).svg;
    expect(s).not.toMatch(/<(img|b|i|script)\b/);
    expect(lines(s).map((l) => l.t).join("").replace(/\s/g, "")).toContain(evil.replace(/\s/g, ""));
  });
  it.each([
    ["one long word", "Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbau"],
    ["Tamil", "தரவுத்தளத்திலிருந்துதேடல்சேவைக்குதரவைநகர்த்துதல்"],
    ["Arabic", "نقل البيانات من قاعدة البيانات إلى محرك البحث"],
    ["Japanese", "データベースから検索エンジンへデータを移動する計画です"],
  ])("keeps %s inside the card", (_name, title) => {
    for (const as of ["part", "check", "step", "thought"] as const) {
      const w = as === "part" ? 180 : 230, s = cardSvg({ ...part({ title, note: title, value: title.slice(0, 32) }), as, state: "todo", kind: as === "thought" ? "idea" : "part" } as CardFace, { w }, measure, look).svg;
      expect(lines(s).length).toBeGreaterThan(1);
      for (const l of lines(s)) { expect(l.x1, l.t).toBeGreaterThanOrEqual(5); expect(l.x2, l.t).toBeLessThanOrEqual(w - 5 + 0.01); }
      expect(lines(s).map((l) => l.t).join("").replace(/\s/g, "")).toContain(title.replace(/\s/g, ""));
    }
  });
  it("grows with its words, and says its state in words", () => {
    expect(svg(part({ note: "x ".repeat(50) })).h).toBeGreaterThan(svg(part({})).h);
    const say = (c: Partial<CardFace>) => lines(svg({ ...part({}), ...c } as CardFace, 230).svg).map((l) => l.t).join(" ");
    expect(say({ as: "check", state: "fail" })).toContain("Did not pass");
    expect(say({ as: "step", state: "wait", n: 3 })).toContain("Needs your OK");
    expect(say({ as: "part", state: "doing" })).toContain("In progress");
  });
  it("shows a day as a day, and says when it has passed", () => {
    const say = (c: Partial<CardFace>) => lines(svg(part(c), 230).svg).map((l) => l.t).join(" ");
    expect(say({ when: "2027-03-14" })).toMatch(/Mar.*passed/);
    expect(say({ when: "2027-03-14", state: "done" })).not.toContain("passed");
    expect(say({ when: "2027-04-02 14:00" })).toMatch(/2.*14:00$/);
    expect(say({ when: "after the review" })).toContain("after the review");
  });
  it("reads the shares of a split as they are written, with a decimal comma too", () => {
    const say = (total: number, facts: Record<string, string>) => lines(svg(part({ object: { is: "split", total }, facts })).svg).map((l) => l.t).join(" ");
    expect(say(3000, { Halle: "1.200,50 €", Essen: "800 €" })).toContain("Left 999,5 €");
    expect(say(3000, { Halle: "1.200 €", Essen: "800 €" })).toContain("Left 1.000 €");
    expect(say(10, { Reading: "2,5 h", Writing: "4 h" })).toContain("Left 3,5 h");
    expect(say(3000, { Hall: "$1,200", Food: "$800.50" })).toContain("Left $999.5");
  });
  it("says what is left of a split, or how far it is over", () => {
    const say = (total: number) => lines(svg(part({ object: { is: "split", total }, facts: { Hall: "$2,000", Food: "$1,500" } })).svg).map((l) => l.t).join(" ");
    expect(say(4000)).toContain("Left $500");
    expect(say(3000)).toContain("Over by $500");
  });
  it("lives with an object, a kind or a state that this version does not know", () => {
    const c = part({ kind: "later", state: "later" as never, object: { is: "hologram", size: 3 } });
    expect(svg(c).svg).toContain("hologram");
  });
  it("draws every card of every board that agents wrote", () => {
    for (const { name, board } of fixtures) {
      const b = board as { picture: { parts: CardFace[] }; checks?: { items: CardFace[] }; steps?: CardFace[]; thinking?: CardFace[] };
      const all = [...b.picture.parts.map((c) => ({ ...c, as: "part" })), ...(b.checks?.items ?? []).map((c) => ({ ...c, as: "check" })), ...(b.steps ?? []).map((c, i) => ({ ...c, as: "step", n: i + 1 })), ...(b.thinking ?? []).map((c) => ({ ...c, as: "thought" }))] as CardFace[];
      for (const c of all) { const { h, svg: s } = svg(c, c.as === "part" ? 180 : 236); expect(s, `${name} ${c.id}`).not.toMatch(/NaN|undefined/); expect(h).toBeGreaterThan(60); }
    }
  });
  it("gives the same words to a build that cannot draw cards", () => {
    expect(cardWords(part({ value: "At most 8", note: "Shared with the shop", state: "doing" }))).toBe("Reader\n[In progress]\nAt most 8\nShared with the shop");
  });
});

/** A stand-in for a 2D context: it writes down what is drawn, and keeps save and restore honest. */
function page() {
  const said: string[] = [];
  let depth = 0, deepest = 0, fills = 0;
  const g = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => {
      if (k === "save") deepest = Math.max(deepest, ++depth);
      if (k === "restore") depth--;
      if (k === "fill") fills++;
      if (k === "fillText") said.push(String(a[0]));
      for (const n of a) if (typeof n === "number" && !Number.isFinite(n)) throw new Error(`${k} got ${n}`);
    }),
    set: (t, k: string, v) => { t[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { g, said, get depth() { return depth; }, get fills() { return fills; } };
}
class Path { constructor(readonly d?: string) {} roundRect() {} arc() {} ellipse() {} }

describe("painting a card on a canvas", () => {
  it("paints every object and every kind, and leaves the canvas as it found it", () => {
    for (const is of Object.keys(CATALOG)) for (const kind of Object.keys(KINDS)) {
      const p = page();
      paint(p.g, svg(part({ kind, object: { is }, facts: { a: "3", b: "4" } })).svg, Path as unknown as typeof Path2D);
      expect(p.depth, is).toBe(0);
      expect(p.fills, is).toBeGreaterThan(3);
      expect(p.said).toContain("Reader");
    }
  });
  it("gives words back as they were written", () => { const p = page(); paint(p.g, svg(part({ title: `a<b & "c"` })).svg, Path as unknown as typeof Path2D); expect(p.said.join(" ")).toContain(`a<b & "c"`); });
});

describe("text that came from somewhere else", () => {
  it("drops characters an exported file cannot hold, and never half an emoji", () => {
    const svg = cardSvg({ as: "part", id: "a", kind: "part", title: "Ship \u{1F680} now", note: "a\u0007b\u0000c" }, { w: 180 }, (t, s) => t.length * s * 0.5, { font: "sans" }).svg;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the ones looked for
    expect(svg).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect(svg).not.toMatch(/\p{Surrogate}/u);
  });
});
