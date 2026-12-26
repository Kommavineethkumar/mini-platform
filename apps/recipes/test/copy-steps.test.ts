// "Copy steps" puts a recipe's steps on the clipboard as a numbered list, with the agent's part last.
import { describe, expect, it } from "vitest";
import { BUILTIN, type Recipe } from "../src/core";
import { stepsText } from "../src/ui/parts";

const base = BUILTIN[0] as Recipe;
describe("Copy steps", () => {
  it("numbers each step and says which ask first", () => {
    const r: Recipe = { ...base, title: "Morning", prompt: "", steps: [{ action: "a.one", label: "Open the inbox" }, { action: "b.two", ask: true }] as Recipe["steps"] };
    expect(stepsText(r)).toBe("Morning\n1. Open the inbox\n2. Two (b) (asks you first)");
  });
  it("adds the agent's part last, and is empty with nothing to copy", () => {
    expect(stepsText({ ...base, title: "T", steps: [], prompt: "Do it" })).toBe("T\n1. Mini's agent does the rest");
    expect(stepsText({ ...base, steps: [], prompt: " " })).toBe("");
  });
});
