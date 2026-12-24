// The Memory sheet's controller side of Import: opens the form, adds a paste as suggestions, says what happened in
// the notice, keeps the form open when nothing could be read, and ignores a second press while one import runs.
import { describe, expect, it } from "vitest";
import { Controller } from "../src/ui/controller";
import { OFF_KEY } from "../src/core/memory/keys";

async function ctl(o: { off?: boolean } = {}) {
  const kv = new Map<string, unknown>();
  if (o.off) kv.set(OFF_KEY.workspace, true);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); },
      delete: async (k: string) => { kv.delete(k); },
    },
    model: { models: async () => [] },
    cap: async () => { throw Object.assign(new Error("not available"), { code: "not_found" }); },
    capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
  return { c };
}

const LIST = "- Likes dark roast coffee\n- Prefers short answers please\n- Lives in Lisbon with two cats";

describe("memory import (controller)", () => {
  it("opens the sheet without the form where memory is off here", async () => {
    const { c } = await ctl({ off: true });
    await c.openMemoryImport();
    expect(c.state.memory.open).toBe(true);
    expect(c.state.memory.importing).toBeFalsy();
  });

  it("opens the sheet with the form showing", async () => {
    const { c } = await ctl();
    await c.openMemoryImport();
    expect(c.state.memory).toMatchObject({ open: true, importing: true });
  });

  it("adds the notes as suggestions, closes the form and says how many in the notice", async () => {
    const { c } = await ctl();
    await c.openMemoryImport();
    const out = await c.importMemories(LIST);
    expect(out?.added).toBe(3);
    expect(c.state.memory.importing).toBe(false);
    expect(c.state.memory.importBusy).toBe(false);
    expect(c.state.memory.notice).toContain("Added 3 notes under To check");
    expect(c.state.memory.items.filter((i) => i.status === "proposed" && i.author === "import")).toHaveLength(3);
  });

  it("keeps the form open with a plain sentence when nothing looked like a note", async () => {
    const { c } = await ctl();
    await c.openMemoryImport();
    const out = await c.importMemories("   \n\n  ");
    expect(out?.stopped).toBe("empty");
    expect(c.state.memory.importing).toBe(true);
    expect(c.state.memory.notice).toContain("Nothing in that looked like a note");
  });

  it("says memory is off here and adds nothing when the workspace switch is off", async () => {
    const { c } = await ctl({ off: true });
    await c.openMemoryImport();
    const out = await c.importMemories(LIST);
    expect(out?.added).toBe(0);
    expect(c.state.memory.notice).toContain("Memory was turned off");
    expect(c.state.memory.items).toHaveLength(0);
  });

  it("ignores a second press while an import runs", async () => {
    const { c } = await ctl();
    await c.openMemoryImport();
    const first = c.importMemories(LIST);
    expect(c.state.memory.importBusy).toBe(true);
    expect(await c.importMemories(LIST)).toBeUndefined();
    await first;
    expect(c.state.memory.items).toHaveLength(3);
  });

  it("does not close the form mid-import, and closing the sheet clears the form", async () => {
    const { c } = await ctl();
    await c.openMemoryImport();
    const run = c.importMemories(LIST);
    c.closeMemoryImport();
    expect(c.state.memory.importing).toBe(true);
    await run;
    await c.openMemoryImport();
    c.closeMemoryImport();
    expect(c.state.memory.importing).toBe(false);
    c.closeMemory();
    expect(c.state.memory).toMatchObject({ open: false, importing: false });
  });

  it("shows the error and re-enables the form when the import throws", async () => {
    const { c } = await ctl();
    await c.openMemoryImport();
    (c as unknown as { memory: { importNotes: () => Promise<never> } }).memory = { importNotes: async () => { throw new Error("Storage is full."); } } as never;
    const out = await c.importMemories(LIST);
    expect(out).toBeUndefined();
    expect(c.state.memory).toMatchObject({ importBusy: false, importing: true, error: "Storage is full." });
  });
});
