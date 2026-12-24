// "Block out my week" (src/weekBlocks.ts): which events a choice becomes on each day of the week, and where they show first.
import { describe, expect, it } from "vitest";
import { eventProblem, weekDays } from "../src/model";
import { blockEvents, firstChoice, ghostsOf, namesSaid, ticked } from "../src/weekBlocks";

const me = { id: "u1", name: "Rico" };
/** February 2024: the 5th is a Monday. */
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const said = (events: ReturnType<typeof blockEvents>) => events.map((e) => `${e.title} ${new Date(e.start).getDate()} ${new Date(e.start).getHours()}${e.repeat ? ` ${e.repeat}` : ""}`);
const all = ticked(firstChoice(), "plan", true);

describe("blockEvents", () => {
  it("makes one series a block, from the next time it comes round", () => {
    expect(said(blockEvents(all, me, at(7, 10)))).toEqual(["Focus time 8 9 weekdays", "Lunch 7 12 weekdays", "Weekly review 9 16 weekly", "Plan the week 12 8 weekly"]);
    expect(said(blockEvents(firstChoice(), me, at(10, 10)))).toEqual(["Focus time 12 9 weekdays", "Lunch 12 12 weekdays", "Weekly review 16 16 weekly"]);
  });
  it("this week only: one event a day for what is left of the working week, or the next one", () => {
    const once = { ...all, weekly: false };
    expect(said(blockEvents(once, me, at(8, 10)))).toEqual(["Focus time 9 9", "Lunch 8 12", "Lunch 9 12", "Weekly review 9 16"]);
    const next = said(blockEvents(once, me, at(9, 18)));
    expect(next).toHaveLength(12);
    expect([next[0], next.at(-1)]).toEqual(["Focus time 12 9", "Plan the week 12 8"]);
    expect(said(blockEvents(once, me, at(11, 9)))).toHaveLength(12);
  });
  it("only makes events Schedule can keep", () => {
    for (let d = 1; d < 29; d++) for (const weekly of [true, false]) for (const e of blockEvents({ ...all, weekly }, me, at(d, 7))) expect(eventProblem(e)).toBeNull();
  });
});

it("shows them on the days in view, and in a later week when they repeat", () => {
  const events = blockEvents(firstChoice(), me, at(7, 10));
  expect(ghostsOf(events, weekDays(at(7, 10))).map((g) => `${g.title} ${new Date(g.start).getDate()}`).sort()).toEqual(["Focus time 8", "Focus time 9", "Lunch 7", "Lunch 8", "Lunch 9", "Weekly review 9"]);
  expect(ghostsOf(events, weekDays(at(14, 10)))).toHaveLength(11);
  expect(ghostsOf(events, [])).toEqual([]);
});

it("names what it adds, and does not tick what is there already", () => {
  expect(namesSaid(blockEvents(firstChoice(), me, at(7, 10)))).toBe("Focus time, Lunch and Weekly review");
  expect(firstChoice(new Set(["Lunch"])).ids).toEqual(["focus", "review"]);
});
