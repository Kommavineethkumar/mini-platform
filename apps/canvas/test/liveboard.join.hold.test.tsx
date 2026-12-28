// @vitest-environment happy-dom
// The live board's hold rule and its not interrupting, with both sides real (see liveboard.join.test.tsx): an edit a person makes on the
// board holds a call that cannot be undone until the Agent answers it, never stops a call already started, and never aborts a model reply or
// a tool call in flight.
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
import { boardStatus } from "../../agent/src/core/liveboard/view";
import { action } from "../../agent/test/fake";
import { ON, call, fakeCtx, runIn, say, type CapArgs, type Invoke } from "../../agent/test/liveboardHost";
import { QUIET_MS } from "../src/useLiveboard";
import type { ShapeId } from "../src/model";
import { ASHA, joinHarness, until, tick, type JoinPerson } from "./liveboardJoin";

const join = joinHarness(mocks);

const STEPS = [
  { id: "a", text: "Gather the numbers", status: "done" },
  { id: "b", text: "Draft", status: "doing" },
  { id: "c", text: "Send", status: "todo" },
];
const WITH_CHARTS = "Draft it with charts";
const ACTIONS = [
  action("notes.create.v1", "local"), action("notes.list.v1"),
  action("files.delete.v1", "destructive"), action("mail.send.v1", "external"), action("crm.sync.v1", "external"),
];
const OK = { status: "ok", output: { ok: true }, invocation: "i" };
const draw = () => call("t0", "board_draw", { title: "Ship the report", steps: STEPS, focus: "b" });

const stepB = (p: JoinPerson) => p.entry()?.steps.b?.[0];
const lastStepB = () => join.applies().at(-1)?.input.doc.steps.find((s) => s.id === "b");
/** Asha rewrites a step (the one the Agent is on by default; the board keeps a person's own text on a step they edited, so the hold tests edit the one after it); resolves with the edit's id once Canvas has told the Agent. */
async function edits(p: JoinPerson, text = WITH_CHARTS, key = "b"): Promise<string> {
  await until("the plan is on Asha's board", () => { const s = stepB(p); return !!s && p.text(s).includes("Draft"); });
  const at: ShapeId | undefined = p.entry()?.steps[key]?.[0];
  const was = at && p.board.get(at);
  if (!at || !was) throw new Error("the step is not on the board");
  const before = join.deliveries().length;
  await act(async () => { await p.board.update(at, { ...was.value, text } as never); });
  await tick(QUIET_MS + 400);
  await until("Canvas has told the Agent", () => join.deliveries().length > before);
  const id = join.deliveries().at(-1)?.input.edits[0]?.id;
  if (!id) throw new Error("no edit was delivered");
  return id;
}
const respondTo = (id: string, verdict: string, reason?: string) => call(`r_${verdict}`, "board_respond", { edit: id, verdict, ...(reason ? { reason } : {}) });
const heldNow = () => { const id = runIn(join.kv); return id ? boardStatus(join.run<Run>(id))?.held ?? [] : []; };
const startRun = (host: ReturnType<typeof fakeCtx>) => worker["agent.ask.v1"]({ prompt: "ship the report" } as never, host.ctx as never) as Promise<{ status: string; runId: string }>;
const count = (hay: unknown, needle: string) => JSON.stringify(hay).split(needle).length - 1;

/** The task's own steps: not the look it asks Builder for before it draws. */
const ownStep = (action: string): boolean => action !== "builder.kit.list.v1";

