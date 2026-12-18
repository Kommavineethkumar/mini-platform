// "Remember in this workspace / project": the switch lives in the workspace's own store, absent means on, and the engine
// obeys it for every writer that is not the person typing (the agent, bots, other apps, imports, the tidy pass).
import { describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine, runDream, type MemoryContext, type Who } from "../src/core/memory";
import { OFF_KEY } from "../src/core/memory/keys";
import { memoryEnabled, readMemorySwitch, setMemorySwitch } from "../src/core/memory/switch";
import { MemoryKv } from "../src/core/store";
import type { KvStore } from "../src/core/types";

const agent: Who = { author: "agent", runId: "run_1", chatId: "c1" };
const person: Who = { author: "person" };
const ctx: MemoryContext = { workspace: "w1", project: "p1", chatId: "c1" };

function make() {
  const kv = new MemoryKv();
  const e = new MemoryEngine({ kv, config: DEFAULT_MEMORY_CONFIG, now: () => 1_700_000_000_000 });
  return { kv, e };
}

describe("the switch in storage", () => {
  it("is on when nothing is stored, per workspace and per project", async () => {
    const { kv } = make();
    expect(await readMemorySwitch(kv, { project: "p1" })).toEqual({ workspace: true, project: true });
    expect(await readMemorySwitch(kv, {})).toEqual({ workspace: true, project: true });
    expect(await memoryEnabled(kv, { project: "p1" })).toBe(true);
  });

  it("turns off for the workspace or for one project, and back on by removing the key", async () => {
    const { kv } = make();
    await setMemorySwitch(kv, "project", false, { project: "p1" });
    expect(await readMemorySwitch(kv, { project: "p1" })).toEqual({ workspace: true, project: false });
    expect(await readMemorySwitch(kv, { project: "p2" })).toEqual({ workspace: true, project: true });
    expect(await memoryEnabled(kv, {})).toBe(true);
    await setMemorySwitch(kv, "project", true, { project: "p1" });
    expect(await kv.get(OFF_KEY.project("p1"))).toBeUndefined();
    await setMemorySwitch(kv, "workspace", false, {});
    expect(await memoryEnabled(kv, { project: "p1" })).toBe(false);
    expect(await memoryEnabled(kv, {})).toBe(false);
    await setMemorySwitch(kv, "workspace", true, {});
    expect(await kv.get(OFF_KEY.workspace)).toBeUndefined();
  });

  it("refuses to switch a project when there is none", async () => {
    await expect(setMemorySwitch(new MemoryKv(), "project", false, {})).rejects.toThrow(/no project/);
  });

  it("fails closed: a store that cannot be read counts as off", async () => {
    const broken: KvStore = { get: async () => { throw new Error("down"); }, set: async () => {} };
    await expect(readMemorySwitch(broken, {})).rejects.toThrow();
    expect(await memoryEnabled(broken, { project: "p1" })).toBe(false);
  });

  it("reads both keys in one round trip when the store can", async () => {
    const seen: string[][] = [];
    const kv: KvStore = { get: async () => undefined, getMany: async (keys) => { seen.push([...keys]); return keys.map(() => undefined); }, set: async () => {} };
    await readMemorySwitch(kv, { project: "p1" });
    expect(seen).toEqual([[OFF_KEY.workspace, OFF_KEY.project("p1")]]);
  });
});

describe("the engine with the switch off", () => {
  it("refuses what the agent, another app or an import would save, and says it is off", async () => {
    const { e, kv } = make();
    await setMemorySwitch(kv, "workspace", false, {});
    for (const author of ["agent", "external", "import", "dream"] as const) {
      const r = await e.save({ text: "The staging server is called Orion" }, ctx, { ...agent, author });
      expect(r).toMatchObject({ status: "refused", code: "off" });
    }
    expect(await e.items(ctx, { all: true })).toEqual([]);
  });

  it("refuses when only the project is off, and still saves in another project", async () => {
    const { e, kv } = make();
    await setMemorySwitch(kv, "project", false, { project: "p1" });
    expect((await e.save({ text: "Likes tea" }, ctx, agent)).status).toBe("refused");
    expect((await e.save({ text: "Likes tea" }, { ...ctx, project: "p2" }, agent)).status).toBe("saved");
  });

  it("never blocks the person's own writing, editing or forgetting, and keeps their notes", async () => {
    const { e, kv } = make();
    const kept = await e.save({ text: "Billing runs monthly" }, ctx, agent);
    expect(kept.status).toBe("saved");
    await setMemorySwitch(kv, "workspace", false, {});
    expect((await e.save({ text: "Works at Acme" }, ctx, person)).status).toBe("saved");
    const id = kept.item?.id ?? "";
    expect(await e.edit(id, "Billing runs weekly", ctx)).toMatchObject({ status: "saved" });
    expect((await e.items(ctx)).map((i) => i.text).sort()).toEqual(["Billing runs weekly", "Works at Acme"]);
    await e.remove(id, ctx);
    expect((await e.items(ctx)).map((i) => i.text)).toEqual(["Works at Acme"]);
  });

  it("records no task, reads nothing and tidies nothing", async () => {
    const { e, kv } = make();
    await e.save({ text: "The staging server is called Orion" }, ctx, agent);
    await setMemorySwitch(kv, "workspace", false, {});
    expect(await e.recordTask({ prompt: "Note: milk", outcome: "Saved." }, ctx)).toMatchObject({ status: "refused", code: "off" });
    expect(await e.select("staging server", ctx)).toEqual({ items: [], hits: [], pages: [] });
    expect(await e.recall("staging server", ctx)).toEqual([]);
    const plan = { ops: [{ op: "drop", ids: [(await e.items(ctx))[0].id], why: "stale" }] } as never;
    const res = await e.dreamApply(plan, ctx, { run: "d1" });
    expect(res).toMatchObject({ applied: [], proposed: [], dropped: [], pages: [] });
    expect(await e.items(ctx)).toHaveLength(1);
  });

  it("works again as soon as the switch is back on, with the earlier notes intact", async () => {
    const { e, kv } = make();
    await e.save({ text: "The staging server is called Orion" }, ctx, agent);
    await setMemorySwitch(kv, "workspace", false, {});
    expect((await e.recall("staging server", ctx)).length).toBe(0);
    await setMemorySwitch(kv, "workspace", true, {});
    expect((await e.recall("staging server", ctx)).length).toBe(1);
    expect((await e.save({ text: "Prefers short answers" }, ctx, agent)).status).toBe("saved");
  });

  it("fails closed when the switch cannot be read", async () => {
    const kv = new MemoryKv();
    const e = new MemoryEngine({ kv, config: DEFAULT_MEMORY_CONFIG });
    kv.get = async () => { throw new Error("down"); };
    expect(await e.save({ text: "Likes tea" }, ctx, agent)).toMatchObject({ status: "refused", code: "off" });
  });
});

describe("the tidy pass with memory off", () => {
  it("sends nothing to the model, so the notes never leave the device", async () => {
    const { e, kv } = make();
    for (const t of ["The staging server is called Orion", "Orion staging lives in eu-west-1", "The Lisbon offsite is next Tuesday", "Design review is every other Thursday"]) await e.save({ text: t }, ctx, agent);
    await setMemorySwitch(kv, "project", false, { project: "p1" });
    let asked = 0;
    const complete = (async function* () { asked++; yield { type: "done" }; }) as never;
    expect(await runDream(e, complete, ctx, { force: true })).toEqual({ skipped: "off" });
    expect(asked).toBe(0);
  });
});
