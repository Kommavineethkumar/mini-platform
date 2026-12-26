// `recipes.page.links.v1`: which recipes and routines name a web page, and who may ask.
import { parsePageLinks } from "@mini/sdk/page-links";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { KEY, type Recipe, type Routine } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const recipe = (id: string, over: Partial<Recipe>): Recipe => ({ id, title: id, description: "", icon: "wand", category: "browser", inputs: [], prompt: "", steps: [], apps: [], actions: [], mode: "ask", updatedAt: 10, ...over });
const routine = (id: string, over: Partial<Routine>): Routine => ({ id, recipeId: "watch-page", label: "", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "none", allow: [], enabled: true, createdAt: 1, updatedAt: 20, ...over });

function host(over: Partial<{ actor: unknown; task: string }> = {}) {
  const h = fakeCtx();
  Object.assign(h.ctx, { actor: { kind: "app", appId: "dev.mini.browser" }, ...over });
  const recipes = [
    recipe("open-news", { title: "Morning news", steps: [{ action: "browser.navigate.v1", input: { url: "https://news.example.com/" } }, { action: "notes.create.v1", input: { lines: [{ text: "From https://example.com/list." }], other: "https://example.com/{{today}}" } }] as Recipe["steps"] }),
    recipe("ask-page", { inputs: [{ name: "url", label: "Page", type: "url", default: "https://example.com/start" }], prompt: "Read {{url}} and www.example.org/rules" }),
    recipe("post", { steps: [{ action: "x.post.v1", input: { to: "https://hooks.slack.com/services/T0/B0/x", also: "https://example.com/in?token=abc" } }] as Recipe["steps"] }),
    recipe("no-page", { prompt: "Say hello" }),
  ];
  const routines = [
    routine("r1", { inputs: { url: "https://example.com/watched" }, enabled: false }),
    routine("r2", { label: "Check in", recipeId: "", heartbeat: { conversationId: "c", prompt: "Look at https://example.com/status" }, schedule: { kind: "cron", cron: "0 9 * * *" } }),
    routine("r3", { recipeId: "note-n1", note: { noteId: "n1" } as Routine["note"], inputs: { url: "https://example.com/of-a-note" } }),
    routine("r4", { inputs: { password: "https://example.com/private" } }),
  ];
  for (const r of recipes) h.store.set(KEY.recipe + r.id, r);
  for (const r of routines) h.store.set(KEY.routine + r.id, r);
  h.store.set(`${KEY.routine}odd`, { id: "odd", inputs: { url: "https://example.com/odd" } }); // no schedule: left out
  h.store.set(`${KEY.kept}gone`, { routine: routine("gone", { inputs: { url: "https://example.com/deleted" } }) });
  return h;
}
const ask = async (ctx: WorkerCtx) => {
  const out = await worker["recipes.page.links.v1"](undefined, ctx);
  expect(parsePageLinks(out)).toEqual(out); // nothing is cut or dropped on the way
  return out;
};

describe("pages recipes and routines name", () => {
  it("answers a recipe's own pages and the ones a routine was given, each opening where it is kept", async () => {
    const { ctx, caps } = host();
    const { items } = await ask(ctx);
    expect(items).toHaveLength(4);
    expect(items).toEqual(expect.arrayContaining([
      { id: "routine:r1", title: "Watch a web page", kind: "Routine", sub: "Daily 09:00", updatedAt: 20, open: { view: "main", params: { tab: "routines", routineId: "r1" } }, pages: ["https://example.com/watched"] },
      { id: "routine:r2", title: "Check in", kind: "Routine", sub: "Custom schedule", updatedAt: 20, open: { view: "main", params: { tab: "routines", routineId: "r2" } }, pages: ["https://example.com/status"] },
      { id: "recipe:open-news", title: "Morning news", kind: "Recipe", updatedAt: 10, open: { view: "main", params: { recipeId: "open-news" } }, pages: ["https://news.example.com/", "https://example.com/list"] },
      { id: "recipe:ask-page", title: "ask-page", kind: "Recipe", updatedAt: 10, open: { view: "main", params: { recipeId: "ask-page" } }, pages: ["https://example.com/start", "https://www.example.org/rules"] },
    ]));
    // It only reads what is kept, in one go for each kind.
    expect(caps.map((c) => `${c.capability}.${c.op}`).sort()).toEqual(["storage.kv.get", "storage.kv.getPrefix", "storage.kv.getPrefix"]);
  });

  it("answers nobody but the Browser acting for the person", async () => {
    for (const who of [{ task: "run_1" }, { actor: { kind: "agent", appId: "dev.mini.browser" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "user" } }]) {
      const { ctx, caps } = host(who);
      expect(await ask(ctx)).toEqual({ items: [] });
      expect(caps).toEqual([]);
    }
  });

  it("is declared as the Browser finds it: read-only and answered by the worker", () => {
    expect(manifest.actions.find((a) => a.id === "recipes.page.links.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});