describe("the hold rule, both sides real", () => {
  it.each([
    ["destructive", "files__delete__v1", "files.delete.v1"],
    ["send_publish", "mail__send__v1", "mail.send.v1"],
    ["write_external", "crm__sync__v1", "crm.sync.v1"],
  ])("holds a %s call while an edit is unanswered, shows it on the board, and runs it once the edit is answered", { timeout: 60_000 }, async (_risk, tool, id) => {
    const asha = await join.person(ASHA);
    const ranAt: number[] = [];
    const seen: { held?: string[]; heldBoard?: string; heldDoc?: string; edit?: string } = {};
    const invoke: Invoke = (a, input) => {
      if (a.startsWith("canvas.")) return join.toCanvas(a, input);
      if (a === id) ranAt.push(host.models().length);
      return OK;
    };
    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return draw();
      if (n === 1) { seen.edit = await edits(asha, "Send it tomorrow", "c"); return call("t1", tool, { text: "x" }); }
      if (n === 2) {
        // the model was refused: the call did not run, and the board shows the step holding
        const at = stepB(asha);
        await until("the board shows the step holding", () => !!at && asha.text(at).includes("[Holding]") && lastStepB()?.status === "holding");
        seen.heldBoard = at && asha.text(at);
        seen.heldDoc = lastStepB()?.status;
        await until("the run records the hold", () => heldNow().length === 1);
        seen.held = heldNow();
        expect(ranAt).toEqual([]);
        return respondTo(seen.edit ?? "", "decline", "The numbers stay as they are.");
      }
      if (n === 3) return call("t2", tool, { text: "x" });
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke, ACTIONS);
    const out = await startRun(host);
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    expect(seen.heldDoc).toBe("holding");
    expect(seen.heldBoard).toContain("[Holding]");
    expect(seen.held).toHaveLength(1);
    // it ran once, and only after the model had answered the edit (four model calls had been made when the retry ran)
    expect(ranAt).toEqual([4]);
    expect(count(host.models()[2].messages, "Holding: checking a change")).toBeGreaterThan(0);
    // the hold is gone from the board and from the run
    const at = stepB(asha);
    await until("the board no longer shows the hold", () => !!at && !asha.text(at).includes("[Holding]") && lastStepB()?.status !== "holding");
    expect(heldNow()).toEqual([]);
    expect(join.applies().every((a) => a.output.applied)).toBe(true);
  });

  it("an edit answered later still holds the call, until it is answered for good", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const ranAt: number[] = [];
    let edit = "";
    const invoke: Invoke = (a, input) => {
      if (a.startsWith("canvas.")) return join.toCanvas(a, input);
      if (a === "mail.send.v1") ranAt.push(host.models().length);
      return OK;
    };
    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return draw();
      if (n === 1) { edit = await edits(asha, "Send it tomorrow", "c"); return call("t1", "mail__send__v1", { text: "x" }); }
      if (n === 2) return respondTo(edit, "later");
      if (n === 3) return call("t2", "mail__send__v1", { text: "x" });
      if (n === 4) {
        // answered `later`, and the send is refused again
        expect(ranAt).toEqual([]);
        const at = stepB(asha);
        await until("the step still reads holding", () => !!at && asha.text(at).includes("[Holding]"));
        expect(heldNow()).toHaveLength(1);
        return respondTo(edit, "decline", "No charts.");
      }
      if (n === 5) return call("t3", "mail__send__v1", { text: "x" });
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke, ACTIONS);
    const out = await startRun(host);
    expect(out.status).toBe("done");
    expect(ranAt).toEqual([6]);
    expect(heldNow()).toEqual([]);
    expect(join.refused).toEqual([]);
  });

  it("an edit that arrives after the call has started cannot stop it: the call completes and the board says it was too late", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    let started = false, finished = false;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const invoke: Invoke = async (a, input) => {
      if (a.startsWith("canvas.")) return join.toCanvas(a, input);
      if (a === "mail.send.v1") { started = true; await gate; finished = true; }
      return OK;
    };
    let edit = "";
    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return draw();
      if (n === 1) {
        await until("the plan is on Asha's board", () => { const s = stepB(asha); return !!s && asha.text(s).includes("Draft"); });
        return call("t1", "mail__send__v1", { text: "x" });
      }
      if (n === 2) return respondTo(edit, "decline", "Already sent.");
      return say("Sent.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke, ACTIONS);
    const running = startRun(host);
    await until("the send is under way", () => started);
    edit = await edits(asha);
    expect(finished).toBe(false);
    release();
    const out = await running;
    expect(out.status).toBe("done");
    expect(finished).toBe(true);
    expect(host.invoked().filter((i) => i.action === "mail.send.v1")).toHaveLength(1);
    // the doc sent to Canvas carries the late note, and the board shows it beside the step
    await until("the late note is on the board", () => join.applies().some((a) => (a.input.doc.notes ?? []).some((n) => n.kind === "late" && n.on === edit)));
    await until("the note reads on Asha's board", () => asha.texts().some((t) => t.startsWith("Too late to change")));
    expect(join.refused).toEqual([]);
  });

  it("calls that can be undone are not held, even with an edit unanswered", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const ranAt: Record<string, number> = {};
    const invoke: Invoke = (a, input) => {
      if (a.startsWith("canvas.")) return join.toCanvas(a, input);
      if (ownStep(a)) ranAt[a] = host.models().length;
      return OK;
    };
    let edit = "";
    const states: { held: string[]; boardHolding: boolean }[] = [];
    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return draw();
      if (n === 1) { edit = await edits(asha); return call("t1", "notes__create__v1", { text: "a" }); }
      if (n === 2) return call("t2", "notes__list__v1", {});
      if (n === 3) {
        await tick(300);
        const at = stepB(asha);
        states.push({ held: heldNow(), boardHolding: !!at && asha.text(at).includes("[Holding]") });
        return respondTo(edit, "decline", "No charts.");
      }
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke, ACTIONS);
    const out = await startRun(host);
    expect(out.status).toBe("done");
    // each ran straight away: as soon as the model asked for it (model calls made so far), with the edit still unanswered
    expect(ranAt).toEqual({ "notes.create.v1": 2, "notes.list.v1": 3 });
    expect(states).toEqual([{ held: [], boardHolding: false }]);
    expect(join.refused).toEqual([]);
  });
});

