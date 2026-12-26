import { describe, expect, it } from "vitest";
import { BUILTIN, type Recipe } from "../src/core";
import { KEPT_DAYS } from "../src/undo";
import { differences, earlierVersions, inWords } from "../src/versions";

const NOW = 1_790_000_000_000, DAY = 86_400_000;
const recipe = (o: Partial<Recipe> = {}): Recipe => ({ id: "mine", title: "Mine", description: "", icon: "wand", category: "notes", mode: "ask", prompt: "Do it", inputs: [], steps: [], apps: [], actions: [], ...o });
const kept = (o: Partial<Recipe>, keptAt: number, k: object = {}) => ({ id: "mine", recipe: recipe(o), keptAt, by: "you", kind: "replaced", ...k });

describe("earlier versions", () => {
  it("are latest first, each with when, who changed it and what differs from now", () => {
    const l = earlierVersions(recipe({ prompt: "Third" }), [kept({ title: "Old", prompt: "First" }, NOW - 2 * DAY), kept({ prompt: "Second" }, NOW - DAY, { by: "agent" })], NOW);
    expect(l.map((v) => [v.recipe.prompt, v.replaced, v.differs])).toEqual([
      ["Second", { at: NOW - DAY, by: "agent" }, ["what the agent does"]],
      ["First", { at: NOW - 2 * DAY, by: "you" }, ["title", "what the agent does"]],
    ]);
  });
  it("leave out what is the same as now or as a later one, another recipe's, deletes, what is past its days, and anything malformed", () => {
    const l = earlierVersions(recipe(), [
      kept({}, NOW - 1), kept({ prompt: "A" }, NOW - 2), kept({ prompt: "A" }, NOW - 3), kept({ prompt: "B" }, NOW - 4, { id: "other" }), kept({ prompt: "C" }, NOW - 5, { kind: "deleted" }),
      kept({ prompt: "D" }, NOW - (KEPT_DAYS + 1) * DAY), { id: "mine", kind: "replaced", keptAt: NOW, recipe: { title: 3 } }, null, "x",
    ], NOW);
    expect(l.map((v) => v.recipe.prompt)).toEqual(["A"]);
  });
  it("a recipe that came with Mini can go back to how it came, once it was changed", () => {
    const b = BUILTIN[0];
    if (!b) throw new Error("no built-in recipe");
    expect(earlierVersions({ ...b, builtin: true }, [], NOW)).toEqual([]);
    const [v] = earlierVersions({ ...b, builtin: true, title: "My way", updatedAt: 5 }, [], NOW);
    expect(v).toMatchObject({ recipe: { title: b.title }, differs: ["title"] });
    expect(v?.replaced).toBeUndefined();
  });
  it("says every part a person can change", () => {
    const other = recipe({ title: "T", description: "D", prompt: "P", mode: "read", icon: "mail", category: "team", actions: ["notes.create.v1"], inputs: [{ name: "a", label: "A", type: "text" }], steps: [{ action: "notes.create.v1", input: {} }] });
    expect(inWords(differences(recipe(), other))).toBe("title, description, what the agent does, mode, inputs, steps, the actions it may use, category and icon");
    expect(inWords(["mode"])).toBe("mode");
  });
});
