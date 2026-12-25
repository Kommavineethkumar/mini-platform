import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { BUILTIN, type Recipe } from "../src/core";
import { fakeCtx } from "./fake-ctx";

// A recipe as Recipes 1.8.0 stored it, when no ready-made recipe was called "daily-log" yet.
const OWN = {
  id: "daily-log", title: "Daily log", description: "My own words", icon: "wand", category: "notes", inputs: [], prompt: "",
  steps: [{ label: "Add a line", action: "notes.create.v1", input: { title: "{{today}}" } }],
  apps: ["dev.mini.notes"], actions: ["notes.create.v1"], mode: "full", createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000,
};
const run = (id: keyof typeof worker, input: unknown, ctx: unknown) => (worker[id] as (i: unknown, c: unknown) => Promise<any>)(input, ctx);
const setup = () => {
  const f = fakeCtx({ actor: { kind: "user" } as never });
  f.store.set("recipe:daily-log", structuredClone(OWN));
  const list = async (category?: string) => (await run("recipes.list.v1" as never, { category }, f.ctx)).recipes as Recipe[];
  return { ...f, list };
};

describe("one's own recipe with the id of a ready-made one that came later", () => {
  it("stays one's own, as it was", async () => {
    expect(BUILTIN.some((b) => b.id === "daily-log")).toBe(true);
    const { list } = setup();
    expect((await list()).filter((r) => r.id === "daily-log")).toEqual([OWN]);
    expect((await list("mine")).map((r) => r.id)).toEqual(["daily-log"]);
  });

  it("is saved in its place, not as a copy", async () => {
    const { ctx, store, list } = setup();
    const { recipe } = await run("recipes.save.v1" as never, { recipe: { ...OWN, title: "My day" } }, ctx);
    expect(recipe).toMatchObject({ id: "daily-log", title: "My day", createdAt: OWN.createdAt });
    expect(recipe.builtin).toBeUndefined();
    expect(store.has("recipe:daily-log-copy")).toBe(false);
    expect((await list("mine")).map((r) => r.title)).toEqual(["My day"]);
  });

  it("does not turn into the ready-made one when it is deleted, and comes back as one's own", async () => {
    const { ctx, list } = setup();
    const { undo } = await run("recipes.delete.v1" as never, { id: "daily-log" }, ctx);
    expect((await list()).some((r) => r.id === "daily-log")).toBe(false);
    await run(undo.action as never, undo.input, ctx);
    expect((await list()).filter((r) => r.id === "daily-log")).toEqual([OWN]);
  });

  it("leaves changes saved over a ready-made one as they were", async () => {
    const { store, list } = setup();
    store.set("recipe:watch-page", { ...OWN, id: "watch-page", title: "Watch it", builtin: true });
    expect((await list()).filter((r) => r.id === "watch-page")).toMatchObject([{ title: "Watch it", builtin: true }]);
    expect((await list("mine")).map((r) => r.id)).toEqual(["daily-log"]);
  });
});
