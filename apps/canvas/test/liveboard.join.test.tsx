// @vitest-environment happy-dom
// The live board, both sides joined: the Agent's real worker (its run loop, board, inbox and Canvas writer) and the real
// Canvas app (App.tsx with its live board engine and rooms). Neither is faked. Only the platform's action invoke is stood
// in for, by a bridge that checks every payload against the receiving app's manifest schema before passing it on, the way
// the host does, so a call one side would send and the other's manifest would refuse fails the test.
import { describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  call: undefined as unknown as (action: string, input: unknown) => Promise<unknown>,
}));
// These tasks go on the team's shared board, as when the person picks it. A task's own board: liveboard.session.test.tsx.
vi.mock("../../agent/src/core/liveboard/view", async (actual) => {
  const real = await actual<typeof import("../../agent/src/core/liveboard/view")>();
  return { ...real, liveBoardOptions: ((s, o = {}) => real.liveBoardOptions(s, { board: {}, ...o })) satisfies typeof real.liveBoardOptions };
});
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (action: string, fn: (input: unknown) => unknown) => {
    mocks.handlers.set(action, fn);
    return () => { if (mocks.handlers.get(action) === fn) mocks.handlers.delete(action); };
  };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(() => () => {}),
      call: (action: string, input: unknown) => mocks.call(action, input),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { ON, call, fakeCtx, say, type CapArgs } from "../../agent/test/liveboardHost";
import { APPLY_ACTION, EDITS_ACTION } from "../src/liveboard";
import type { ShapeId } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { ASHA, SCHEMAS, joinHarness, tick, until, violations } from "./liveboardJoin";

const join = joinHarness(mocks);

const STEPS = [
  { id: "a", text: "Gather the numbers", status: "done" },
  { id: "b", text: "Draft", status: "doing" },
  { id: "c", text: "Send", status: "todo" },
];
const NOTE = "Charts would double the run time.";

describe("the Agent's run and the Canvas board, joined", () => {
  it("the schema check refuses what a manifest refuses", () => {
    const edit = { id: "e 1", by: { id: "u", name: "U" }, at: 1, kind: "change" };
    expect(violations(SCHEMAS[EDITS_ACTION].input, { task: "run_1", edits: [edit] }).join()).toContain("does not match");
    expect(violations(SCHEMAS[EDITS_ACTION].input, { edits: [] }).join()).toContain("$.task: is required");
    expect(violations(SCHEMAS[APPLY_ACTION].input, { doc: "x" }).join()).toContain("$.doc: is string, not object");
  });

  it("a run draws its plan, a teammate's edit reaches the model once, a decline puts the step back, and the finished run stays quiet", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const { toCanvas, toAgent, applies, deliveries } = join;
    const kv = join.kv;
    const stepB = () => asha.entry()?.steps.b?.[0];
    const seenBy: { step?: ShapeId } = {};
    let shown = "";

    const respond = async (args: CapArgs, n: number) => {
      if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS, focus: "b" });
      if (n === 1) {
        // The run's drawing is on the team's board; Asha rewrites the step the Agent is on.
        await until("the plan is on Asha's board", () => { const s = stepB(); return !!s && asha.text(s).includes("Draft"); });
        const at = stepB();
        const was = at && asha.board.get(at);
        if (!at || !was) throw new Error("the step is not on the board");
        seenBy.step = at;
        await act(async () => { await asha.board.update(at, { ...was.value, text: "Draft it with charts" } as never); });
        await tick(QUIET_MS + 400);
        await until("Canvas has told the Agent", () => deliveries().length > 0);
        return call("t2", "notes__create__v1", { text: "numbers" });
      }
      if (n === 2) {
        shown = JSON.stringify(args.messages);
        return call("t3", "board_respond", { edit: deliveries()[0].input.edits[0].id, verdict: "decline", reason: NOTE });
      }
      if (n === 3) {
        await until("the step is put back", () => !!seenBy.step && !asha.text(seenBy.step).includes("with charts"));
        return say("Report sent.");
      }
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, kv, toCanvas);
    const out = await worker["agent.ask.v1"]({ prompt: "ship the report" } as never, host.ctx as never) as { status: string; runId: string };
    await tick(200);
    expect(out.status).toBe("done");
    const step = seenBy.step;
    if (!step) throw new Error("the run never reached the step where Asha edits");
    expect(join.refused).toEqual([]);

    // Canvas told the Agent once, in the Agent's own terms, and the Agent took it.
    const [first] = deliveries();
    expect(first.input.task).toBe(out.runId);
    expect(first.input.edits).toHaveLength(1);
    expect(first.input.edits[0]).toMatchObject({ kind: "change", step: "b", shape: step, by: ASHA, after: "Draft it with charts" });
    expect(first.output.seen).toEqual([first.input.edits[0].id]);
    expect(deliveries().flatMap((d) => d.input.edits.map((e) => e.id))).toEqual([first.input.edits[0].id]);

    // The model saw the edit as Asha's, at the step after it arrived, and once.
    expect(shown).toContain("Draft it with charts");
    expect(shown).toContain("Asha");
    expect(JSON.stringify(host.models()[1].messages)).not.toContain("Draft it with charts");
    expect(JSON.stringify(host.models()[3].messages).split("Draft it with charts").length).toBe(shown.split("Draft it with charts").length);

    // The decline went back through Canvas: the step reads as the Agent wrote it, with the reason beside it.
    expect(applies().some((a) => (a.input.resolve ?? []).some((r) => r.edit === first.input.edits[0].id && r.verdict === "decline"))).toBe(true);
    expect(asha.text(step)).toContain("Draft");
    expect(asha.text(step)).not.toContain("with charts");
    expect(asha.texts().some((t) => t.includes(NOTE))).toBe(true);

    // Every write was taken, and the last one closed the task on the board.
    expect(applies().length).toBeGreaterThan(1);
    expect(applies().every((a) => a.output.applied)).toBe(true);
    expect(applies().map((a) => a.input.doc).at(-1)).toMatchObject({ task: out.runId, status: "complete" });
    const run = kv.get(`run:${out.runId}`) as Run;
    expect(run.liveBoard?.lastApply).toMatchObject({ applied: true });
    expect(run.liveBoard?.edits.map((e) => [e.edit.id, e.state])).toEqual([[first.input.edits[0].id, "decline"]]);
    expect(run.liveBoard?.frame).toBe(asha.entry()?.frame[0]);

    // The same edit sent again after the run has ended is acknowledged, so Canvas stops sending it, and nothing is redrawn.
    const before = applies().length;
    expect(await toAgent(EDITS_ACTION, first.input)).toEqual({ seen: [first.input.edits[0].id] });
    await tick(QUIET_MS + 400);
    expect(applies()).toHaveLength(before);
    expect(deliveries().filter((d) => d.input.edits.some((e) => !d.output.seen.includes(e.id)))).toEqual([]);
    expect(join.refused).toEqual([]);
  });
});
