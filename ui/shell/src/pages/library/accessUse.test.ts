import { expect, it } from "vitest";
import { agoWords, allowedFor, howLongChoices, howLongLine, timesWords, usedFirst } from "./accessUse";

const use = (capability: string, last: number, month = 1) => ({ capability, last, month, week: 0, days: [] });

it("offers one call only where a call is a thing, and sends what was chosen", () => {
  expect(howLongChoices("host.fs")[0].id).toBe("once");
  expect(howLongChoices("host.pty").map((c) => c.id)).toEqual(["hour", "day", "week", "always"]);
  expect(howLongChoices("topbar.activities").map((c) => c.id)).toEqual(["always"]);
  expect([allowedFor("once"), allowedFor("hour"), allowedFor("always")]).toEqual([{ once: true }, { forMs: 3_600_000 }, {}]);
  expect(howLongLine("day", true)).toMatch(/^It ends by itself: /);
});
it("says when and how often in plain words", () => {
  const now = 1e12, min = 60_000;
  expect([0, 5, 200, 1500, 5000].map((m) => agoWords(now - m * min, now))).toEqual(["just now", "5 min ago", "3 h ago", "yesterday", "3 days ago"]);
  expect([1, 2, 3].map(timesWords)).toEqual(["once", "twice", "3 times"]);
});
it("lists the last used first, and nothing the page does not", () => {
  expect(usedFirst([use("a", 1), use("b", 2), use("storage.person", 9), use("c", 3, 0)], ["a", "b", "c"]).map((u) => u.capability)).toEqual(["b", "a"]);
});
