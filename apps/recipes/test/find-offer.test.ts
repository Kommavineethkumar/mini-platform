// `recipes.find.v1` and `recipes.offer.v1`: a ready-made recipe found by what a person says, and offered filled in. Neither saves or runs anything.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { BUILTIN } from "../src/core";
import { findRecipes, whatOf } from "../src/find";
import { readInputs, readRoutineStart } from "../src/offer";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const first = (want: string) => findRecipes(BUILTIN, want, 3)[0];

describe("finding a recipe in ordinary words", () => {
  it.each([
    ["every Friday put my week in one note", "weekly-wrap-up"],
    ["tidy my Downloads now and then", "tidy-folder"],
    ["tidy up my downloads folder", "tidy-folder"],
    ["clean up my desktop", "tidy-folder"],
    ["when I finish a Board task add it to my log", "daily-log"],
    ["whenever a task is done, write a line in my daily log", "daily-log"],
    ["get ready for a meeting", "meeting-ready"],
    ["bills due this week", "bills-next-week"],
    ["back up notes", "backup-notes"],
    ["please back up my notes every Sunday at 18:00", "backup-notes"],
    ["open to-dos", "open-todos"],
    ["save my open tabs", "tabs-to-note"],
    ["tell me when a page changes", "watch-page"],
    ["find large files", "big-old-files"],
    ["every weekday at 9 open my usual pages", "open-my-pages"],
  ])("“%s” finds %s first", (want, id) => { expect(first(want)?.recipe.id).toBe(id); });
  it("finds nothing for what no recipe does, and for words that only say when", () => {
    for (const want of ["order pizza", "book flights to Rome", "track my water intake", "knit a scarf", "every Friday at 5 pm"]) expect(findRecipes(BUILTIN, want, 3), want).toEqual([]);
  });
  it("takes such a word as it is when it is all there is", () => {
    expect(first("start")?.recipe.title).toMatch(/^Start/);
  });
  it("says whether every word that matters was found", () => {
    expect(first("back up notes")?.match).toBe("all");
    expect(first("clean up my desktop")?.match).toBe("some");
    expect(whatOf("Every Friday, back up my notes at 17:00")).toBe("back up my notes");
  });
});

