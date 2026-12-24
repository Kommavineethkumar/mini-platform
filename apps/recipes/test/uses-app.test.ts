// Labs, "Recipes for the app you're in": which recipes use an app, by its actions and never by their words, in which order, and
// the launcher's screen of them. With the switch off the launcher's list of recipes is what it was.
import { checkLauncherScreen, launcherActionAllowed, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { BUILTIN, KEY, type Recipe } from "../src/core";
import { HERE_ROWS, hereScreen } from "../src/launcherScreen";
import { lastRunByHand, recipesUsing, usesOneOf } from "../src/usesApp";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser", OWN = "dev.mini.recipes";
const action = (id: string, appId: string, appName: string) => ({ id, appId, appName, sideEffect: "none" });
const ACTIONS = [
  action("notes.create.v1", NOTES, "Notes"), action("notes.search.v1", NOTES, "Notes"),
  action("browser.read.v1", BROWSER, "Browser"), action("notesy.make.v1", "dev.x.notesy", "Notesy"),
  action("recipes.text.list.v1", OWN, "Recipes"), action("agent.ask.v1", "dev.mini.agent", "Agent"),
];
const recipe = (id: string, o: Partial<Recipe> = {}): Recipe => {
  const steps = o.steps ?? [];
  return { id, title: id, description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps, apps: [], actions: steps.map((s) => s.action), mode: "ask", ...o };
};
const step = (a: string) => ({ action: a });
const uses = (r: Recipe, appId: string, actions: Parameters<typeof recipesUsing>[0]["actions"] = ACTIONS) => recipesUsing({ recipes: [r], actions, recent: null }, appId).length === 1;

describe("which app a recipe uses", () => {
  it("goes by its steps' actions, not by its words, its category or the apps it says it uses", () => {
    expect(uses(recipe("a", { steps: [step("notes.create.v1")] }), NOTES)).toBe(true);
    expect(uses(recipe("a", { steps: [step("notes.create.v1")] }), BROWSER)).toBe(false);
    expect(uses(recipe("a", { title: "Notes and Browser", description: "Uses notes.create.v1", category: "notes", apps: [NOTES] }), NOTES)).toBe(false);
  });

  it("counts what a recipe lets the agent use, with patterns, but only where a part is for the agent", () => {
    expect(uses(recipe("a", { prompt: "Tidy up", actions: ["notes.*"] }), NOTES)).toBe(true);
    // "notes.*" is not "notesy.make.v1".
    expect(uses(recipe("a", { prompt: "Tidy up", actions: ["notes.*"] }), "dev.x.notesy")).toBe(false);
    expect(uses(recipe("a", { prompt: "Tidy up", actions: ["notes.search.v1"] }), NOTES)).toBe(true);
    expect(uses(recipe("a", { prompt: "  ", steps: [step("browser.read.v1")], actions: ["browser.read.v1", "notes.*"] }), NOTES)).toBe(false);
  });

  it("leaves out an app that is not known, and a step its own list does not allow", () => {
    expect(uses(recipe("a", { steps: [step("gone.make.v1")] }), "dev.x.gone")).toBe(false);
    expect(uses(recipe("a", { steps: [step("notes.create.v1")] }), NOTES, [])).toBe(false);
    expect(uses(recipe("a", { steps: [step("notes.create.v1")] }), "")).toBe(false);
    expect(uses(recipe("a", { steps: [step("notes.create.v1")], actions: [] }), NOTES)).toBe(false);
    expect(usesOneOf(recipe("a", { prompt: "x", actions: ["notes.*"] }), new Set())).toBe(false);
  });

  it("never counts Recipes' own actions", () => {
    expect(uses(recipe("a", { steps: [step("recipes.text.list.v1")] }), OWN)).toBe(false);
  });

  it("finds ready-made ones by the app they really use", () => {
    const actions = [...new Set(BUILTIN.flatMap((b) => b.steps.map((s) => s.action)))].map((id) => action(id, `dev.mini.${id.split(".")[0]}`, "x"));
    const ids = (app: string) => recipesUsing({ recipes: BUILTIN, actions, recent: [] }, app).map((u) => u.recipe.id);
    expect(ids(BROWSER)).toContain("tabs-to-note");
    expect(ids(NOTES)).toContain("tabs-to-note");
    expect(ids(NOTES)).not.toContain("tidy-folder");
  });
});

describe("the order", () => {
  const mk = (id: string, o: Partial<Recipe> = {}) => recipe(id, { steps: [step("notes.create.v1")], ...o });
  it("is the ones run last first, then one's own, then ready-made ones, then those that need an app that is not here", () => {
    const recipes = [mk("made-missing", { builtin: true, apps: ["dev.x.gone"] }), mk("made", { builtin: true }), mk("mine-missing", { apps: ["dev.x.gone"] }), mk("mine"), mk("older", { builtin: true }), mk("newer", { apps: ["dev.x.gone"] })];
    const recent = [{ recipeId: "older", status: "ok", at: 5 }, { recipeId: "newer", status: "error", at: 9 }, { recipeId: "mine", status: "skipped", at: 99 }];
    expect(recipesUsing({ recipes, actions: ACTIONS, recent }, NOTES).map((u) => u.recipe.id)).toEqual(["newer", "older", "mine", "made", "mine-missing", "made-missing"]);
  });

  it("reads kept runs in any order and passes over what is not one", () => {
    expect([...lastRunByHand([{ recipeId: "a", at: 1, status: "ok" }, null, 7, { recipeId: "a", at: 3, status: "ok" }, { recipeId: "b" }, { at: 3 }, { recipeId: "a", at: 2, status: "ok" }])]).toEqual([["a", 3]]);
    for (const no of [null, undefined, "x", {}]) expect(lastRunByHand(no).size).toBe(0);
  });
});

type Screen = { title?: string; search?: string; items?: LauncherItem[]; sections?: { title?: string; items: LauncherItem[] }[]; empty?: { title: string; text: string } };
const checked = (answer: unknown): Screen => {
  expect(checkLauncherScreen(answer)).toBeNull();
  const s = answer as Screen;
  for (const a of rows(s).flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};
const rows = (s: Screen) => s.items ?? s.sections?.flatMap((x) => x.items) ?? [];
const many = (n: number) => Array.from({ length: n }, (_, i) => recipe(`r${i}`, { steps: [step("notes.create.v1")], builtin: i % 2 === 1 }));

describe("the screen", () => {
  it("shows a few, marks the ready-made ones, and says what one still needs", () => {
    const s = checked(hereScreen({ recipes: [recipe("mine", { steps: [step("notes.create.v1")] }), recipe("made", { steps: [step("notes.create.v1")], builtin: true, apps: ["dev.x.gone"] })], actions: ACTIONS, recent: [{ recipeId: "made", status: "ok", at: 1 }] }, NOTES));
    expect(s.sections?.map((x) => [x.title, x.items.map((i) => i.id)])).toEqual([["Run lately", ["made"]], ["Others", ["mine"]]]);
    expect(rows(s).map((i) => i.tags?.map((t) => t.text))).toEqual([["Needs Gone", "Ready-made"], []]);
    // Return opens it in Recipes, with its questions there: it never runs from here by itself.
    for (const i of rows(s)) expect(i.actions?.[0]).toMatchObject({ do: "open", view: "main", params: { recipeId: i.id } });
    expect(s.search).toBeUndefined();
  });

  it("has a way to all of them when there are more, and looks through all of them while typing", () => {
    const from = { recipes: many(12), actions: ACTIONS, recent: [] };
    const s = checked(hereScreen(from, NOTES));
    expect(rows(s)).toHaveLength(HERE_ROWS + 1);
    const last = rows(s).at(-1);
    expect(last).toMatchObject({ title: "See all 12", actions: [{ do: "screen", action: "recipes.launcher.recipes.v1", input: { app: NOTES, all: true } }] });
    const all = checked(hereScreen(from, NOTES, { all: true }));
    expect(all.title).toBe("All recipes for Notes");
    expect(rows(all)).toHaveLength(12);
    expect(s.search).toBe("app");
    const found = checked(hereScreen(from, NOTES, { query: "r11" }));
    expect(rows(found).map((i) => i.id)).toEqual(["r11"]);
    expect(found.search).toBe("app");
    expect(rows(checked(hereScreen(from, NOTES, { query: "zzz" })))).toEqual([]);
    expect(rows(checked(hereScreen({ ...from, recipes: many(HERE_ROWS) }, NOTES))).map((i) => i.id)).not.toContain("all:recipes");
  });

  it("says so when nothing uses the app, whatever the app is called", () => {
    expect(checked(hereScreen({ recipes: many(2), actions: ACTIONS, recent: [] }, BROWSER)).empty).toEqual({ title: "No recipe uses Browser yet", text: "Open Recipes to make one with what Browser can do." });
    const odd = "漢\n".repeat(300);
    checked(hereScreen({ recipes: many(12), actions: [action("notes.create.v1", NOTES, odd)], recent: [] }, NOTES));
    checked(hereScreen({ recipes: many(12), actions: [action("notes.create.v1", NOTES, odd)], recent: [] }, NOTES, { all: true }));
    checked(hereScreen({ recipes: [], actions: [], recent: [] }, "."));
  });
});

describe("the action", () => {
  const actions = ACTIONS.map((a) => ({ ...a }));
  it("answers as before with the switch off, and reads nothing more", async () => {
    const off = fakeCtx({ actions }), plain = fakeCtx({ actions });
    const a = await worker["recipes.launcher.recipes.v1"]({ app: NOTES, all: true, query: "x" }, off.ctx);
    const b = await worker["recipes.launcher.recipes.v1"](undefined, plain.ctx);
    expect(a).toEqual(b);
    expect(off.caps).toEqual(plain.caps);
  });

  it("answers for the app with it on, runs nothing and keeps nothing about where the person was", async () => {
    const { ctx, caps, store, invoked } = fakeCtx({ actions });
    (ctx as { settings: unknown }).settings = { labsRecipesHere: true };
    await ctx.cap("storage.kv", "set", { key: KEY.recent, value: [{ recipeId: "tabs-to-note", status: "ok", at: 9 }] });
    const before = [...store];
    caps.length = 0;
    const s = checked(await worker["recipes.launcher.recipes.v1"]({ app: NOTES }, ctx));
    expect(rows(s)[0]).toMatchObject({ id: "tabs-to-note", tags: [{ text: "Ready-made" }] });
    expect(invoked).toEqual([]);
    expect([...store]).toEqual(before);
    expect(caps.filter((c) => /set|delete|run/.test(c.op))).toEqual([]);
    // Without an app it is the whole list, as "Search recipes" asks for it.
    expect(rows(await worker["recipes.launcher.recipes.v1"](undefined, ctx) as Screen)).toHaveLength(BUILTIN.length);
  });
});
