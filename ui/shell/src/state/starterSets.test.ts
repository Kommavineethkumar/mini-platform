// The starter sets and the plan they make: days counted from the one picked, off weekends, never before today, never two meetings
// at once, and words that read well for any name.
import { describe, expect, it } from "vitest";
import { NAME_MAX, STARTER_SETS, cleanName, dayFromKey, dayKey, firstDate, itemLine, planLists, planStarter, type PlanItem } from "./starterSets";

// A Thursday, in the middle of the afternoon.
const NOW = +new Date(2026, 11, 24, 15, 0);
const set = (id: string) => { const s = STARTER_SETS.find((x) => x.id === id); if (!s) throw new Error(id); return s; };
const plan = (id: string, date: string, name = "Atlas", now = NOW): PlanItem[] => planStarter(set(id), { name, date, now }) ?? [];
const due = (items: PlanItem[]) => Object.fromEntries(items.flatMap((p) => (p.kind === "task" ? [[p.title, p.due]] : [])));
const events = (items: PlanItem[]) => items.filter((p): p is Extract<PlanItem, { kind: "event" }> => p.kind === "event");
const weekend = (t: number) => new Date(t).getDay() % 6 === 0;

describe("the plan of a set", () => {
  it("counts a launch's days from the day, and moves the ones on a weekend to the Friday before", () => {
    // 28 January 2027 is a Thursday.
    const d = due(plan("launch", "2027-01-28"));
    expect(d["Launch Atlas"]).toBe("2027-01-28");
    expect(d["Agree what is in and what is not"]).toBe("2027-01-07");
    expect(d["Check that everything is ready"]).toBe("2027-01-26");
    expect(d["Fix what the five people found"]).toBe("2027-01-22"); // the 23rd is a Saturday
    expect(d["Look back on the launch"]).toBe("2027-02-04");
  });

  it("has a check-in every week up to the day, a review before it and a look back after", () => {
    const [checkin, ready, back] = events(plan("launch", "2027-01-28"));
    expect(dayKey(checkin.start)).toBe("2026-12-31");
    expect(checkin).toMatchObject({ repeat: "weekly", until: "2027-01-27" });
    expect([dayKey(ready.start), dayKey(back.start)]).toEqual(["2027-01-26", "2027-02-04"]);
    expect(new Date(ready.start).getHours()).toBe(10);
  });

  it("puts nothing before today when the day is close, and leaves out a series with no week left", () => {
    const items = plan("launch", "2026-12-28");
    for (const day of Object.values(due(items))) expect(String(day) >= "2026-12-24").toBe(true);
    expect(events(items).map((e) => e.title)).toEqual(["Ready to launch Atlas?", "Look back on Atlas"]);
    for (const e of events(items)) expect(e.start).toBeGreaterThan(NOW);
  });

  it("keeps the day the person picked, a Saturday too", () => {
    expect(due(plan("launch", "2027-01-30"))["Launch Atlas"]).toBe("2027-01-30");
  });

  it("holds for any day of the next year: meetings on working days, in the future, none at the same time, series that end after they start", () => {
    for (const s of STARTER_SETS) {
      for (let i = 0; i < 366; i++) {
        const date = dayKey(new Date(2026, 11, 24 + i)), items = planStarter(s, { name: "Atlas", date, now: NOW }) ?? [], mine = events(items);
        expect(items.length).toBeGreaterThan(5);
        expect(new Set(mine.map((e) => e.start)).size).toBe(mine.length);
        for (const e of mine) {
          expect(e.start).toBeGreaterThan(NOW);
          if (dayKey(e.start) !== date) expect(weekend(e.start)).toBe(false);
          if (e.until) expect(e.until >= dayKey(e.start)).toBe(true);
        }
        for (const p of items) if (p.kind === "task") { if (!p.due) throw new Error("no day"); expect(p.due >= "2026-12-24").toBe(true); if (p.due !== date) expect(weekend(+(dayFromKey(p.due) ?? 0))).toBe(false); }
      }
    }
  });

  it("is nothing for a day that is not one", () => {
    for (const date of ["", "2027-02-30", "tomorrow"]) expect(planStarter(set("launch"), { name: "Atlas", date, now: NOW })).toBeNull();
  });
});

describe("the words", () => {
  it("leave no gap unfilled, with a name of any length", () => {
    for (const s of STARTER_SETS) for (const name of ["Atlas", "", "x".repeat(200)]) {
      const text = JSON.stringify(planStarter(s, { name, date: "2027-01-28", now: NOW }));
      expect(text).not.toMatch(/[{]name|[{]date|undefined/);
      for (const p of planStarter(s, { name, date: "2027-01-28", now: NOW }) ?? []) expect(p.title.length).toBeLessThanOrEqual(80);
    }
  });

  it("lead somebody new to a note the set makes, and every link in a note goes to one of its notes", () => {
    for (const s of STARTER_SETS) {
      const items = planStarter(s, { name: "Atlas", date: "2027-01-28", now: NOW }) ?? [], notes = items.flatMap((p) => (p.kind === "note" ? [p] : []));
      const { steps, topics } = planLists(s, { name: "Atlas" }, items);
      expect(steps.length, s.id).toBeGreaterThan(0);
      for (const x of steps) expect(notes.map((n) => n.id), x.text).toContain(x.note?.id);
      expect(new Set(topics.map((x) => x.topic)).size).toBe(topics.length);
      for (const n of notes) for (const [, to] of n.text.matchAll(/\[\[(.+?)\]\]/g)) expect(notes.map((x) => x.title), n.title).toContain(to);
    }
  });

  it("take a name as one plain line", () => {
    expect(cleanName("  ## The [[new]]\n app | ")).toBe("The new app");
    expect(cleanName("👩‍🚀".repeat(40)).length).toBeGreaterThan(0);
    expect([...cleanName("é".repeat(90))]).toHaveLength(NAME_MAX);
  });

  it("say under each item when it is or what is in it", () => {
    for (const s of STARTER_SETS) for (const p of planStarter(s, { name: "Atlas", date: "2027-01-28", now: NOW }) ?? []) expect(itemLine(p), p.title).toMatch(/\S/);
    const [checkin] = events(plan("launch", "2027-01-28"));
    expect(itemLine(checkin)).toMatch(/^Every week from .*2026|^Every week from /);
    expect(itemLine(checkin)).toContain("until");
  });

  it("start on a working day", () => {
    for (const s of STARTER_SETS) for (let i = 0; i < 14; i++) expect(weekend(+(dayFromKey(firstDate(s, +new Date(2026, 11, 20 + i, 9))) ?? 0))).toBe(false);
  });
});
