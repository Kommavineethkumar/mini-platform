// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { findSpans, foundWords, stepTo } from "../src/find/match";
import { findOnPage } from "../src/find/page";

const said = (text: string, query: string, limit?: number) => findSpans(text, query, limit).map(([a, b]) => text.slice(a, b));

describe("where the words are", () => {
  it("does not mind capitals, never overlaps, and stops at the limit", () => {
    expect(said("Launch the launch LAUNCH", "launch")).toEqual(["Launch", "launch", "LAUNCH"]);
    expect(said(`caf\u00e9, ${"caf\u00e9".normalize("NFD")}, cafe`, "caf\u00e9")).toEqual(["caf\u00e9", "caf\u00e9".normalize("NFD")]);
    expect(findSpans("aaaa", "aa")).toEqual([[0, 2], [2, 4]]);
    expect(findSpans("aaaa", "a", 3)).toHaveLength(3);
    expect(findSpans("a b", "  ")).toEqual([]);
    expect(findSpans("a.b", ".")).toEqual([[1, 2]]);
  });
  it("finds the Greek sigma either way, and stands on the right letters after one that grows in lower case", () => {
    expect(said("ΟΔΟΣ οδος", "οδοσ")).toEqual(["ΟΔΟΣ", "οδος"]);
    expect(said("İİ plan İ plan", "plan")).toEqual(["plan", "plan"]);
    expect(said("aİb", "i")).toEqual(["İ"]);
  });
  it("goes round, and says where it stands", () => {
    expect([stepTo(0, 1, 3), stepTo(2, 1, 3), stepTo(0, -1, 3), stepTo(0, 1, 0)]).toEqual([1, 0, 2, 0]);
    expect([foundWords("", 0, 0), foundWords("x", 0, 0), foundWords("x", 1, 14), foundWords("x", 0, 2000)]).toEqual(["", "No matches", "2 of 14", "1 of 2,000+"]);
  });
});

describe("on the page", () => {
  const page = (html: string) => { const el = document.createElement("div"); el.innerHTML = html; document.body.append(el); return el; };
  it("runs on across bold and links, and stops at a cell or a paragraph", () => {
    const el = page("<p>Book the <b>launch</b> room</p><p>now</p><table><tr><td>launch</td><td>room</td></tr></table>");
    expect(findOnPage(el, "the launch room").map(String)).toEqual(["the launch room"]);
    expect(findOnPage(el, "launch")).toHaveLength(2);
    expect(findOnPage(el, "launchroom")).toEqual([]);
    expect(findOnPage(el, "roomnow")).toEqual([]);
  });
  it("leaves out line numbers and what is only for screen readers", () => {
    const el = page('<pre aria-hidden="true">1\n2</pre><pre>line 1</pre><span class="sr-only">1</span>');
    expect(findOnPage(el, "1").map(String)).toEqual(["1"]);
  });
});
