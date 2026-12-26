// The look back over a week or month: which days it takes, what it reads out of them, and the note it is kept as.
import { describe, expect, it } from "vitest";
import { extractActionItemLines, extractTags, titleOf } from "../src/core";
import { type DayText, daysOf, lineOf, lookBack, lookNote, lookTitle, periodBeside, periodName, periodOf, periodWord, sayLook, wordsOn, wroteOn } from "../src/lookback/model";

const d = (day: string, body: string, mood?: string): DayText => ({ day, id: `n_${day}`, text: `Title of ${day}\n\n${body}`, ...(mood ? { mood } : {}) });
const week = periodOf("week", "2026-12-24");

describe("the time it covers", () => {
  it("a week starts on the person's first day", () => {
    expect(week).toEqual({ span: "week", from: "2026-12-21", to: "2026-12-27" });
    expect(periodOf("week", "2026-12-27", 7).from).toBe("2026-12-27");
    expect(periodOf("week", "2026-12-26", 7)).toMatchObject({ from: "2026-12-20", to: "2026-12-26" });
    expect(periodOf("week", "2026-12-26", 6).from).toBe("2026-12-26");
  });
  it("months have their own length, and the walk crosses a year", () => {
    expect(daysOf(periodOf("month", "2028-02-10"))).toHaveLength(29);
    expect(periodBeside(periodOf("month", "2026-01-31"), -1)).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodBeside(week, 1)).toMatchObject({ from: "2026-12-28", to: "2027-01-03" });
  });
  it("is named for today", () => {
    expect(periodWord(week, "2026-12-26")).toBe("This week");
    expect(periodWord(week, "2026-12-28")).toBe("Last week");
    expect(periodWord(week, "2027-01-04")).toBeNull();
    expect(periodName(periodOf("month", "2026-12-24"), "en-GB")).toBe("December 2026");
    expect(periodName(week, "en-GB")).toMatch(/21\D+27 December 2026/);
  });
});

describe("what a day says", () => {
  it("counts the person's words, not the title", () => {
    expect(wordsOn("Thursday, 24 December 2026\n\nTwo words")).toBe(2);
    expect(wroteOn("Thursday, 24 December 2026\n\n")).toBe(false);
  });
  it("takes a sentence before a scrap, and a to-do last", () => {
    expect(lineOf("T\n\n- [ ] Buy milk and bread for the week\nok\nWe walked to the **lake** and it had frozen.")).toEqual({ text: "We walked to the lake and it had frozen.", line: 4 });
    expect(lineOf("T\n\n- [ ] Milk")).toEqual({ text: "Milk", line: 2 });
    expect(lineOf("T\n\n![a](x.png)\n")).toBeNull();
  });
  it("leaves the question out, and cuts a long line at a sentence", () => {
    expect(lineOf("T\n\n> What made you smile today?\n\nThe dog, again.")?.text).toBe("The dog, again.");
    const long = `${"It was a long and quiet day by the sea. ".repeat(8)}`;
    expect(lineOf(`T\n\n${long}`)?.text).toMatch(/by the sea\.$/);
  });
});

describe("the look back", () => {
  const days = [
    d("2026-12-20", "Outside the week #trip"),
    d("2026-12-21", "Called Marta about the greenhouse. #garden\n- [x] Order glass\n- [ ] Measure the frame", "good"),
    d("2026-12-23", "The greenhouse has its first pane, Marta helped. #garden [[Greenhouse plan]]\n- [ ] Paint", "good"),
    d("2026-12-24", "", "calm"),
    d("2026-12-25", "Quiet day at home with everybody around the table.\n```\n- [ ] not a to-do\n```"),
  ];
  const l = lookBack(days, week);
  it("counts only what is there", () => {
    expect(l.days).toBe(3);
    expect(l.bars).toHaveLength(7);
    expect(l.bars[1]).toEqual({ day: "2026-12-22", words: 0 });
    expect(l.moods).toEqual([{ mood: "good", days: 2 }, { mood: "calm", days: 1 }]);
    expect(l.done).toBe(1);
    expect(l.open.map((t) => t.shown)).toEqual(["Measure the frame", "Paint"]);
    expect(l.open[0]).toMatchObject({ line: 4, noteId: "n_2026-12-21", day: "2026-12-21" });
  });
  it("finds what came up on several days, once", () => {
    expect(l.cameUp[0]).toMatchObject({ name: "#garden", days: ["2026-12-21", "2026-12-23"] });
    const names = l.cameUp.map((c) => c.name.toLowerCase());
    expect(names).toContain("greenhouse plan");
    expect(names).toContain("marta");
    // It is in the linked note's name already.
    expect(names).not.toContain("greenhouse");
    expect(names).not.toContain("#trip");
  });
  it("says it without blame", () => {
    expect(sayLook(l)).toMatch(/^You wrote on 3 days: \d+ words\.$/);
    expect(sayLook(lookBack([], week))).toBe("Nothing is written in these days.");
  });
  it("is kept as a note that leads back, with no second copy of a to-do or a tag", () => {
    const text = lookNote(l, (id) => `Title of ${id.slice(2)}`, (m) => m, "en-GB");
    expect(titleOf(text)).toBe(lookTitle(week, "en-GB"));
    expect(text).toContain("- [[Title of 2026-12-21]]: Called Marta about the greenhouse. #garden".replace(" #garden", ""));
    expect(extractActionItemLines(text)).toEqual([]);
    expect(extractTags(text)).toEqual([]);
  });
});
