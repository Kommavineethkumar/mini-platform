// Time still to come for a task that was just marked done: what Schedule is asked, what of its answer counts, and the words.
import { describe, expect, it } from "vitest";
import { canFree, freeAsk, freeLabel, freedWords, leftAsk, leftSaid, readFreed, readLeft, readRestored } from "../src/timeLeft";
import { plannedWords } from "../src/taskTime";

const NOW = new Date(2026, 11, 3, 9, 30).getTime(), today = "2026-12-03";
const row = (eventId: string, day: string, hour: number, o: object = {}) => ({ task: "t1", eventId, start: `${day}T${String(hour).padStart(2, "0")}:00`, end: `${day}T${String(hour + 1).padStart(2, "0")}:00`, ...o });
const must = <T,>(v: T | null): T => { if (v === null) throw new Error("no time was found"); return v; };
const left = (events: unknown[], tasks = ["t1"]) => readLeft({ events }, tasks, NOW);

describe("the ask and the answer", () => {
  it("needs a Schedule that can free time and put it back", () => {
    const all = ["schedule.about.list.v1", "schedule.about.free.v1", "schedule.about.restore.v1"].map((id) => ({ id }));
    expect(canFree({ actions: all })).toBe(true);
    expect(canFree({ actions: all.slice(0, 2) })).toBe(false);
    expect(canFree(null)).toBe(false);
  });

  it("counts only time that is all to come, does not repeat, and is for these tasks", () => {
    const time = left([row("b", "2026-12-04", 9), row("on", today, 9), row("a", today, 15), row("past", "2026-12-01", 9), row("s", "2026-12-05", 9, { repeats: true }), row("x", today, 16, { task: "t2" }), "?", null]);
    expect(time?.slots.map((s) => s.eventId)).toEqual(["a", "b"]);
    expect(time && freeAsk(time)).toEqual({ tasks: ["t1"], events: ["a", "b"] });
    expect(leftAsk(["t1"])).toEqual({ app: "dev.mini.teamboard", tasks: ["t1"] });
    for (const odd of [[], [row("on", today, 9)]]) expect(left(odd)).toBeNull();
    expect(readLeft("no", ["t1"], NOW)).toBeNull();
  });

  it("reads what a press came to", () => {
    expect(readFreed({ freed: 2, key: "k" })).toEqual({ freed: 2, key: "k" });
    expect(readFreed({ freed: 0, message: "It was changed." })).toEqual({ why: "It was changed." });
    for (const odd of [null, { freed: 1 }, { freed: 1, key: "" }]) expect(readFreed(odd)).toHaveProperty("why");
    expect(readRestored({ restored: 1 })).toEqual({ restored: 1 });
    expect(readRestored({ restored: 0 })).toHaveProperty("why");
  });
});

it("says it in plain words", () => {
  const one = must(left([row("a", today, 15)])), two = must(left([row("a", "2026-12-04", 9), row("b", "2026-12-07", 9)])), many = must(left([row("a", today, 15), row("b", today, 16, { task: "t2" })], ["t1", "t2"]));
  expect(leftSaid(one, today, "Write the launch post")).toBe("“Write the launch post” still has time on your schedule today at 3:00 PM");
  expect(leftSaid(one, today, "Go through the price list with the printer and agree on paper")).toBe("“Go through the price list with the printer and…” still has time on your schedule today at 3:00 PM");
  expect(leftSaid(one, today)).toBe("Still has time on your schedule today at 3:00 PM");
  expect(leftSaid(two, today)).toBe("Still has 2 times on your schedule, the first tomorrow at 9:00 AM");
  expect(leftSaid(must(left([row("a", "2026-12-07", 9)])), today)).toBe("Still has time on your schedule on Mon at 9:00 AM");
  expect(leftSaid(must(left([row("a", "2026-12-21", 9)])), today)).toBe("Still has time on your schedule on Mon, Dec 21 at 9:00 AM");
  expect(leftSaid(many, today)).toBe("2 tasks you finished still have time on your schedule");
  expect([one, two].map(freeLabel)).toEqual(["Free it", "Free them"]);
  expect([1, 3].map(freedWords)).toEqual(["That time is free again", "Freed 3 times on your schedule"]);
});

it("says on the task when its time is after the day it is due, while that day is still ahead", () => {
  const slots = must(left([row("a", "2026-12-07", 9), row("b", "2026-12-08", 9)])).slots;
  expect(plannedWords(slots.slice(0, 1), today, "2026-12-04")).toBe("Planned Mon 9:00 – 10:00 AM, after it is due");
  expect(plannedWords(slots, today, "2026-12-04")).toBe("Planned Mon 9:00 – 10:00 AM and 1 more, after it is due");
  for (const due of ["", "2026-12-07", "2026-12-01"]) expect(plannedWords(slots.slice(0, 1), today, due)).toBe("Planned Mon 9:00 – 10:00 AM");
});
