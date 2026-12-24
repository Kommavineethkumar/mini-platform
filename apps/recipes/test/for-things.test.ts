// "Run a recipe on these": what is taken from another app, which recipes take all of it and how, each run's inputs, and the words.
import { describe, expect, it } from "vitest";
import { type Recipe, type RecipeInput, resolveInputs, validateRecipe } from "../src/core";
import { recipesFor } from "../src/forThing";
import { addsToOneNote, leftLine, readForThings, recipesForAll, starterForAll, thingItems, thingsWords, wayFor } from "../src/forThings";
import { ROOT, withIntentThing } from "../src/ui/intentThing";

const input = (name: string, type: RecipeInput["type"], more: Partial<RecipeInput> = {}): RecipeInput => ({ name, label: name, type, required: true, ...more });
const recipe = (id: string, inputs: RecipeInput[], more: Partial<Recipe> = {}): Recipe =>
  ({ id, title: id, description: "", icon: "wand", category: "other", mode: "ask", prompt: "", apps: [], actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }], inputs, ...more });
const note = (n: number) => ({ kind: "note", id: `n_${n}`, title: `Note ${n}` });
const file = (path: string) => ({ kind: "file", path, title: path });
const read = (things: unknown[], left?: unknown) => { const p = readForThings({ things, left }); if (!p) throw new Error("nothing read"); return p; };

describe("what another app hands over", () => {
  it("keeps each thing once, in order, and counts what is not one", () => {
    const p = read([note(2), note(1), note(2), { kind: "song", id: "x" }, { kind: "file", path: "../up" }, null], [{ why: "private", n: 2 }, { why: "shared", n: -1 }, { why: "because", n: 3 }, "x"]);
    expect(p.things.map((t) => t.value)).toEqual(["n_2", "n_1"]);
    expect(p.left).toEqual([{ why: "private", n: 2 }, { why: "elsewhere", n: 3 }]);
    expect(leftLine(p.left)).toBe("2 are private, so they were left out. 3 are not where a recipe can read them.");
    for (const bad of [null, [], {}, { things: "x" }, { things: [] }, { things: [{ kind: "song" }] }]) expect(readForThings(bad)).toBeNull();
  });
  it("takes at most 50 and says how many more there were", () => {
    const p = read(Array.from({ length: 63 }, (_, i) => note(i)), [{ why: "over", n: 2 }]);
    expect(p.things).toHaveLength(50);
    expect(leftLine(p.left)).toBe("15 more were picked. A recipe takes up to 50 at a time, so pick those again after this.");
  });
  it("comes from Files as an intent, each path checked as one alone is", () => {
    const sent = withIntentThing({ intent: "recipe.run", data: { kind: "several", title: "2 files", things: [{ kind: "file", path: `${ROOT}/a.md`, title: "a.md" }, { kind: "folder", path: "/etc", title: "etc" }], left: [{ why: "closed", n: 1 }] }, recipeId: "sneaky" }) as unknown as { forThings: unknown };
    expect(Object.keys(sent)).toEqual(["forThings"]);
    expect(readForThings(sent.forThings)).toEqual({ things: [{ kind: "file", value: "a.md", title: "a.md" }], left: [{ why: "closed", n: 1 }, { why: "elsewhere", n: 1 }] });
  });
});

describe("the recipes that take them", () => {
  const ONE = recipe("one", [input("note", "note"), input("tag", "text", { required: false })]);
  const MANY = recipe("many", [input("files", "path", { multiline: true })]);
  const AGENT = recipe("agent", [input("note", "note")], { prompt: "Read {{note}}" });
  const ASKS = recipe("asks", [input("note", "note")], { steps: [{ action: "notes.create.v1", label: "Send it", ask: true }] });
  const NEEDS = recipe("needs", [input("file", "path"), input("folder", "folder")]);
  const EITHER = recipe("either", [input("file", "path", { required: false }), input("folder", "folder", { required: false })]);
  const all = [NEEDS, EITHER, ASKS, AGENT, MANY, ONE];
  it("once for each when it takes one, in one run when it takes several, and never where a person must say yes each time", () => {
    const notes = read([note(1), note(2)]).things, files = read([file("a.md"), file("b.md")]).things;
    expect(wayFor(ONE, notes)).toEqual({ how: "each" });
    expect(wayFor(MANY, files)).toMatchObject({ how: "together", input: { name: "files" } });
    expect(wayFor(MANY, notes)).toBeNull();
    const n = recipesForAll(all, notes, new Set());
    expect(n.fits.map((f) => f.recipe.id)).toEqual(["one"]);
    expect(n.one.map((f) => [f.recipe.id, f.way.how === "one" && f.way.why])).toEqual([["agent", "Your agent does part of it."], ["asks", "“Send it” asks you first, at every run."]]);
    expect(recipesForAll(all, files, new Set()).fits.map((f) => f.recipe.id)).toEqual(["many", "either", "needs"]);
    expect(wayFor(recipe("focus", [input("note", "note")], { steps: [{ action: "focus.session.start.v1" }] }), notes)).toEqual({ how: "one", why: "Only one focus block runs at a time." });
    expect(recipesFor([MANY], files[0] as never, new Set())).toEqual([]); // one file alone is not offered an input for several
  });
  it("a mix is offered only what takes every kind, with none of them needed at each run", () => {
    const mix = read([file("a.md"), { kind: "folder", path: "docs", title: "docs" }]).things;
    expect(recipesForAll(all, mix, new Set()).fits.map((f) => f.recipe.id)).toEqual(["either"]);
    expect(thingItems(EITHER, {}, mix)).toEqual([
      { name: "a.md", value: "file a.md", inputs: { file: "a.md", folder: "" } }, { name: "docs", value: "folder docs", inputs: { file: "", folder: "docs" } },
    ]);
    expect(thingsWords(mix)).toBe("1 file and 1 folder");
    expect(starterForAll(mix).inputs.map((i) => [i.type, i.required])).toEqual([["path", false], ["folder", false]]);
  });
  it("says which step adds to the same note at every run, as Notes can't take all of those back", () => {
    const notes = read([note(1), note(2)]).things, adds = (title: string) => recipe("add", [input("note", "note")], { steps: [{ action: "notes.append.v1", label: "Log it", input: { title, text: "x" } }] });
    expect(addsToOneNote(adds("Log"), notes)).toBe("Log it");
    expect(addsToOneNote(adds("Log"), notes.slice(0, 1))).toBeUndefined();
    for (const title of ["About {{note}}", "{{ inputs.note }}", "{{steps.0.output.title}}"]) expect(addsToOneNote(adds(title), notes)).toBeUndefined();
  });
  it("an input for several is checked line by line, and kept only for text, files and addresses", () => {
    const of = (type: RecipeInput["type"], v: string) => resolveInputs(recipe("r", [input("many", type, { multiline: true })]), { many: v });
    expect(of("path", "a.md\nb.md")).toEqual({ many: "a.md\nb.md" });
    expect(() => of("path", "a.md\n../b.md")).toThrow("inside the workspace");
    expect(() => of("url", "https://a.example\nb.example")).toThrow("web address");
    expect(() => of("url", "")).toThrow("required");
    expect(validateRecipe(recipe("r", [input("a", "url", { multiline: true }), input("b", "note", { multiline: true })])).inputs.map((i) => i.multiline)).toEqual([true, undefined]);
  });
});
