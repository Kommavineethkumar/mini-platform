import { describe, expect, it } from "vitest";
import { readWhole } from "../src/paste";
import { timesIn } from "../src/stepTimer";

describe("the times a step names", () => {
  it("reads them in the ways recipes write them", () => {
    const steps: Record<string, number[]> = {
      "Simmer for 20 minutes.": [20], "Bake 20–25 min until golden": [20], "Bake for 45 to 50 minutes, then rest 10 mins.": [45, 10], "Marinate for 1 hour 30 minutes": [90], "Rest 1½ hours": [90], "Leave for half an hour, or an hour in winter": [30, 60],
      "Fry for 2 minutes, turn, and fry for 2 minutes": [2], "A 5-minute boil": [5], "Cook 1 h": [60], "1 minute, 2 minutes, 3 minutes, 4 minutes": [1, 2, 3],
    };
    for (const [step, times] of Object.entries(steps)) expect(timesIn(step), step).toEqual(times);
  });
  it("finds none where there is none", () => {
    for (const step of ["Soak overnight.", "Add 200 ml milk", "Heat to 180 C", "Add 2 medium onions", "Cook for 30 seconds", "Use 10 mint leaves", "Ferment for 3 days", "Leave for 48 hours", "Dice 1 m of leek".replace(" m ", " mm "), ""]) expect(timesIn(step), step).toEqual([]);
  });
});

describe("a tip at the end of a pasted recipe", () => {
  const head = "Lemon rice\n\nIngredients\n1 cup rice\n1 lemon\n\nMethod\n";
  it("is a note, not a part of the last step", () => {
    expect(readWhole(`${head}1. Cook the rice.\n2. Stir in the lemon.\nTip: keeps 3 days in the fridge.\nGood cold too.`)).toMatchObject({ steps: ["Cook the rice.", "Stir in the lemon."], notes: "Tip: keeps 3 days in the fridge.\nGood cold too." });
    expect(readWhole(`${head}Cook the rice.\nStir in the lemon.\nNote: use day-old rice.\nStorage: 3 days.`)).toMatchObject({ steps: ["Cook the rice.", "Stir in the lemon."], notes: "Note: use day-old rice.\nStorage: 3 days." });
  });
  it("stays where it stands between two steps", () => {
    expect(readWhole(`${head}1. Cook the rice.\nTip: do not stir.\n2. Stir in the lemon.`).steps).toEqual(["Cook the rice. Tip: do not stir.", "Stir in the lemon."]);
    expect(readWhole(`${head}Cook the rice.\nTip: do not stir.\nStir in the lemon.`).steps).toHaveLength(3);
  });
});
