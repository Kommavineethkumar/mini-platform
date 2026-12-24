// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { catchUp, further, lookNow, newsLine, readLook, stopWords, type Look } from "../src/catchUp";
import { clearedId, openBlockers, wayKey, type WayEntry } from "../src/openBlockers";
import type { Update } from "../src/core";
import { body, local, post } from "./labsHarness";

const NOW = local(2026, 12, 18, 15), HOUR = 3_600_000, TUESDAY = local(2026, 12, 15, 9);
const ben = { id: "u2", name: "Ben" }, cy = { id: "u3", name: "Cy" }, me = { id: "me1", name: "Me" };
const since: Look = { v: 1, at: TUESDAY, to: TUESDAY, cleared: TUESDAY };
const cleared = (who: string, words: string, at: number, by = who): WayEntry => ({ id: clearedId(wayKey(who, words)), value: { kind: "cleared", who, words, name: "" }, seq: 1, by, at });
const news = (feed: Update[], entries: WayEntry[] = [], from = since) =>
  catchUp({ feed, me: "me1", way: { open: openBlockers(feed, entries, "me1", () => undefined, NOW).open, entries }, since: from, until: lookNow(feed, entries, NOW) });

it("says in one line who checked in, what is in the way and what was cleared, and each is a place to go to", () => {
  const feed = [post("c1", NOW - HOUR, body("", "", "- Budget\n- Legal"), cy), post("b1", NOW - 3 * HOUR, body("- Demo", "", ""), ben), post("b0", TUESDAY - HOUR, body("", "", "- API keys"), ben)];
  const n = news(feed, [cleared("u2", "api keys", TUESDAY + HOUR)]);
  expect(n && newsLine(n, TUESDAY, NOW)).toBe("Since Tuesday: Cy and Ben checked in, 2 things are in the way, 1 was cleared.");
  expect(n?.stops.map(s => [s.id, s.fresh, s.inTheWay, s.cleared])).toEqual([["c1", true, 2, []], ["b1", true, 0, []], ["b0", false, 0, ["API keys"]]]);
  expect(n?.stops.map(s => stopWords(s, NOW))).toEqual(["1 hour ago, 2 things in the way", "3 hours ago", "3 days ago, cleared “API keys”"]);
});

it("counts nothing of the person’s own, and nothing Mini or a summary posts", () => {
  const feed = [post("m1", NOW - HOUR, body("", "", "- Mine"), me), { ...post("s1", NOW - HOUR, "Anything", ben), title: "Summary of the check-ins, 14 Dec to 20 Dec 2026" }, { ...post("w1", NOW - HOUR, "Late", ben), title: "Weekly check 2026-W51: tests" }];
  expect(news(feed, [cleared("me1", "mine", NOW)])).toBeNull();
});

it("takes a clearing only from who wrote the blocker, and not when they wrote it again since", () => {
  const old = post("b0", TUESDAY - HOUR, body("", "", "- API keys"), ben);
  expect(news([old], [cleared("u2", "api keys", TUESDAY + HOUR, "u3")])).toBeNull();
  const again = news([post("b1", TUESDAY + 2 * HOUR, body("", "", "- API keys"), ben), old], [cleared("u2", "api keys", TUESDAY + HOUR)]);
  expect(again && newsLine(again, TUESDAY, NOW)).toBe("Since Tuesday: Ben checked in, 1 thing is in the way.");
  expect(news([old], [{ ...cleared("u2", "api keys", TUESDAY + HOUR), pending: true }])).toBeNull();
});

it("names a person once, counts only their latest word, and stands on its own when only something was cleared", () => {
  const twice = [post("b2", NOW - HOUR, body("", "", "- New"), ben), post("b1", NOW - 5 * HOUR, body("", "", "- Old"), ben)];
  const n = news(twice);
  expect(n && newsLine(n, NOW - 6 * HOUR, NOW)).toBe(`Since ${new Date(NOW - 6 * HOUR).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}: Ben checked in, 1 thing is in the way.`);
  const only = news([post("b0", TUESDAY - HOUR, body("", "", "- API keys"), ben)], [cleared("u2", "api keys", TUESDAY + HOUR)]);
  expect(only && newsLine(only, TUESDAY, NOW)).toBe("Since Tuesday: 1 thing was cleared.");
});

it("speaks of no blockers while it cannot be read what was cleared", () => {
  const n = catchUp({ feed: [post("b1", NOW, body("", "", "- API keys"), ben)], me: "me1", way: null, since, until: lookNow([post("b1", NOW, "", ben)], [], NOW) });
  expect(n && newsLine(n, TUESDAY, NOW)).toBe("Since Tuesday: Ben checked in.");
});

it("reads back only what it wrote, and of two windows the later counts", () => {
  expect(readLook(since)).toEqual(since);
  for (const bad of [null, 1, {}, { ...since, v: 2 }, { ...since, to: "x" }, { ...since, at: NaN }]) expect(readLook(bad)).toBeNull();
  expect(further({ ...since, to: 5, cleared: 9 }, { v: 1, at: 1, to: 7, cleared: 3 })).toEqual({ v: 1, at: TUESDAY, to: 7, cleared: 9 });
});
