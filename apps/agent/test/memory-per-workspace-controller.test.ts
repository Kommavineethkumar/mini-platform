// The Memory sheet's controller reads the "remember here" switches with the notes, flips them with a re-read, restores a
// switch the host would not take, counts workspaces and projects for the sheet, and does not tidy while off.
import { describe, expect, it } from "vitest";
import { Controller } from "../src/ui/controller";
import { OFF_KEY } from "../src/core/memory/keys";

type Workspaces = { id: string; name: string; org?: string; projects?: { id: string; name: string }[] }[];

async function ctl(o: { workspaces?: Workspaces; project?: string; failSet?: boolean; failGet?: boolean } = {}) {
  const kv = new Map<string, unknown>();
  const mini = {
    context: { workspace: "w", ...(o.project ? { project: o.project } : {}) }, settings: {}, on: () => () => {},
    kv: {
      get: async (k: string) => { if (o.failGet && k === OFF_KEY.workspace) throw new Error("down"); return kv.get(k); },
      set: async (k: string, v: unknown) => { if (o.failSet && k.startsWith("mem2.off")) throw new Error("no"); kv.set(k, structuredClone(v)); },
      delete: async (k: string) => { if (o.failSet && k.startsWith("mem2.off")) throw new Error("no"); kv.delete(k); },
    },
    model: { models: async () => [] },
    cap: async (cap: string, op: string) => {
      if (cap === "storage.person" && op === "contexts") return { workspaces: o.workspaces ?? [] };
      throw Object.assign(new Error("not available"), { code: "not_found" });
    },
    capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
  return { c, kv };
}

const two: Workspaces = [{ id: "w", name: "Home", projects: [{ id: "p1", name: "Alpha" }, { id: "p2", name: "Beta" }] }, { id: "w2", name: "Work" }];

describe("memory sheet: remember here (controller)", () => {
  it("reads both switches as on when nothing is stored", async () => {
    const { c } = await ctl();
    await c.openMemory();
    expect(c.state.memory).toMatchObject({ here: { workspace: true, project: true }, hereFailed: undefined });
  });

  it("counts every workspace the host lists, and the projects of this one, without changing the picker's list", async () => {
    const { c } = await ctl({ workspaces: two });
    await c.loadContexts();
    expect(c.state.contextCounts).toEqual({ workspaces: 2, projects: 2 });
    expect(c.state.contexts?.map((x) => x.workspace)).toEqual(["w"]);
  });

  it("opening the sheet loads the counts when they are not known yet", async () => {
    const { c } = await ctl({ workspaces: two });
    await c.openMemory();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state.contextCounts).toEqual({ workspaces: 2, projects: 2 });
  });

  it("turns the workspace off and on, storing only the off state, and keeps the notes", async () => {
    const { c, kv } = await ctl();
    await c.openMemory();
    expect(await c.addMemory("Likes tea")).toBe(true);
    await c.setMemoryHere("workspace", false);
    expect(kv.get(OFF_KEY.workspace)).toBe(true);
    expect(c.state.memory.here).toEqual({ workspace: false, project: true });
    expect(c.state.memory.items.map((i) => i.text)).toEqual(["Likes tea"]);
    await c.setMemoryHere("workspace", true);
    expect(kv.has(OFF_KEY.workspace)).toBe(false);
    expect(c.state.memory.here).toEqual({ workspace: true, project: true });
  });

  it("turns off the open chat's project only", async () => {
    const { c, kv } = await ctl({ project: "p1" });
    await c.openMemory();
    await c.setMemoryHere("project", false);
    expect(kv.get(OFF_KEY.project("p1"))).toBe(true);
    expect(kv.has(OFF_KEY.workspace)).toBe(false);
    expect(c.state.memory.here).toEqual({ workspace: true, project: false });
  });

  it("does nothing for a project when the chat is in none", async () => {
    const { c, kv } = await ctl();
    await c.openMemory();
    await c.setMemoryHere("project", false);
    expect([...kv.keys()].filter((k) => k.startsWith("mem2.off"))).toEqual([]);
    expect(c.state.memory.here).toEqual({ workspace: true, project: true });
  });

  it("puts the switch back and says so when the host will not take the change", async () => {
    const { c, kv } = await ctl({ failSet: true });
    await c.openMemory();
    await c.setMemoryHere("workspace", false);
    expect(c.state.memory.here).toEqual({ workspace: true, project: true });
    expect(c.state.memory.error).toBe("Could not change this. Try again.");
    expect(kv.has(OFF_KEY.workspace)).toBe(false);
  });

  it("treats a switch it cannot read as off, and Retry reads it again", async () => {
    const o = { failGet: true };
    const { c } = await ctl(o);
    await c.openMemory();
    expect(c.state.memory).toMatchObject({ here: undefined, hereFailed: true });
    o.failGet = false;
    await c.retryMemoryRead();
    expect(c.state.memory).toMatchObject({ here: { workspace: true, project: true }, hereFailed: undefined });
  });

  it("does not tidy while memory is off here", async () => {
    const { c, kv } = await ctl();
    kv.set(OFF_KEY.workspace, true);
    await c.openMemory();
    await c.tidyMemory();
    expect(c.state.memory.error).toBe("Memory is off here, so nothing is tidied.");
    expect(c.state.memory.tidying).toBeFalsy();
  });
});
