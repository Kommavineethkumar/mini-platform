// A notebook page or a tool that cannot be read: the others still open, and it stays where it is for a Mini that can read it.
import { expect, it } from "vitest";
import { newPage } from "../src/core/notebook";
import { listPages, loadSamplePages } from "../src/pages";
import type { Store } from "../src/services";
import { listTools, syncTools } from "../src/tools";

function fixture(entries: [string, unknown][]) {
  const data = new Map<string, unknown>(entries);
  const store = {
    get: async (key: string) => data.get(key), set: async (key: string, value: unknown) => { data.set(key, value); }, delete: async (key: string) => { data.delete(key); },
    list: async (prefix: string) => [...data.keys()].filter((k) => k.startsWith(prefix)),
  } as unknown as Store;
  return { data, store };
}

it("one page that cannot be read does not keep the notebook shut", async () => {
  const good = newPage("Orders"), other = newPage("Bills"), odd = { id: "p_9", name: { en: "Plans" }, cells: ["a week of work"] }, cut = { ...newPage("Cut short"), snippets: "abc" };
  const { data, store } = fixture([["page:p_9", odd], ["page:p_8", cut], [`page:${good.id}`, good], [`page:${other.id}`, other]]);
  expect((await listPages(store)).map((p) => p.title)).toEqual(["Bills", "Orders"]);
  await loadSamplePages(store);
  expect([data.get("page:p_9"), data.get("page:p_8")]).toEqual([odd, cut]);
});

it("one tool that cannot be read does not cost the others, nor itself", async () => {
  const a = { id: "a", title: "Rows", source: "1", enabled: true }, b = { id: "b", title: "Cards", source: "2", enabled: true }, odd = { id: "c", label: "Sums", code: ["3"] };
  const { data, store } = fixture([["tool:a", a], ["tool:b", b], ["tool:c", odd]]), tools = await listTools(store);
  expect(tools).toEqual([b, a]);
  await syncTools(store, tools, [a]);
  expect([...data]).toEqual([["tool:a", a], ["tool:c", odd]]);
});
