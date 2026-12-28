// @vitest-environment happy-dom
// The live board, both sides joined (see liveboard.join.test.tsx): an edit the Agent answers "owner". The real worker runs
// the task against the real Canvas app; only the platform's action invoke and the owner's answer to a question are stood in.
//
// What the core does with an "owner" verdict (spec 7, 10.4): the edit is shown on the board as "Waiting for the owner" and
// the owner is asked through the approval path (`ask`). With no answer the edit stays with the owner and the run carries on:
// work that does not touch it runs, and a call that cannot be undone is held ("the hold rule") and asks the owner again
// before it may run. The owner's answer (follow or decline) settles the edit, lifts the hold and clears the mark.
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
import { boardStatus } from "../../agent/src/core/liveboard/view";
import type { Run } from "../../agent/src/core/types";
import { boardNotes } from "../../agent/src/ui/boardModel";
import worker from "../../agent/src/worker";
import { action } from "../../agent/test/fake";
import { ON, call, fakeCtx, runIn, say, type AskHost, type CapArgs } from "../../agent/test/liveboardHost";
import type { BoxShape, ShapeId } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { ASHA, joinHarness, tick, until } from "./liveboardJoin";

const join = joinHarness(mocks);

const WAITING = "Waiting for the owner";
const REASON = "Charts change what the owner asked for.";
const STEPS = [
  { id: "a", text: "Gather the numbers", status: "done" },
  { id: "b", text: "Draft", status: "doing" },
  { id: "c", text: "Send the report", status: "todo", after: ["b"] },
  { id: "d", text: "Archive the notes", status: "todo" },
];
const ACTIONS = [action("notes.create.v1", "local"), action("mail.send.v1", "external")];
const NOT_SENT = "mail.send.v1";

/** The run's own steps: not the board it is drawn on, nor the look it asks Builder for before it draws. */
const ownStep = (action: string): boolean => !action.startsWith("canvas.") && action !== "builder.kit.list.v1";

/** What the board, the stored run and the host's calls look like at one moment. */
interface Snap {
  texts: string[];
  step: string;
  /** The step's shape kind, and whether a "Waiting for the owner" mark sits right above it, in the same frame. */
  kind: string | undefined;
  markAbove: boolean;
  ran: string[];
  run: Run | undefined;
}

/**
 * One run in which Asha rewrites the step the Agent is on, the Agent hands the edit to the task's owner, does work that does
 * not depend on it, and then tries to send the report (which cannot be undone). `owner` is what the owner does when asked
 * about the send: nothing (the question expires), follow the edit, or decline it. The first question, put when the Agent
 * hands the edit over, always goes unanswered: the owner is not there yet.
 */
