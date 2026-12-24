// @vitest-environment happy-dom
// Recipes a team shares, with nothing pretended: a real Portal, a real Mini for each person, and the app's own page as Sam, as Kim
// and as Lee, who may only look. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { type Recipe, validateRecipe } from "../src/core";
import { makeRecipeFile } from "../src/recipeFile";
import { TEAM_ROOM, type TeamRecipes, openTeamRecipes, teamKey } from "../src/teamRecipes";

const APP = "dev.mini.recipes", APPS = [APP, "dev.mini.notes"];
const recipe = (over: Partial<Recipe> = {}): Recipe => ({ ...validateRecipe({
  id: "digest", title: "Friday digest", description: "Finds the notes of the week", icon: "note", category: "notes", mode: "ask", prompt: "",
  inputs: [{ name: "q", label: "About", type: "text", default: "the quarterly numbers" }], actions: ["notes.search.v1"], apps: ["dev.mini.notes"],
  steps: [{ action: "notes.search.v1", label: "Find the notes", input: { query: "{{q}}", apiKey: "sk-live-abcdefghijklmnop" } }], ...over,
}), createdAt: 1700000000001, updatedAt: 1700000000002 });

const ends: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const end of ends.splice(0).reverse()) await end(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/ui/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  ends.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const text = () => (root.textContent ?? "").replace(/\s+/g, " ");
  // A menu is drawn at the end of the page, outside the app: only one is open at a time.
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button"), ...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: string | RegExp) => buttons().filter((b) => (typeof want === "string" ? name(b) === want : want.test(name(b)))).at(-1);
  const failed = (e: Error) => { throw new Error(`${e.message}\n${text()}`); };
  return {
    root, text, button,
    press: async (want: string | RegExp) => {
      const b = await until(`button ${want}`, () => { const it = button(want); return it && !it.disabled ? it : null; }).catch(failed);
      await act(async () => { b.click(); });
    },
    card: async (title: string) => {
      const c = await until(`the card ${title}`, () => [...root.querySelectorAll<HTMLElement>(".rc-card")].find((x) => x.querySelector(".title")?.textContent === title)).catch(failed);
      await act(async () => { c.click(); });
    },
    says: (want: string) => until(`“${want}”`, () => text().includes(want)).catch(failed),
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Sam shares a recipe, Kim adds a copy and takes the newer version, Lee can look and add, and Sam stops", async () => {
  const t = await team({ people: ["Sam", "Kim", { name: "Lee", role: "viewer" }], apps: APPS });
  ends.push(t.end);
  const [sam, kim, lee] = [t.of("Sam"), t.of("Kim"), t.of("Lee")];
  await sam.action("recipes.save.v1", { recipe: recipe() });
  const [ms, mk, ml] = await Promise.all([sam.mini(APP), kim.mini(APP), lee.mini(APP)]);
  const s = await pageOf(ms), k = await pageOf(mk), l = await pageOf(ml);
  /** What the Portal holds, as someone else reads it. */
  const portal = await (await lee.mini(APP)).collab.room<unknown>(TEAM_ROOM, { scope: "team" });
  ends.push(() => portal.close());

  await l.press(/^Shared/);
  await l.says("When someone in Studio shares a recipe");
  await k.press(/^Shared/);
  await k.says("Nothing shared yet");

  await s.card("Friday digest");
  await s.press("More for this recipe");
  await s.press("Share with Studio…");
  await s.says("What teammates see");
  await s.says("Only reads");
  expect(portal.entries()).toEqual([]);
  await s.press("Share recipe");
  await s.says("Shared with Studio.");

  await until("the Portal to have it", () => portal.entries().length === 1);
  const [entry] = portal.entries();
  expect(entry).toMatchObject({ id: `recipe~${teamKey("digest", sam.id)}`, by: sam.id });
  expect(JSON.stringify(entry)).not.toMatch(/quarterly|sk-live|1700000000001|1700000000002/);

  // Kim looks it over, and one press adds a copy. Nobody hears of it.
  await k.says("Shared by Sam");
  await k.card("Friday digest");
  await k.says("Nothing is kept or run until you add it.");
  await k.press("Add to my recipes");
  await k.says("Added from Sam’s shared recipe.");
  await k.press("Run");
  await until("the run", async () => (await mk.kv.get<unknown[]>("recent"))?.length);
  expect(portal.entries()).toHaveLength(1);

  // Lee can look and add, and is offered nothing that shares.
  await l.card("Friday digest");
  await l.press("Add to my recipes");
  await l.says("Added from Sam’s shared recipe.");
  await l.press("More for this recipe");
  expect(l.button("Copy steps")).toBeDefined();
  expect(l.button(/^(Share with|Stop sharing)/)).toBeUndefined();
  await l.press("More for this recipe");

  // Sam changes the recipe: nobody has the change before Sam shares it, nor in their copy before they take it.
  await sam.action("recipes.save.v1", { recipe: recipe({ steps: [{ action: "notes.search.v1", label: "Find the notes", input: { query: "{{q}} this week" } }] }) });
  window.dispatchEvent(new Event("focus")); // Sam comes back to the window, which reads the recipes again
  await s.says("without your latest changes");
  expect(JSON.stringify(portal.entries())).not.toContain("this week");
  await s.press("Share the changes…");
  await s.press("Share the changes");
  await k.says("Sam shared a newer version of this.");
  const copy = async () => JSON.stringify((await kim.action("recipes.list.v1", {})).recipes.filter((r: Recipe) => r.title === "Friday digest"));
  const had = await copy();
  await k.press("See what changed");
  await k.says("What would change in your copy");
  expect(await copy()).toBe(had);
  await k.press("Update my copy");
  await k.says("Added from Sam’s shared recipe.");

  // Sam stops while Lee looks at it. The copies stay.
  await l.press("See what changed");
  await s.press("More for this recipe");
  await s.press("Stop sharing…");
  await s.says("Copies people already added stay theirs");
  await s.press("Stop sharing");
  await l.says("Sam stopped sharing this. Your copy stays yours.");
  await until("the Portal to be rid of it", () => portal.entries().length === 0);
  expect(await copy()).toContain("Friday digest");
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("the Portal says whose a recipe is, keeps a viewer out, and gets what waited once it is back", async () => {
  const t = await team({ people: ["Sam", "Kim", { name: "Lee", role: "viewer" }], apps: [APP] });
  ends.push(t.end);
  const [sam, kim, lee] = [t.of("Sam"), t.of("Kim"), t.of("Lee")];
  const minis = await Promise.all([sam.mini(APP), kim.mini(APP), lee.mini(APP)]);
  const [s, k, l] = await Promise.all(minis.map(async (m) => { const r = (await openTeamRecipes(m.collab)) as TeamRecipes; ends.push(() => r.close()); return r; })) as [TeamRecipes, TeamRecipes, TeamRecipes];
  const [raw, forLee] = await Promise.all([minis[1], minis[2]].map((m) => (m as Mini).collab.room<unknown>(TEAM_ROOM, { scope: "team" })));
  ends.push(() => raw?.close(), () => forLee?.close());

  // The same recipe id twice, and one that Kim puts under Sam's name.
  await s.share(recipe(), { defaults: false });
  await k.share(recipe({ title: "Kim’s digest" }), { defaults: true });
  await raw?.update(`recipe~other~${sam.id}`, { v: 1, kind: "recipe", by: "Sam", file: JSON.parse(makeRecipeFile(recipe({ title: "Not Sam’s" }), { defaults: true }).text) });
  await until("Lee to have both", () => l.list().length === 2 && forLee?.entries().length === 3);
  expect(l.list().map((x) => [x.key, x.by, x.mine]).sort()).toEqual([[teamKey("digest", sam.id), "Sam", false], [teamKey("digest", kim.id), "Kim", false]].sort());
  expect(s.list().find((x) => x.mine)?.opened.recipe.title).toBe("Friday digest");

  expect([s.canWrite(), k.canWrite(), l.canWrite()]).toEqual([true, true, false]);
  await expect(l.share(recipe(), { defaults: true })).rejects.toThrow("not change it");
  await expect(forLee?.remove(`recipe~${teamKey("digest", sam.id)}`)).rejects.toThrow();
  const steps = Array.from({ length: 10 }, (_, i) => ({ action: "notes.create.v1", label: `Step ${i}`, input: { text: "é".repeat(4000) } }));
  await expect(s.share(recipe({ id: "big", steps, actions: ["notes.create.v1"] }), { defaults: true })).rejects.toThrow(/too big|more than/);

  await t.portal.stop();
  await k.share(recipe({ id: "train", title: "Written on the train" }), { defaults: true });
  expect(k.list().find((x) => x.opened.recipe.title === "Written on the train")?.waiting).toBe(true);
  await t.portal.start();
  await until("Sam to have it", () => s.list().some((x) => x.opened.recipe.title === "Written on the train"), 90_000);
  await until("nothing to wait", () => !k.list().some((x) => x.waiting), 30_000);
}, 180_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Mini is told which shared recipe is open, never one that is not, and a teammate’s link opens it", async () => {
  const t = await team({ people: ["Sam", "Kim"], apps: APPS });
  ends.push(t.end);
  const sam = t.of("Sam");
  await sam.action("recipes.save.v1", { recipe: recipe() });
  const [ms, mk] = await Promise.all([sam.mini(APP), t.of("Kim").mini(APP)]);
  const named = [ms, mk].map((m) => vi.spyOn(m.shared, "show")), links = vi.spyOn(mk.shared, "onOpen");
  const s = await pageOf(ms), k = await pageOf(mk);
  await s.card("Friday digest");
  await s.press("More for this recipe");
  await s.press("Share with Studio…");
  expect(named[0]?.mock.calls.every(([i]) => i === null)).toBe(true);
  await s.press("Share recipe");
  const item = { key: teamKey("digest", sam.id), title: "Friday digest" };
  await until("Sam’s Mini to hear of it", () => JSON.stringify(named[0]?.mock.lastCall) === JSON.stringify([item]));

  const { act } = await import("preact/test-utils");
  await act(async () => { links.mock.calls.at(-1)?.[0](item.key); });
  await k.says("Shared by Sam");
  await until("Kim’s Mini to hear of it", () => JSON.stringify(named[1]?.mock.lastCall) === JSON.stringify([item]));
  await k.press("Add to my recipes");
  await k.says("Added from Sam’s shared recipe.");
  expect(named[1]?.mock.lastCall).toEqual([null]);
  await k.press("See what is shared");
  await s.press("More for this recipe");
  await s.press("Stop sharing…");
  await s.press("Stop sharing");
  await until("both to name nothing", () => named.every((n) => n.mock.lastCall?.[0] === null));
}, 120_000);
