import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KEY, type Recipe, type Routine } from "../src/core";
import { deletedItems, deletedReason, pastWhen } from "../src/recentlyDeleted";
import { type RoutineRow, api } from "../src/ui/api";
import { KEPT_DAYS, KEPT_RECIPE } from "../src/undo";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const DAY = 86_400_000, NOW = 1_790_000_000_000;
const none = { recipes: new Set<string>(), routines: new Set<string>() };
const recipe = (id: string, o: object = {}) => ({ id, recipe: { title: `Recipe ${id}` }, keptAt: NOW - DAY, by: "you", kind: "deleted", ...o });
const routine = (id: string, o: object = {}) => ({ routine: { id, label: `Routine ${id}`, schedule: { kind: "daily", at: "09:00" } }, history: [], keptAt: NOW - 2 * DAY, deletedBy: "agent", ...o });
afterEach(() => vi.restoreAllMocks());

describe("what can be put back", () => {
  it("lists recipes and routines latest first, with who deleted them and when a routine ran", () => {
    const l = deletedItems([recipe("a")], [routine("r")], none, NOW);
    expect(l.map((d) => [d.kind, d.title, d.by])).toEqual([["recipe", "Recipe a", "you"], ["routine", "Routine r", "agent"]]);
    expect(l[1]?.when).toMatch(/09:00/);
  });
  it("leaves out earlier versions, what is past its days, what is there again, and anything malformed", () => {
    const l = deletedItems([recipe("v", { kind: "replaced" }), recipe("old", { keptAt: NOW - (KEPT_DAYS + 1) * DAY }), recipe("back"), recipe("gone", { recipe: null }), null, "x", {}],
      [routine("back"), { keptAt: 1 }, null], { recipes: new Set(["back"]), routines: new Set(["back"]) }, NOW);
    expect(l).toEqual([]);
  });
  it("a built-in recipe that was hidden has its own title, and one deleted twice is there once, as it was last", () => {
    const b = BUILTIN[0];
    if (!b) throw new Error("no built-in recipe");
    expect(deletedItems([recipe(b.id, { recipe: null, builtin: true })], [], none, NOW)[0]?.title).toBe(b.title);
    expect(deletedItems([recipe("a"), recipe("a", { keptAt: NOW - 1, recipe: { title: "Later" } })], [], none, NOW).map((d) => d.title)).toEqual(["Later"]);
  });
  it("says a date once a weekday could be any week", () => {
    expect(pastWhen(NOW - 60_000, 0, NOW)).toMatch(/^today \d\d:\d\d$/);
    expect(pastWhen(NOW - 2 * DAY, 0, NOW)).toMatch(/^[A-Z][a-z]{2} \d\d:\d\d$/);
    expect(pastWhen(NOW - 20 * DAY, 0, NOW)).toMatch(/^on .*\d/);
  });
});

/** The view's `mini` over the worker with one storage, as on a real host. */
function together() {
  const c = fakeCtx();
  const kv = (op: string, args: object) => c.ctx.cap<Record<string, unknown>>("storage.kv", op, args);
  vi.spyOn(mini.kv, "get").mockImplementation((async (key: string) => (await kv("get", { key })).value) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (key: string, value: unknown) => { await kv("set", { key, value }); }) as never);
  vi.spyOn(mini.kv, "delete").mockImplementation((async (key: string) => { await kv("delete", { key }); }) as never);
  vi.spyOn(mini.kv as Required<typeof mini.kv>, "getPrefix").mockImplementation((async (prefix: string) => (await kv("getPrefix", { prefix })).entries) as never);
  vi.spyOn(mini, "cap").mockImplementation(((cap: string, op: string, args: object) => c.ctx.cap(cap, op, args)) as never);
  const act = (id: string, input: object) => (worker as unknown as Record<string, (i: unknown, x: unknown) => Promise<never>>)[id]?.(input, c.ctx);
  vi.spyOn(mini, "call").mockImplementation(act as never);
  vi.spyOn(api, "list").mockImplementation((async () => (await act("recipes.list.v1", {}) as unknown as { recipes: Recipe[] }).recipes) as never);
  vi.spyOn(api, "routines").mockImplementation((async () => (await act("recipes.routines.list.v1", {}) as unknown as { routines: RoutineRow[] }).routines) as never);
  vi.spyOn(api, "save").mockImplementation((async (recipe: Recipe) => act("recipes.save.v1", { recipe })) as never);
  return c;
}
const mine = { id: "mine", title: "Mine", description: "", icon: "wand", category: "notes", mode: "ask", prompt: "Do it", inputs: [], steps: [], apps: [], actions: [] } as unknown as Recipe;
const daily = (id: string, o: Partial<Routine> = {}): Routine => ({ id, recipeId: "mine", label: `Routine ${id}`, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "none", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...o });

describe("deleting by hand and putting back", () => {
  it("a recipe comes back, and only the routines paused for its deletion run again", async () => {
    const c = together();
    await api.save(mine);
    await api.saveRoutine(daily("on"));
    await api.saveRoutine(daily("off", { enabled: false }));
    const [r] = (await api.list()).filter((x) => !x.builtin);
    if (!r) throw new Error("not saved");
    await api.deleteRecipe(r, await api.routines());
    expect(c.store.get(`${KEY.routine}on`)).toMatchObject({ enabled: false, pausedReason: deletedReason("Mine") });
    const [d] = await api.deleted();
    if (!d) throw new Error("not kept");
    expect(await api.putBack(d)).toBe(1);
    expect((await api.list()).some((x) => x.id === "mine")).toBe(true);
    expect(c.store.get(`${KEY.routine}on`)).toMatchObject({ enabled: true });
    expect(c.store.get(`${KEY.routine}off`)).toMatchObject({ enabled: false });
    expect(await api.deleted()).toEqual([]);
  });
  it("a routine deleted from its row or its sheet is kept with its history, and comes back with it", async () => {
    const c = together();
    await api.saveRoutine(daily("a"));
    c.store.set(`${KEY.history}a`, [{ id: "run1" }]);
    await api.removeRoutine("a");
    expect(c.store.has(`${KEY.routine}a`)).toBe(false);
    const [d] = await api.deleted();
    expect(d).toMatchObject({ kind: "routine", title: "Routine a", by: "you" });
    if (d) await api.putBack(d);
    expect(c.store.get(`${KEY.routine}a`)).toMatchObject({ enabled: true });
    expect(c.store.get(`${KEY.history}a`)).toEqual([{ id: "run1" }]);
    expect(await api.deleted()).toEqual([]);
  });
  it("Undo from the toast leaves no second copy to put back, and a delete goes ahead when it can't be kept", async () => {
    const c = together();
    await api.saveRoutine(daily("a"));
    const [row] = await api.routines();
    if (!row) throw new Error("no row");
    await api.restoreRoutine(await api.deleteRoutine(row as RoutineRow));
    expect([...c.store.keys()].filter((k) => k.startsWith(KEY.kept) || k.startsWith(KEPT_RECIPE))).toEqual([]);
    vi.spyOn(mini.kv, "set").mockRejectedValue(new Error("full"));
    await api.removeRoutine("a");
    expect(c.store.has(`${KEY.routine}a`)).toBe(false);
  });
});
