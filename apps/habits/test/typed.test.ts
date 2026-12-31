import { describe, expect, it } from "vitest";
import { STARTERS } from "../src/core";
import { newHabit } from "../src/edits";
import { oftenOf, readLine } from "../src/typed";

describe("a habit from one line", () => {
  it.each([
    ["Read", { name: "Read" }],
    ["  Read a little every day ", { name: "Read a little" }],
    ["Practise piano twice a week", { name: "Practise piano", every: "week", times: 2 }],
    ["Swim, 3 times a week", { name: "Swim", every: "week", times: 3 }],
    ["Swim 4x per week", { name: "Swim", every: "week", times: 4 }],
    ["Gym 3x/week", { name: "Gym", every: "week", times: 3 }],
    ["Gym 3 times weekly", { name: "Gym", every: "week", times: 3 }],
    ["Yoga weekly", { name: "Yoga", every: "week", times: 1 }],
    ["Yoga every week", { name: "Yoga", every: "week", times: 1 }],
    ["Swim mon/wed/fri", { name: "Swim", every: "days", days: ["mon", "wed", "fri"] }],
    ["Every Sunday call Mum", { name: "call Mum", every: "days", days: ["sun"] }],
    ["Every Mon and Thu, gym", { name: "gym", every: "days", days: ["mon", "thu"] }],
    ["Every day drink water, 8 glasses", { name: "drink water", amount: 8, unit: "glasses" }],
    ["Every week swim twice a week", { name: "Every week swim", every: "week", times: 2 }],
    ["Climbing on Mon and Thu", { name: "Climbing", every: "days", days: ["mon", "thu"] }],
    ["Bins out every Tuesday", { name: "Bins out", every: "days", days: ["tue"] }],
    ["Plan the day on weekdays", { name: "Plan the day", every: "days", days: ["mon", "tue", "wed", "thu", "fri"] }],
    ["Bake at the weekend", { name: "Bake", every: "days", days: ["sat", "sun"] }],
    ["Drink water, 8 glasses", { name: "Drink water", amount: 8, unit: "glasses" }],
    ["Walk, 10,000 steps", { name: "Walk", amount: 10_000, unit: "steps" }],
    ["Walk 10,000 steps", { name: "Walk", amount: 10_000, unit: "steps" }],
    ["Walk 10k steps every weekday", { name: "Walk", every: "days", days: ["mon", "tue", "wed", "thu", "fri"], amount: 10_000, unit: "steps" }],
    ["Drink 2000 ml", { name: "Drink", amount: 2000, unit: "ml" }],
    ["Vitamins twice a day", { name: "Vitamins", amount: 2 }],
    ["Drink water 8 times a day", { name: "Drink water", amount: 8 }],
    ["Stretch 3x/day", { name: "Stretch", amount: 3 }],
    ["Stretch, 3 times each day", { name: "Stretch", amount: 3 }],
    ["Stretch three times a day on weekdays", { name: "Stretch", every: "days", days: ["mon", "tue", "wed", "thu", "fri"], amount: 3 }],
    ["Stretch on Mon and Thu, twice a day", { name: "Stretch", every: "days", days: ["mon", "thu"], amount: 2 }],
    ["Every weekday stretch twice a day", { name: "stretch", every: "days", days: ["mon", "tue", "wed", "thu", "fri"], amount: 2 }],
    ["Floss once a day", { name: "Floss" }],
    ["Read, 20 pages, twice a week", { name: "Read", every: "week", times: 2, amount: 20, unit: "pages" }],
  ])("reads %s", (line, out) => { expect(readLine(line)).toEqual(out); });
  it("never drops words it could not use", () => {
    expect(readLine("Walk, 1,000,000 steps")).toEqual({ name: "Walk, 1,000,000 steps" });
    expect(readLine("Read 1984 again")).toEqual({ name: "Read 1984 again" });
    expect(readLine("Read, 0 pages")).toEqual({ name: "Read, 0 pages" });
    expect(readLine("Stretch 0 times a day")).toEqual({ name: "Stretch 0 times a day" });
    expect(readLine("Twice a day")).toEqual({ name: "Twice a day" });
    expect(readLine("Stretch 9 times a week")).toEqual({ name: "Stretch 9 times a week" });
  });
  it("reads a stretch of weekdays as each of them", () => {
    for (const s of ["Gym mon to fri", "Gym Mon-Fri", "Gym on Monday – Friday", "Gym every Mon through Fri"]) expect(readLine(s), s).toEqual({ name: "Gym", every: "days", days: ["mon", "tue", "wed", "thu", "fri"] });
    expect(readLine("Gym Sat to Mon")).toEqual({ name: "Gym", every: "days", days: ["mon", "sat", "sun"] });
  });
  it("leaves what it does not know in the name, and never makes one of only a rhythm", () => {
    expect(readLine("Read 20 pages")).toEqual({ name: "Read 20 pages" });
    expect(readLine("Call Sunita")).toEqual({ name: "Call Sunita" });
    expect(readLine("Every day")).toEqual({ name: "Every day" });
    expect(readLine("   ")).toBeNull();
  });
  it("says how often in the app's words, and every line it reads can be added", () => {
    expect(oftenOf(readLine("Swim twice a week") ?? {})).toBe("Twice a week");
    expect(oftenOf(readLine("Read") ?? {})).toBe("Every day");
    for (const line of [...STARTERS, "Swim 7 times a week", "Climb on Mon, Wed & Fri"]) expect(newHabit(readLine(line) ?? {}, "h", 20000, 1).name).toBeTruthy();
  });
});
