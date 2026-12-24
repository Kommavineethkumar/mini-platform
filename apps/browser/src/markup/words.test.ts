import { describe, expect, it } from "vitest";
import type { Rect } from "./model";
import { coveredWords, findDetails, numberKind, openDetails, readWords, safeAddress, safeTitle, shownWords, steadyWords, textOf, wordsScript, type PageWords, type Word } from "./words";

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
/** Lines of text as words: 10 px a letter, 20 px a line, one block a line unless it starts with "+". */
const page = (...lines: string[]): Word[] => {
  let block = -1;
  return lines.flatMap((line, row) => {
    if (!line.startsWith("+ ")) block++;
    let x = 0;
    return line.replace(/^\+ /, "").split(" ").map((t, i) => { const w = { t, r: { x, y: row * 20, w: t.length * 10, h: 16 }, block, gap: i > 0 || line.startsWith("+ ") }; x += (t.length + 1) * 10; return w; });
  });
};
const all: Rect = { x: 0, y: 0, w: 2000, h: 2000 };
const found = (...lines: string[]) => findDetails(page(...lines), []).map((d) => d.kind);

describe("personal details", () => {
  it("finds addresses, phones, cards, accounts and long numbers", () => {
    expect(found("Write to marta@sousafilhos.example, please")).toEqual(["email"]);
    expect(found("Call +351 912 345 678 or (02) 9374 4000", "555-010-9988")).toEqual(["phone", "phone", "phone"]);
    expect(found("Pays from PT50 0002 0123 1234 5678 9015 4")).toEqual(["number"]);
    expect(found("Card 4242 4242 4242 4242", "Tax PT509123456", "SSN 078-05-1120")).toEqual(["number", "number", "number"]);
  });
  it("leaves dates, prices, times, years and short numbers alone", () => {
    expect(found("On 2026-12-24 at 14:05 for €1.234.567,00", "12/11/2025 to 24.12.2026", "Order 100234, page 12 of 40", "$12,500,000 in 2025 2026 2027", "Open 08:00 - 17:30", "v1.2.3 build 20261224")).toEqual([]);
    expect(numberKind("2026-12-24")).toBeNull();
  });
  it("gives one place a line when a detail runs over two, and joins a word split by its styling", () => {
    const [iban] = findDetails(page("from PT50 0002 0123", "+ 1234 5678 9015 4 today"), []);
    expect(iban?.rects).toHaveLength(2);
    const split: Word[] = [{ t: "marta", r: { x: 0, y: 0, w: 50, h: 16 }, block: 0, gap: true }, { t: "@sousa.example", r: { x: 50, y: 0, w: 140, h: 16 }, block: 0, gap: false }];
    expect(findDetails(split, [])).toMatchObject([{ kind: "email", rects: [{ x: -3, w: 196 }] }]);
  });
  it("offers what is in the picture, not covered yet and not shown again on purpose", () => {
    const ds = findDetails(page("a@b.example", "+351 912 345 678"), [{ r: { x: 0, y: 900, w: 200, h: 30 }, inUrl: 0 }]);
    expect(openDetails(ds, all, [], [])).toHaveLength(3);
    expect(openDetails(ds, { ...all, h: 100 }, [], [])).toHaveLength(2);
    expect(openDetails(ds, all, must(ds[0]).rects, [must(ds[1]).id])).toEqual([ds[2]]);
    // Half a cover hides nothing.
    expect(openDetails(ds, all, [{ ...must(must(ds[0]).rects[0]), w: 40 }], [])).toHaveLength(3);
  });
});

