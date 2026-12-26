// Cover details in a PDF (Labs): the words of a page, names wherever they stand, and what is found by kind, with what must not be.
import { describe, expect, it } from "vitest";
import { barsFor, coversKit, groups, leftOn, pageList, partBars } from "./cover-reach";
import { findOn, ibanHolds, luhn, mentions, namesIn, spread } from "../src/cover/finders";
import { glyphsOf, OVER } from "../src/cover/glyphs";
import { folded, hits, needle, otherWays } from "../src/cover/match";
import { must, pageOf } from "./cover-kit";

const at = (text: string, name: string) => { const l = needle(name); return l ? hits(folded(text), l).map((h) => text.slice(h.from, h.to)) : []; };
const kinds = (...lines: string[]) => findOn(pageOf(lines.map((l, i) => [l, 50, 100 + i * 14]))).map((f) => `${f.kind}: ${f.text}`);

describe("a name wherever it stands", () => {
  it("in any case, with or without its accents, over a hyphen, a line break and a ligature", () => {
    expect(at("ZOË ŁUKASZ, Zoe Lukasz; zoë\nłukasz. Zoë Łu-\nkasz", "Zoë Łukasz")).toHaveLength(4);
    expect(at("Zoe\u0308 Łukasz", "Zoë Łukasz")).toEqual(["Zoe\u0308 Łukasz"]);
    expect(at("Mr Gri\ufb03th, Grif\ufb01th", "Griffith")).toEqual(["Gri\ufb03th", "Grif\ufb01th"]);
    expect(at("write to zoe.lukasz@post.example", "Zoë Łukasz")).toEqual(["zoe.lukasz"]);
    expect(at("Straße Strasse", "STRASSE")).toHaveLength(2);
  });
  it("never inside another word, and never put together from far apart", () => {
    expect(at("Joanne, Annette, planned", "Ann")).toEqual([]);
    expect(at("Zoë sat down. Later on, Łukasz", "Zoë Łukasz")).toEqual([]);
    expect(at("a r t is not art", "art")).toEqual(["art"]);
  });
  it("a number in groups is the same number, and no part of a longer one", () => {
    expect(at("4177 8830, 41778830, 417788301, 9417788 30", "41778830")).toEqual(["4177 8830", "41778830"]);
  });
  it("the same person written other ways", () => { expect(otherWays("Zoë Łukasz")).toEqual(["Łukasz, Zoë", "Z Łukasz", "Łukasz", "Zoë"]); expect(otherWays("account closed")).toEqual([]); });
});

describe("the words of a page", () => {
  it("come from where letters stand, not from the order they are drawn in", () => {
    const p = pageOf([["Zoë Łukasz paid", 50, 100], ["Rent", 50, 120], ["1,150.00", 400, 120]], 1, true);
    expect(p.words.map((w) => w.text)).toEqual(["Zoë", "Łukasz", "paid", "Rent", "1,150.00"]);
    expect(p.rows.map((r) => r.text)).toEqual(["Zoë Łukasz paid", "Rent 1,150.00"]);
  });
  it("finds a name that breaks at the end of a line of its own column, and covers both parts", () => {
    const p = pageOf([["signed by Zoë", 50, 100], ["Other column", 300, 100], ["Łukasz today", 50, 113], ["goes on", 300, 113]]), found = mentions(p, must(needle("Zoë Łukasz")));
    expect(found).toHaveLength(1);
    const bars = barsFor(p, must(found[0]).glyphs);
    expect(bars).toHaveLength(2);
    expect(leftOn(p, bars).map((w) => w.text)).toEqual(["signed", "by", "Other", "column", "today", "goes", "on"]);
  });
  it("reads a letter whose code is 32 as the letter it is: many programs number their fonts by use", () => {
    const glyph = (unicode: string, isSpace: boolean) => ({ unicode, isSpace, width: 500, fontChar: unicode }), ops = { fnArray: [31, 37, 42, 44, 32], argsArray: [null, ["g_f1", 10], [1, 0, 0, 1, 50, 700], [[glyph("T", false), glyph("o", false), glyph("m", true), -500, glyph("\u00a0", false), glyph("a", false)]], null] };
    const { glyphs } = glyphsOf(ops, [1, 0, 0, -1, 0, 842], { width: 595, height: 842 }, () => ({ ascent: 0.9, descent: -0.2 }));
    expect(glyphs.map((g) => [g.ch, g.space, Math.round(g.x)])).toEqual([["T", false, 50], ["o", false, 55], ["m", false, 60], ["\u00a0", true, 70], ["a", false, 75]]);
    expect(must(glyphs[0]).y).toBeCloseTo(142 - OVER * 10, 1);
  });
  it("leaves out letters on a layer that is switched off", () => {
    const g = { unicode: "x", width: 500 }, ops = { fnArray: [37, 70, 44, 71, 44], argsArray: [["f", 10], ["OC", { id: "l" }], [[g]], null, [[g]]] };
    expect(glyphsOf(ops, [1, 0, 0, 1, 0, 0], { width: 9, height: 9 }, () => ({}), () => false).glyphs.map((o) => o.hidden)).toEqual([true, false]);
  });
});

