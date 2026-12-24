// "Your own templates" (labs), the rules: dates and times in the ways people write them, what changes each time in one note and
// against others like it, blanks and filling them in, and when an offer is made.
import { describe, expect, it } from "vitest";
import { findDates, findTimes, isDay, styleOf, writeDay } from "../src/templates/dates";
import { STARTERS, beginFilling, blanksIn, fillOthers, follow, freeName, inUseOrder, leftIn, nameTaken, namesIn, nextStop, startText, templateOf, type Template } from "../src/templates/model";
import { addBlank, alike, flip, notesLike, propose, rowsOf, seriesKey, templateText } from "../src/templates/propose";
import { extractActionItems } from "../src/core";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const at = (d: number, m = 12, y = 2026) => new Date(y, m - 1, d, 10).getTime();
const DAY = { y: 2026, m: 12, d: 12 }, NEXT = { y: 2027, m: 3, d: 4 };
const L = ["en-GB", "de", "ru", "es"];
const made = (text: string, others: { text: string; createdAt: number }[] = [], createdAt = at(12)) => templateText(propose({ text, createdAt }, others));

describe("dates in a note's words", () => {
  it.each([
    ["12 Dec 2026", "5 Dec 2026", "4 Mar 2027"], ["12/12/26", "DD/MM/YY", "04/03/27"], ["12.12.2026", "DD.MM.YYYY", "04.03.2027"], ["December 12", "December 5", "March 4"],
    ["2026-12-12", "YYYY-MM-DD", "2027-03-04"], ["Dec 12th, 2026", "Dec 5th, 2026", "Mar 4th, 2027"], ["Saturday, 12 December", "Saturday, 5 December", "Thursday, 4 March"], ["DECEMBER 2026", "DECEMBER 2026", "MARCH 2027"],
    ["12. Dezember 2026", "5. Dezember 2026", "4. März 2027"], ["12 декабря 2026", "5 декабря 2026", "4 марта 2027"], ["12 de diciembre de 2026", "5 de diciembre de 2026", "4 de marzo de 2027"], ["2026年12月12日", "YYYY年M月D日", "2027年3月4日"],
  ])("%s is that day, and another day is written the same way", (words, style, next) => {
    const [f, ...more] = findDates(words, L);
    expect(more).toEqual([]); expect(f?.text).toBe(words); expect(isDay(must(f), DAY)).toBe(true);
    expect(styleOf(must(f), DAY, L)).toBe(style); expect(writeDay(style, NEXT, L)).toBe(next);
  });
  it("leaves the point that ends a sentence out of a date, and keeps the one of a short name", () => {
    const first = (words: string, l = L) => must(findDates(words, l)[0]).text;
    expect(first("We ship on 14 January. Ben has the copy.")).toBe("14 January"); expect(first("On January 14. Then we rest.")).toBe("January 14"); expect(first("It is 3 May.")).toBe("3 May");
    expect(first("It was 14 Jan. or so")).toBe("14 Jan."); expect(first("január 14. délután", ["hu"])).toBe("január 14.");
    expect(made("# Plan\n\nWe ship on 14 January. Ben has the copy.")).toMatch(/ship on \{[^}]+\}\. Ben/);
    // One that was kept with the point in it is still written.
    expect(writeDay("5 December.", NEXT, L)).toBe("4 March.");
  });
  it("reads a day and a month in numbers both ways round, and keeps to the one that fits", () => {
    const f = must(findDates("5/12/2026", ["en-GB"])[0]);
    expect(isDay(f, { y: 2026, m: 12, d: 5 })).toBe(true); expect(isDay(f, { y: 2026, m: 5, d: 12 })).toBe(true);
    expect(styleOf(f, { y: 2026, m: 12, d: 5 }, ["en-GB"])).toBe("D/M/YYYY"); expect(styleOf(f, { y: 2026, m: 5, d: 12 }, ["en-GB"])).toBe("M/D/YYYY");
    expect(writeDay("DD/MM/YY", { y: 2026, m: 1, d: 9 })).toBe("09/01/26");
  });
  it("is not taken in by versions, parts, years, fractions or half a word", () => {
    for (const s of ["version 10.1.26", "12/12", "in 2026", "31 Feb 2026", "45/45/26", "section 1.2.3", "Decline 12 offers", "id 2026-12-12T10", "a 12-12-26-1 part"]) expect(findDates(s, L).map((f) => f.text), s).toEqual([]);
  });
  it("times: one, a range, with am and pm; never a score or a verse of three numbers", () => {
    expect(findTimes("From 14:30 to 15:00, then 9:15 am, 3pm and 10:00–11:00").map((t) => t.text)).toEqual(["14:30 to 15:00", "9:15 am", "3pm", "10:00–11:00"]);
    expect(findTimes("ratio 16:9, 25:61, v1:30:22:11")).toEqual([]);
  });
});

