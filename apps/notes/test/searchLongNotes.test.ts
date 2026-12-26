import { describe, expect, it } from "vitest";
import { folded } from "../src/accents";
import { plainLine, previewOf, searchNotes, snippetFor, titleSpan, type Note } from "../src/core";

/** The excerpt as it is defined: the whole note made plain first, then cut around the first found word. */
function wholeSnippet(text: string, ws: string[], radius = 48): string {
  const title = titleSpan(text);
  const under = previewOf(title ? `T\n${text.slice(title.end)}` : text, text.length * 2 + radius * 2);
  const plain = (t: string) => t.split("\n").map(plainLine).filter(Boolean).join(" ");
  const has = (t: string) => ws.some((w) => t.toLowerCase().includes(w));
  const flat = under && (has(under) || !has(plain(text.slice(title?.end ?? 0)))) ? under : plain(text);
  const low = flat.toLowerCase();
  const lowAt = Math.min(...ws.map((w) => low.indexOf(w)).filter((i) => i >= 0), Number.POSITIVE_INFINITY);
  // Lower case is longer than the text after an "İ": the word is looked for there, and cut around where it stands in the text.
  const at = lowAt === Number.POSITIVE_INFINITY ? lowAt : [...Array(flat.length + 1).keys()].find((i) => flat.slice(0, i + 1).toLowerCase().length > lowAt) ?? flat.length;
  const whole = (i: number) => (/[\uD800-\uDBFF]/.test(flat[i - 1] ?? "") && /[\uDC00-\uDFFF]/.test(flat[i] ?? "") ? i - 1 : i);
  if (at === Number.POSITIVE_INFINITY) return flat.slice(0, whole(radius * 2));
  const lead = Math.max(0, at - 14);
  const space = lead > 0 ? flat.indexOf(" ", lead - 1) : -1;
  const from = space >= 0 && space < at ? space + 1 : whole(lead);
  const to = whole(Math.min(flat.length, from + radius * 2));
  return `${from > 0 ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
}

let seed = 11;
const rnd = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
const WORDS = ["budget", "the", "**bud**get", "Straße", "ΟΔΟΣ", "İzmir", "🚀", "سعر", "顧客", "a", "[site](https://x.y)", "`code`", "stall", "needle"];
const LEADS = ["", "", "- ", "1. ", "# ", "## ", "> ", "- [ ] ", "| a | "];
const line = () => (rnd(12) === 0 ? "![the stall](note-picture:abc)" : rnd(9) === 0 ? "" : LEADS[rnd(LEADS.length)] + Array.from({ length: 1 + rnd(14) }, () => WORDS[rnd(WORDS.length)]).join(" "));
const text = () => Array.from({ length: 1 + rnd(40) }, line).join("\n");

describe("searching long notes", () => {
  it("cuts the same excerpt as from the whole note made plain", () => {
    for (let i = 0; i < 1500; i++) {
      const t = text();
      const ws = [["the"], ["budget"], ["needle", "a"], ["σ"], ["ς"], ["i̇zmir"], ["顧客", "stall"], ["nowhere"], [","], ["a,"], ["🚀"]][rnd(11)] ?? [];
      // It is given what was typed as a search looks for it, without accents.
      expect([ws, t, snippetFor(t, ws.map(folded))]).toEqual([ws, t, wholeSnippet(t, ws)]);
    }
    const numbered = Array.from({ length: 300 }, (_, i) => `${i}. a`).join("\n");
    for (const w of ["299", "250", "zz"]) expect(snippetFor(numbered, [w])).toBe(wholeSnippet(numbered, [w]));
  });

  it("starts at the same word after letters that lower case makes longer", () => {
    const start = (city: string) => snippetFor(`Trip\n${`${city} `.repeat(12)}and then the ferry to the islands leaves at nine from the pier, so be there by eight with the tickets in hand`, ["ferry"]);
    expect(start("İİİİ")).toMatch(/^…and then the ferry to/);
    expect(start("IIII")).toBe(start("İİİİ"));
  });

  it("counts a word five times at most, wherever in a long note it stands", () => {
    const at = (i: number, body: string, updatedAt: number): Note => ({ id: `n_${i}`, text: `Title ${i}\n${body}`, pinned: false, createdAt: 1, updatedAt });
    const far = "x ".repeat(5000);
    const notes = [at(1, `Budget ${far} budget`, 9), at(2, `${far}Budget BUDGET budget`, 8), at(3, `${"budget ".repeat(5)}${far}`, 1), at(4, `${"budget ".repeat(9)}`, 2), at(5, far, 10)];
    expect(searchNotes(notes, "budget").map((n) => n.id)).toEqual(["n_4", "n_3", "n_2", "n_1"]);
  });

  it("reads the start of a very long note for a common word, not all of it", () => {
    const long: Note = { id: "n_1", text: `Diary\n${"The day went well and the garden is green.\n".repeat(4500)}`, pinned: false, createdAt: 1, updatedAt: 1 };
    const lower = String.prototype.toLowerCase;
    let chars = 0;
    // Counts the work for this one search, and is put back below
    String.prototype.toLowerCase = function (this: string) { chars += this.length; return lower.call(this); };
    try { expect(searchNotes([long], "the")).toHaveLength(1); } finally { String.prototype.toLowerCase = lower; }
    expect(long.text.length).toBeGreaterThan(190_000);
    expect(chars).toBeLessThan(5_000);
  });
});
