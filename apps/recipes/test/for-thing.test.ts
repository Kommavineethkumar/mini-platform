// "Run on this" (src/forThing.ts) and the two input types it needs: what another app hands over is checked field by field, the
// recipes that can take it come best first, and a note or a folder survives saving, a recipe file and a recipe note.
import { describe, expect, it } from "vitest";
import { parseRecipeNote, recipeNoteText } from "@mini/sdk/runs";
import { BUILTIN, type Recipe, type RecipeInput, folderPath, resolveInputs, validateRecipe } from "../src/core";
import { inputFor, inputsWith, readForThing, recipesFor, starterFor } from "../src/forThing";
import { fileDefaults, makeRecipeFile, readRecipeFile } from "../src/recipeFile";

const WS = "$".concat("{workspace}");
const input = (type: RecipeInput["type"], o: Partial<RecipeInput> = {}): RecipeInput => ({ name: type, label: type, type, ...o });
const recipe = (id: string, inputs: RecipeInput[], o: Partial<Recipe> = {}): Recipe => ({ id, title: id, description: "", icon: "wand", category: "other", inputs, prompt: "Go", steps: [], apps: [], actions: [], mode: "ask", ...o });
const NOTE = { kind: "note", title: "Plan", value: "n_1" } as const;

describe("what is handed over", () => {
  it("reads each kind from its own field, and nothing else of it", () => {
    expect(readForThing({ kind: "note", id: "n_1", title: "Plan", text: "secret", url: "https://x.example" })).toEqual(NOTE);
    expect(readForThing({ kind: "page", url: " https://a.example/b?c ", title: "A" })).toEqual({ kind: "page", title: "A", value: "https://a.example/b?c" });
    expect(readForThing({ kind: "file", path: "docs/a.md" })).toEqual({ kind: "file", title: "a.md", value: "docs/a.md" });
    expect(readForThing({ kind: "folder", path: "docs/plans/", title: "" })).toEqual({ kind: "folder", title: "plans", value: "docs/plans" });
    expect(readForThing({ kind: "folder", path: "", title: "Workspace" })?.value).toBe("."); // Files' name for the workspace itself
    expect(readForThing({ kind: "file", path: `${WS}/docs/a.md`, title: "a.md" })?.value).toBe("docs/a.md"); // as Files writes it
    expect(readForThing({ kind: "folder", path: WS, title: "Workspace" })?.value).toBe(".");
    expect(readForThing({ kind: "event", id: "ev_1", title: "Standup" })?.kind).toBe("event");
  });
  it("ignores what is not a thing it knows, or does not say where it is", () => {
    for (const raw of [undefined, null, "note", [], {}, { kind: "song", id: "x" }, { kind: "note" }, { kind: "note", id: "a b" }, { kind: "note", id: 4 }, { kind: "page", url: "javascript:alert(1)" }, { kind: "page", url: "file:///etc/passwd" },
      { kind: "page", url: `https://a.example/${"x".repeat(5000)}` }, { kind: "file", path: "../../etc/passwd" }, { kind: "file", path: "/etc/passwd" }, { kind: "file", path: "" }, { kind: "folder", path: "a/../../b" }, { kind: "folder" }, { kind: "folder", path: "C:\\x" }])
      expect(readForThing(raw), JSON.stringify(raw)?.slice(0, 60)).toBeNull();
  });
  it("cuts a long name and takes out what can't be seen in it", () => {
    expect(readForThing({ kind: "note", id: "n_1", title: `A\n\u202eB ${"x".repeat(400)}` })?.title).toMatch(/^A B x{196}$/);
    expect(readForThing({ kind: "note", id: "n_1", title: 5 })?.title).toBe("This note");
  });
});