const NOTE = `# Kickoff with Acme, 12 Dec 2026

Client: Acme
**Date:** 12/12/26, 14:30
- Owner: Maya Lindqvist
Budget: €1,200
Link: https://example.com/2026-12-12/plan
We agreed: ship by 19 December at 9:00. See https://example.com/2026-12-12/ and \`2026-12-12\`.

- [x] Maya: send the list by 19 December
  - [X] check the names
- [ ] Call Theo

\`\`\`
- [x] done 2026-12-12
date: 12 Dec 2026
\`\`\`

| Item | Due |
| --- | --- |
| Tiles | 2026-12-20 |`;

describe("one note on its own", () => {
  const text = made(NOTE);
  it("labels keep and their values go; the day it was written is today's date, in its own style", () => {
    expect(text).toContain("# Kickoff with {Client}, {Today as 5 Dec 2026}\n\nClient: {Client}\n");
    expect(text).toMatch(/\*\*Date:\*\* \{Today as (DD\/MM|MM\/DD)\/YY\}, \{Time\}\n/);
    expect(text).toContain("- Owner: {Owner}\nBudget: {Budget}\nLink: {Link}\n");
  });
  it("other dates and times are blanks, the same one twice is one blank, and an address or code is let be", () => {
    expect(text).toContain("We agreed: ship by {Date} at {Time 2}. See https://example.com/2026-12-12/ and `2026-12-12`.");
    expect(text).toContain("send the list by {Date}\n");
    expect(text).toContain("| Tiles | {Date 2} |");
    expect(text).toContain("```\n- [x] done 2026-12-12\ndate: 12 Dec 2026\n```");
  });
  it("never keeps a ticked box, whatever the list looks like", () => {
    const out = made("- [x] a\n* [X] b\n1. [x] c\n> - [x] d\n    - [x] e\n- [x]\n+ [x] f");
    expect(out).not.toMatch(/\[x\]/i);
    expect(out).toBe("- [ ] a\n* [ ] b\n1. [ ] c\n> - [ ] d\n    - [ ] e\n- [ ]\n+ [ ] f");
    expect(text.split("```")[0]).not.toMatch(/\[x\]/i);
  });
  it("leaves what it is not sure of: names, amounts and links in a sentence, a time of day in an address, a long remark after a label", () => {
    for (const s of ["Maya paid €40 to Theo.", "See [the plan](https://example.com/a) for more.", "we said: later", "Remember: bring the keys, the lamp, a coat and something to eat.", "https://example.com:8080/x", "Launch in December 2026 or later", "[[12 Dec 2026]]", "12:4 and 1/2"]) expect(made(`# Plan\n\n${s}`), s).toBe(`# Plan\n\n${s}`);
  });
  it("front matter keeps its own words; only its dates change", () => {
    expect(made("---\ntitle: Weekly\ncreated: 2026-12-12\ntags: a, b\n---\n\n# Weekly\n\nMood: good")).toBe("---\ntitle: Weekly\ncreated: {Today as YYYY-MM-DD}\ntags: a, b\n---\n\n# Weekly\n\nMood: {Mood}");
  });
  it("reads labels with a full-width colon, and other scripts", () => {
    expect(made("# 会議メモ 2026年12月12日\n\n場所：東京\n担当：田中")).toBe("# 会議メモ {Today as YYYY年M月D日}\n\n場所：{場所}\n担当：{担当}");
    expect(made("# Встреча\n\nКлиент: Акме")).toBe("# Встреча\n\nКлиент: {Клиент}");
  });
  it("names the template by its title, without what changes", () => {
    const name = (text: string) => propose({ text, createdAt: at(12) }).name;
    expect(name(NOTE)).toBe("Kickoff"); expect(name("# Weekly review 12 Dec\n\nx")).toBe("Weekly review"); expect(name("# 2026-12-12\n\nx")).toBe("Template"); expect(name("")).toBe("Template");
  });
});

