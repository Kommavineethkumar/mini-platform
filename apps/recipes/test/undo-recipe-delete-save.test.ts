// Replay (agent.html#replay, "an inverse per action class"; round sixty-two left these out): deleting a recipe and saving
// over one now answer with Recipes' own way back. Recipes keeps the recipe as it was in its own storage for 30 days and the
// hint names only its id and times, never its text. A deleted recipe comes back only while no recipe has its id; an
// earlier version only while the recipe is as the save left it; only the person or whoever changed it may put it back.
import { describe, expect, it } from "vitest";
import type { Recipe } from "../src/core";
import { KEPT_DAYS, KEPT_VERSIONS, recipeRestoreProblem, undoRecipeDeleted, undoRecipeReplaced } from "../src/undo";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const AGENT = { kind: "agent", runId: "r1", appId: "dev.mini.agent" } as never;
const OTHER = { kind: "app", appId: "dev.mini.other" } as never;
const DAY = 24 * 60 * 60 * 1000;

const must = <T>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const later = () => new Promise((r) => setTimeout(r, 2)); // a later save has a later time, as it would outside a test
const recipe = { title: "Q3 check", mode: "ask", actions: ["notes.create.v1"], steps: [{ label: "save", action: "notes.create.v1", input: { text: "Q3 invoices vs budget" } }] };
const stored = (store: Map<string, unknown>, id: string) => store.get(`recipe:${id}`) as Recipe | undefined;
const keptKeys = (store: Map<string, unknown>) => [...store.keys()].filter((k) => k.startsWith("kept-recipe:"));

async function saved(actor: unknown = AGENT) {
  const c = fakeCtx({ actor: actor as never });
  const out = await worker["recipes.save.v1"]({ recipe: recipe as never }, c.ctx);
  return { ...c, recipe: out.recipe };
}

describe("the hints", () => {
  it("name the recipe and carry only its id and times", () => {
    expect(undoRecipeDeleted({ id: "q3", title: "Q3 check" }, 9)).toEqual({ action: "recipes.restore.v1", input: { id: "q3", keptAt: 9 }, title: "Put the recipe “Q3 check” back" });
    expect(undoRecipeReplaced({ id: "q3", title: "Q3 draft" }, { id: "q3", title: "Q3 check", updatedAt: 7 }, 9)).toEqual({
      action: "recipes.restore.v1", input: { id: "q3", keptAt: 9, expectedUpdatedAt: 7 }, title: "Put the recipe “Q3 draft” back as it was before",
    });
  });

  it("a way back is refused when nothing is kept for it, it is too old, the caller is someone else, or the recipe moved on", () => {
    const deleted = { id: "q3", recipe: {}, keptAt: 100, by: "agent", kind: "deleted" as const };
    const replaced = { ...deleted, kind: "replaced" as const };
    expect(recipeRestoreProblem(deleted, 100, undefined, "agent", { shown: false }, 200)).toBeNull();
    expect(recipeRestoreProblem(deleted, 100, undefined, "you", { shown: false }, 200)).toBeNull();
    expect(recipeRestoreProblem(null, 100, undefined, "you", { shown: false }, 200)?.code).toBe("not_found");
    expect(recipeRestoreProblem(deleted, 99, undefined, "you", { shown: false }, 200)?.code).toBe("not_found");
    expect(recipeRestoreProblem(deleted, 100, undefined, "you", { shown: false }, 100 + KEPT_DAYS * DAY + 1)?.message).toMatch(/more than 30 days ago/);
    expect(recipeRestoreProblem(deleted, 100, undefined, "app:dev.mini.other", { shown: false }, 200)?.code).toBe("forbidden");
    expect(recipeRestoreProblem(deleted, 100, undefined, "you", { shown: true }, 200)?.code).toBe("conflict");
    expect(recipeRestoreProblem(replaced, 100, 5, "you", { shown: true, updatedAt: 5 }, 200)).toBeNull();
    expect(recipeRestoreProblem(replaced, 100, 5, "you", { shown: true, updatedAt: 6 }, 200)?.code).toBe("conflict");
    expect(recipeRestoreProblem(replaced, 100, 5, "you", { shown: false }, 200)?.code).toBe("conflict");
    expect(recipeRestoreProblem(replaced, 100, undefined, "you", { shown: true, updatedAt: 5 }, 200)?.code).toBe("conflict");
  });
});

