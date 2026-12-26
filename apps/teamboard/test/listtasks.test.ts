// Tasks from a list (Labs), the pure part: marks, names and dates at the end of a line, and what is left alone.
import { describe, expect, it } from "vitest";
import type { Person } from "../src/core";
import { LIST_MAX, LIST_TITLE_MAX, dayWords, parseDay, parseList, putBack, rowLine, stripMarks } from "../src/listTasks";
import type { ListRow } from "../src/listTasks";

const today = "2026-03-11"; // a Wednesday
const person = (id: string, name: string): Person => ({ id, name, email: `${id}@x.test`, role: "member" });
const people = [person("ana", "Ana Silva"), person("zoe", "Zoé Martin"), person("jo1", "Jo Park"), person("jo2", "Jo Lee")];
const c = { today, people, meId: "ana" };
const one = (line: string): ListRow => { const [r] = parseList(line, c).rows; if (!r) throw new Error("no row"); return r; };
const read = (line: string) => { const r = one(line); return [r.title, r.who?.id ?? null, r.due?.day ?? null]; };

it("takes off bullets, numbers and checkboxes, and nothing else", () => {
  const strip = (l: string) => { const s = stripMarks(l); return s.done ? [s.text] : s.text; };
  expect(["- a", "* a", "• a", "  – a", "1. a", "12) a", "(3) a", "b) a", "[ ] a", "- [ ] a", "1. [] a", "☐ a", "> - a"].map(strip)).toEqual(Array(13).fill("a"));
  expect(["[x] a", "- [X] a", "✓ a", "☑ a", "✅ a", "* [✔] a"].map(strip)).toEqual(Array(6).fill(["a"]));
  expect(["-5 degrees", "2026. A year", "3 people", "a. b", "[draft] Plan", "A) x"].map(strip)).toEqual(["-5 degrees", "2026. A year", "3 people", "a. b", "[draft] Plan", "A) x"]);
});

describe("dates", () => {
  it.each([
    ["today", today], ["Tomorrow", "2026-03-12"], ["Wed", today], ["fri", "2026-03-13"], ["Tuesday", "2026-03-17"], ["next Fri", "2026-03-20"], ["next Mon", "2026-03-16"], ["this Thursday", "2026-03-12"],
    ["2026-03-05", "2026-03-05"], ["5 Mar", "2026-03-05"], ["March 5th, 2027", "2027-03-05"], ["Sept 1", "2026-09-01"], ["Fri 13 Mar", "2026-03-13"], ["13.3.", "2026-03-13"], ["5.3.2026", "2026-03-05"],
    ["13/3", "2026-03-13"], ["3/13/26", "2026-03-13"], ["4/4", "2026-04-04"],
  ])("reads %s", (words, day) => { expect(parseDay(words, today)).toBe(day); });
  it.each(["5/3", "2026-02-30", "31 Feb", "soon", "Fr", "Mar", "ma 5", "13/13", "", "end of week", "monday morning"])("does not guess %s", (words) => { expect(parseDay(words, today)).toBeNull(); });
  it("takes next year's date when this year's is long gone, over New Year and on 29 February", () => {
    expect([parseDay("5 Jan", "2026-12-24"), parseDay("Fri", "2026-12-31"), parseDay("tomorrow", "2026-12-31")]).toEqual(["2027-01-05", "2027-01-01", "2027-01-01"]);
    expect([parseDay("29 Feb", "2028-01-10"), parseDay("29 Feb", "2026-01-10")]).toEqual(["2028-02-29", null]);
    expect(parseDay("tomorrow", "2026-03-28")).toBe("2026-03-29"); // the clocks change that night in much of Europe
  });
  it("says the day it read, with the year when it is another one", () => { expect([dayWords("2026-03-13", today), dayWords("2027-03-05", today)]).toEqual(["Fri, Mar 13", "Fri, Mar 5, 2027"]); });
});