const review = (d: number, mood: string, wins: string[], next: string[], extra = "") => ({ createdAt: at(d), text: `# Weekly review ${d} Dec\n\nMood: ${mood}\nRoom: Blue room\nStarts: 14:30\n\n## Wins\n\n${wins.map((w) => `- ${w}`).join("\n")}\n\n## Next week\n\n${next.map((w) => `- [x] ${w}`).join("\n")}\n- [ ] Empty the inbox\n\n## Numbers\n\n| What | Count |\n| --- | --- |\n| Calls | ${d + 3} |\n${extra}` });
const WEEKS = [review(12, "tired", ["Finished the plan"], ["Call the bank", "Paint"]), review(5, "fine", ["A", "B", "C"], ["Sleep"])];

describe("compared with other notes like it", () => {
  const now = review(19, "good", ["Signed the lease", "Theo is back"], ["Book the van"]);
  it("what they share stays, also a label's value and a time; what differs is a blank, a stretch of lines one blank", () => {
    const plan = propose(now, WEEKS);
    expect(plan.compared).toBe(2); expect(plan.name).toBe("Weekly review");
    expect(templateText(plan)).toBe("# Weekly review {Today as 5 Dec}\n\nMood: {Mood}\nRoom: Blue room\nStarts: 14:30\n\n## Wins\n\n- {Wins}\n\n## Next week\n\n- [ ] \n- [ ] Empty the inbox\n\n## Numbers\n\n| What | Count |\n| --- | --- |\n| Calls | {Calls} |");
  });
  it("a date that is the same in all stays, unless they were all written on that day", () => {
    const note = (d: number, x: string) => ({ createdAt: at(d), text: `# Review ${d} Dec\n\nMoving on 3 March\n\n## A\n\n${x}\n\n## B\n` });
    expect(templateText(propose(note(19, "one"), [note(12, "two"), note(5, "three")]))).toContain("Moving on 3 March");
    const twin = (x: string) => ({ createdAt: at(19), text: `# Review 19 Dec\n\n## A\n\n${x}\n\n## B\n` });
    expect(templateText(propose(twin("one"), [twin("two")]))).toContain("# Review {Today as 5 Dec}\n");
  });
  it("words that differ inside a line are a blank named by what they are", () => {
    const call = (who: string, n: number, sum: string) => ({ createdAt: at(n), text: `# Call with ${who}\n\n## Terms\n\nThey pay ${sum} each month, invoice ${n}00.\n\n## Next\n\n- Write to ${who}\n` });
    expect(templateText(propose(call("Acme", 19, "€1,200"), [call("Borealis", 12, "€900"), call("Cirrus", 5, "€40")]))).toBe("# Call with {Name}\n\n## Terms\n\nThey pay {Amount} each month, invoice {Number}.\n\n## Next\n\n- Write to {Name}");
  });
  it("a value that is empty here and filled in elsewhere is a blank; a line most of them have stays", () => {
    const n = (d: number, who: string, tail: string) => ({ createdAt: at(d), text: `# Standup ${d} Dec\n\nAttendees:${who}\n\n## Done\n\n## Doing\n${tail}` });
    expect(templateText(propose(n(19, "", "\nAsk about the lift\n"), [n(12, " Maya", "\nAsk about the lift\n"), n(5, " Theo", "\nAsk about the lift\n"), n(4, " Maya", "\n")]))).toBe("# Standup {Today as 5 Dec}\n\nAttendees: {Attendees}\n\n## Done\n\n## Doing\n\nAsk about the lift");
  });
  it("table rows only this note has are one row of blanks, named by its headings; code is let be", () => {
    const n = (d: number, rows: string) => ({ createdAt: at(d), text: `# Order ${d} Dec\n\n## Items\n\n| Item | Price |\n| --- | --- |\n${rows}\n\n## Ship\n\n\`\`\`\nrun ${d}\n\`\`\`\n` });
    expect(templateText(propose(n(19, "| Lamp | 40 |\n| Rug | 90 |"), [n(12, "| Chair | 25 |")]))).toContain("| Item | Price |\n| --- | --- |\n| {Item} | {Price} |\n\n## Ship\n\n```\nrun 19\n```");
  });
  it("works on text without spaces between words", () => {
    const n = (d: number, who: string, what: string) => ({ createdAt: at(d), text: `# 会議メモ 2026年12月${d}日\n\n参加者：${who}\n場所：東京\n\n## 議題\n- ${what}\n\n## 次回\n` });
    expect(templateText(propose(n(19, "田中、佐藤", "予算"), [n(12, "鈴木", "採用")]))).toBe("# 会議メモ {Today as YYYY年M月D日}\n\n参加者：{参加者}\n場所：東京\n\n## 議題\n- {議題}\n\n## 次回");
  });
  it("finds the notes laid out the same way, and no others", () => {
    const seen = (id: string, text: string, updatedAt: number, kind?: "recipe") => ({ id, text, createdAt: 1, updatedAt, ...(kind ? { kind } : {}) });
    const list = [seen("a", must(WEEKS[0]).text, 1), seen("b", must(WEEKS[1]).text, 2), seen("c", "# Weekly review\n\nnothing like it", 3), seen("d", "# Other\n\n## Wins\n\n## Numbers\n", 4), seen("e", must(WEEKS[0]).text, 5, "recipe"), seen("me", now.text, 6)];
    expect(notesLike({ id: "me", text: now.text }, list).map((n) => n.id)).toEqual(["b", "a"]);
    expect(alike("# Notes\n\nfirst thing", "# Notes\n\nsecond thing")).toBe(false);
    expect(alike("# Invoice 12\n\nPay within 30 days", "# Invoice 13\n\nPay within 30 days")).toBe(true);
  });
  it("is quick with six long notes", () => {
    const long = (d: number) => review(d, "x", Array.from({ length: 700 }, (_, i) => `Line ${i * d} about ${d}`), ["y"]);
    const t0 = performance.now();
    propose(long(19), [long(12), long(5), long(4), long(3), long(2), long(1)]);
    expect(performance.now() - t0).toBeLessThan(2_500);
  });
});