describe("board edits do not interrupt", () => {
  it("an edit during a model reply leaves the reply alone and reaches the model at the next call, once", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const ran: string[] = [];
    let edit = "";
    const invoke: Invoke = (a, input) => {
      if (a.startsWith("canvas.")) return join.toCanvas(a, input);
      if (ownStep(a)) ran.push(a);
      return OK;
    };
    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return draw();
      // the edit reaches the Agent before this reply returns
      if (n === 1) { edit = await edits(asha); return call("t1", "notes__create__v1", { text: "a" }); }
      if (n === 2) return respondTo(edit, "decline", "No charts.");
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke, ACTIONS);
    const out = await startRun(host);
    expect(out.status).toBe("done");
    // the reply was used as returned, and no model call was made in its place
    expect(ran).toEqual(["notes.create.v1"]);
    expect(host.models()).toHaveLength(4);
    // the model was not shown the edit in the call that was in flight, and was shown it once at the next
    expect(count(host.models()[1].messages, "Board changes:")).toBe(0);
    expect(count(host.models()[2].messages, "Board changes:")).toBe(1);
    expect(count(host.models()[2].messages, WITH_CHARTS)).toBeGreaterThan(0);
    expect(count(host.models()[3].messages, "Board changes:")).toBe(1);
    expect(join.refused).toEqual([]);
  });

  it("an edit during a tool call lets the call finish with its result, and reaches the model at the next call, once", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    let edit = "";
    let done = false;
    const invoke: Invoke = async (a, input) => {
      if (a.startsWith("canvas.")) return join.toCanvas(a, input);
      if (a === "notes.create.v1") {
        edit = await edits(asha);
        done = true;
        return { status: "ok", output: { id: "n_77" }, invocation: "i" };
      }
      return OK;
    };
    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return draw();
      if (n === 1) {
        await until("the plan is on Asha's board", () => { const s = stepB(asha); return !!s && asha.text(s).includes("Draft"); });
        return call("t1", "notes__create__v1", { text: "a" });
      }
      if (n === 2) return respondTo(edit, "decline", "No charts.");
      return say("Done.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke, ACTIONS);
    const out = await startRun(host);
    expect(out.status).toBe("done");
    expect(done).toBe(true);
    expect(host.models()).toHaveLength(4);
    // the call's own result is what the model sees, together with the edit, once
    expect(count(host.models()[2].messages, "n_77")).toBeGreaterThan(0);
    expect(count(host.models()[2].messages, "Board changes:")).toBe(1);
    expect(count(host.models()[3].messages, "Board changes:")).toBe(1);
    expect(join.refused).toEqual([]);
  });
});
