// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { Update } from "../src/core";
import { asText, counts, roundUp, weekWords } from "../src/roundup";
import { body, local, post } from "./labsHarness";

const asha = { id: "u1", name: "Asha" }, sam = { id: "u2", name: "Sam" }, NOW = local(2026, 12, 10, 16);
const MON = local(2026, 12, 7, 9), TUE = local(2026, 12, 8, 9), WED = local(2026, 12, 9, 9);
const week = (feed: Update[], shared = true, back = 0) => roundUp(feed, NOW, back, shared);
const texts = (list: { text: string }[]) => list.map(l => l.text);

it("shows a line once, where the person's latest check-in put it, and dates what the latest no longer has", () => {
  const r = week([
    post("a1", MON, body("- Plan", "- Ship docs\n- Call Lee", "- Waiting for keys"), asha),
    post("a2", WED, body("- ship docs.\n  - all pages", "- Release", "- Waiting for keys"), asha, "at_risk"),
  ]);
  const [person] = r.people;
  expect(person?.health).toBe("At risk, by the last of 2 check-ins, which differed");
  expect(texts(person?.lines.done ?? [])).toEqual(["ship docs.", "Plan"]);
  expect(person?.lines.done[0]?.more).toEqual(["all pages"]);
  expect(person?.lines.next.map(l => [l.text, l.from])).toEqual([["Release", null], ["Call Lee", MON]]);
  expect(person?.lines.blockers.map(l => [l.text, l.from])).toEqual([["Waiting for keys", null]]);
});

it("keeps the notes of an earlier check-in under a line, and both places when one check-in says a thing twice", () => {
  const r = week([post("a1", MON, body("", "- Docs\n  - intro", ""), asha), post("a2", TUE, body("", "- Docs\n  - pricing", "- Docs"), asha)]);
  expect(r.people[0]?.lines.next[0]?.more).toEqual(["pricing", "intro"]);
  expect(texts(r.people[0]?.lines.blockers ?? [])).toEqual(["Docs"]);
});

it("puts the same line from two people together by section, matches people by id, and counts what is shown", () => {
  const r = week([
    post("1", MON, body("- Shared demo", "", ""), sam), post("2", TUE, body("* shared demo", "- Notes\n  - mine", ""), asha),
    post("3", TUE, body("", "- Notes", ""), { id: "u3", name: "Sam" }),
  ]);
  expect(r.people.map(p => p.key)).toEqual(["u1", "u2", "u3"]);
  expect(r.sections.done.map(l => [l.text, l.who])).toEqual([["shared demo", ["Asha", "Sam"]]]);
  expect(r.sections.next).toHaveLength(2);
  expect(counts(r, "section")).toBe("3 check-ins, from 3 people. 1 completed, 2 up next, 0 blockers.");
  expect(counts(r, "person")).toContain("2 completed");
});

it("keeps to Monday to Sunday, over a new year and clock changes", () => {
  for (const [y, m, d] of [[2026, 12, 31], [2026, 3, 29], [2026, 10, 25], [2026, 3, 8], [2026, 11, 1]] as const) {
    const now = local(y, m, d, 12), r = roundUp([], now, 0, true), last = roundUp([], now, 1, true);
    expect([new Date(r.start).getDay(), new Date(r.start).getHours(), new Date(r.end).getDay(), new Date(r.end).getHours()]).toEqual([1, 0, 1, 0]);
    expect(last.end).toBe(r.start);
  }
  const r = roundUp([], local(2026, 12, 31), 0, true);
  expect(weekWords(r, local(2026, 12, 31))).toMatch(/2026.* to .*2027, so far$/);
  const edge = week([post("in", local(2026, 12, 7, 0), "x", asha), post("out", local(2026, 12, 6, 23, 59), "y", asha)]);
  expect(edge.used.map(u => u.id)).toEqual(["in"]);
});

it("shows posts of another shape whole, and takes no health from what Mini posts by itself", () => {
  const free = "Quick note\n\n\n## Heading of mine\n  kept as is";
  const r = week([post("f", MON, free, asha, "off_track"), { ...post("w", TUE, "3 overdue", sam, "at_risk"), title: "Weekly check 2026-W50: 3 overdue" }]);
  expect(r.others.map(u => u.id)).toEqual(["f", "w"]);
  expect(r.people.map(p => [p.name, p.health])).toEqual([["Asha", "Off track"]]);
  expect(counts(r, "person")).toBe("2 other updates. 0 completed, 0 up next, 0 blockers.");
  expect(asText(r, "person", "text", NOW)).toContain("  Quick note\n\n\n  ## Heading of mine\n    kept as is");
  expect(asText(r, "person", "markdown", NOW)).toContain("> Quick note\n>\n>\n> ## Heading of mine\n>   kept as is");
});

it("writes the page as Markdown and as plain text, with the posts it was made from", () => {
  const r = week([post("1", MON, body("- Plan", "", ""), sam), post("2", TUE, body("- Demo\n  - with Lee", "- Release", "- Keys"), asha, "at_risk")]);
  const md = asText(r, "person", "markdown", NOW), text = asText(r, "section", "text", NOW);
  expect(md.startsWith("# Weekly round-up, ")).toBe(true);
  expect(md).toContain("## Asha\n\nAt risk\n\n### Completed\n\n- Demo\n  - with Lee\n\n### Up next\n\n- Release\n\n### Blockers\n\n- Keys\n\n## Sam\n\nOn track\n\n### Completed\n\n- Plan\n\n## Made from\n\n- Sam · ");
  expect(text).not.toContain("#");
  expect(text).toContain("Health\n- Asha: At risk\n- Sam: On track\n\nCompleted\n- Demo (Asha)\n  - with Lee\n- Plan (Sam)\n\nUp next\n- Release (Asha)");
  expect(text).not.toContain("shows once");
});

it("names nobody in a list of one's own, and says when older updates may be missing", () => {
  const mine = week([post("1", MON, body("- Plan", "", ""))], false);
  expect(asText(mine, "person", "text", NOW)).not.toContain("You");
  const full = Array.from({ length: 50 }, (_, i) => post(`p${i}`, WED + i, body(`- Item ${i}`, "", ""), asha));
  expect(week(full).partial).toBe(true);
  expect(asText(week(full), "person", "text", NOW)).toContain("Only the most recent updates are loaded");
  expect(week(full.slice(1)).partial).toBe(false);
  expect(asText(week(full), "person", "text", NOW).match(/^- Item \d+$/gm)).toHaveLength(50);
});
