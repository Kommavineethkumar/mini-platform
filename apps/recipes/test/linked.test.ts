// What recipes and routines are called, for links from other apps (developer/linked-items.md), and who hears of the team's.
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { BUILTIN, KEY, type Recipe } from "../src/core";
import { makeRecipeFile } from "../src/recipeFile";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent", runId: "r" };
const recipe = (id: string, title: string): Recipe => ({ id, title, description: "Sums up", icon: "note", category: "notes", inputs: [], prompt: "Read the lease", steps: [], apps: [], actions: [], mode: "ask", createdAt: 5, updatedAt: 5 });
const setUp = () => {
  const { ctx, store } = fakeCtx();
  store.set(`${KEY.recipe}rent`, recipe("rent", "Rent reminder"));
  const routine = { recipeId: "rent", inputs: {}, notify: "never", allow: [], enabled: true, createdAt: 1, updatedAt: 1 };
  store.set(`${KEY.routine}rt_1`, { ...routine, id: "rt_1", label: "Rent on Mondays", schedule: { kind: "daily", at: "09:00" } });
  store.set(`${KEY.routine}rt_2`, { ...routine, id: "rt_2", label: "When a scan arrives", schedule: { kind: "event" }, triggerOnEvent: "files.file.added", watch: { folder: "private/scans" } });
  const ask = (input: object, more: object = {}) => worker["recipes.linked.items.v1"](input, { ...ctx, actor: PERSON, ...more } as WorkerCtx);
  return { ctx, store, ask };
};
const RENT = { key: "mine:rent", title: "Rent reminder", kind: "Recipe" }, MONDAYS = { key: "mine:rt_1", title: "Rent on Mondays", kind: "Routine", detail: "Every day at 09:00" };

it("names recipes and routines by their key or by words, and leaves out one that is gone", async () => {
  const { ctx, ask } = setUp();
  expect(await ask({ keys: ["mine:rent", "mine:rt_1", "rent", "mine:nope"] })).toEqual({ items: [RENT, MONDAYS] });
  expect((await ask({ query: "rent" }, { actor: AGENT, task: "r" })).items.slice(0, 2)).toEqual([RENT, MONDAYS]);
  // What starts a routine can name a folder.
  expect(await ask({ keys: ["mine:rt_2"] })).toEqual({ items: [{ key: "mine:rt_2", title: "When a scan arrives", kind: "Routine", detail: "When something happens" }] });
  expect([await ask({ query: "lease" }), await ask({ query: "private/scans" })]).toEqual([{ items: [] }, { items: [] }]);
  const ready = BUILTIN[0] as Recipe;
  expect(await ask({ keys: [`mine:${ready.id}`] })).toEqual({ items: [{ key: `mine:${ready.id}`, title: ready.title, kind: "Recipe", detail: "Ready-made" }] });
  await worker["recipes.delete.v1"]({ id: "rent" }, ctx);
  expect(await ask({ keys: ["mine:rent"] })).toEqual({ items: [] });
});

it("names what the team shares in its own place, to the person alone, until access is taken away", async () => {
  const { store, ask } = setUp(), HERE = { account: "acc", org: "org", workspace: "acc/ws" };
  const at = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "acc/ws" })}/recipe-library`;
  const put = (id: string, value: unknown, more = {}) => store.set(`${at}/e/${id}`, { value, seq: 1, by: "usr_sam", at: 1, ...more });
  const file = JSON.parse(makeRecipeFile(recipe("digest", "Digest"), { defaults: true }).text), shared = { v: 1, kind: "recipe", by: "Sam", file };
  store.set(`${at}/meta`, { v: 1 });
  put("recipe~digest~usr_sam", shared);
  put("recipe~old~usr_sam", shared, { tomb: true });
  put("recipe~digest~usr_kim", shared); // under somebody else's name
  put("result~r_1~usr_sam", { v: 1, kind: "result", by: "Sam", title: "Digest of week 4", recipe: "Digest", text: "What is in it" });
  put("ask~q_1~usr_sam", { v: 1, kind: "ask", by: "Sam", text: "What did you do?", on: "x" });
  const digest = { key: "digest~usr_sam", title: "Digest", kind: "Recipe", detail: "Shared with your team" }, result = { key: "result~r_1~usr_sam", title: "Digest of week 4", kind: "Result", detail: "Shared with your team" };
  const keys = ["digest~usr_sam", "old~usr_sam", "digest~usr_kim", "result~r_1~usr_sam", "ask~q_1~usr_sam", "mine:digest~usr_sam", "recipe~digest~usr_sam"];
  expect(await ask({ keys }, { context: HERE })).toEqual({ items: [digest, result] });
  expect((await ask({ query: "digest" }, { context: HERE })).items.slice(0, 2)).toEqual([digest, result]);
  expect(await ask({ keys }, { context: HERE, actor: AGENT })).toEqual({ items: [] });
  for (const context of [{ ...HERE, workspace: "acc/other" }, { ...HERE, project: "p" }, { workspace: "acc/ws" }]) expect(await ask({ keys }, { context })).toEqual({ items: [] });
  store.set(`${at}/access-removed`, true);
  expect(await ask({ keys }, { context: HERE })).toEqual({ items: [] });
});

it("is declared as Mini finds it, and refuses another app", async () => {
  expect(manifest.provides).toContainEqual({ id: "linked.items", version: "1.0.0" });
  expect(manifest.actions.find((a) => a.id === "recipes.linked.items.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  await expect(setUp().ask({ query: "rent" }, { actor: { kind: "app", appId: "dev.acme.spy" } })).rejects.toMatchObject({ code: "forbidden" });
});
