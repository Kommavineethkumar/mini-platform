import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { accessFor } from "../src/core/access";
import { action } from "./fake";

/** A ctx shaped like the host's QuickJS runtime: model streams arrive collected as one array. */
function fakeCtx(script: unknown[][], invoke: (args: any) => unknown = () => ({ status: "ok", output: { id: "n_1" }, invocation: "i" })) {
  const kv = new Map<string, unknown>();
  const calls: { cap: string; op: string; args: any }[] = [];
  let n = 0;
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25 },
    log() {},
    async invoke() {
      throw new Error("use actions.invoke cap");
    },
    async cap(cap: string, op: string, args: any = {}) {
      calls.push({ cap, op, args });
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "model" && op === "complete") return script[n++];
      if (cap === "actions.invoke" && op === "list") return { actions: [action("notes.create.v1", "local"), action("agent.ask.v1", "local", "agent")] };
      if (cap === "actions.invoke" && op === "invoke") return invoke(args);
      if (cap === "actions.invoke" && op === "endTask") return {};
      if (cap === "notify") return {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, calls, kv };
}

describe("worker", () => {
  it("agent.ask.v1 runs the loop headless and returns the answer and run id", async () => {
    const { ctx, calls } = fakeCtx([
      [{ type: "tool_use", id: "t1", name: "notes__create__v1", input: { text: "milk" } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 50, outputTokens: 8 } }],
      [{ type: "text", text: "Saved note n_1." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 70, outputTokens: 5 } }],
    ]);
    const out = await worker["agent.ask.v1"]({ prompt: "Note: milk" }, ctx as never);
    expect(out).toMatchObject({ text: "Saved note n_1.", status: "done", steps: 1 });
    expect(out.runId).toMatch(/^run_/);
    const inv = calls.find((c) => c.op === "invoke")!;
    expect(inv.args).toMatchObject({ action: "notes.create.v1", input: { text: "milk" }, task: out.runId });
    expect(inv.args.waitMs).toBeGreaterThan(0);
    // tools offered exclude the agent's own actions
    const req = calls.find((c) => c.cap === "model" && c.op === "complete")!.args;
    expect(req.tools.map((t: any) => t.name)).toEqual(["notes__create__v1"]);
    expect(calls.some((c) => c.op === "endTask" && c.args.task === out.runId)).toBe(true);

    const runs = await worker["agent.runs.list.v1"]({}, ctx as never);
    expect(runs.runs[0]).toMatchObject({ id: out.runId, status: "done", steps: 1, origin: "worker", tokens: { inputTokens: 120, outputTokens: 13 } });
    const convs = await worker["agent.conversations.list.v1"]({ limit: 5 }, ctx as never);
    expect(convs.conversations[0]).toMatchObject({ id: out.conversationId, title: "Note: milk" });
  });

  it("rejects an empty prompt", async () => {
    const { ctx } = fakeCtx([]);
    await expect(worker["agent.ask.v1"]({ prompt: "  " }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("surfaces model failures as errors with the run id", async () => {
    const { ctx } = fakeCtx([[{ type: "error", message: "No provider configured" }]]);
    await expect(worker["agent.ask.v1"]({ prompt: "hi" }, ctx as never)).rejects.toMatchObject({ code: "upstream_error", message: "No provider configured" });
  });

  it("respects maxSteps", async () => {
    const loop = [{ type: "tool_use", id: "x", name: "notes__create__v1", input: { text: "a" } }, { type: "done", stopReason: "tool_use" }];
    const { ctx, calls } = fakeCtx([loop, loop, loop, loop]);
    const out = await worker["agent.ask.v1"]({ prompt: "spam", maxSteps: 2 }, ctx as never);
    expect(out.status).toBe("stopped");
    expect(calls.filter((c) => c.op === "invoke")).toHaveLength(2);
  });
});

describe("agent.run.cancel.v1", () => {
  const seed = (kv: Map<string, unknown>, id: string, status: string, origin = "ui") => {
    kv.set(`run:${id}`, { id, status, origin });
    kv.set("runs", [...((kv.get("runs") as unknown[]) ?? []), { id, status, origin, startedAt: 1 }]);
  };

  it("flags the latest running UI run so its view stops it, and reports the run id", async () => {
    const { ctx, kv } = fakeCtx([]);
    seed(kv, "run_old", "done");
    seed(kv, "run_live", "running");
    expect(await worker["agent.run.cancel.v1"]({}, ctx as never)).toEqual({ cancelled: true, runId: "run_live" });
    expect(typeof kv.get("stop:run_live")).toBe("number");
    expect(kv.has("stop:run_old")).toBe(false);
  });

  it("takes an explicit task, and says why when there is nothing to stop", async () => {
    const { ctx, kv } = fakeCtx([]);
    seed(kv, "run_a", "waiting");
    seed(kv, "run_b", "done");
    seed(kv, "run_h", "running", "worker");
    expect(await worker["agent.run.cancel.v1"]({ task: "run_a" }, ctx as never)).toMatchObject({ cancelled: true, runId: "run_a" });
    expect(await worker["agent.run.cancel.v1"]({ task: "run_b" }, ctx as never)).toMatchObject({ cancelled: false, reason: "already_finished" });
    expect(await worker["agent.run.cancel.v1"]({ task: "run_h" }, ctx as never)).toMatchObject({ cancelled: false, reason: "headless_run" });
    await expect(worker["agent.run.cancel.v1"]({ task: "run_zzz" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    const none = fakeCtx([]);
    expect(await worker["agent.run.cancel.v1"]({}, none.ctx as never)).toEqual({ cancelled: false, reason: "no_active_run" });
  });
});

describe("what it can touch", () => {
  it("derives access from mode, side effect and task grants", () => {
    expect(accessFor({ id: "a", sideEffect: "none" }, "ask", []).label).toBe("Allowed");
    expect(accessFor({ id: "a", sideEffect: "local" }, "ask", []).label).toBe("Will ask");
    expect(accessFor({ id: "a", sideEffect: "local" }, "full", []).label).toBe("Allowed");
    expect(accessFor({ id: "a", sideEffect: "external" }, "full", []).label).toBe("Will ask");
    expect(accessFor({ id: "a", sideEffect: "external" }, "full", ["a"]).label).toBe("Allowed");
    expect(accessFor({ id: "a", sideEffect: "local" }, "read", []).label).toBe("Blocked");
  });
});