describe("which recipes take it", () => {
  it("goes by the type of input, a required one first", () => {
    const r = recipe("r", [input("url"), input("note", { name: "other" }), input("note", { name: "main", required: true })]);
    expect(inputFor(r, NOTE)?.name).toBe("main");
    expect(inputsWith(r, NOTE)).toEqual({ main: "n_1" });
    expect(inputsWith(recipe("t", [input("text")]), NOTE)).toBeUndefined();
  });
  it("puts what is ready to run first, then yours before Mini's, and what needs a missing app last", () => {
    const list = [
      recipe("gone", [input("note")], { apps: ["com.example.gone"] }), recipe("mini", [input("note")], { builtin: true }), recipe("no", [input("path")]),
      recipe("asks", [input("note"), input("text", { required: true })]), recipe("yours", [input("note")]),
    ];
    expect(recipesFor(list, NOTE, new Set(["dev.mini.notes"])).map((r) => r.id)).toEqual(["yours", "mini", "asks", "gone"]);
  });
  it("finds Mini's own recipes for a page, a file, a task and an event", () => {
    const ids = (raw: unknown) => { const t = readForThing(raw); return t ? recipesFor(BUILTIN, t, new Set()).map((r) => r.id) : null; };
    expect(ids({ kind: "page", url: "https://a.example" })).toEqual(["summarise-page", "watch-page"]);
    expect(ids({ kind: "file", path: "a.ts" })).toEqual(["copy-file-today", "review-file"]);
    expect(ids({ kind: "event", id: "me:e@2026-12-24" })).toEqual(["meeting-ready", "meeting-reminder", "meeting-follow-up"]);
    expect(ids({ kind: "task", id: "tsk_1" })).toEqual(["task-next-week", "task-focus", "task-note"]);
  });
  it("Make one starts with an input the thing fits, and could be saved once it has a name", () => {
    for (const kind of ["note", "page", "file", "folder", "task", "event"] as const) {
      const start = starterFor({ ...NOTE, kind });
      const made = validateRecipe({ ...start, title: "Mine" });
      expect(made.prompt).toContain(`{{${made.inputs[0]?.name}}}`);
      expect(inputsWith(made, { ...NOTE, kind })).toBeDefined();
    }
  });
});

describe("note and folder inputs", () => {
  const r = recipe("r", [input("note", { label: "Note", required: true }), input("folder", { label: "Folder" })]);
  it("a run takes a note's id and a folder inside the workspace, and refuses anything else in words", () => {
    expect(resolveInputs(r, { note: "n_1", folder: "docs/plans/" })).toEqual({ note: "n_1", folder: "docs/plans" });
    expect(resolveInputs(r, { note: "n_1" })).toEqual({ note: "n_1", folder: "" });
    expect(() => resolveInputs(r, {})).toThrow("Note is required.");
    expect(() => resolveInputs(r, { note: "my plan" })).toThrow("Note must be one of your notes. Choose it from the list.");
    for (const folder of ["../x", "a/../../b", "/etc", "C:/x", "a\\b"]) expect(() => resolveInputs(r, { note: "n_1", folder }), folder).toThrow("Folder must be a folder inside the workspace, like docs/plans.");
  });
  it("names the workspace itself one way", () => {
    expect([".", "./", `${WS}`, `${WS}/`, `${WS}/docs`, "docs//a/."].map(folderPath)).toEqual([".", ".", ".", ".", "docs", "docs/a"]);
  });
  it("keep their type when saved, in a recipe note and in a recipe file; a note chosen in advance stays out of the file", () => {
    const mine = validateRecipe({ ...r, inputs: [input("note", { label: "Note", required: true, default: "n_9" }), input("folder", { label: "Folder", default: "docs" })] });
    expect(mine.inputs.map((i) => i.type)).toEqual(["note", "folder"]);
    const back = parseRecipeNote(recipeNoteText(mine));
    expect(back.problems).toEqual([]);
    expect(back.recipe.inputs).toMatchObject([{ name: "note", type: "note", required: true, default: "n_9" }, { name: "folder", type: "folder", default: "docs" }]);
    const file = makeRecipeFile(mine, { defaults: true });
    expect(file.text).not.toContain("n_9");
    expect(file.left).toEqual(["The note chosen for “Note”, which is yours alone. Whoever opens the file picks one of theirs."]);
    expect(fileDefaults(mine)).toEqual([{ label: "Folder", value: "docs" }]);
    expect(readRecipeFile(file.text).recipe.inputs).toMatchObject([{ type: "note", required: true }, { type: "folder", default: "docs" }]);
  });
});
