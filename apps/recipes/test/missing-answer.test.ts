import { describe, expect, it } from "vitest";
import type { Recipe, RecipeInput } from "../src/core";
import { wrongAnswer } from "../src/missingAnswer";

const recipe = (...inputs: Partial<RecipeInput>[]): Recipe => ({
  id: "r", title: "R", description: "", icon: "wand", category: "notes", prompt: "", mode: "ask", steps: [], actions: [], apps: [],
  inputs: inputs.map((i, n) => ({ name: `i${n}`, label: `L${n}`, type: "text" as const, ...i })),
});

describe("wrongAnswer", () => {
  it("is nothing when the recipe can run", () => {
    expect(wrongAnswer(recipe({ required: true }, {}), { i0: "x" })).toBeNull();
    expect(wrongAnswer(recipe({ required: true, default: "d" }), { i0: "" })).toBeNull();
  });
  it("names the first empty answer that is needed, by what to do there", () => {
    expect(wrongAnswer(recipe({}, { required: true }, { required: true }), { i1: "  " })).toEqual({ name: "i1", says: "Fill this in first." });
    expect(wrongAnswer(recipe({ type: "folder", required: true }), {})).toEqual({ name: "i0", says: "Choose a folder first." });
    expect(wrongAnswer(recipe({ type: "event", required: true }), {})?.says).toBe("Choose an event first.");
  });
  it("keeps the words of a value a run refuses", () => {
    expect(wrongAnswer(recipe({ type: "url", label: "Page" }), { i0: "not one" })).toEqual({ name: "i0", says: "Page must be a web address (https://…)." });
  });
});
