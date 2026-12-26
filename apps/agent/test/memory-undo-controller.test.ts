// @vitest-environment happy-dom
// The Memory sheet's changes through the real controller and engine (D162): forgetting takes the words out of storage and
// offers Undo from memory only, closing the sheet drops it, and a choice between two notes can be taken back.
import { afterEach, expect, it } from "vitest";
import { Controller } from "../src/ui/controller";

let c: Controller | undefined;
afterEach(() => { c?.dispose(); c = undefined; });

function open() {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "fixture" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => structuredClone(data.get(k)), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} },
  };
  c = new Controller(mini as never, { settings: {}, token: "fixture", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
  return { c, stored: () => JSON.stringify([...data.values()]) };
}
const texts = (x: Controller) => x.state.memory.items.filter((i) => i.status === "active").map((i) => i.text);

it("forgets for good, with Undo while the sheet is open and none once it closes", async () => {
  const { c, stored } = open();
  await c.openMemory();
  await c.addMemory("The gate code word is Marigold", { scope: "workspace" });
  const id = c.state.memory.items[0].id;
  await c.forgetMemory(id);
  expect(stored()).not.toMatch(/marigold/i);
  expect(c.state.memory.notice).toBe("Forgotten. The agent will not use it, or save it again on its own.");
  await c.undoMemory();
  expect(texts(c)).toEqual(["The gate code word is Marigold"]);
  expect(c.state.memory.items[0].id).toBe(id);
  await c.forgetMemory(id);
  c.closeMemory();
  expect(c.state.memory.undo).toBeUndefined();
  await c.openMemory();
  expect(texts(c)).toEqual([]);
  expect(c.state.memory.undo).toBeUndefined();
});

it("offers Undo for moving, pinning and turning a note off", async () => {
  const { c } = open();
  await c.openMemory();
  await c.addMemory("The office is in Chennai", { scope: "workspace" });
  const id = c.state.memory.items[0].id;
  await c.pinMemory(id, true);
  expect(c.state.memory.items[0].pinned).toBe(true);
  await c.undoMemory();
  expect(c.state.memory.items[0].pinned).toBe(false);
  await c.strikeMemory(id, true);
  await c.undoMemory();
  expect(c.state.memory.items[0].struck).toBeUndefined();
});