describe("the end of a line", () => {
  it.each<[string, [string, string | null, string | null]]>([
    ["- Send the slides @Ana due Fri", ["Send the slides", "ana", "2026-03-13"]],
    ["Send the slides, due Friday, @Zoe Martin", ["Send the slides", "zoe", "2026-03-13"]],
    ["Send the slides by tomorrow", ["Send the slides", null, "2026-03-12"]],
    ["Send the slides (due 13 Mar)", ["Send the slides", null, "2026-03-13"]],
    ["Send the slides (@me)", ["Send the slides", "ana", null]],
    ["Send the slides - Fri", ["Send the slides", null, "2026-03-13"]],
    ["Send the slides 2026-03-20", ["Send the slides", null, "2026-03-20"]],
    ["Send the slides\t\t13 Mar", ["Send the slides", null, "2026-03-13"]],
    ["Book by Zoé by Fri", ["Book by Zoé", null, "2026-03-13"]],
    // left alone
    ["Backup from 2026-03-05", ["Backup from 2026-03-05", null, null]],
    ["Ask @Ana about the budget", ["Ask @Ana about the budget", null, null]],
    ["Write to ana@x.test", ["Write to ana@x.test", null, null]],
    ["Plan for Friday", ["Plan for Friday", null, null]],
    ["Fix the build by hand", ["Fix the build by hand", null, null]],
    ["due Fri", ["due Fri", null, null]],
    ["@Ana", ["@Ana", null, null]],
    ["Residue 5 Mar", ["Residue 5 Mar", null, null]],
    ["Support rota (24/7)", ["Support rota (24/7)", null, null]],
    ["Move the data (2/2)", ["Move the data (2/2)", null, null]],
    ["Update TypeScript, 5.9", ["Update TypeScript, 5.9", null, null]],
    ["Cut the load time by 1.5", ["Cut the load time by 1.5", null, null]],
    ["Send the slides, 13.3.", ["Send the slides", null, "2026-03-13"]],
    ["Send the slides due 13/3", ["Send the slides", null, "2026-03-13"]],
  ])("reads %s", (line, want) => { expect(read(line)).toEqual(want); });

  it("says why a name or a date stays in the title", () => {
    expect([one("Call @bob").title, one("Call @bob").hint]).toEqual(["Call @bob", "Nobody on this board is called “bob”, so it stays in the title."]);
    expect(one("Call @Jo").hint).toBe("More than one person here is called “Jo”, so it stays in the title.");
    expect(one("Call due 5/3").hint).toBe("“5/3” could be two dates, so it stays in the title.");
    expect(one("Cover, 24/7").hint).toBe("“24/7” may not be a date, so it stays in the title. Write “due” before it if it is.");
    expect(read("Call @Jo Lee")).toEqual(["Call", "jo2", null]);
  });

  it("can be put back, and a row goes back to a line without losing an edit", () => {
    const r = one("- Send, due Fri @Ana");
    expect(putBack(putBack(r, "who"), "due").title).toBe("Send @Ana, due Fri");
    expect(rowLine(r, r)).toBe("- Send, due Fri @Ana");
    const edited = { ...r, title: "Send them" };
    expect(read(rowLine(edited, r))).toEqual(["Send them", "ana", "2026-03-13"]);
    expect(one(rowLine({ ...one("[x] a"), title: "b" }, one("[x] a"))).done).toBe(true);
  });
});

it("reads one task per line, leaves blank lines and rules out, and finished ones unticked", () => {
  const { rows, restCount } = parseList("Actions\r\n\n---\n[x] Old thing\n[ ] New thing\n", c);
  expect(rows.map((r) => [r.key, r.title, r.include, r.done])).toEqual([[1, "Actions", true, false], [2, "Old thing", false, true], [3, "New thing", true, false]]);
  expect(restCount).toBe(0);
  expect(parseList("  \n", c).rows).toEqual([]);
});

it("takes fifty at once and hands back the rest", () => {
  const p = parseList(Array.from({ length: LIST_MAX + 2 }, (_, i) => `- Task ${i + 1}`).join("\n"), c);
  expect([p.rows.length, p.rest, p.restCount]).toEqual([LIST_MAX, "- Task 51\n- Task 52", 2]);
});

it("keeps a line that is too long for a title in the notes", () => {
  const long = `Write ${"word ".repeat(60)}end`;
  const r = one(`- ${long}`);
  expect(r.title.length).toBeLessThanOrEqual(LIST_TITLE_MAX);
  expect([r.title.endsWith("word…"), r.notes, r.hint]).toEqual([true, long, "A long line: the task’s notes keep all of it."]);
  // a new title does not cost the rest of the line when it goes back to the text
  const back = one(rowLine({ ...r, title: "Write it up" }, r));
  expect([back.title.startsWith("Write it up: Write word"), back.notes]).toEqual([true, `Write it up: ${long}`]);
});

it("never cuts an emoji in half, and keeps no more in the notes than a board takes", () => {
  const whole = (t: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t);
  for (const n of [197, 198, 199]) { const r = one(`${"a".repeat(n)}${"🎉".repeat(4)}`); expect([whole(r.title), r.title.endsWith("…")]).toEqual([true, true]); }
  const r = one(`${"b".repeat(195)} @Ana`);
  expect(whole(putBack({ ...r, title: `${"b".repeat(197)}`, who: { id: "ana", name: "Ana", words: " 🎉" } }, "who").title)).toBe(true);
  const huge = one(`Plan ${"word ".repeat(2100)}`);
  expect([huge.notes?.length, huge.hint]).toEqual([10_000, "A very long line: the task’s notes keep the start of it, and the end is left out."]);
});
