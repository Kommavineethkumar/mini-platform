// What may be shown with a check-in, what a card says of it, and what counts.
import { expect, it } from "vitest";
import type { Update } from "../src/core";
import { summaryOf, summaryText } from "../src/weekSummary";
import { cardWords, leftBehind, linesOf, namedAs, noRoom, readOwnShown, shownFor, shownId, shownProblem, shownWith, thingFrom, webAddress, type ShownEntry, type ShownValue, type Thing } from "../src/shownWorkModel";

const HERE = { account: "acct", org: "o", workspace: "acct/ws1", project: "p1" };
const u = (id: string, at = 1000, who = "u1"): Update => ({ id, createdAt: at, health: "on_track", body: "## Completed\n- Shipped the importer\n- Wrote notes\n\n## Up next\nNone\n\n## Blockers\nNone", author: { id: who, name: "Asha" } as Update["author"] });
const [ship, notes] = linesOf(u("a"));
const entry = (on: string, thing: Thing, by = "u1", line = ship, at = 1): ShownEntry => { const value: ShownValue = { ...thing, on, said: 1000, words: line?.words ?? "", line: line?.line ?? "", name: "Asha" }; return { id: shownId(value, by), value, by, at, seq: at }; };
const page: Thing = { kind: "link", href: "https://example.com/spec", title: "Spec" };
const board = (prj: string): Thing => ({ kind: "item", link: `mini://open?app=dev.mini.teamboard&item=board-1&ws=ws1&prj=${prj}`, title: "Launch plan" });

it("takes web pages and links from Mini, and nothing with a password or a script in it", () => {
  expect(webAddress("example.com/a")).toBe("https://example.com/a");
  for (const bad of ["javascript:alert(1)", "https://ben:secret@example.com", "file:///etc", "two words.com", "notes", "data:text/html,x", ""]) expect(webAddress(bad), bad).toBeNull();
  expect(thingFrom("https://www.example.com/docs/release-plan.html")).toEqual({ kind: "link", href: "https://www.example.com/docs/release-plan.html", title: "Release plan" });
  expect(thingFrom("https://example.com/d/1f93ab7712cd4e", "The spec")).toMatchObject({ title: "The spec" });
  expect(thingFrom("https://example.com/d/12345678")).toMatchObject({ title: "example.com" });
  expect(thingFrom("mini://open?app=dev.mini.teamboard&item=board-1&ws=ws1&prj=p1", "Launch plan")).toEqual(board("p1"));
  expect(thingFrom("mini://open?app=dev.mini.teamboard&evil=1")).toBeNull();
});

it("counts only what the writer of the check-in put there, in the order of its lines", () => {
  const mine = entry("a", page, "u1", notes, 1), first = entry("a", { ...page, href: "https://example.com/b", title: "B" }, "u1", ship, 2), other = entry("a", { ...page, href: "https://example.com/c", title: "C" }, "u2");
  expect(shownWith([mine, other, first], u("a")).map(s => [s.thing.title, s.line])).toEqual([["B", "Shipped the importer"], ["Spec", "Wrote notes"]]);
  // A line that is not there any more: it stays with the whole check-in.
  expect(shownWith([mine], { ...u("a"), body: "Something else" })).toMatchObject([{ line: "", words: "" }]);
  expect(shownFor([mine, first, other], { on: "a", words: ship?.words ?? "", who: "u1" })).toHaveLength(1);
});

it("names something in Mini only for the project it is in", () => {
  expect(cardWords(board("p1"), HERE, true)).toMatchObject({ title: "Launch plan", sub: "Board" });
  expect(cardWords(board("p2"), HERE, true)).toMatchObject({ sub: "Not in this project" });
  expect(cardWords(board("p2"), HERE, true).title).not.toContain("Launch plan");
  expect(cardWords(board("p2"), HERE, true).label).not.toContain("Launch plan");
  expect(namedAs(board("p2"), HERE, true)).toBe("");
  expect(namedAs(page, HERE, true)).toBe("Spec (https://example.com/spec)");
});

it("leaves out an entry that is not what its id says, or that no card can draw", () => {
  const e = entry("a", page);
  expect(shownProblem(e.id, e.value)).toBeNull();
  expect(shownProblem(e.id, { ...e.value, href: "https://example.com/other" })).not.toBeNull();
  const v = { ...e.value, href: "javascript:alert(1)" };
  expect(shownProblem(shownId(v as ShownValue, "u1"), v)).not.toBeNull();
  const p = { ...e.value, kind: "picture", picture: { src: "https://example.com/track.png", w: 1, h: 1 } } as unknown as ShownValue;
  expect(shownProblem(shownId(p, "u1"), p)).not.toBeNull();
  expect(readOwnShown([{ ...e.value, at: 1 }, { at: 1 }, null, "x"])).toHaveLength(1);
  expect(() => readOwnShown("x")).toThrow();
});

it("keeps to a few things, and lets go of those whose check-in was taken back", () => {
  const eight = Array.from({ length: 8 }, (_, i) => entry("a", { ...page, href: `https://example.com/${i}` }));
  expect(noRoom(shownWith(eight, u("a")), page)).toContain("8 things");
  const day = 86_400_000, feed = [u("b", 2000), u("old", 500)];
  expect(leftBehind([entry("a", page), entry("b", page), entry("a", page, "u2")], "u1", feed, 10 * day)).toEqual([entry("a", page).id]);
  // Older than all that is loaded: it may still be there.
  expect(leftBehind([entry("a", page)], "u1", [u("b", 2000)], 10 * day)).toEqual([]);
});

it("is named under its line in the summary of its week", () => {
  const now = Date.now(), feed = [u("a", now - 1000)], sum = (at: number) => summaryText(summaryOf({ feed, back: 0, now, me: "u1", people: null, entries: [], nameOf: () => "Asha", shown: [{ said: at, line: "Shipped the importer", name: namedAs(page, HERE, true) }] }));
  expect(sum(now - 1000)).toContain("- Shipped the importer (Asha)\n  - Spec (https://example.com/spec)");
  expect(sum(now - 30 * 86_400_000)).not.toContain("example.com");
});
