import { describe, expect, it } from "vitest";
import { categories, type Row } from "../src/core";
import { capitalWordsOn, figureOf, MAX_SENTENCES, plainSentences, sentenceText, shiftDate, twoWeeks, type Sentence } from "../src/sentences";

const TODAY = "2026-12-09"; // a Wednesday; this week is Dec 3 to Dec 9, the week before Nov 26 to Dec 2
let seq = 0;
const hour = (date: string, over: Partial<Row> = {}): Row => ({
  id: `h${seq++}`, date, status: "completed", category: "Learning", workMode: "human", startTime: "09:00", score: 3, output: "", interruptions: 0, ...over,
});
const many = (n: number, date: string, over: Partial<Row> = {}) => Array.from({ length: n }, () => hour(date, over));
const texts = (hours: Row[]) => plainSentences(twoWeeks(hours, TODAY)).map(sentenceText);
const byId = (hours: Row[], id: string) => plainSentences(twoWeeks(hours, TODAY)).find((s) => s.id === id);

describe("Capital in plain sentences: the switch", () => {
  it("is on only for an explicit true in Capital's own settings", () => {
    expect(capitalWordsOn({ labsCapitalWords: true })).toBe(true);
    for (const v of [undefined, null, {}, { labsCapitalWords: "true" }, { labsCapitalWords: 1 }, { labsCapitalWords: false }]) expect(capitalWordsOn(v)).toBe(false);
  });
});

describe("Capital in plain sentences: the two weeks", () => {
  it("compares this week with the seven days before, finished hours only", () => {
    expect(shiftDate("2026-12-02", 7)).toBe("2026-12-09");
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
    const w = twoWeeks([hour("2026-12-03"), hour("2026-12-02"), hour("2026-11-26"), hour("2026-11-25"), hour("2026-12-09", { status: "planned" })], TODAY);
    expect(w.now.count).toBe(1);
    expect(w.before.count).toBe(2);
    expect(w.before.days[0].date).toBe("2026-11-26");
  });
});

describe("Capital in plain sentences: the sentences", () => {
  it("says there is nothing to describe when nothing was finished", () => {
    const s = plainSentences(twoWeeks([hour("2026-12-08", { status: "planned" })], TODAY));
    expect(s).toHaveLength(1);
    expect(sentenceText(s[0])).toBe("No hours have been finished in the last two weeks, so there is nothing to describe yet.");
  });

  it("states how much changed: percent for larger weeks, a count for small ones, and the empty week", () => {
    expect(texts([...many(12, "2026-12-04"), ...many(10, "2026-11-28")])[0]).toBe("You finished 12 hours this week, 20% more than the 10 the week before.");
    expect(texts([...many(3, "2026-12-04"), ...many(5, "2026-11-28")])[0]).toBe("You finished 3 hours this week, 2 fewer than the 5 the week before.");
    expect(texts([...many(4, "2026-12-04"), ...many(4, "2026-11-28")])[0]).toBe("You finished 4 hours this week, the same as the week before.");
    expect(texts([hour("2026-12-04")])[0]).toBe("You finished 1 hour this week; the week before had none.");
    expect(texts(many(4, "2026-11-28"))[0]).toBe("No hours were finished this week; the week before had 4.");
  });

  it("names the category that moved most, and the one that leads", () => {
    const hours = [
      ...many(5, "2026-12-04", { category: "Automation & Leverage" }), hour("2026-12-05", { category: "Learning" }), hour("2026-12-06", { category: "Learning" }),
      ...many(4, "2026-11-28", { category: "Learning" }), hour("2026-11-28", { category: "Automation & Leverage" }),
    ];
    expect(sentenceText(byId(hours, "lead")!)).toBe("More than half went to saving time later: 5 of 7 hours.");
    expect(sentenceText(byId(hours, "move")!)).toBe("Saving time later rose from 1 hour to 5.");
    expect(sentenceText(byId([...many(3, "2026-12-04", { category: "Learning" }), ...many(3, "2026-11-28", { category: "Reflection & Optimization" })], "move")!)).toMatch(/^(Learning went from none to 3 hours|Looking back and improving went from 3 hours to none)\.$/);
    // A tie for first names no leader.
    expect(byId([...many(2, "2026-12-04", { category: "Learning" }), ...many(2, "2026-12-05", { category: "Artifact Creation" })], "lead")).toBeUndefined();
  });

  it("names the fullest day, part of the day, outputs and who did the work", () => {
    const days = ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"];
    const hours = days.map((d, i) => hour(d, { category: categories[i], output: i < 3 ? "notes" : "", workMode: i < 3 ? "agent" : i === 3 ? "oversight" : "human", startTime: i === 4 ? "14:00" : "09:00" }));
    const all = plainSentences(twoWeeks(hours, TODAY));
    expect(all.map((s) => s.id)).toEqual(["closed", "band", "outputs", "modes"]);
    const t = (id: string) => sentenceText(all.find((s) => s.id === id)!);
    expect(t("band")).toBe("Most hours started in the morning: 4 of 5.");
    expect(t("outputs")).toBe("3 of the 5 hours ended with a written result.");
    expect(t("modes")).toBe("The Agent ran 3 of the hours and you checked its work for 1.");
    expect(sentenceText(byId([...many(3, "2026-12-08"), hour("2026-12-04")], "day")!)).toBe("Tuesday was the fullest day, with 3 hours.");
    expect(sentenceText(byId([hour("2026-12-04", { workMode: "oversight" })], "modes")!)).toBe("You checked the Agent’s work for 1 of the hours.");
  });

  it("states interruptions against the week before, without judging them", () => {
    expect(sentenceText(byId([hour("2026-12-04", { interruptions: 2 }), hour("2026-11-28", { interruptions: 5 })], "int")!)).toBe("You logged 2 interruptions, down from 5 the week before.");
    expect(sentenceText(byId([hour("2026-12-04"), hour("2026-11-28", { interruptions: 1 })], "int")!)).toBe("No interruptions were logged this week, down from 1 the week before.");
    expect(sentenceText(byId([hour("2026-12-04", { interruptions: 1 })], "int")!)).toBe("You logged 1 interruption this week; the week before had none.");
  });

  it("keeps to a few sentences, how much first", () => {
    const hours = [
      ...many(6, "2026-12-08", { output: "x", workMode: "agent", interruptions: 1, category: "Automation & Leverage" }), ...many(2, "2026-12-05"),
      ...many(4, "2026-11-28", { category: "Learning" }),
    ];
    const s = plainSentences(twoWeeks(hours, TODAY));
    expect(s.length).toBe(MAX_SENTENCES);
    expect(s[0].id).toBe("closed");
    expect(s.map((x) => x.id)).toEqual(["closed", "lead", "move", "day", "int"]);
  });
});

