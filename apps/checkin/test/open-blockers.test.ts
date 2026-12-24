import { expect, it } from "vitest";
import type { Update } from "../src/core";
import { clearedId, helpId, helpWords, openBlockers, outdated, RECENT_MS, shortText, taskOf, wayKey, wayProblem, type WayEntry, type WayValue } from "../src/openBlockers";
import { hash, type Thread } from "../src/replies";

const NOW = new Date(2026, 11, 16, 12).getTime(), DAY = 86_400_000, HOUR = 3_600_000;
const body = (blockers: string) => `## Completed\n- Demo\n\n## Up next\nNone\n\n## Blockers\n${blockers || "None"}`;
const post = (id: string, who: string, at: number, blockers: string, more: Partial<Update> = {}): Update => ({ id, createdAt: at, health: "on_track", body: body(blockers), author: { name: who, id: who } as Update["author"], ...more });
let seq = 0;
const entry = (kind: WayValue["kind"], who: string, words: string, by: string, at: number, more: Partial<WayEntry> = {}): WayEntry => {
  const key = wayKey(who, words);
  return { id: kind === "help" ? helpId(key, by) : clearedId(key), value: { kind, who, words, name: `${by} then` }, seq: ++seq, by, at, ...more };
};
const nobody: Thread = { replies: [], tasks: [] };
const list = (feed: Update[], entries: WayEntry[] = [], me = "me") => openBlockers(feed, entries, me, id => id === "ben" ? "Ben" : undefined, NOW);
const words = (feed: Update[], entries: WayEntry[] = []) => list(feed, entries).open.map(b => b.text);

it("lists each person's latest blockers, the longest standing first", () => {
  const feed = [post("a", "asha", NOW - HOUR, "- API keys\n- Legal review"), post("b", "ben", NOW - 2 * DAY, "- No desk")];
  expect(list(feed).open.map(b => [b.name, b.text, b.since])).toEqual([["ben", "No desk", NOW - 2 * DAY], ["asha", "API keys", NOW - HOUR], ["asha", "Legal review", NOW - HOUR]]);
  expect(words([post("a", "asha", NOW, "None")])).toEqual([]);
});

it("counts the same words written day after day as one, from the first day, and guesses at nothing else", () => {
  const feed = [post("a3", "asha", NOW - HOUR, "- waiting for api keys."), post("a2", "asha", NOW - DAY, "* Waiting for API keys"), post("a1", "asha", NOW - 2 * DAY, "1. Waiting for API keys")];
  expect(list(feed).open).toMatchObject([{ text: "waiting for api keys.", since: NOW - 2 * DAY, updates: ["a3", "a2", "a1"] }]);
  // Reworded is new, and the old words are gone with the older check-in.
  expect(list([post("a4", "asha", NOW, "- Still waiting for API keys"), ...feed]).open).toMatchObject([{ text: "Still waiting for API keys", since: NOW }]);
  // The same words from two people are two blockers.
  expect(list([post("b", "ben", NOW, "- Waiting for API keys"), ...feed]).open).toHaveLength(2);
  // Gone for a day and back again: it counts from when it came back.
  expect(list([post("a6", "asha", NOW, "- Waiting for API keys"), post("a5", "asha", NOW - HOUR / 2, ""), ...feed]).open).toMatchObject([{ since: NOW, updates: ["a6"] }]);
});

it("goes by the latest word: what a newer check-in leaves out is off the list, and nothing calls it cleared", () => {
  const old = post("a1", "asha", NOW - DAY, "- API keys\n- Legal review");
  const now = list([post("a2", "asha", NOW, "- Legal review"), old]);
  expect(now.open.map(b => b.text)).toEqual(["Legal review"]);
  expect(now.cleared.size).toBe(0);
  // Somebody else's check-in says nothing about hers, and neither does an update in another form, or one Mini posted.
  expect(words([post("b", "ben", NOW, ""), old])).toHaveLength(2);
  expect(words([post("a2", "asha", NOW, "", { body: "All good today" }), old])).toHaveLength(2);
  expect(words([post("a2", "asha", NOW, "", { title: "Weekly check 2026-W51: tests" }), old])).toHaveLength(2);
});

it("leaves out what is older than a week, posts nobody signed and posts of a bot", () => {
  expect(words([post("a", "asha", NOW - RECENT_MS + 1, "- Keys")])).toEqual(["Keys"]);
  expect(words([post("a", "asha", NOW - RECENT_MS, "- Keys")])).toEqual([]);
  expect(words([post("a", "asha", NOW, "- Keys", { author: { name: "Asha" } })])).toEqual([]);
  expect(words([post("a", "bot:x", NOW, "- Keys")])).toEqual([]);
});