describe("bars", () => {
  it("reach into the space beside a word, never onto the next one", () => {
    const p = pageOf([["Ask Zoë Łukasz about it", 50, 100]]), [bar] = barsFor(p, mentions(p, must(needle("Zoë Łukasz")))[0]?.glyphs ?? []), at0 = must(bar);
    expect(at0.x).toBeLessThan(70); expect(at0.x).toBeGreaterThan(65);
    expect(at0.x + at0.w).toBeGreaterThan(120); expect(at0.x + at0.w).toBeLessThan(125);
  });
  it("take the whole of a word that a part of a page cuts through", () => {
    const p = pageOf([["The boiler is checked", 50, 100]]), bars = partBars(p, { x: 72, y: 90, w: 12, h: 6 });
    expect(bars.length).toBe(2);
    expect(leftOn(p, bars).map((w) => w.text)).toEqual(["The", "is", "checked"]);
  });
  it("one covered letter takes its whole word out of the copy's text", () => { const p = pageOf([["Zoë Łukasz", 50, 100]]); expect(leftOn(p, [{ x: 71, y: 88, w: 4, h: 14 }]).map((w) => w.text)).toEqual(["Zoë"]); });
  it("a line close above or below stays", () => { const p = pageOf([["one", 50, 100], ["two", 50, 110]]); expect(leftOn(p, barsFor(p, must(p.words[0]).glyphs)).map((w) => w.text)).toEqual(["two"]); });
  it("are listed once for the same words", () => { expect(groups([coversKit("Zoë Łukasz", 1), coversKit("ZOE LUKASZ", 3)]).map((g) => g.covers.length)).toEqual([2]); expect(pageList([5, 2, 3, 4, 9])).toBe("2 to 5 and 9"); });
});

describe("what is found by kind", () => {
  it("emails, phone numbers, IBANs, cards", () => {
    expect(kinds("Write to zoë.l@post.example.", "Call 0117 496 0183 or +48 22 123 45 67", "IBAN GB33 BUKB 2020 1555 5555 55", "Card 4539 1488 0343 6467")).toEqual(["email: zoë.l@post.example", "phone: 0117 496 0183", "phone: +48 22 123 45 67", "iban: GB33 BUKB 2020 1555 5555 55", "card: 4539 1488 0343 6467"]);
    expect([ibanHolds("DE89 3704 0044 0532 0130 00"), ibanHolds("DE89 3704 0044 0532 0130 01"), luhn("4539148803436467"), luhn("4539148803436468")]).toEqual([true, false, true, false]);
  });
  it("numbers with a label, beside it or under it, and then everywhere", () => {
    expect(kinds("Account number: 41778830  Sort code 20-45-18", "National Insurance number QQ 12 34 56 C", "Passport number 533380006, issued", "born 7 March 1991")).toEqual(["account: 41778830", "account: 20-45-18", "id: QQ 12 34 56 C", "id: 533380006", "birth: 7 March 1991"]);
    expect(kinds("Account number", "41778830")).toEqual(["account: 41778830"]);
    const pages = [pageOf([["Account number 41778830", 50, 100]]), pageOf([["Paid from 4177 8830", 50, 100]], 2)];
    expect(spread(pages, pages.flatMap(findOn)).map((f) => [f.page, f.text])).toEqual([[1, "41778830"], [2, "4177 8830"]]);
  });
  it("addresses only where a street and its town stand together", () => {
    expect(kinds("Zoë Łukasz", "5 Harbour Row", "Bristol BS1 4DJ")).toEqual(["address: 5 Harbour Row Bristol BS1 4DJ"]);
    expect(kinds("Lindenstraße 14", "10969 Berlin")).toEqual(["address: Lindenstraße 14 10969 Berlin"]);
    expect(kinds("12 Main Street, Springfield, IL 62701")).toEqual(["address: 12 Main Street, Springfield, IL 62701"]);
    expect(kinds("Rent, 5 Harbour Row", "We walk 12 days in a row")).toEqual([]);
  });
  it("amounts with their sign, and bare figures only in a column of their own", () => {
    expect(kinds("The rent is £1,195.00 a month and 40 € for keys")).toEqual(["amount: £1,195.00", "amount: 40 €"]);
    expect(findOn(pageOf([["Rent", 50, 100], ["64.00", 400, 100], ["between 9.00 and 12.00", 50, 120]])).map((f) => f.text)).toEqual(["64.00"]);
  });
  it("is not taken in by order numbers, years, page numbers, times, versions or percentages", () => {
    expect(kinds("Order number 20260114 of 14 January 2026", "Page 12 of 30, version 2.10", "Invoice 0117 496 018", "From 2019 to 2026, 3.50 % and 12.30 Uhr", "ISBN 9780306406157", "Room 101, sections 4.12 and 4.13")).toEqual([]);
  });
  it("offers the names the pages say are names", () => {
    const pages = [pageOf([["Account name Zoë Łukasz", 50, 100], ["Dear Ms Łukasz and Mr Okonjo,", 50, 120], ["Northmoor Bank by Direct Debit", 50, 140]]), pageOf([["Zoë Łukasz savings", 50, 100]], 2)];
    expect(namesIn(pages)).toEqual([{ name: "Zoë Łukasz", count: 2 }, { name: "Okonjo", count: 1 }]);
  });
});
