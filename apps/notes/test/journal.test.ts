import { describe, expect, it } from "vitest";
import { view, type Note } from "../src/core";
import { cutWords, monthOf, onThisDay, readDay, runOf, runWords, weekStart, weekdays, weeksOf, type Day } from "../src/today/days";
import { lookBack, lookBackNote, spanDays } from "../src/today/lookback";
import { dayNotes, dayOfTitle, dayTitle } from "../src/today/model";
import { moodOf, withMood, withoutMood } from "../src/today/mood";
import { QUESTIONS, questionFor, withQuestion } from "../src/today/questions";

const day = (d: string, text = `${dayTitle(d)}\n\nSome words`): Day => readDay(d, view({ id: `n_${d}`, text, pinned: false, createdAt: 1, updatedAt: 1 } as Note));
const map = (...ds: (string | Day)[]) => new Map(ds.map((d) => { const e = typeof d === "string" ? day(d) : d; return [e.day, e]; }));

describe("the mood line", () => {
  it("goes under the title and leaves the note as it was when taken away", () => {
    for (const text of ["T\n\n", "T\n\nHello\nyou", "# T\r\n\r\nHello\r\n"]) {
      const now = withMood(text, "Good");
      expect(moodOf(now)).toEqual({ mood: "Good", rest: "" });
      expect(withMood(now, null)).toBe(text);
    }
    expect(withMood("T\n\nHello", "Good")).toBe("T\n\nMood: Good\n\nHello");
  });
  it("keeps the person's own words on the line", () => {
    expect(withMood("T\n\nMood: tired but happy\n\nx", "Low")).toBe("T\n\nMood: Low, tired but happy\n\nx");
    expect(withMood("T\nmood: good, sunny", "Hard")).toBe("T\nmood: Hard, sunny");
    expect(withMood("T\nMood: Good, sunny", null)).toBe("T\nMood: sunny");
    expect(withMood("T\n**Mood:** Good", "Okay")).toBe("T\n**Mood:** Okay");
  });
  it("is not looked for in the story", () => {
    const text = "T\na\nb\nc\nMood: Good";
    expect(moodOf(text)).toBeNull();
    expect(withoutMood(text)).toBe(text);
  });
});

describe("days on the calendar", () => {
  it("starts weeks on the person's first day", () => {
    expect(weeksOf("2026-12", 1)[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(weeksOf("2026-12", 7)[0]?.slice(0, 3)).toEqual([null, null, "2026-12-01"]);
    expect([1, 6, 7].map((f) => weekStart("2026-12-26", f))).toEqual(["2026-12-21", "2026-12-26", "2026-12-20"]);
    expect(weekdays(6, "en-GB").map((d) => d.short).join(" ")).toBe("Sat Sun Mon Tue Wed Thu Fri");
  });
  it("counts what the person wrote, not the title, the mood or an unanswered question", () => {
    const start = withQuestion(withMood(`${dayTitle("2026-12-01")}\n\n`, "Good"), QUESTIONS[0] ?? "");
    expect(day("2026-12-01", start)).toMatchObject({ words: 0, level: 0, mood: "Good", opening: "" });
    expect(day("2026-12-01", `${start}We walked.`)).toMatchObject({ words: 2, level: 1, opening: "We walked." });
  });
  it("cuts an opening after a whole word", () => { expect(cutWords("one two #garden", 12)).toBe("one two…"); });
  it("finds a day by a whole date in its title, made later or written in another order", () => {
    expect(["Thursday, December 24, 2026", dayTitle("2026-12-24", "en-GB"), "2026-12-24", "Plan for 24 December 2026", "2026-13-40"].map((t) => dayOfTitle(t))).toEqual(["2026-12-24", "2026-12-24", "2026-12-24", null, null]);
    const n = { id: "a", text: `${dayTitle("2026-12-20")}\nx`, createdAt: new Date("2026-12-24T09:00").getTime() };
    expect(dayNotes({ notes: {} }, [n], () => false)).toEqual([{ day: "2026-12-20", id: "a" }]);
    // The book says it is the note of another day: that day's alone.
    expect(dayNotes({ notes: { "2026-12-19": "a" } }, [n], () => false)).toEqual([{ day: "2026-12-19", id: "a" }]);
  });
  it("asks the same question about a day each time", () => {
    expect(questionFor("2026-12-26")).toBe(questionFor("2026-12-26"));
    expect(questionFor("2026-12-26", 1)).not.toBe(questionFor("2026-12-26"));
  });
});

describe("on this day", () => {
  it("gives years, then months, and skips a month without that day", () => {
    const days = map("2025-12-31", "2024-12-31", "2026-10-31", "2026-11-30", "2026-08-31", "2027-12-31");
    expect(onThisDay("2026-12-31", days).map((b) => [b.entry.day, b.ago])).toEqual([["2025-12-31", "One year earlier"], ["2024-12-31", "2 years earlier"], ["2026-10-31", "2 months earlier"], ["2026-08-31", "4 months earlier"]]);
    expect(onThisDay("2026-02-28", map("2024-02-29")).length).toBe(1);
  });
});

describe("the run of days", () => {
  const T = "2026-12-26";
  it("forgives one day off and a day that is not over", () => {
    expect(runOf(map("2026-12-25", "2026-12-24", "2026-12-22"), T)).toEqual({ days: 3, over: 4 });
    expect(runWords(map("2026-12-25", "2026-12-24"), T)).toBe("2 days in a row");
  });
  it("says nothing of a run that ended, only what was written", () => {
    expect(runWords(map("2026-12-10", "2026-12-09"), T)).toBe("2 days in the last month");
    expect(runWords(map("2026-01-10"), T)).toBeNull();
    expect(runWords(new Map(), T)).toBeNull();
  });
});

describe("the look back", () => {
  it("puts a week together from the notes, and leaves open to-dos as words", () => {
    const days = map(day("2026-12-21", "Ines came\n\nMood: Good\n\nLunch #garden\n- [x] Post\n- [ ] Paper"), "2026-12-23", "2026-12-28");
    const l = lookBack("week", "2026-12-24", 1, days);
    expect(l).toMatchObject({ done: 1, tags: [{ tag: "garden", count: 1 }], sum: { written: 2, moods: [{ mood: "Good", days: 1 }] } });
    const text = lookBackNote("Look back", l);
    expect(text).toContain("- Written on 2 of 7 days");
    expect(text).toContain("- [[Ines came]]: Lunch #garden Post Paper");
    expect(text).toContain("- Paper ([[Ines came]])");
    expect(text).not.toContain("[ ]");
    expect(spanDays("month", "2026-02-10", 1).length).toBe(28);
    expect(monthOf("2026-02-10")).toBe("2026-02");
  });
});
