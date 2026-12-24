import { describe, expect, it } from "vitest";
import { categories, categoryName, closeHourFromParams, filterBacklog, hoursCsv, namesFrequent, parseBackup, weeklyAnalytics } from "../src/core";

describe("Capital backup", () => {
  it("preserves original fields, including unknown fields and task metadata", () => {
    const backup = { version: 1, exportedAt: "2026-01-01", future: { a: 1 }, hours: [{ id: "h", userId: "u", notes: "private" }], backlog: [{ id: "b", custom: 1 }], tasks: [{ id: "t", codexThreadId: "thread", resumeMessage: "continue" }] };
    expect(parseBackup(JSON.parse(JSON.stringify(backup)))).toEqual(backup);
  });
  it("rejects malformed or duplicate rows instead of dropping them", () => {
    expect(() => parseBackup({ version: 1, hours: [{ id: "a" }, { id: "a" }], backlog: [], tasks: [] })).toThrow(/Duplicate/);
    expect(() => parseBackup({ version: 1, hours: [], backlog: [null], tasks: [] })).toThrow(/Invalid backlog/);
  });
});

describe("weekly patterns", () => {
  it("uses seven inclusive days, completed hours only, and separates work modes", () => {
    const row = (id: string, date: string, mode: string, score: number) => ({ id, date, status: "completed", workMode: mode, category: "Learning", startTime: "09:00", score, output: "note", interruptions: 0 });
    const stats = weeklyAnalytics([row("old", "2026-11-04", "human", 3), row("first", "2026-11-05", "human", 2), row("last", "2026-11-11", "agent", 3), { ...row("open", "2026-11-11", "human", 3), status: "planned" }], "2026-11-11");
    expect(stats.count).toBe(2);
    expect(stats.days.map((d) => d.date)).toEqual(["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11"]);
    expect(stats.days[0]).toEqual({ date: "2026-11-05", hours: 1, leverage: 0 });
    expect(stats.days[6].hours).toBe(1);
    expect(stats.averageValue).toBe(2.5);
    expect(stats.modes).toEqual({ human: 1, agent: 1, oversight: 0 });
    expect(stats.timeBands.morning).toBe(2);
    expect(stats.recommendation).toContain("more hour");
  });
  it("grounds the interruption recommendation in recorded observations", () => {
    const rows = [1, 2, 3].map((n) => ({ id: String(n), date: "2026-11-11", status: "completed", category: "Learning", interruptions: n < 3 ? 1 : 0 }));
    expect(weeklyAnalytics(rows, "2026-11-11").recommendation).toContain("interruptions");
  });
  it("does not invent a category when imported rows have unknown categories", () => {
    const rows = [1, 2, 3].map((n) => ({ id: String(n), date: "2026-11-11", status: "completed", category: "__proto__" }));
    expect(weeklyAnalytics(rows, "2026-11-11").recommendation).toContain("one thing you can finish");
  });
  it("recommends producing evidence from learning or repeating the strongest category", () => {
    const rows = [1,2,3].map(n => ({id:String(n),date:"2026-11-11",status:"completed",category:"Learning"}));
    expect(weeklyAnalytics(rows,"2026-11-11").recommendation).toContain("hour of learning");
    expect(weeklyAnalytics(rows.map(row => ({...row,category:"Automation & Leverage"})),"2026-11-11").recommendation).toBe("You spent the most hours on saving time later. Your next one could go there too.");
  });
  it("escapes CSV values and preserves extra columns", () => {
    expect(hoursCsv([{ id: "a", notes: 'a, "b"\nline', future: 4 }])).toBe('"id","notes","future"\r\n"a","a, ""b""\nline","4"');
  });
});

describe("backlog filters", () => {
  const rows = [15, 30, 60, 61].flatMap(minutes => ["Low", "Medium", "High"].map(energy => ({id: `${minutes}-${energy}`, status: "open", minutes, energy})));
  rows.push({id:"closed", status:"completed", minutes:1, energy:"Low"});
  for (const duration of ["15", "30", "60", "All"]) for (const energy of ["Low", "Medium", "High", "All"]) {
    it(`filters duration ${duration} and energy ${energy}`, () => {
      const expectedMinutes = duration === "All" ? [15,30,60,61] : [15,30,60,61].filter(n => n <= Number(duration));
      const expectedEnergy = energy === "All" ? ["Low", "Medium", "High"] : [energy];
      expect(filterBacklog(rows, duration, energy).map(row => row.id)).toEqual(expectedMinutes.flatMap(n => expectedEnergy.map(e => `${n}-${e}`)));
    });
  }
});

describe("Focus handoff", () => {
  it("accepts a close-out hour id from view parameters", () => {
    expect(closeHourFromParams({closeHourId:"hour-1"})).toBe("hour-1");
    expect(closeHourFromParams({closeHourId:""})).toBeUndefined();
    expect(closeHourFromParams({closeHourId:42})).toBeUndefined();
    expect(closeHourFromParams(null)).toBeUndefined();
  });
});

describe("category names", () => {
  it("shows every category in everyday words, keeps what is stored, and leaves one it does not know as it is", () => {
    expect(categories.map(categoryName)).toEqual(["Learning", "Making things", "Finding new work", "Saving time later", "Main work", "Thinking and improving"]);
    expect(categories).toEqual(["Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization"]);
    expect([categoryName("Building"), categoryName(undefined), categoryName("constructor")]).toEqual(["Building", "", "constructor"]);
  });
  it("knows its own advice about the category used most", () => {
    const week = (category: string) => weeklyAnalytics([1, 2, 3].map((n) => ({ id: `h${n}`, date: "2026-11-11", status: "completed", category })), "2026-11-11").recommendation;
    expect([namesFrequent(week("Work & Domain Depth")), namesFrequent(week("Learning")), namesFrequent("")]).toEqual([true, false, false]);
  });
});
