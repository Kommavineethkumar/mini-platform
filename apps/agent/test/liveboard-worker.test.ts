// Live board: `agent.run.board.v1` (Canvas tells a run what people changed) and a headless run drawing its board.
import { describe, expect, it } from "vitest";
import type { Run } from "../src/core/types";
import worker from "../src/worker";
import type { ApplyInput } from "../src/core/liveboard/types";
import { ON, call, fakeCtx, runIn, say } from "./liveboardHost";

const edit = (id: string, more: Record<string, unknown> = {}) => ({ id, by: { id: "u_2", name: "Ravi" }, at: 5, kind: "change", after: "Buy oat milk instead", ...more });

describe("agent.run.board.v1", () => {
  it("hands a headless run the edits, once per id, and the run shows them to the model at its next step", async () => {
    const seen: unknown[] = [];
    const { ctx, kv, models, invoked } = fakeCtx(async (_args, n) => {
      if (n === 0) {
        const other = fakeCtx(() => [], ON, kv).ctx as never;
        seen.push(await worker["agent.run.board.v1"]({ task: runIn(kv), link: "mini://canvas/frame_1", edits: [edit("e1")] }, other));
        seen.push(await worker["agent.run.board.v1"]({ task: runIn(kv), edits: [edit("e1"), edit("e2", { kind: "add", shape: "shape_3", after: "And eggs" })] }, other));
        return call("t1", "notes__create__v1", { text: "milk" });
      }
      if (n === 1) return [{ type: "tool_use", id: "t2", name: "board_respond", input: { edit: "e1", verdict: "follow" } }, { type: "tool_use", id: "t3", name: "board_respond", input: { edit: "e2", verdict: "decline", reason: "Eggs were not asked for." } }, { type: "done", stopReason: "tool_use" }];
      return say("Added oat milk.");
    }, ON);
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctx as never);
    expect(out).toMatchObject({ status: "done", text: "Added oat milk." });
    expect(seen).toEqual([{ seen: ["e1"] }, { seen: ["e1", "e2"] }]);
    const second = JSON.stringify(models()[1].messages);
    expect(second).toContain("Buy oat milk instead");
    expect(second).toContain("And eggs");
    expect(second.match(/edit e1 /g)).toHaveLength(1);
    expect(JSON.stringify(models()[0].messages)).not.toContain("Buy oat milk instead");

    const applied = invoked().filter((a) => a.action === "canvas.liveboard.apply.v1").map((a) => a.input as ApplyInput);
    expect(applied.length).toBeGreaterThan(0);
    expect(applied.at(-1)?.doc).toMatchObject({ v: 1, task: out.runId, status: "complete" });
    const resolves = applied.flatMap((a) => a.resolve ?? []);
    expect(resolves).toContainEqual({ edit: "e1", verdict: "follow" });
    expect(resolves).toContainEqual({ edit: "e2", verdict: "decline", note: "Eggs were not asked for." });

    // the board's state is saved with the run
    const run = kv.get(`run:${out.runId}`) as Run;
    expect(run.liveBoard).toMatchObject({ on: true, mode: "always", frame: "frame_1", link: "mini://canvas/frame_1" });
    expect(run.liveBoard?.edits.map((e) => [e.edit.id, e.state])).toEqual([["e1", "follow"], ["e2", "decline"]]);

    // a run that has ended takes no more edits
    expect(await worker["agent.run.board.v1"]({ task: out.runId, edits: [edit("e9"), edit("e9")] }, ctx as never)).toEqual({ seen: ["e9"] });
  });

  it("a message the person sent from Mini's message box may ask for a drawing; another app's may not", async () => {
    const lab = { labsLiveBoard: true, liveBoard: "ask" };
    const offered = async (actor: unknown) => {
      const { ctx, models } = fakeCtx(() => say("Hello."), lab);
      await worker["agent.ask.v1"]({ prompt: "Draw how an index works" }, { ...ctx, actor } as never);
      return JSON.stringify(models()[0].tools).match(/"board_\w+"/g) ?? [];
    };
    expect(await offered({ kind: "user" })).toEqual(['"board_open"']);
    expect(await offered({ kind: "app", appId: "dev.other.app" })).toEqual([]);
  });

  it("with the lab off, a headless run draws nothing and is offered no board tools", async () => {
    const { ctx, models, invoked } = fakeCtx(() => say("Hello."));
    await worker["agent.ask.v1"]({ prompt: "hi" }, ctx as never);
    expect(invoked().some((a) => String(a.action).startsWith("canvas.liveboard."))).toBe(false);
    expect(JSON.stringify(models()[0].tools ?? [])).not.toContain("board_");
  });

  it("refuses input that is not the contract's shape", async () => {
    const { ctx } = fakeCtx(() => []);
    const bad = (input: unknown) => expect(worker["agent.run.board.v1"](input as never, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
    await bad({ edits: [] });
    await bad({ task: "run_1" });
    await bad({ task: "run_1", edits: "e1" });
    await bad({ task: "run_1", edits: [{ id: "e1" }] });
    await bad({ task: "run_1", edits: [edit("e1", { kind: "paint" })] });
    await bad({ task: "run_1", link: 5, edits: [] });
    await bad({ task: "run_1", edits: Array.from({ length: 201 }, (_, i) => edit(`e${i}`)) });
    await expect(worker["agent.run.board.v1"]({ task: "run_missing", edits: [edit("e1")] }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
  });
});