describe("the two actions", () => {
  it("are declared as reads, and call no other app and write nothing", async () => {
    const f = fakeCtx();
    const found = await worker["recipes.find.v1"]({ want: "tidy my downloads", limit: 1 }, f.ctx);
    expect(found.recipes).toHaveLength(1);
    expect(found.recipes[0]).toMatchObject({
      id: "tidy-folder", match: "all", runsAsIs: false, usesAgent: false, suggested: { daily: "17:00", days: [5], words: "Every Friday at 17:00" },
      inputs: [{ name: "folder", label: "Folder", type: "folder", required: true }, { name: "by", type: "choice", options: ["Kind", "Month", "Kind and month"], default: "Kind" }],
    });
    await worker["recipes.offer.v1"]({ recipeId: "tidy-folder", inputs: { folder: "Downloads" }, daily: "17:00", days: [5] }, f.ctx);
    expect(f.invoked).toEqual([]);
    expect(f.caps.filter((c) => c.op !== "get" && c.op !== "getPrefix" && c.op !== "list" && c.op !== "getMany")).toEqual([]);
    for (const id of ["recipes.find.v1", "recipes.offer.v1"]) expect(manifest.actions.find((a) => a.id === id)?.sideEffect).toBe("none");
    await expect(worker["recipes.find.v1"]({ want: " " }, f.ctx)).rejects.toThrow("want is required");
    await expect(worker["recipes.offer.v1"]({ recipeId: "nope" }, f.ctx)).rejects.toThrow("There is no recipe “nope”");
  });
  it("finds the person's own recipes, and not one they hid", async () => {
    const f = fakeCtx();
    f.store.set("recipe:water", { id: "water", title: "Track my water", description: "Writes down a glass.", icon: "note", category: "notes", inputs: [], prompt: "", steps: [], apps: [], actions: [], mode: "ask" });
    f.store.set("hidden", ["tidy-folder"]);
    const own = (await worker["recipes.find.v1"]({ want: "track my water intake" }, f.ctx)).recipes.map((r) => r.id);
    const hidden = (await worker["recipes.find.v1"]({ want: "tidy my downloads" }, f.ctx)).recipes.map((r) => r.id);
    expect([own[0], hidden.includes("tidy-folder")]).toEqual(["water", false]);
  });
  it("offers a routine on a schedule: what it does, when, what is filled and the way to open it", async () => {
    const out = await worker["recipes.offer.v1"]({ recipeId: "tidy-folder", inputs: { folder: "Downloads" }, daily: "17:00", days: [5] }, fakeCtx().ctx);
    expect(out).toMatchObject({
      title: "Tidy a folder", does: "Moves the loose files in a folder into folders by kind or by month.", when: "Every Friday at 17:00",
      filled: [{ label: "Folder", value: "Downloads" }, { label: "Sort by", value: "Kind" }], toFill: [], leftOut: [],
      open: { app: "dev.mini.recipes", view: "main", params: { recipeId: "tidy-folder", inputs: { folder: "Downloads" }, routine: { schedule: { kind: "days", at: "17:00", days: [5] } } } },
    });
    expect(out.text).toContain("Nothing is saved or run yet.");
  });
  it("offers one that starts on an event, with its answer taken from what happened", async () => {
    const out = await worker["recipes.offer.v1"]({ recipeId: "daily-log", triggerOnEvent: "teamboard.task.done" }, fakeCtx().ctx);
    expect(out).toMatchObject({ when: "When a task is done", filled: [{ label: "What to write down", value: "what the task is called" }], toFill: [] });
    expect(out.open.params.routine).toEqual({ event: "teamboard.task.done", eventInputs: { text: "title" } });
    const f = fakeCtx();
    await expect(worker["recipes.offer.v1"]({ recipeId: "daily-log", triggerOnEvent: "notes.updated" }, f.ctx)).rejects.toThrow("There is no event");
    await expect(worker["recipes.offer.v1"]({ recipeId: "daily-log", triggerOnEvent: "teamboard.task.done", daily: "09:00" }, f.ctx)).rejects.toThrow("not both");
  });
  it("leaves what does not fit to the person, and says why", async () => {
    const out = await worker["recipes.offer.v1"]({ recipeId: "tidy-folder", inputs: { folder: "/home/me/Downloads", by: "Size", colour: "red" } }, fakeCtx().ctx);
    expect(out.toFill).toEqual(["Folder"]);
    expect(out.leftOut).toEqual(["colour: this recipe does not ask for it.", "Folder must be a folder inside the workspace, like docs/plans.", "Sort by must be one of: Kind, Month, Kind and month."]);
    expect(out.open.params).toEqual({ recipeId: "tidy-folder", inputs: {} });
    expect(out).not.toHaveProperty("when");
    expect(out.text).toContain("They still fill in: Folder.");
  });
});

describe("the view params", () => {
  it("are taken field by field; what is not a schedule, an event or text is dropped", () => {
    expect(readRoutineStart(undefined)).toBeUndefined();
    expect(readRoutineStart("daily")).toBeUndefined();
    expect(readRoutineStart({})).toEqual({});
    expect(readRoutineStart({ label: "My\n week", schedule: { kind: "days", at: "17:00", days: [5], extra: 1 }, enabled: true, allow: ["x"] })).toEqual({ label: "My week", schedule: { kind: "days", at: "17:00", days: [5] } });
    expect(readRoutineStart({ schedule: { kind: "daily", at: "25:00" }, event: "made.up" })).toEqual({});
    expect(readRoutineStart({ event: "teamboard.task.done", eventInputs: { text: "title", n: 4 } })).toEqual({ event: "teamboard.task.done", eventInputs: { text: "title" } });
    expect(readInputs({ a: "x", b: 2, c: { d: 1 } })).toEqual({ a: "x", b: "2" });
  });
});
