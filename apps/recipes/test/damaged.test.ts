// What is stored but cannot be read takes nothing else along and is never written over: made-up damage, and the real actions.
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

// biome-ignore lint/suspicious/noExplicitAny: the answers are looked at field by field
type Any = any;
let fake: ReturnType<typeof fakeCtx>;
beforeEach(() => { fake = fakeCtx({ invoke: () => ({ ok: true }), schedule: { noRun: true } }); });
const run = (action: string, input: unknown = {}): Promise<Any> => (worker as Any)[action](input, fake.ctx);
const recipe = (id: string, title: string) => ({ id, title, description: "", category: "notes", inputs: [], actions: ["platform.notify.v1"], steps: [{ id: "s1", action: "platform.notify.v1", input: { text: "Hello" } }] });
const routine = async (recipeId: string, label: string) => (await run("recipes.routine.create.v1", { recipeId, label, daily: "08:00" })).routine;
const CUT = "{\"id\":\"tea\",\"title\":\"Te", NEWER = { v: 2, body: { title: "Tea" } };

describe.each([["cut short", CUT], ["from a newer version", NEWER]])("a value %s", (_how, damage) => {
  it("as a recipe leaves the others in the list and stays where it is", async () => {
    await run("recipes.save.v1", { recipe: recipe("coffee", "Coffee") });
    fake.store.set("recipe:tea", damage);
    expect((await run("recipes.list.v1", {})).recipes.map((r: Any) => r.title)).toContain("Coffee");
    expect((await run("recipes.list.v1", { q: "coffee" })).recipes.map((r: Any) => r.id)).toContain("coffee");
    await run("recipes.find.v1", { want: "coffee" });
    await run("recipes.launcher.recipes.v1", {});
    await run("recipes.widget.recipes.v1", {});
    await expect(run("recipes.save.v1", { recipe: recipe("tea", "Tea") })).rejects.toThrow("could not be read. Nothing was changed");
    expect(fake.store.get("recipe:tea")).toEqual(damage);
  });
  it("as a routine leaves the others in the list and stays where it is", async () => {
    await run("recipes.save.v1", { recipe: recipe("coffee", "Coffee") });
    const good = await routine("coffee", "Morning coffee");
    fake.store.set("routine:tea", damage);
    expect((await run("recipes.routines.list.v1", {})).routines.map((r: Any) => r.id)).toEqual([good.id]);
    await run("recipes.widget.next.v1", {});
    await run("recipes.launcher.routines.v1", {});
    await run("recipes.routines.pause.v1", {});
    expect(fake.store.get("routine:tea")).toEqual(damage);
  });
  it("as the history of a routine does not stop it", async () => {
    await run("recipes.save.v1", { recipe: recipe("coffee", "Coffee") });
    const { id } = await routine("coffee", "Morning coffee");
    fake.store.set(`history:${id}`, damage);
    expect((await run("recipes.routines.list.v1", {})).routines).toHaveLength(1);
    await run("recipes.routine.run.v1", { id });
    // The history of a routine is a log that keeps its last runs: it begins again, and the routine goes on.
    expect((await run("recipes.routines.list.v1", {})).routines[0].history).toHaveLength(1);
  });
  it("as the recipes that are hidden", async () => {
    fake.store.set("hidden", damage);
    const { recipes } = await run("recipes.list.v1", {});
    expect(recipes.length).toBeGreaterThan(0);
    await run("recipes.delete.v1", { id: recipes[0].id });
    expect((await run("recipes.list.v1", {})).recipes.map((r: Any) => r.id)).not.toContain(recipes[0].id);
  });
});

describe("a value that has its id but is broken inside", () => {
  const whole = async (id: string) => { await run("recipes.save.v1", { recipe: recipe(id, "Tea") }); return fake.store.get(`recipe:${id}`) as Any; };
  it.each([["steps", { s1: { action: "x" } }], ["steps", [null]], ["inputs", [null]], ["inputs", {}], ["title", undefined], ["prompt", { text: "Make tea" }], ["apps", { a: 1 }]])("a recipe whose %s is %j takes no other along, and is not written over", async (field, value) => {
    await run("recipes.save.v1", { recipe: recipe("coffee", "Coffee") });
    const broken = { ...await whole("tea"), [field]: value };
    fake.store.set("recipe:tea", broken);
    expect((await run("recipes.list.v1", {})).recipes.map((r: Any) => r.title)).toContain("Coffee");
    await run("recipes.find.v1", { want: "coffee" });
    expect(JSON.stringify(await run("recipes.launcher.recipes.v1", {}))).toContain("Coffee");
    await run("recipes.widget.recipes.v1", {});
    await expect(run("recipes.save.v1", { recipe: recipe("tea", "Tea") })).rejects.toThrow("could not be read. Nothing was changed");
    expect(fake.store.get("recipe:tea")).toEqual(broken);
  });
  it.each(["steps", "inputs", "prompt", "apps"])("a recipe without its %s is still there, and takes no other along", async (field) => {
    await run("recipes.save.v1", { recipe: recipe("coffee", "Coffee") });
    const { [field]: _none, ...rest } = await whole("tea");
    fake.store.set("recipe:tea", rest);
    expect((await run("recipes.list.v1", {})).recipes.map((r: Any) => r.title)).toEqual(expect.arrayContaining(["Coffee", "Tea"]));
    await run("recipes.find.v1", { want: "coffee" });
    expect(JSON.stringify(await run("recipes.launcher.recipes.v1", {}))).toContain("Coffee");
    await run("recipes.widget.recipes.v1", {});
    expect(fake.store.get("recipe:tea")).toEqual(rest);
  });
  it("a routine without its times takes no other along, and stays", async () => {
    await run("recipes.save.v1", { recipe: recipe("coffee", "Coffee") });
    const good = await routine("coffee", "Morning coffee"), { schedule: _none, ...broken } = { ...(fake.store.get(`routine:${good.id}`) as Any), id: "tea" };
    fake.store.set("routine:tea", broken);
    expect(JSON.stringify(await run("recipes.widget.next.v1", {}))).toContain("Morning coffee");
    expect(JSON.stringify(await run("recipes.launcher.routines.v1", {}))).toContain("Morning coffee");
    expect((await run("recipes.routines.list.v1", {})).routines.map((r: Any) => r.id)).toEqual([good.id]);
    expect(fake.store.get("routine:tea")).toEqual(broken);
  });
});
