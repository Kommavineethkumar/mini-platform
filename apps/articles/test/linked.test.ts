// What a saved page is called, for the person's links from other apps (developer/linked-items.md).
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Block } from "../src/core/types";
import { NO_AGENTS, NOT_THIS_APP } from "../src/worker";
import { fake } from "./fake";

const LINKS = { kind: "app", appId: "dev.mini.platform" } as const;
const blocks: Block[] = [{ t: "p", spans: [{ text: "It began with a door." }] }];
const setUp = async () => {
  const f = fake();
  const put = async (title: string, o = {}) => (await f.worker["articles.saved.put.v1"]({ url: `https://www.a.example/${title.length}?q=secret`, title, blocks, ...o }, f.ctx)).page;
  const ask = (input: object, more: Partial<WorkerCtx> = {}) => f.worker["articles.linked.items.v1"](input, { ...f.ctx, actor: LINKS, ...more });
  return { f, put, ask };
};

it("names a saved page by its key or by words, with its site and nothing it says, and leaves out one that was removed", async () => {
  const { f, put, ask } = await setUp();
  expect(manifest.provides).toContainEqual({ id: "linked.items", version: "1.0.0" });
  const { id } = await put("The story"), row = { key: `mine:${id}`, title: "The story", kind: "Article", detail: "a.example" };
  await put("Something else");
  expect(await ask({ keys: [`mine:${id}`, id, `a:${id}`, "mine:nope"] })).toEqual({ items: [row] });
  expect(await ask({ query: "story" })).toEqual({ items: [row] });
  expect([await ask({ query: "door" }), await ask({ query: "secret" })]).toEqual([{ items: [] }, { items: [] }]);
  await f.worker["articles.saved.remove.v1"]({ id }, f.ctx);
  expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
});
it("leaves out a copy Articles made by itself", async () => {
  const { put, ask } = await setUp();
  const { id } = await put("Kept for offline", { auto: true });
  expect([await ask({ keys: [`mine:${id}`] }), await ask({ query: "offline" })]).toEqual([{ items: [] }, { items: [] }]);
});
it("refuses an assistant, a run and another app, as Articles does everywhere", async () => {
  const { ask } = await setUp();
  await expect(ask({ query: "story" }, { actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } })).rejects.toThrow(NO_AGENTS);
  await expect(ask({ query: "story" }, { task: "r" })).rejects.toMatchObject({ code: "forbidden" });
  await expect(ask({ query: "story" }, { actor: { kind: "app", appId: "dev.acme.spy" } })).rejects.toThrow(NOT_THIS_APP);
});
