// The worker actions obey the "remember here" switch for the agent, another app and anyone who is not the person at the
// sheet: they stop with a plain reason, and the person's own calls go through. Looking back at earlier chats stops too.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { OFF_KEY } from "../src/core/memory/keys";

function ctxWith(kv: Map<string, unknown>, o: { actor?: unknown; project?: string } = {}) {
  return {
    actor: o.actor ?? { kind: "agent" as const, runId: "run_1", appId: "dev.mini.agent" },
    task: "run_1",
    context: { workspace: "local:w", ...(o.project ? { project: o.project } : {}) },
    settings: {},
    log() {},
    async invoke() { throw new Error("no"); },
    async cap(cap: string, op: string, args: { key: string; value?: unknown } = { key: "" }) {
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
}

const withRun = () => {
  const kv = new Map<string, unknown>();
  kv.set("run:run_1", { id: "run_1", conversationId: "c1", sources: [], steps: [], segments: [] });
  kv.set("conv:c1", { id: "c1", items: [], history: [] });
  return kv;
};
const off = /Memory is off here/;

describe("worker memory actions with the switch off", () => {
  it("work as before while no switch is stored", async () => {
    const kv = withRun();
    expect(await worker["agent.memory.remember.v1"]({ text: "Likes tea" }, ctxWith(kv) as never)).toMatchObject({ status: "saved" });
    expect((await worker["agent.memory.recall.v1"]({ query: "tea" }, ctxWith(kv) as never)).notes).toEqual(["Likes tea"]);
  });

  it("stop the agent from remembering, recalling and reading files when the workspace is off, keeping the notes", async () => {
    const kv = withRun();
    await worker["agent.memory.remember.v1"]({ text: "Likes tea" }, ctxWith(kv) as never);
    kv.set(OFF_KEY.workspace, true);
    for (const [id, input] of [["agent.memory.remember.v1", { text: "Likes milk" }], ["agent.memory.recall.v1", { query: "tea" }], ["agent.memory.files.v1", { op: "list" }], ["agent.memory.forget.v1", { text: "tea" }]] as const) {
      await expect(worker[id](input as never, ctxWith(kv) as never)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(off) });
    }
    kv.delete(OFF_KEY.workspace);
    expect((await worker["agent.memory.recall.v1"]({ query: "tea" }, ctxWith(kv) as never)).notes).toEqual(["Likes tea"]);
  });

  it("stop only for a project that is off", async () => {
    const kv = withRun();
    kv.set("conv:c1", { id: "c1", projectId: "p1", items: [], history: [] });
    kv.set(OFF_KEY.project("p1"), true);
    await expect(worker["agent.memory.remember.v1"]({ text: "Likes tea" }, ctxWith(kv) as never)).rejects.toMatchObject({ message: expect.stringMatching(off) });
    kv.set("conv:c1", { id: "c1", projectId: "p2", items: [], history: [] });
    expect(await worker["agent.memory.remember.v1"]({ text: "Likes tea" }, ctxWith(kv) as never)).toMatchObject({ status: "saved" });
  });

  it("let the person's own call through", async () => {
    const kv = withRun();
    kv.set(OFF_KEY.workspace, true);
    const asPerson = ctxWith(kv, { actor: { kind: "user" as const } });
    expect(await worker["agent.memory.remember.v1"]({ text: "Likes tea" }, asPerson as never)).toMatchObject({ status: "saved" });
  });

  it("stop another app and a bot the same way", async () => {
    const kv = withRun();
    kv.set(OFF_KEY.workspace, true);
    for (const actor of [{ kind: "external" as const }, { kind: "app" as const, appId: "dev.mini.other" }]) {
      await expect(worker["agent.memory.remember.v1"]({ text: "Likes tea" }, ctxWith(kv, { actor }) as never)).rejects.toMatchObject({ message: expect.stringMatching(off) });
    }
  });

  it("stop the model from looking at earlier chats", async () => {
    const kv = withRun();
    kv.set(OFF_KEY.workspace, true);
    await expect(worker["agent.conversations.search.v1"]({ q: "tea" }, ctxWith(kv) as never)).rejects.toMatchObject({ message: expect.stringMatching(off) });
  });
});
