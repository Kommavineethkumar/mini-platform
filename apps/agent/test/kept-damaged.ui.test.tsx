// @vitest-environment happy-dom
// What the person kept in the Agent (prompts, answers, setups, recipes), when it cannot be read: the next one is not written over it.
import { afterEach, describe, expect, it } from "vitest";
import { SETUPS_KEY } from "../src/core/setups";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Recipe } from "../src/core/types";
import { SetupActions } from "../src/ui/controllerSetups";
import type { UiState } from "../src/ui/uiState";
import { chat, chatView, said } from "./chatView";

const NOT_READ = /could not be read\. Nothing was changed/;
const DAMAGED = [["cut short", '[{"name":"weekly","body":"Plan my'], ["from a newer Mini", { v: 2, items: [{ name: { en: "weekly" } }] }]] as const;
let end: () => void = () => undefined;
afterEach(() => { end(); end = () => undefined; });
const view = async () => { const v = await chatView(); end = () => v.c.dispose(); await v.seed(chat([said("m1", "Sum up my mail")])); return v; };

describe.each(DAMAGED)("a list that is %s", (_how, stored) => {
  it("of saved prompts", async () => {
    const v = await view();
    v.data.set("ui:promptTemplates", stored);
    await expect(v.c.saveTemplate({ name: "standup", description: "", body: "Write a standup" })).rejects.toThrow(NOT_READ);
    expect(v.data.get("ui:promptTemplates")).toEqual(stored);
  });
  it("of kept answers", async () => {
    const v = await view();
    await v.open("conv_1");
    v.data.set("ui:keptAnswers", stored);
    await expect(v.c.keepAnswer("m1", "Twelve mails")).rejects.toThrow(NOT_READ);
    expect(v.data.get("ui:keptAnswers")).toEqual(stored);
  });
  it("of setups", async () => {
    const kv = new Map<string, unknown>([[SETUPS_KEY, stored]]);
    let state = { setups: [], setupsSheet: { open: true, isNew: true, edit: { id: "", name: "Deep work", mode: "ask" } }, session: { running: false, queue: [] } } as unknown as UiState;
    const a = new SetupActions({ kv: { get: async (k: string) => kv.get(k), set: async (k: string, x: unknown) => { kv.set(k, x); } }, getState: () => state, set: (p: Partial<UiState>) => { state = { ...state, ...p }; }, isDisposed: () => false, newId: () => "su_1" } as never);
    await a.save({ name: "Deep work", apps: [] }).catch(() => undefined);
    expect(kv.get(SETUPS_KEY)).toEqual(stored);
  });
  it("of recipes", async () => {
    const kv = new MemoryKv(), store = new AgentStore(kv);
    await kv.set("recipes", stored);
    await expect(store.saveRecipe({ id: "r1" } as Recipe)).rejects.toThrow(NOT_READ);
    expect(await kv.get("recipes")).toEqual(stored);
  });
});

it("a prompt that is not on screen, or cannot be read, stays when another is saved or removed", async () => {
  const v = await view(), mine = { id: "tpl_1", name: "weekly", body: "Plan my week", createdAt: 1 }, odd = { id: "tpl_2", name: "later", words: ["?"] };
  // Another window saved these after this one loaded its list.
  v.data.set("ui:promptTemplates", [mine, odd]);
  await v.c.saveTemplate({ name: "standup", description: "", body: "Write a standup" });
  expect(v.data.get("ui:promptTemplates")).toMatchObject([{ name: "standup" }, mine, odd]);
  const standup = v.c.state.templates.find((t) => t.name === "standup");
  await v.c.deleteTemplate(standup?.id ?? "");
  expect(v.data.get("ui:promptTemplates")).toEqual([mine, odd]);
});