describe("changing what is marked", () => {
  const plan = propose({ text: "# Plan 12 Dec\n\n- one\n- two\n\n- three\n\nBlue room, second floor", createdAt: at(12) });
  const press = (p: typeof plan, words: string) => { const from = p.text.indexOf(words); return must(addBlank(p, from, from + words.length)); };
  it("a marked part stays the same and changes again", () => {
    const off = flip(plan, must(plan.parts[0]));
    expect(templateText(off)).toBe(plan.text);
    expect(templateText(flip(off, must(off.parts[0])))).toContain("{Today as 5 Dec}");
  });
  it("lines pressed one after another join into one blank, which gives all of them back", () => {
    const two = press(press(plan, "one"), "two");
    expect(templateText(two)).toContain("- {Text}\n\n- three\n");
    const all = press(two, "three");
    expect(templateText(all)).toContain("\n\n- {Text}\n\nBlue room");
    expect(rowsOf(all).filter((r) => r.kind === "item")).toHaveLength(1);
    expect(templateText(flip(all, must(all.parts.find((p) => p.whole))))).toContain("- one\n- two\n\n- three\n");
  });
  it("some words of a line, taken whole; nothing for spaces or code; to-dos leave an empty box", () => {
    const from = plan.text.indexOf("lue roo");
    expect(templateText(must(addBlank(plan, from, from + 7)))).toContain("{Text}, second floor");
    expect(addBlank(plan, plan.text.indexOf(", sec"), plan.text.indexOf(", sec") + 2)).toBeNull();
    const code = propose({ text: "# A\n\n```\nx\n```\n- [x] ring Maya", createdAt: at(1) });
    expect(addBlank(code, code.text.indexOf("x"), code.text.indexOf("x") + 1)).toBeNull();
    expect(templateText(press(code, "ring Maya"))).toMatch(/- \[ \] $/);
  });
  it("a note half filled in from a template keeps its blanks", () => {
    const again = propose({ text: "# Call\n\nClient: {Client}\nMood: good", createdAt: at(1) });
    expect(templateText(again)).toBe("# Call\n\nClient: {Client}\nMood: {Mood}");
    expect(flip(again, must(again.parts[0]))).toBe(again);
  });
});

