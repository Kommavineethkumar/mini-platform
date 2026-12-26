import { expect, it } from "vitest";
import { type Recipe, resolveInputs, validateRecipe } from "../src/core";
import { asking, nameFrom, usesInput } from "../src/inputNames";
import { saidSchedule } from "../src/saidSchedule";
import { stepLine } from "../src/stepLine";
import { fieldsOf } from "../src/stepFields";

it("makes a name from the question, free and never one a template already means something by", () => {
  expect(nameFrom("Which page?", [])).toBe("whichPage");
  expect(nameFrom("Café à visiter", [])).toBe("cafeAVisiter");
  expect(nameFrom("Which page?", ["whichPage"])).toBe("whichPage2");
  expect(nameFrom("Today", [])).toBe("today2");
  expect(nameFrom("Steps", [])).toBe("steps2");
  expect(nameFrom("3 things", [])).toBe("things");
  expect(nameFrom("どのページ", ["a"])).toBe("input2");
  expect(nameFrom("one two three four five six", [])).toBe("oneTwoThreeFour");
});

it("lets the name follow the question until something depends on it, or the person gave one", () => {
  const typed = [..."Which page"].reduce((i, _, n) => asking(i, "Which page".slice(0, n + 1), [], false), { name: "input1", label: "" });
  expect(typed).toEqual({ name: "whichPage", label: "Which page" });
  expect(asking(typed, "Which site", [], true)).toEqual({ name: "whichPage", label: "Which site" });
  expect(asking({ name: "mine", label: "Which page" }, "Which site", [], false).name).toBe("mine");
  expect(usesInput("page", ["Read {{page}}"])).toBe(true);
  expect(usesInput("page", [{ a: ["{{inputs.page}}"] }])).toBe(true);
  expect(usesInput("page", ["{{pages}} page"])).toBe(false);
});

it("takes a day as an answer, and says when it is not one", () => {
  const r = validateRecipe({ title: "T", prompt: "p", inputs: [{ name: "day", label: "Which day", type: "day", required: true }] } as unknown as Recipe);
  expect(r.inputs[0]?.type).toBe("day");
  expect(resolveInputs(r, { day: "2027-01-31" })).toEqual({ day: "2027-01-31" });
  for (const day of ["2027-02-30", "tomorrow", "31-01-2027"]) expect(() => resolveInputs(r, { day })).toThrow("Which day must be a day, like 2027-01-31.");
});

it("reads the time that is said in a recipe's name", () => {
  expect(saidSchedule("My finished to-dos, every Friday", "08:30")).toEqual({ kind: "days", at: "08:30", days: [5] });
  expect(saidSchedule("Bins on Tuesdays and Fridays", "08:30")).toEqual({ kind: "days", at: "08:30", days: [2, 5] });
  expect(saidSchedule("Every weekday morning", "08:30")).toEqual({ kind: "weekdays", at: "08:30" });
  expect(saidSchedule("Tidy up every evening", "08:30")).toEqual({ kind: "daily", at: "18:00" });
  expect(saidSchedule("Friday’s notes", "08:30")).toBeUndefined();
  expect(saidSchedule("My notes", "08:30")).toBeUndefined();
});

it("says a step on one line, with its values in words", () => {
  const fields = fieldsOf({ type: "object", required: ["items"], properties: { items: {}, text: { type: "string" }, since: { type: "number", description: "in milliseconds" }, pin: { type: "boolean" }, deep: { type: "object" } } });
  const w = { inputs: [{ name: "page", label: "Which page" }], steps: ["Find", "Write"] };
  expect(stepLine({ input: { items: "{{steps.0.output.todos}}", since: "{{weekAgoMs}}", text: "See {{page}}\n\nok", deep: { a: 1 } }, ask: true }, 1, fields, w)).toBe("Items: the to-dos step 1 finds · Text: See [Which page] ok · Since: a week ago · Asks you first");
  expect(stepLine({ input: null }, 0, null, w)).toBe("");
});
