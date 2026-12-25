// An app a person made is found by its row in the list, and lives in its own record. Cut short, or written by a newer Builder, neither
// is written over: not by saving another app, not by an agent's draft, and not by opening it as an empty one.
import { expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { addDraft, type KvLike, Store } from "../src/core/persist";

const LIST = "builder:projects:v2", row = (id: string, name: string) => ({ id, name, blueprint: "focus", updatedAt: 1 });
const memory = (init: Record<string, unknown>): KvLike & { data: Map<string, unknown> } => {
  const data = new Map(Object.entries(init));
  return { data, get: async (k) => structuredClone(data.get(k)), set: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); } };
};

it("a list of apps that cannot be read is not written over, and what is waiting is said to be", async () => {
  const whole = { v: 3, apps: { a: row("a", "Rota") } }, kv = memory({ [LIST]: whole }), s = new Store(kv);
  const d = await s.create("New one");
  expect(kv.data.get(LIST)).toEqual(whole);
  expect(kv.data.get(`project:${d.projectId}`)).toMatchObject({ name: "New one" });
  expect(s.unsaved).toBe(true);
  expect(s.persistenceError).toContain("could not be read. Nothing was changed");
  await s.remove("a");
  await expect(addDraft(kv, { ...draftOf("focus"), projectId: "p2" })).rejects.toMatchObject({ code: "conflict" });
  expect(kv.data.get(LIST)).toEqual(whole);
  expect(kv.data.has("project:p2")).toBe(false);
});

it("a row that cannot be read stays when an app is saved, named, deleted or made by an agent", async () => {
  const newer = { id: "z", title: { en: "Rota" }, updatedAt: 5 }, kv = memory({ [LIST]: [newer, null, row("a", "Budget")], "project:a": { ...draftOf("focus"), projectId: "a", name: "Budget" } }), s = new Store(kv);
  await s.create("New one");
  await s.rename("a", "Money");
  await s.remove("a");
  await addDraft(kv, { ...draftOf("focus"), projectId: "p2", name: "From the Agent" });
  const list = kv.data.get(LIST) as { id: string; name?: string }[];
  expect(list).toContainEqual(newer);
  expect(list.map((p) => p.name ?? p.id).sort()).toEqual(["From the Agent", "New one", "z"]);
  expect((await new Store(kv).projects()).map((p) => p.name).sort()).toEqual(["From the Agent", "New one"]);
});

it("an app that cannot be read does not open as an empty one, so nothing is saved over it", async () => {
  for (const kept of ['{"blueprint":"focus","projectId":"a","app":{"ht', { ...draftOf("focus"), projectId: "a", name: "Rota", app: { v: 9, pages: [{ html: "<h1>Rota</h1>" }] } }]) {
    const kv = memory({ [LIST]: [row("a", "Rota")], "project:a": kept, "builder:current": "project:a" }), s = new Store(kv);
    await expect(s.project("a")).rejects.toThrow("This app could not be read. Nothing was changed");
    const opened = await s.open();
    expect(opened.projectId).toBeUndefined();
    await s.save({ ...opened, name: "Something else" });
    expect(kv.data.get("project:a")).toEqual(JSON.parse(JSON.stringify(kept)));
  }
});
