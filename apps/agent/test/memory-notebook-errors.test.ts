// Notebook (labs): editing and forgetting a line when storage fails shows the error in the sheet instead of leaving an
// unhandled rejection behind the button.
import { describe, expect, it } from "vitest";
import { Controller } from "../src/ui/controller";

function ctl() {
  const kv = new Map<string, unknown>();
  const fail = { on: false };
  const mini = {
    context: { workspace: "w" }, settings: { labsNotebook: true }, on: () => () => {},
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => {
        if (fail.on) throw new Error("storage is unavailable");
        kv.set(k, structuredClone(v));
      },
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [] },
    cap: async () => ({}),
    capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: { labsNotebook: true }, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  return { c, kv, fail };
}

describe("the notebook's edit and forget when storage fails", () => {
  it("reports the error and returns false from an edit", async () => {
    const { c, kv, fail } = ctl();
    kv.set("memory.md", "# Memory\n\n- likes tea\n");
    await c.openMemory();
    const id = c.state.memory.items[0]?.id ?? "";
    expect(id).not.toBe("");
    fail.on = true;
    await expect(c.editMemory(id, "likes coffee")).resolves.toBe(false);
    expect(c.state.memory.error).toMatch(/storage is unavailable/);
  });

  it("reports the error from a forget instead of rejecting", async () => {
    const { c, kv, fail } = ctl();
    kv.set("memory.md", "# Memory\n\n- likes tea\n");
    await c.openMemory();
    const id = c.state.memory.items[0]?.id ?? "";
    fail.on = true;
    await expect(c.forgetMemory(id)).resolves.toBeUndefined();
    expect(c.state.memory.error).toMatch(/storage is unavailable/);
  });
});