it("says who is helping, by who wrote the entry, and never the person who is blocked", () => {
  const feed = [post("a", "asha", NOW - DAY, "- API keys")];
  const at = NOW - HOUR, forged = { ...entry("help", "asha", "api keys", "cara", at), by: "ben" };
  const helpers = (...e: WayEntry[]) => list(feed, e).open[0]?.helpers;
  expect(helpers(entry("help", "asha", "api keys", "ben", at), entry("help", "asha", "api keys", "me", at - 1), entry("help", "asha", "api keys", "cara", at - 2)))
    .toEqual([{ id: "cara", name: "cara then", mine: false }, { id: "me", name: "me then", mine: true }, { id: "ben", name: "Ben", mine: false }]);
  expect(helpers(forged, entry("help", "asha", "api keys", "asha", at), entry("help", "ben", "api keys", "me", at))).toEqual([]);
});

it("is cleared only by whoever wrote it, until they write it again, and an old offer does not come back with it", () => {
  const a = post("a", "asha", NOW - 2 * DAY, "- API keys"), help = entry("help", "asha", "api keys", "ben", NOW - 2 * DAY + 1);
  const theirs = entry("cleared", "asha", "api keys", "ben", NOW - DAY), hers = entry("cleared", "asha", "api keys", "asha", NOW - DAY);
  expect(words([a], [theirs])).toEqual(["API keys"]);
  expect(list([a], [hers])).toEqual({ open: [], cleared: new Set(["asha:api keys"]) });
  // Its time is not known yet while it is on its way.
  expect(words([a], [{ ...hers, at: 0, pending: true }])).toEqual([]);
  expect(list([post("b", "asha", NOW, "- API keys"), a], [hers, help]).open).toMatchObject([{ since: NOW, helpers: [], updates: ["b"] }]);
  // What is pressed now is for the blocker as it stands, though this computer's clock is behind.
  expect(list([a], [{ ...help, at: 0, pending: true }]).open[0]?.helpers).toHaveLength(1);
});

it("keeps an offer when the check-in it was made on has left the list the Portal sends", () => {
  const days = Array.from({ length: 50 }, (_, i) => post(`a${i}`, "asha", NOW - i * HOUR, "- API keys")), offer = entry("help", "asha", "api keys", "ben", NOW - 9 * DAY);
  expect(list(days, [offer]).open[0]?.helpers).toHaveLength(1);
  expect(list(days.slice(1), [offer]).open[0]?.helpers).toHaveLength(0);
});

it("finds the task under any of its check-ins, the newest first", () => {
  const [b] = list([post("a2", "asha", NOW, "- API keys"), post("a1", "asha", NOW - DAY, "- api keys")]).open;
  if (!b) throw new Error("no blocker");
  const made = (task: string): Thread => ({ replies: [], tasks: [{ state: "made", key: "k", words: "api keys", task, title: "API keys", at: 1 }, { state: "made", key: "l", words: "other", task: "no", title: "Other", at: 1 }] });
  expect(taskOf(b, on => on === "a1" ? made("t1") : nobody)?.task).toBe("t1");
  expect(taskOf(b, on => made(on))?.task).toBe("a2");
  expect(taskOf(b, () => nobody)).toBeUndefined();
});

it("takes only entries that are what their id says", () => {
  const good = entry("help", "asha", "api keys", "ben", 1), end = entry("cleared", "asha", "api keys", "asha", 1);
  expect([wayProblem(good.id, good.value), wayProblem(end.id, end.value)]).toEqual([null, null]);
  for (const [id, value] of [
    [good.id, null], [good.id, "help"], [good.id, end.value], [end.id, good.value], [good.id, { ...good.value, words: "else" }], [good.id, { ...good.value, who: "ben" }],
    [helpId(wayKey("asha", "api keys"), ""), good.value], [good.id, { ...good.value, name: 5 }], [good.id, { ...good.value, name: "x".repeat(81) }],
    [clearedId(hash("asha\n ")), { ...end.value, words: " " }], [good.id, { ...good.value, words: "x".repeat(401) }],
  ] as const) expect(wayProblem(id, value)).not.toBeNull();
});

it("lets go of my own old entries only, and not while the blocker is still written", () => {
  const feed = [post("a", "asha", NOW, "- API keys")], old = NOW - 31 * DAY;
  const live = entry("help", "asha", "api keys", "me", old), mine = entry("help", "asha", "gone", "me", old), other = entry("help", "asha", "gone", "ben", old);
  const later = entry("help", "asha", "later", "me", NOW - 9 * DAY), all = [live, mine, other, later, { ...entry("help", "asha", "waits", "me", 0), pending: true as const }];
  expect(outdated(all, "me", list(feed), NOW, 2000)).toEqual([{ id: mine.id, seq: mine.seq }]);
  expect(outdated(all, "me", list(feed), NOW, 5).map(o => o.id)).toEqual([mine.id, later.id]);
});

it("says it in words", () => {
  const h = (name: string, mine = false) => ({ id: name, name, mine });
  expect(helpWords([])).toBe("");
  expect(helpWords([h("Ben")])).toBe("Ben is helping");
  expect(helpWords([h("Me", true)])).toBe("You are helping");
  expect(helpWords([h("Ben"), h("Me", true)])).toBe("You and Ben are helping");
  expect(shortText("x".repeat(160))).toHaveLength(160);
  expect(shortText(`${"x".repeat(158)}😀 and more`)).toBe(`${"x".repeat(158)}…`);
});
