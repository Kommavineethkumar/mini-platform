import { beforeEach, expect, it } from "vitest";
import { mini, ready } from "./mini";
import { boot, tabs } from "./state";
import { KV } from "./core/types";
import { tabsReducer, emptyTabs } from "./core/tabs";

beforeEach(async () => {
  localStorage.clear(); await ready();
  const state = tabsReducer(emptyTabs(), { type: "open", id: "secret", url: "https://private.example/", private: true, now: 1 });
  await mini.kv.set(KV.private, { tabs: state.tabs, rev: 1 });
});
it("retains live private tabs when another Browser pane opens", async () => {
  await boot({ wipePrivate: false });
  expect(tabs.value.tabs).toEqual([expect.objectContaining({ id: "secret", private: true })]);
});
it("still clears private tabs at the beginning of a fresh session", async () => {
  await boot({ wipePrivate: true });
  expect(tabs.value.tabs).toEqual([]);
  expect(await mini.kv.get(KV.private)).toBeUndefined();
});
