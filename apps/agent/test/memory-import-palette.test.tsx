// @vitest-environment happy-dom
// The command palette lists "Import memories from another assistant" and finds it by the assistant's name.
import { describe, expect, it, vi } from "vitest";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";

describe("palette: import memories", () => {
  const mini = {
    context: { workspace: "Local:w" }, settings: {}, on: () => () => {}, kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    model: { models: async () => [] }, cap: async () => { throw new Error("no"); }, capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
  vi.spyOn(c, "openMemoryImport").mockResolvedValue();
  vi.spyOn(c, "openMemory").mockResolvedValue();
  const rows = paletteCommands(c, c.state);
  const row = rows.find((r) => r.id === "memory.import");

  it("lists the row with plain words", () => {
    expect(row).toMatchObject({ label: "Import memories from another assistant", group: "Workspace" });
  });

  it("is found by chatgpt, claude and gemini", () => {
    for (const w of ["chatgpt", "claude", "gemini"]) expect(row?.words).toContain(w);
  });

  it("running it opens Memory with the import form", () => {
    row?.run();
    expect(c.openMemoryImport).toHaveBeenCalledOnce();
    expect(c.openMemory).not.toHaveBeenCalled();
  });
});
