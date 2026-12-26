import { describe, expect, it } from "vitest";
import type { ShownWatch } from "../worker";
import { checkWords, dayWords, endsSoon, groupOf, inOrder, lineOf, since, wants } from "./list";
import { problemWords } from "./trouble";
import { DAY, HOUR, MINUTE } from "./types";

const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const w = (o: Partial<ShownWatch> = {}): ShownWatch => ({
  id: "w_a", url: "https://a.example/x", title: "Tickets", ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "notice", allowModel: false, owner: { kind: "person" },
  status: "on", createdAt: NOW - DAY, updatedAt: NOW - DAY, until: NOW + 60 * DAY, nextAt: NOW + 30 * MINUTE, lastAt: NOW - 12 * MINUTE, lastOkAt: NOW - 12 * MINUTE, fails: 0, matches: 0, means: "", when: "every hour", checkedSays: "Checked 12 min ago", ...o,
});

describe("one line on how a watch goes", () => {
  it.each<[string, Partial<ShownWatch>, { tone: string; text: string; quote?: string }]>([
    ["nothing yet", {}, { tone: "calm", text: "Nothing yet · checked 12 min ago" }],
    ["not looked at", { lastAt: undefined, lastOkAt: undefined }, { tone: "calm", text: "First check soon" }],
    ["changed", { lastMatch: { at: NOW - 2 * HOUR, quote: "A second show" } }, { tone: "news", text: "Changed 2 hours ago", quote: "A second show" }],
    ["so already", { rule: { kind: "says", words: "Open" }, met: true }, { tone: "calm", text: "It’s so now, waiting for the next time · checked 12 min ago" }],
    ["one failure", { problem: { code: "offline", since: NOW, at: NOW, first: NOW, n: 2 } }, { tone: "calm", text: "The last check didn’t work. Mini tries again in 30 min." }],
    ["trouble", { problem: { code: "gone", since: NOW, at: NOW, first: NOW, n: 2, told: true }, nextAt: NOW + DAY }, { tone: "warn", text: "There is no page at this address any more. Open it to make sure, or remove the watch." }],
    ["checks were missed", { checkedSays: "Last checked yesterday", note: "Checks wait while the computer saves its battery.", lastMatch: { at: NOW - 3 * DAY } }, { tone: "note", text: "Last checked yesterday. Checks wait while the computer saves its battery." }],
    ["a price", { rule: { kind: "price", below: 1000, u: "INR" }, shop: { seen: { n: 1299, u: "INR" }, stock: "in" } }, { tone: "calm", text: "₹1,299 now · checked 12 min ago" }],
    ["out of stock", { rule: { kind: "stock" }, shop: { stock: "out" } }, { tone: "calm", text: "Can’t be bought now · checked 12 min ago" }],
    ["a price it reached", { rule: { kind: "price", below: 1000, u: "INR" }, status: "done", nextAt: null, lastMatch: { at: NOW - 2 * HOUR, quote: "₹899", price: { n: 899, u: "INR" } } }, { tone: "news", text: "Happened 2 hours ago, at ₹899" }],
    ["paused", { status: "paused", nextAt: null, checkedSays: "Last checked 12 min ago" }, { tone: "calm", text: "Last checked 12 min ago" }],
    ["its job done", { status: "done", nextAt: null, lastMatch: { at: NOW - DAY, quote: "Book now" } }, { tone: "news", text: "Happened yesterday", quote: "Book now" }],
    ["over with nothing", { status: "ended", nextAt: null, until: NOW - DAY }, { tone: "calm", text: "Its last day was yesterday, with no news" }],
    ["ending", { until: NOW + 3 * DAY }, { tone: "calm", text: expect.stringMatching(/^Stops .*27/) as never }],
  ])("%s", (_name, o, line) => { expect(lineOf(w(o), NOW)).toEqual(line); });

  it("says it ends only in its last week, and never of one that is paused", () => {
    expect(endsSoon(w({ until: NOW + 6 * DAY }), NOW)).toBe(true);
    expect(endsSoon(w({ until: NOW + 8 * DAY }), NOW)).toBe(false);
    expect(endsSoon(w({ status: "paused", until: NOW + DAY }), NOW)).toBe(false);
  });
});

describe("the list", () => {
  it("puts each watch in one group", () => {
    expect([w(), w({ problem: { code: "gone", since: 1, at: 1, first: 1, n: 2 } }), w({ problem: { code: "gone", since: 1, at: 1, first: 1, n: 2, told: true } }), w({ status: "paused", problem: { code: "gone", since: 1, at: 1, first: 1, n: 2, told: true } }), w({ status: "done" }), w({ status: "ended" })].map(groupOf)).toEqual(["on", "on", "trouble", "paused", "over", "over"]);
  });
  it("keeps rows where they are after a check, and puts the latest news first among those that are over", () => {
    const a = w({ id: "w_a", createdAt: 1 }), b = w({ id: "w_b", createdAt: 2 });
    expect(inOrder([a, { ...b, lastAt: 0 }]).map((x) => x.id)).toEqual(["w_b", "w_a"]);
    expect(inOrder([w({ id: "w_old", status: "done", lastMatch: { at: 5 } }), w({ id: "w_new", status: "done", createdAt: 0, lastMatch: { at: 9 } })]).map((x) => x.id)).toEqual(["w_new", "w_old"]);
  });
  it("names what is waited for", () => {
    expect([w(), w({ rule: { kind: "says", words: "Open" } }), w({ rule: { kind: "says", words: "Closed", not: true } }), w({ rule: { kind: "meaning" }, ask: "when tickets go on sale" })].map(wants)).toEqual(["Any change", "It says “Open”", "“Closed” is gone", "When tickets go on sale"]);
  });
  it("says which part of the page is watched", () => {
    const part = { v: 1, tag: "div", name: "Price", says: "$40", classes: [] } as unknown as NonNullable<ShownWatch["part"]>;
    expect([wants(w({ part })), wants(w({ part: { ...part, name: "" } }))]).toEqual(["Price: Any change", "$40: Any change"]);
  });
  it("says days and times a person can place", () => {
    expect([NOW - 10_000, NOW - 5 * MINUTE, NOW - 61 * MINUTE, NOW - 3 * HOUR].map((t) => since(t, NOW))).toEqual(["just now", "5 min ago", "1 hour ago", "3 hours ago"]);
    expect(dayWords(NOW + DAY, NOW)).toBe("tomorrow");
    expect(dayWords(NOW + 300 * DAY, NOW)).toContain("2027");
    expect(checkWords({ at: 1, ms: 1, result: "failed", problem: "gone" }, problemWords)).toBe("There is no page at this address any more.");
  });
});
