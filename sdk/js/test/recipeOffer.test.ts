import { beforeEach, describe, expect, it, vi } from "vitest";
import { offerUsed, openRoutine, recipesHere, takeOffer } from "../src/recipeOffer";

const RECIPES = { id: "dev.mini.recipes", enabled: true };
const kept = new Map<string, unknown>();
let apps: unknown = [RECIPES];
const openView = vi.fn();
const host = {
  kv: { get: async <T,>(k: string) => kept.get(k) as T, set: vi.fn(async (k: string, v: unknown) => { kept.set(k, v); }) },
  request: async () => apps, ui: { openView },
};
beforeEach(() => { kept.clear(); apps = [RECIPES]; vi.clearAllMocks(); });

describe("offering a recipe where its chore was done", () => {
  it("offers a place once, whatever becomes of the line, and each place for itself", async () => {
    expect(await takeOffer(host, "files.tidy", "Downloads")).toBe(true);
    expect(await takeOffer(host, "files.tidy", "Downloads")).toBe(false);
    expect(await takeOffer(host, "files.tidy", "Desktop")).toBe(false);
    expect(await takeOffer(host, "notes.checklist", "n_1")).toBe(true);
  });
  it("may offer again once it was used, for another thing only, and keeps no name of a thing", async () => {
    expect(await takeOffer(host, "files.tidy", "Taxes 2026")).toBe(true);
    await offerUsed(host, "files.tidy", "Taxes 2026");
    expect(await takeOffer(host, "files.tidy", "Taxes 2026")).toBe(false);
    expect(await takeOffer(host, "files.tidy", "Desktop")).toBe(true);
    expect(await takeOffer(host, "files.tidy", "Music")).toBe(false);
    await offerUsed(host, "files.tidy", "Desktop");
    expect(await takeOffer(host, "files.tidy", "Taxes 2026")).toBe(false);
    expect(JSON.stringify([...kept])).not.toMatch(/Taxes|Desktop|Music/);
  });
  it("offers nothing without Recipes or an app the recipe needs, and that does not use up the one time", async () => {
    for (const none of [[], [{ ...RECIPES, enabled: false }], null]) { apps = none; expect(await takeOffer(host, "p")).toBe(false); }
    apps = [RECIPES];
    expect(await recipesHere(host, ["dev.mini.notes"])).toBe(false);
    expect(await takeOffer(host, "p", "", ["dev.mini.notes"])).toBe(false);
    apps = [RECIPES, { id: "dev.mini.notes" }];
    expect(await takeOffer(host, "p", "", ["dev.mini.notes"])).toBe(true);
  });
  it("offers nothing when it could not be kept: it would come back every time", async () => {
    host.kv.set.mockRejectedValueOnce(new Error("full"));
    expect(await takeOffer(host, "p")).toBe(false);
    expect(await takeOffer({} as never, "p")).toBe(false);
  });
  it("is taken by one of two asks made at once", async () => {
    expect((await Promise.all([takeOffer(host, "p"), takeOffer(host, "p")])).filter(Boolean)).toHaveLength(1);
  });
  it("opens Recipes with what was given, as the only routine of it", () => {
    openRoutine(host, { recipeId: "checklist-again", inputs: { note: "n_1" } });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: "checklist-again", inputs: { note: "n_1" }, routine: { onlyOne: true } } });
  });
});