describe("an offer to make one", () => {
  const seen = (id: string, text: string) => ({ id, text, createdAt: 1, updatedAt: 1 });
  it("needs three notes of one layout: headings in the same order, or a dated title over lines that are the same", () => {
    const [a, b] = WEEKS.map((w, i) => seen(`w${i}`, w.text));
    expect(seriesKey({ id: "me", text: review(19, "x", ["y"], ["z"]).text }, [must(a), must(b)])?.count).toBe(3);
    expect(seriesKey({ id: "me", text: review(19, "x", ["y"], ["z"]).text }, [must(a)])).toBeNull();
    const day = (n: number, extra: string) => seen(`d${n}`, `# Watering ${n} Dec\n\nFern\nIvy\n${extra}`);
    expect(seriesKey(day(1, "x"), [day(2, "y"), day(3, "z")])?.count).toBe(3);
    // One line in common, or the same plain title, is no series.
    expect(seriesKey(seen("1", "# Ideas\n\na\nb"), [seen("2", "# Ideas\n\na\nb"), seen("3", "# Ideas\n\na\nb")])).toBeNull();
    expect(seriesKey(seen("1", "# Call 1\n\nhello\nx"), [seen("2", "# Call 2\n\nhello\ny"), seen("3", "# Call 3\n\nhello\nz")])).toBeNull();
  });
});