describe("what a cover hides stays out of the words", () => {
  const words = page("Order for Marta Sousa", "marta@sousa.example", "Total 24.90", "Reply to marta@sousa.example today", "Ref 88412093 again");
  const hide: Rect = { x: 95, y: 0, w: 130, h: 36 }; // "Marta Sousa" and part of the address under it

  it("drops every word it touches, and the same address elsewhere", () => {
    const text = textOf(shownWords(words, all, [hide]));
    expect(text).toBe("Order for\nTotal 24.90\nReply to today\nRef 88412093 again");
    expect([...coveredWords(words, [hide])].sort()).toEqual(["marta", "marta@sousa.example", "sousa"]);
  });
  it("drops a word a cover only reaches the edge of, not one it just grazes", () => {
    expect(textOf(shownWords(page("one two"), all, [{ x: 0, y: 0, w: 42, h: 20 }]))).toBe("");
    expect(textOf(shownWords(page("one two"), all, [{ x: 0, y: 0, w: 40.3, h: 20 }]))).toBe("two");
  });
  it("sends only the words of the kept part", () => {
    expect(textOf(shownWords(words, { x: 0, y: 35, w: 500, h: 20 }, []))).toBe("Total 24.90");
  });
  it("cuts the address back when it holds something covered", () => {
    const hidden = coveredWords(words, [hide]);
    expect(safeAddress("https://shop.example/orders?mail=marta%40sousa.example#top", hidden)).toBe("https://shop.example/orders");
    expect(safeAddress("https://shop.example/people/Marta-Sousa/1", hidden)).toBe("https://shop.example/");
    expect(safeAddress("https://shop.example/orders?page=2", hidden)).toBe("https://shop.example/orders?page=2");
    expect(safeAddress("https://marta:secret@shop.example/", new Set())).toBe("https://shop.example/");
    const field = { r: { x: 0, y: 300, w: 200, h: 30 }, inUrl: 1 as const };
    expect(safeAddress("https://shop.example/find?q=green+tea", new Set(), [field], [field.r])).toBe("https://shop.example/find");
    expect(safeAddress("https://shop.example/find?q=green+tea", new Set(), [field], [])).toBe("https://shop.example/find?q=green+tea");
  });
});

describe("the page's answer", () => {
  const raw = (words: unknown[], g: unknown = [0, 40, 1000, 600, 1000, 3000]) => JSON.stringify({ g, w: words, f: [[1, 2, 100, 20, 7], ["x"], [0, 0, 0, 5, 0]] });
  it("is read as untrusted", () => {
    const p = must(readWords(raw([["Hello", 0, 0, 50, 16, 3, 1], ["bad", "x", 0, 1, 1, 0, 0], [7], ["\u202egnp.exe\u0000", 0, 0, 9, 9, 3, 0]])));
    expect(p.words.map((w) => w.t)).toEqual(["Hello", "gnp.exe"]);
    expect(p.fields).toEqual([{ r: { x: 1, y: 2, w: 100, h: 20 }, inUrl: 0 }]);
    for (const bad of [null, "", "[]", "{}", raw([], [1, 2]), raw([], [0, 0, 0, 0, 0, 0]), 5]) expect(readWords(bad)).toBeNull();
  });
  it("keeps only words that stood still while the picture was taken", () => {
    const at = (words: Word[]): PageWords => ({ sx: 0, sy: 0, vw: 1000, vh: 600, dw: 1000, dh: 600, words, fields: [] });
    const was = page("Still here", "Moving along"), now = was.map((w) => (w.block === 1 ? { ...w, r: { ...w.r, x: w.r.x + 30 } } : { ...w, r: { ...w.r, x: w.r.x + .6 } }));
    expect(textOf(steadyWords(at(was), at(now)))).toBe("Still here");
    expect(steadyWords(null, at(now))).toEqual([]);
  });
  it("comes from a script that is one expression with nothing of the page in it", () => {
    for (const whole of [true, false]) expect(() => new Function(`return ${wordsScript(whole)}`)).not.toThrow();
  });
});

describe("safeTitle", () => {
  it("leaves out what is under a cover, and the separator beside it", () => {
    const hidden = new Set(["marta@sousa.example", "marta", "to"]);
    expect(safeTitle("Inbox (3) - marta@sousa.example - Mail", hidden)).toBe("Inbox (3) - Mail");
    expect(safeTitle("Orders for Marta", hidden)).toBe("Orders for");
    expect(safeTitle("marta@sousa.example", hidden)).toBe("");
    expect(safeTitle("Welcome to  Harbour Roastery", hidden)).toBe("Welcome to Harbour Roastery");
  });
});
