// When Mini suggests a live card by itself, which parts it takes, and how seldom it asks. Pure rules.
import { describe, expect, it } from "vitest";
import {
  EVERY, LOOKS, LOOK_MAX_MS, NO_FOR, NO_OFFERS, UNSAID_FOR, asked, bestPicks, daysOf, isOfferAction, mayAsk, offerName, parseOffers, saidNo, saidYes, skipped,
  whyOffer, whyWords, withLook, withOffersOn, withPicks, type Looks,
} from "./cardOffer";

const DAY = 86_400_000, NOW = new Date(2026, 11, 24, 15).getTime();
const looks = (n: number, gap = 60_000, ms = 8_000): Looks => { let l: Looks = { at: [] }; for (let i = n - 1; i >= 0; i--) l = withLook(l, ms, NOW - i * gap); return l; };
const M = "0123456789abcdef", M2 = "fedcba9876543210";

describe("when a card is worth offering", () => {
  it("counts only looks that were a check: not a pass, not a read, not yesterday's", () => {
    expect(looks(4).at).toHaveLength(4);
    expect(withLook(looks(4), 400, NOW).at).toHaveLength(4);
    expect(withLook(looks(4), LOOK_MAX_MS + 1, NOW).at).toHaveLength(4);
    expect(withLook(looks(4), 8_000, NOW + DAY + 1).at).toHaveLength(1);
  });
  it("is after five short looks in a day, or two on a page opened on four days", () => {
    expect(whyOffer(looks(LOOKS - 1), 1)).toBeNull();
    expect(whyOffer(looks(LOOKS), 1)).toEqual({ kind: "looks", times: 5 });
    expect(whyOffer(looks(1), 9)).toBeNull();
    expect(whyOffer(looks(2), 4)).toEqual({ kind: "days", days: 4 });
    expect(daysOf([NOW, NOW - 3_600_000, NOW - DAY, NOW - 2 * DAY, NOW - 20 * DAY, NOW + DAY], NOW)).toBe(3);
  });
  it("says what it noticed in plain words", () => {
    expect(whyWords({ kind: "looks", times: 6 }, true)).toBe("You looked at this page 6 times today, and this part kept changing.");
    expect(whyWords({ kind: "days", days: 4 }, false)).toBe("You opened this page on 4 days lately.");
  });
});

describe("which parts", () => {
  const p = (path: string, words: number, score: number) => ({ path, words, score });
  it("takes the part that changed between looks before one that only stands out", () => {
    let w = withPicks(undefined, [p("#title", 1, 9), p("#status", 5, 4)]);
    w = withPicks(w, [p("#title", 1, 9), p("#status", 6, 4)]);
    w = withPicks(w, [p("#title", 1, 9), p("#status", 7, 4)]);
    expect(bestPicks([p("#title", 1, 9), p("#status", 7, 4)], w)).toEqual({ paths: ["#status", "#title"], changed: true });
  });
  it("offers nothing when no part changed and none stands out", () => {
    expect(bestPicks([p("#a", 1, 4), p("#b", 1, 5)], undefined)).toEqual({ paths: [], changed: false });
    expect(bestPicks([], undefined).paths).toEqual([]);
  });
  it("takes two parts at most", () => { expect(bestPicks([1, 2, 3].map((n) => p(`#p${n}`, n, 9)), undefined).paths).toHaveLength(2); });
  it("names the card after the page, or its site", () => {
    expect(offerName("(3) Your order | Shop", "shop.example")).toBe("Your order");
    expect(offerName("Build #41 - main - CI", "ci.example")).toBe("Build #41");
    expect(offerName("  ", "ci.example")).toBe("ci.example");
  });
});

describe("how seldom it asks", () => {
  it("asks once a day at most, and a page without an answer waits a week", () => {
    const s = asked(NO_OFFERS, M, NOW);
    expect(mayAsk(NO_OFFERS, NOW)).toBe(true);
    expect(mayAsk(s, NOW + EVERY - 1)).toBe(false);
    expect(mayAsk(s, NOW + EVERY)).toBe(true);
    expect([skipped(s, M, NOW + EVERY), skipped(s, M, NOW + UNSAID_FOR + 1), skipped(s, M2, NOW)]).toEqual([true, false, false]);
  });
  it("asks less after each Not now, until a card is kept, and never for a page that was turned down", () => {
    let s = saidNo(asked(NO_OFFERS, M, NOW), M, NOW);
    expect(mayAsk(s, NOW + DAY)).toBe(true);
    s = saidNo(s, M2, NOW);
    expect([mayAsk(s, NOW + 6 * DAY), mayAsk(s, NOW + 7 * DAY)]).toEqual([false, true]);
    s = saidNo(s, "00000000000000aa", NOW);
    expect([mayAsk(s, NOW + 29 * DAY), mayAsk(s, NOW + 30 * DAY)]).toEqual([false, true]);
    expect(mayAsk(saidYes(s), NOW + DAY)).toBe(true);
    expect([skipped(s, M, NOW + NO_FOR - DAY), skipped(s, M, NOW + NO_FOR + 1)]).toEqual([true, false]);
  });
  it("can be turned off, and then never asks", () => {
    const off = withOffersOn(saidNo(NO_OFFERS, M, NOW), false);
    expect(mayAsk(off, NOW + 999 * DAY)).toBe(false);
    expect(mayAsk(withOffersOn(off, true), NOW + DAY)).toBe(true);
  });
  it("keeps marks and times, and reads back only those", () => {
    const s = saidNo(NO_OFFERS, M, NOW);
    expect(parseOffers(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseOffers({ v: 1, off: 1, last: -3, noes: "x", skip: [{ m: "https://shop.example/", until: NOW }, { m: M, until: "soon" }, null] })).toEqual(NO_OFFERS);
    expect(parseOffers("x")).toEqual(NO_OFFERS);
  });
  it("knows the sidebar's own words", () => { expect(["site:offer", "site:offer:keep", "site:offers", "site:card", 4].map(isOfferAction)).toEqual([true, true, false, false, false]); });
});