describe("Capital in plain sentences: checkable and in tone", () => {
  // Many mixed weeks, made deterministically.
  const weeks: Row[][] = Array.from({ length: 60 }, (_, k) => {
    const rows: Row[] = [];
    for (let i = 0; i < (k * 7) % 23; i++) {
      const day = i % 14, date = shiftDate(TODAY, -day);
      rows.push(hour(date, { category: categories[(i * (k + 1)) % categories.length], workMode: ["human", "agent", "oversight"][(i + k) % 3], startTime: `${String(7 + ((i * 5 + k) % 14)).padStart(2, "0")}:00`, output: (i + k) % 3 ? "x" : "", interruptions: (i * k) % 4 === 0 ? 1 : 0, score: 1 + ((i + k) % 5) }));
    }
    return rows;
  });

  it("every number in a sentence is one of its figures, and the figure matches the table", () => {
    for (const rows of weeks) {
      const w = twoWeeks(rows, TODAY);
      for (const s of plainSentences(w)) {
        for (const p of s.parts) {
          if (typeof p === "string") { expect(p).not.toMatch(/\d/); continue; }
          const f = figureOf(s, p.fig);
          expect(f, `${s.id}:${p.fig}`).toBeDefined();
          const n = p.n.endsWith("%") ? null : Number(p.n);
          if (n !== null) expect([f!.now, f!.before]).toContain(n);
        }
        for (const f of s.figures) {
          if (f.ref === "closed") expect(f.now).toBe(w.now.count);
          if (f.ref === "outputs") expect(f.now).toBe(w.now.outputCount);
          if (f.ref === "interruptions") expect(f.now).toBe(w.now.interruptions);
          if (f.ref?.startsWith("cat:")) expect(f.now).toBe(w.now.categoryCounts[f.ref.slice(4)]);
          if (f.ref?.startsWith("day:")) expect(f.now).toBe(w.now.days.find((d) => d.date === f.ref!.slice(4))!.hours);
        }
        expect(s.why.length).toBeGreaterThan(10);
      }
    }
  });

  it("never advises, grades, scolds or gives a score", () => {
    const banned = /\b(should|only|just|too|failed|bad|good|great|better|worse|score|consider|try|recommend|must|need)\b|!/i;
    const all: Sentence[] = weeks.flatMap((rows) => plainSentences(twoWeeks(rows, TODAY)));
    expect(all.length).toBeGreaterThan(100);
    for (const s of all) { expect(sentenceText(s)).not.toMatch(banned); expect(s.why).not.toMatch(banned); }
    for (const rows of weeks) expect(plainSentences(twoWeeks(rows, TODAY)).length).toBeLessThanOrEqual(MAX_SENTENCES);
  });
});