describe("blanks", () => {
  it("are words in braces, not code, sums or a program's braces", () => {
    expect(blanksIn("Hi {Client} and {Today as 5 Dec}, 会議{議題}").map((b) => b.name)).toEqual(["Client", "Today as 5 Dec", "議題"]);
    expect(blanksIn("`{a}` $?{b} {{c}} \\frac{d} x^{2} {\"e\": 1} {f: 1} { g } {}\n```\n{h}\n```".replace("?", "")).map((b) => b.name)).toEqual([]);
    expect(blanksIn("a\r\n{B}")[0]).toEqual({ from: 3, to: 6, name: "B" });
  });
  it("a new note has today's date in, and every other blank still to fill in", () => {
    expect(startText("# Review {Today as 5 Dec}, {Today as YYYY-MM-DD}\n{Mood} `{Today}`", new Date(2027, 2, 4, 9).getTime())).toBe("# Review 4 Mar, 2027-03-04\n{Mood} `{Today}`");
    expect(startText("{Today}, {Today as nonsense}", at(3))).not.toMatch(/[{}]/);
  });
  it("only blanks of a template count; a word in braces that is nobody's blank does not", () => {
    const known = namesIn(["{Client} {Today}"]);
    expect(leftIn("{client} {Other} {Today}", known).map((b) => b.name)).toEqual(["client"]);
    expect(leftIn("{Client}", new Set())).toEqual([]);
  });
  it("Tab goes on, back and round; from one just filled in, to an empty to-do that comes sooner; nowhere when none is left", () => {
    const text = "{A} x {B}\n- [ ] \n- [ ] y\n{C}", known = namesIn([text]);
    expect(nextStop(text, 3, known, false, false)?.name).toBe("B"); expect(nextStop(text, 0, known, true, false)?.name).toBe("C"); expect(nextStop(text, text.length, known, false, false)?.name).toBe("A");
    expect(nextStop(text, 9, known, false, true)).toEqual({ from: 16, to: 16, name: "" });
    expect(nextStop(text, 9, known, false, false)?.name).toBe("C");
    expect(nextStop("done\n- [ ] ", 4, known, false, true)?.from).toBe(11);
    expect(nextStop("done", 4, known, false, true)).toBeNull();
  });
  it("what is typed for one goes in the others of that name, again when it is changed", () => {
    const text = "{A}, {B}: {A}. {a}", known = namesIn([text]);
    let f = beginFilling(text, must(blanksIn(text)[2]), known);
    f = must(follow(f, "{A}, {B}: Acme. {a}"));
    let put = must(fillOthers(f));
    expect(put.after.text).toBe("Acme, {B}: Acme. Acme");
    expect(f.text.slice(0, put.from) + put.insert + f.text.slice(put.to)).toBe(put.after.text);
    expect(put.after.text.slice(put.after.from, put.after.to)).toBe("Acme");
    expect(fillOthers(put.after)).toBeNull();
    f = must(follow(put.after, "Acme, {B}: Acme Ltd. Acme"));
    put = must(fillOthers(f));
    expect(put.after.text).toBe("Acme Ltd, {B}: Acme Ltd. Acme Ltd");
    expect(follow(put.after, `x${put.after.text}`)).toBeNull();
    expect(fillOthers(beginFilling(text, must(blanksIn(text)[0]), known))).toBeNull();
  });
  it("the ready-made ones leave no to-do and no ticked box behind", () => {
    for (const s of STARTERS) { expect(extractActionItems(startText(s.text))).toEqual([]); expect(s.text).not.toMatch(/\[x\]/i); }
  });
});

describe("keeping them", () => {
  const t = (name: string, createdAt: number, used: number[] = []): Template => ({ id: name, name, text: "x", createdAt, updatedAt: createdAt, used });
  const DAYS = 86_400_000, now = at(20);
  it("most used in the last 30 days first, then used last; a new one is not at the bottom", () => {
    const list = [t("old and never used", now - 90 * DAYS), t("used once lately", now - 80 * DAYS, [now - DAYS]), t("used a lot long ago", now - 300 * DAYS, [1, 2, 3, 4, 5].map((n) => now - (100 + n) * DAYS)), t("often", now - 60 * DAYS, [now - 9 * DAYS, now - 2 * DAYS]), t("new", now - 1)];
    expect(inUseOrder(list, now).map((x) => x.name)).toEqual(["often", "new", "used once lately", "old and never used", "used a lot long ago"]);
  });
  it("no two have one name, and what storage holds is made safe", () => {
    const list = [t("Review", 1), t("Review 2", 1)];
    expect(freeName("review", list)).toBe("review 3"); expect(nameTaken(" REVIEW ", list)).toBe(true); expect(nameTaken("Review", list, "Review")).toBe(false);
    expect(templateOf(null)).toBeNull(); expect(templateOf({ id: "a", name: 3, text: "" })).toBeNull();
    expect(templateOf({ id: "a", name: "A", text: "b", used: ["x", 4], createdAt: "soon" })).toEqual({ id: "a", name: "A", text: "b", createdAt: 0, updatedAt: 0, used: [4] });
  });
});
