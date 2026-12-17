// A run reads the "remember here" switch when it starts: with the workspace or the chat's project off it neither shows
// notes, offers the memory actions, records a finished task nor starts a tidy.
import { describe, expect, it } from "vitest";
import { MemoryEngine } from "../src/core/memory";
import { OFF_KEY } from "../src/core/memory/keys";
import { runTurn } from "../src/core/loop";
import { previewContext } from "../src/core/context-preview";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const notes = action("notes.create.v1", "local", "notes");
const remember = { ...action("agent.memory.remember.v1", "local", "agent"), appId: "dev.mini.agent" };
const recall = { ...action("agent.memory.recall.v1", "local", "agent"), appId: "dev.mini.agent" };
const person = { author: "person" } as const;
const names = (p: FakePlatform, i = 0) => (p.requests[i].tools ?? []).map((t) => t.name);

async function host(script: ConstructorParameters<typeof FakePlatform>[0] = {}, project?: string) {
  const p = new FakePlatform({ actions: [notes, remember, recall], script: [[text("ok"), done()]], ...script });
  await new MemoryEngine({ kv: p.store, now: () => 1000 }).save({ text: "Likes tea", type: "preference" }, project ? { project } : {}, person);
  return p;
}

describe("a run with memory off here", () => {
  it("reads and offers memory when no switch is stored", async () => {
    const p = await host();
    await runTurn(p, { text: "hi", options: opts() });
    expect(p.requests[0].system).toContain("Likes tea");
    expect(names(p)).toContain("agent__memory__remember__v1");
  });

  it("shows no notes and offers no memory actions when the workspace is off, and the notes are still kept", async () => {
    const p = await host();
    await p.store.set(OFF_KEY.workspace, true);
    await runTurn(p, { text: "hi", options: opts() });
    expect(p.requests[0].system).not.toContain("Likes tea");
    expect(names(p).filter((n) => n.startsWith("agent__memory"))).toEqual([]);
    expect(names(p)).toContain("notes__create__v1");
    expect((await new MemoryEngine({ kv: p.store }).items({}, { all: true })).map((i) => i.text)).toEqual(["Likes tea"]);
  });

  it("does the same when only the chat's project is off, and not for a chat in another project", async () => {
    const off = await host({}, "p1");
    await off.store.set(OFF_KEY.project("p1"), true);
    await runTurn(off, { text: "hi", options: opts({ context: { project: "p1" } }) });
    expect(off.requests[0].system).not.toContain("Likes tea");
    expect(names(off)).not.toContain("agent__memory__remember__v1");

    const other = await host({}, "p2");
    await other.store.set(OFF_KEY.project("p1"), true);
    await runTurn(other, { text: "hi", options: opts({ context: { project: "p2" } }) });
    expect(other.requests[0].system).toContain("Likes tea");
  });

  it("records no task when the switch is off", async () => {
    const p = new FakePlatform({ actions: [notes], script: [[tool("t1", "notes__create__v1", { text: "x" }), done("tool_use")], [text("Saved the note."), done()]] });
    await p.store.set(OFF_KEY.workspace, true);
    await runTurn(p, { text: "Note: milk", options: opts() });
    expect(await new MemoryEngine({ kv: p.store }).items({}, { all: true })).toEqual([]);
  });

  it("fails closed when the switch cannot be read: the run goes on without memory", async () => {
    const p = await host();
    const get = p.store.get.bind(p.store);
    p.store.get = (async (k: string) => { if (k === OFF_KEY.workspace) throw new Error("down"); return get(k); }) as typeof p.store.get;
    const r = await runTurn(p, { text: "hi", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.requests[0].system).not.toContain("Likes tea");
  });
});

describe("the context preview with memory off here", () => {
  it("shows the notes while on, and none when the switch is off, as the run does", async () => {
    const p = await host();
    const on = await previewContext(p, { text: "tea", options: opts() });
    expect(JSON.stringify(on.items.filter((x) => x.kind === "memory"))).toContain("Likes tea");
    await p.store.set(OFF_KEY.workspace, true);
    const off = await previewContext(p, { text: "tea", options: opts() });
    expect(JSON.stringify(off.items.filter((x) => x.kind === "memory"))).not.toContain("Likes tea");
  });
});