describe("deleting a recipe keeps it, and its way back puts it back as it was", () => {
  it("puts it back exactly, answers with deleting it again, and can't run twice", async () => {
    const { ctx, store, recipe: r } = await saved();
    const before = must(stored(store, r.id));
    const gone = await worker["recipes.delete.v1"]({ id: r.id }, ctx);
    expect(gone.deleted).toBe(true);
    const undo = must(gone.undo);
    expect(undo).toMatchObject({ action: "recipes.restore.v1", title: "Put the recipe “Q3 check” back" });
    expect(Object.keys(undo.input).sort()).toEqual(["id", "keptAt"]);
    expect(JSON.stringify(undo)).not.toContain("Q3 invoices");
    expect(stored(store, r.id)).toBeUndefined();

    const back = await worker["recipes.restore.v1"](undo.input as never, ctx);
    expect(stored(store, r.id)).toEqual(before);
    expect(back.recipe).toMatchObject({ id: r.id, title: "Q3 check" });
    expect(keptKeys(store)).toEqual([]);
    expect(must(back.undo)).toMatchObject({ action: "recipes.delete.v1", input: { id: r.id, expectedUpdatedAt: before.updatedAt } });
    await expect(worker["recipes.restore.v1"](undo.input as never, ctx)).rejects.toMatchObject({ code: "not_found" });

    // The put back's own way back deletes it again, and that delete keeps it once more.
    const again = await worker["recipes.delete.v1"](must(back.undo).input as never, ctx);
    expect(stored(store, r.id)).toBeUndefined();
    expect(must(again.undo).action).toBe("recipes.restore.v1");
  });

  it("leaves a recipe that took its id since alone", async () => {
    const { ctx, store, recipe: r } = await saved();
    const { undo } = await worker["recipes.delete.v1"]({ id: r.id }, ctx);
    store.set(`recipe:${r.id}`, { ...r, title: "Someone else's" });
    await expect(worker["recipes.restore.v1"](must(undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict", message: "A recipe with that id is there now, so nothing was put back." });
    expect(stored(store, r.id)?.title).toBe("Someone else's");
    expect(keptKeys(store)).toHaveLength(1);
  });

  it("only the person or whoever deleted it may put it back", async () => {
    const { ctx, recipe: r } = await saved(PERSON);
    const { undo } = await worker["recipes.delete.v1"]({ id: r.id }, ctx);
    await expect(worker["recipes.restore.v1"](must(undo).input as never, { ...ctx, actor: AGENT })).rejects.toMatchObject({ code: "forbidden" });
    await expect(worker["recipes.restore.v1"](must(undo).input as never, { ...ctx, actor: OTHER })).rejects.toMatchObject({ code: "forbidden" });
    expect((await worker["recipes.restore.v1"](must(undo).input as never, ctx)).recipe.id).toBe(r.id);
  });

  it("deleting a recipe that is not there keeps nothing and answers with none", async () => {
    const c = fakeCtx({ actor: AGENT });
    expect(await worker["recipes.delete.v1"]({ id: "nothing-here" }, c.ctx)).toEqual({ deleted: false });
    expect(keptKeys(c.store)).toEqual([]);
  });

  it("a kept recipe past 30 days can't be put back, and is let go of at the next change", async () => {
    const { ctx, store, recipe: r } = await saved();
    const { undo } = await worker["recipes.delete.v1"]({ id: r.id }, ctx);
    const key = `kept-recipe:${r.id}:${must(undo).input.keptAt}`;
    const oldAt = Date.now() - (KEPT_DAYS + 1) * DAY;
    store.delete(key);
    store.set(`kept-recipe:${r.id}:${oldAt}`, { id: r.id, recipe: r, keptAt: oldAt, by: "agent", kind: "deleted" });
    await expect(worker["recipes.restore.v1"]({ id: r.id, keptAt: oldAt } as never, ctx)).rejects.toMatchObject({ code: "not_found" });
    const other = (await worker["recipes.save.v1"]({ recipe: { ...recipe, title: "Other" } as never }, ctx)).recipe;
    await worker["recipes.delete.v1"]({ id: other.id }, ctx);
    expect(keptKeys(store).every((k) => k.startsWith(`kept-recipe:${other.id}:`))).toBe(true);
    expect(keptKeys(store)).toHaveLength(1);
  });

  it("a hidden built-in recipe shows again with its saved changes, only while it is still hidden", async () => {
    const c = fakeCtx({ actor: PERSON });
    const builtin = must((await worker["recipes.list.v1"]({}, c.ctx)).recipes.find((r) => r.builtin));
    await worker["recipes.save.v1"]({ recipe: { ...builtin, title: "My watch", builtin: true } as never }, c.ctx);
    const gone = await worker["recipes.delete.v1"]({ id: builtin.id }, c.ctx);
    const undo = must(gone.undo);
    expect(undo.title).toBe("Put the recipe “My watch” back");
    expect((await worker["recipes.list.v1"]({}, c.ctx)).recipes.some((r) => r.id === builtin.id)).toBe(false);

    const back = await worker["recipes.restore.v1"](undo.input as never, c.ctx);
    expect(back.recipe).toMatchObject({ id: builtin.id, title: "My watch", builtin: true });
    expect(back.undo).toBeUndefined();
    expect((await worker["recipes.list.v1"]({}, c.ctx)).recipes.find((r) => r.id === builtin.id)?.title).toBe("My watch");

    // Hidden again and shown by hand since: the later way back finds it showing and changes nothing.
    const twice = must((await worker["recipes.delete.v1"]({ id: builtin.id }, c.ctx)).undo);
    c.store.set("hidden", []);
    await expect(worker["recipes.restore.v1"](twice.input as never, c.ctx)).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("saving over a recipe keeps the version it replaced", () => {
  it("puts the earlier version back while the recipe is as saved, and its answer puts the later one back", async () => {
    const { ctx, store, recipe: r } = await saved();
    const first = must(stored(store, r.id));
    await later();
    const over = await worker["recipes.save.v1"]({ recipe: { ...recipe, id: r.id, title: "Q3 check, wider", actions: ["notes.create.v1", "files.write.v1"] } as never }, ctx);
    const undo = must(over.undo);
    expect(undo).toMatchObject({ action: "recipes.restore.v1", title: "Put the recipe “Q3 check” back as it was before", input: { id: r.id, expectedUpdatedAt: over.recipe.updatedAt } });
    expect(JSON.stringify(undo)).not.toContain("Q3 invoices");

    const back = await worker["recipes.restore.v1"](undo.input as never, ctx);
    expect(stored(store, r.id)).toEqual(first);
    expect(back.recipe.actions).toEqual(["notes.create.v1"]);
    const redo = must(back.undo);
    expect(redo).toMatchObject({ title: "Put the recipe “Q3 check, wider” back as it was before", input: { expectedUpdatedAt: first.updatedAt } });
    await worker["recipes.restore.v1"](redo.input as never, ctx);
    expect(stored(store, r.id)?.title).toBe("Q3 check, wider");
  });

  it("refuses, changing nothing, once the recipe changed since the save", async () => {
    const { ctx, store, recipe: r } = await saved();
    await later();
    const over = await worker["recipes.save.v1"]({ recipe: { ...recipe, id: r.id, title: "Second" } as never }, ctx);
    await later();
    await worker["recipes.save.v1"]({ recipe: { ...recipe, id: r.id, title: "Third" } as never }, ctx);
    await expect(worker["recipes.restore.v1"](must(over.undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict", message: "That recipe changed since, so it was left as it is." });
    expect(stored(store, r.id)?.title).toBe("Third");
    // Deleted since: nothing to put an earlier version over.
    await worker["recipes.delete.v1"]({ id: r.id }, ctx);
    await expect(worker["recipes.restore.v1"](must(over.undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict" });
  });

  it("two saves over in a run go back newest first, each through its own way back", async () => {
    const { ctx, store, recipe: r } = await saved();
    const first = must(stored(store, r.id));
    await later();
    const a = await worker["recipes.save.v1"]({ recipe: { ...recipe, id: r.id, title: "Second" } as never }, ctx);
    await later();
    const b = await worker["recipes.save.v1"]({ recipe: { ...recipe, id: r.id, title: "Third" } as never }, ctx);
    await worker["recipes.restore.v1"](must(b.undo).input as never, ctx);
    expect(stored(store, r.id)?.title).toBe("Second");
    await worker["recipes.restore.v1"](must(a.undo).input as never, ctx);
    expect(stored(store, r.id)).toEqual(first);
  });

  it("keeps at most a few earlier versions of one recipe", async () => {
    const { ctx, store, recipe: r } = await saved(PERSON);
    for (let i = 0; i < KEPT_VERSIONS + 2; i++) {
      await later();
      await worker["recipes.save.v1"]({ recipe: { ...recipe, id: r.id, title: `Version ${i}` } as never }, ctx);
    }
    expect(keptKeys(store)).toHaveLength(KEPT_VERSIONS);
  });

  it("saving over a built-in recipe answers with none", async () => {
    const c = fakeCtx({ actor: PERSON });
    const builtin = must((await worker["recipes.list.v1"]({}, c.ctx)).recipes.find((r) => r.builtin));
    await worker["recipes.save.v1"]({ recipe: { ...builtin, builtin: true } as never }, c.ctx);
    const again = await worker["recipes.save.v1"]({ recipe: { ...builtin, title: "Changed", builtin: true } as never }, c.ctx);
    expect(again.undo).toBeUndefined();
    expect(keptKeys(c.store)).toEqual([]);
  });
});