async function scenario(owner: "nobody" | "follow" | "decline") {
  const asha = await join.person(ASHA);
  const { deliveries, applies } = join;
  const kv = join.kv;
  const at: { step?: ShapeId } = {};
  const asked: string[] = [];
  const snaps: Record<"verdict" | "decision", Snap | undefined> = { verdict: undefined, decision: undefined };
  const told: { send?: string } = {};
  const stepB = () => asha.entry()?.steps.b?.[0];
  const stepD = () => asha.entry()?.steps.d?.[0];
  const marked = () => asha.texts().includes(WAITING);
  const markAbove = (): boolean => {
    const target = at.step ? asha.shape(at.step) : undefined;
    const marks = asha.board.entries().map((e) => e.value as Partial<BoxShape>).filter((v) => v.text === WAITING);
    return !!target && marks.some((m) => m.x === target.x && typeof m.y === "number" && m.y < target.y && target.y - m.y <= 40 && m.parent?.id === target.parent.id);
  };
  const snap = (): Snap => ({
    texts: asha.texts(),
    step: at.step ? asha.text(at.step) : "",
    kind: at.step ? asha.shape(at.step)?.kind : undefined,
    markAbove: markAbove(),
    ran: host.invoked().map((a) => String(a.action)).filter(ownStep),
    run: kv.get(`run:${runIn(kv)}`) as Run | undefined,
  });

  const respond = async (args: CapArgs, n: number) => {
    if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS, focus: "b" });
    if (n === 1) {
      await until("the plan is on Asha's board", () => { const s = stepB(); return !!s && asha.text(s).includes("Draft"); });
      const step = stepB();
      const was = step && asha.board.get(step);
      if (!step || !was) throw new Error("the step is not on the board");
      at.step = step;
      await act(async () => { await asha.board.update(step, { ...was.value, text: "Draft it with charts" } as never); });
      await tick(QUIET_MS + 400);
      await until("Canvas has told the Agent", () => deliveries().length > 0);
      return call("t2", "notes__create__v1", { text: "numbers" });
    }
    if (n === 2) return call("t3", "board_respond", { edit: deliveries()[0].input.edits[0].id, verdict: "owner", reason: REASON });
    if (n === 3) {
      await until("the board shows the wait", marked);
      snaps.verdict = snap();
      return call("t4", "notes__create__v1", { text: "archive the notes" });
    }
    if (n === 4) return call("t5", "mail__send__v1", { text: "the report" });
    if (n === 5) {
      told.send = JSON.stringify(args.messages);
      if (owner === "nobody") return say("Done.");
      const text = owner === "follow" ? "Draft it with charts" : "Draft";
      return call("t6", "board_draw", { steps: STEPS.map((s) => (s.id === "b" ? { ...s, text } : s)).map((s) => ({ ...s, status: "done" })) });
    }
    return say("Done.");
  };
  const askHost: AskHost = async (q, n) => {
    asked.push(q.prompt);
    if (n === 0) return { status: "expired" };
    // The send is being tried: the run is blocked here until the owner decides.
    await until("the board shows the wait", marked);
    snaps.decision = snap();
    return owner === "nobody" ? { status: "expired" } : { status: "allowed", answer: { choiceId: owner } };
  };
  const host = fakeCtx(respond, ON, kv, join.toCanvas, ACTIONS, askHost);
  const out = await worker["agent.ask.v1"]({ prompt: "ship the report" } as never, host.ctx as never) as { status: string; runId: string };
  await tick(QUIET_MS + 400);
  const step = at.step;
  if (!step || !snaps.verdict || !snaps.decision) throw new Error("the run never got as far as the owner's decision");
  return { asha, host, out, kv, asked, told, step, verdict: snaps.verdict, decision: snaps.decision, stepD, snap, applies };
}

