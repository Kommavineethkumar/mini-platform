// What "Fewer like this" offers: only what the post itself has.
import { expect, it } from "vitest";
import { offeredBy } from "../src/ui/offered";
import { needleOf } from "../src/core/wordMatch";
import { leftLine, listed, siteSays, whyWords } from "../src/ui/wordWords";
import type { Post } from "../src/core/types";

it("the site's labels, and the words of the title that say something", () => {
  expect(offeredBy({ title: "What the council should do about the New York ferry", topics: ["Transport", "Uncategorized", "transport", "Ferry"] })).toEqual({ labels: ["Transport", "Ferry"], words: ["New York", "council"] });
  expect(offeredBy({ title: "The New York Times and the BBC" }).words).toEqual(["New York Times", "BBC"]);
  expect(offeredBy({ title: "Five Ways To Bake Better Bread" }).words).toEqual(["Bake", "Bread"]);
  expect(offeredBy({ title: "2026" })).toEqual({ labels: [], words: [] });
});
it("nothing that is left out already", () => {
  expect(offeredBy({ title: "Ferry stops", topics: ["Ferry"] }, new Set([needleOf("ferry").key]))).toEqual({ labels: [], words: ["stops"] });
});
it("Tamil, Hindi, Japanese and Chinese titles", () => {
  expect(offeredBy({ title: "காவேரி மற்றும் ஒரு குடை" }).words).toEqual(["காவேரி", "குடை"]);
  expect(offeredBy({ title: "दिल्ली में बारिश और ठंड" }).words).toEqual(["दिल्ली", "बारिश", "ठंड"]);
  expect(offeredBy({ title: "雨の日のサッカー観戦" }).words).toContain("サッカー");
  expect(offeredBy({ title: "昨晚的足球比赛" }).words).toContain("足球");
});
it("a stranger's title is bounded", () => {
  const from = performance.now();
  expect(offeredBy({ title: "Aa ".repeat(100), topics: Array(12).fill("x".repeat(60)) }).words.length).toBeLessThanOrEqual(8);
  expect(performance.now() - from).toBeLessThan(500);
});
it("says why in a few words", () => {
  expect([whyWords({ watched: ["Kaveri"] }), whyWords({ left: ["a", "b"] }), whyWords({ left: [] }), whyWords({})]).toEqual(["You watch for: Kaveri", "Left out: a and b", "Has none of your words for this site", null]);
  expect(listed(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
  const w = { id: "1", addedAt: 1, siteId: "s" };
  expect(siteSays([{ ...w, kind: "only", text: "tide" }, { ...w, kind: "only", text: "ferry" }, { ...w, kind: "left", text: "golf" }], "s")).toBe("Only posts that mention tide or ferry come under New. Left out: golf.");
  expect(siteSays([{ ...w, kind: "left", text: "golf" }], "t")).toBeNull();
  const now = new Date(2026, 5, 20, 12).getTime(), at = (h: number) => ({ seenAt: now - h * 3_600_000 }) as Post;
  expect([leftLine([at(1), at(2), at(20)], now), leftLine([at(20)], now), leftLine([], now)]).toEqual(["2 left out by your words today", "See what your words left out", null]);
});