describe("an edit the Agent hands to the task's owner, the Agent and Canvas joined", () => {
  it("shows 'Waiting for the owner' on the board, on the step and as a mark, not only in the Agent's state", { timeout: 60_000 }, async () => {
    const { asha, step, verdict, decision, out } = await scenario("nobody");
    expect(join.refused).toEqual([]);
    // As Asha (or anyone else in the room) sees it as soon as the verdict is given.
    // The step keeps the words Asha gave it (Canvas never overwrites a person's text), and its shape says it is waiting.
    expect(verdict.step).toContain("Draft it with charts");
    expect(verdict.markAbove).toBe(true);
    expect(verdict.texts.filter((t) => t === WAITING)).toHaveLength(1);
    expect(decision.markAbove).toBe(true);
    expect(decision.texts).toContain(WAITING);
    // The verdict went to Canvas as the contract's "owner" resolve for that edit.
    const edit = join.deliveries()[0].input.edits[0].id;
    expect(join.applies().some((a) => (a.input.resolve ?? []).some((r) => r.edit === edit && r.verdict === "owner"))).toBe(true);
    expect(join.applies().every((a) => a.output.applied)).toBe(true);
    // The Agent's own state agrees: the run is persisted with one edit waiting for the owner, and says so in its view.
    expect(boardStatus(verdict.run)).toMatchObject({ on: true, waitingOwner: 1 });
    expect(boardNotes(verdict.run)).toContain("An edit on the board is waiting for your answer.");
    // Nobody ever decided. When the run ends the board is redrawn as the Agent has it, and the step still reads as waiting.
    expect(out.status).toBe("done");
    expect(asha.text(step)).toContain(`[${WAITING}]`);
    // And the Agent's own drawing says the step waits: its status went to Canvas as "waiting_owner".
    expect(join.applies().some((a) => a.input.doc.steps.some((x) => x.id === "b" && x.status === "waiting_owner"))).toBe(true);
  });

  it("holds the step that cannot be undone while the decision is open, and carries on with independent work", { timeout: 60_000 }, async () => {
    const { host, verdict, decision, asked, told, out, snap } = await scenario("nobody");
    // Independent work ran straight after the verdict, while the edit was still with the owner.
    expect(verdict.ran).toEqual(["notes.create.v1"]);
    expect(snap().ran.filter((a) => a === "notes.create.v1")).toHaveLength(2);
    // The send was attempted and the owner asked again; while that question was open, the send had not run.
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("Asha");
    expect(decision.ran).toEqual(["notes.create.v1", "notes.create.v1"]);
    expect(decision.run?.status).toBe("waiting");
    expect(boardStatus(decision.run)).toMatchObject({ waitingOwner: 1, held: ["b"] });
    // The owner never answered: the call was not made at all, and the model was told why and that other work can go on.
    expect(host.invoked().map((a) => a.action)).not.toContain(NOT_SENT);
    expect(told.send).toContain("Holding: checking a change");
    expect(told.send).toContain("Work that does not depend on it can carry on");
    expect(out.status).toBe("done");
  });

  it("owner approves: the send runs, the edit is followed on the board, the wait is gone and the flow goes on with it", { timeout: 60_000 }, async () => {
    const { asha, host, step, verdict, decision, out, snap } = await scenario("follow");
    expect(join.refused).toEqual([]);
    // While the owner was deciding the send waited and the board showed the wait.
    expect(decision.ran).not.toContain(NOT_SENT);
    expect(decision.texts).toContain(WAITING);
    expect(boardStatus(decision.run)).toMatchObject({ waitingOwner: 1 });
    expect(verdict.ran).toEqual(["notes.create.v1"]);
    // After: the send went through, in order, and the model carried on to the flow including the edit.
    expect(host.invoked().map((a) => String(a.action)).filter(ownStep)).toEqual(["notes.create.v1", "notes.create.v1", NOT_SENT]);
    expect(out.status).toBe("done");
    await until("the wait is gone from the board", () => !asha.texts().includes(WAITING));
    expect(asha.text(step)).toContain("Draft it with charts");
    expect(asha.text(step)).toContain("[Done]");
    expect(asha.shape(step)?.kind).toBe("rect");
    expect(asha.texts().some((t) => t.includes(WAITING))).toBe(false);
    const edit = join.deliveries()[0].input.edits[0].id;
    expect(join.applies().some((a) => (a.input.resolve ?? []).some((r) => r.edit === edit && r.verdict === "follow"))).toBe(true);
    // The Agent's view: nothing is waiting any more, and the edit is recorded as followed.
    const after = snap().run;
    expect(boardStatus(after)?.waitingOwner).toBeFalsy();
    expect(boardStatus(after)?.held).toEqual([]);
    expect(boardNotes(after)).toEqual([]);
    expect(after?.liveBoard?.edits.map((e) => [e.edit.id, e.state])).toEqual([[edit, "follow"]]);
  });

  it("owner refuses: the step is put back as the Agent wrote it, the send still runs as planned, and the wait is gone", { timeout: 60_000 }, async () => {
    const { asha, host, step, decision, out, snap } = await scenario("decline");
    expect(join.refused).toEqual([]);
    expect(decision.ran).not.toContain(NOT_SENT);
    expect(decision.markAbove).toBe(true);
    expect(boardStatus(decision.run)).toMatchObject({ waitingOwner: 1 });
    expect(host.invoked().map((a) => String(a.action)).filter(ownStep)).toEqual(["notes.create.v1", "notes.create.v1", NOT_SENT]);
    expect(out.status).toBe("done");
    await until("the wait is gone from the board", () => !asha.texts().includes(WAITING));
    // The person's rewrite is undone and the owner's refusal is pinned beside it.
    expect(asha.text(step)).toContain("Draft");
    expect(asha.text(step)).not.toContain("with charts");
    expect(asha.text(step)).toContain("[Done]");
    expect(asha.shape(step)?.kind).toBe("rect");
    expect(asha.texts().some((t) => /chose not to follow/.test(t))).toBe(true);
    const edit = join.deliveries()[0].input.edits[0].id;
    expect(join.applies().some((a) => (a.input.resolve ?? []).some((r) => r.edit === edit && r.verdict === "decline"))).toBe(true);
    const after = snap().run;
    expect(boardStatus(after)?.waitingOwner).toBeFalsy();
    expect(boardNotes(after)).toEqual([]);
    expect(after?.liveBoard?.edits.map((e) => [e.edit.id, e.state])).toEqual([[edit, "decline"]]);
  });
});
