// @vitest-environment happy-dom
// The live board when the board is not there to be drawn on: no Canvas pane open, Canvas missing, the call refused, the call
// throwing. The Agent's real worker runs against the real Canvas app (see liveboard.join.test.tsx); only the platform's
// action invoke is stood in for, and here each test makes it answer the way the host does for the condition. The run must
// go on to its end, `run.liveBoard.lastApply` must say which condition it was, nothing may retry in a loop, and once the
// board is there again ONE apply must bring the frame fully up to date.
//
// How the real host answers a `handler: "ui"` action when no view of the app is open (crates/mini-host/src/dispatch.rs,
// `Handler::Ui`, ~line 2110; docs/CONTRACT.md § 4 "UI-handled actions"): it emits `action.ui_invoke` and waits UI_TIMEOUT
// (30 s); with nobody answering the call ends in an error `timeout` ("<App> did not answer within 30 s. Is its view open?").
// It never answers `{ applied: false }` itself: that output is Canvas's own answer when its handler has no engine to draw on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { ON, call, fakeCtx, runIn, say, type CapArgs, type Invoke } from "../../agent/test/liveboardHost";
import { APPLY_ACTION, LIVEBOARD_ROOM, READ_ACTION, STATUS_WORD, focusKey, type FocusEntry, type StepStatus } from "../src/liveboard";
import { ASHA, SCHEMAS, joinHarness, tick, until, violations, type JoinPerson } from "./liveboardJoin";

const join = joinHarness(mocks);

// ---------------------------------------------------------------- what the platform answers

/** What the Agent's apply call meets, besides a healthy Canvas. */
type Fault = "none" | "applied-false" | "missing" | "denied" | "error";
const HOST_TIMEOUT = "Canvas did not answer within 30 s. Is its view open?";
const MISSING = "Canvas is not installed.";
const DENIED = "Canvas may not draw for this task.";
const BOOM = "unexpected: the apply handler blew up";
const NOT_OPEN = "The board is not open.";

const failure = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});

// ---------------------------------------------------------------- the script the model plays

interface Want { title: string; steps: { id: string; text: string; status: StepStatus }[]; noticed: string[]; ideas: string[]; focus: string; complete: boolean }

const D0 = { title: "Ship the report", steps: [{ id: "a", text: "Gather the numbers", status: "doing" }, { id: "b", text: "Draft", status: "todo" }, { id: "c", text: "Send", status: "todo" }], focus: "a" };
const D1 = { steps: [{ id: "a", status: "done" }, { id: "b", text: "Draft with charts", status: "doing" }], noticed: [{ id: "n1", text: "The Q3 file is stale" }], focus: "b" };
const D2 = { steps: [{ id: "b", status: "done" }, { id: "c", text: "Send to the team", status: "doing" }], ideas: [{ id: "i1", text: "Attach the chart as a PNG" }], focus: "c" };

const AFTER_D0: Want = { title: "Ship the report", steps: [{ id: "a", text: "Gather the numbers", status: "doing" }, { id: "b", text: "Draft", status: "todo" }, { id: "c", text: "Send", status: "todo" }], noticed: [], ideas: [], focus: "a", complete: false };
const AFTER_D1: Want = { ...AFTER_D0, steps: [{ id: "a", text: "Gather the numbers", status: "done" }, { id: "b", text: "Draft with charts", status: "doing" }, { id: "c", text: "Send", status: "todo" }], noticed: ["The Q3 file is stale"], focus: "b" };
const AFTER_D2: Want = { ...AFTER_D1, steps: [{ id: "a", text: "Gather the numbers", status: "done" }, { id: "b", text: "Draft with charts", status: "done" }, { id: "c", text: "Send to the team", status: "doing" }], ideas: ["Attach the chart as a PNG"], focus: "c" };
const FINISHED: Want = { ...AFTER_D2, complete: true };

/** Model turn n answers with REPLIES[n]; the turns between draws are other tools, which must run whatever the board does. */
const REPLIES: unknown[][] = [
  call("t1", "board_draw", D0),
  call("t2", "notes__create__v1", { text: "numbers" }),
  call("t3", "board_draw", D1),
  call("t4", "notes__create__v1", { text: "chart" }),
  call("t5", "board_draw", D2),
  say("Report sent."),
];
// Writes a run of this script makes: one per board change (3 draws) and one when it ends, plus one at the start: the first
// draw starts the board and the loop's plan sync (no frame yet) schedules a write while the first is in flight, so the
// first draw goes out twice. A constant, not a loop; it is what the healthy path does too.
const MAX_WRITES = 5;

// ---------------------------------------------------------------- the run

interface Marks { attempts: number; applied: number }
interface Plan {
  fault?: Fault;
  /** Runs at the start of model turn n (after the writes of the turn before have settled). */
  before?: Record<number, () => Promise<void>>;
}

function scenario() {
  const s = { fault: "none" as Fault, attempts: [] as string[], inflight: 0, notes: 0, marks: {} as Record<number, Marks> };

  /** The platform between the Agent and Canvas: Canvas's own answers when it is there, the host's when it is not. */
  const invoke: Invoke = async (action, input) => {
    if (action !== APPLY_ACTION) {
      if (action === "notes.create.v1") s.notes++;
      return join.toCanvas(action, input);
    }
    s.inflight++;
    try {
      // No view of Canvas open: the host waits for an answer that never comes and ends the call with `timeout`.
      if (!join.paneOpen()) { s.attempts.push("closed"); throw failure(HOST_TIMEOUT, "timeout"); }
      switch (s.fault) {
        case "missing": s.attempts.push("missing"); throw failure(MISSING, "not_found");
        case "error": s.attempts.push("error"); throw failure(BOOM);
        case "denied": s.attempts.push("denied"); return { status: "denied", error: { code: "forbidden", message: DENIED }, invocation: "i" };
        case "applied-false": {
          s.attempts.push("applied-false");
          const output = { applied: false };
          expect(violations(SCHEMAS[APPLY_ACTION].output, output)).toEqual([]);
          return { status: "ok", output, invocation: "i" };
        }
        default: s.attempts.push("canvas"); return await join.toCanvas(action, input);
      }
    } finally { s.inflight--; }
  };

  async function go(plan: Plan = {}) {
    if (plan.fault) s.fault = plan.fault;
    let shown = "";
    const respond = async (args: CapArgs, n: number) => {
      await tick(40);
      await until("the board's writes have settled", () => s.inflight === 0);
      await tick(40);
      s.marks[n] = { attempts: s.attempts.length, applied: join.applies().length };
      await plan.before?.[n]?.();
      shown += JSON.stringify(args.messages ?? []);
      return REPLIES[n] ?? say("Done.");
    };
    const host = fakeCtx(respond, ON, join.kv, invoke);
    const out = await worker["agent.ask.v1"]({ prompt: "ship the report" } as never, host.ctx as never) as { status: string; runId: string };
    await tick(200);
    const run = join.kv.get(`run:${out.runId}`) as Run;
    return { out, run, host, shown, last: run.liveBoard?.lastApply };
  }
  return { s, go };
}

// ---------------------------------------------------------------- what a person sees

/** The board as another person sees it, against what the Agent has drawn so far. */
function expectBoard(asha: JoinPerson, runId: string, want: Want) {
  const entry = asha.entry(runId);
  expect(entry?.status).toBe(want.complete ? "complete" : "active");
  for (const st of want.steps) {
    const shape = entry?.steps[st.id]?.[0];
    expect(shape, `step ${st.id} is on the board`).toBeDefined();
    const text = shape ? asha.text(shape) : "";
    expect(text, `step ${st.id}`).toContain(st.text);
    expect(text, `step ${st.id} status`).toContain(`[${STATUS_WORD[st.status]}]`);
  }
  expect(entry?.title).toBe(want.title);
  const all = asha.texts();
  for (const n of want.noticed) expect(all.some((t) => t.includes(n)), `noticed: ${n}`).toBe(true);
  for (const i of want.ideas) expect(all.some((t) => t.includes(i)), `idea: ${i}`).toBe(true);
  if (!want.noticed.length) expect(all.some((t) => t.includes("Noticed along the way"))).toBe(false);
  if (!want.ideas.length) expect(all.some((t) => t.startsWith("Idea"))).toBe(false);
  expect((asha.books.get(focusKey(runId))?.value as FocusEntry | undefined)?.step, "the focus").toBe(want.complete ? undefined : want.focus); // a finished frame has no cursor
}

const sameStale = (asha: JoinPerson, runId: string, want: Want) => expect(() => expectBoard(asha, runId, want)).toThrow();

const runIdNow = () => runIn(join.kv);

// ================================================================ item 6

describe("the board is not open: the run goes on, says why, does not loop, and is caught up in one apply", () => {
  // ---- (i)-(iv): not there for the whole run
  const CASES: { name: string; fault: Fault; closePane: boolean; last: Record<string, unknown>; writes: number }[] = [
    { name: "(i) no Canvas pane open (the host's `timeout`)", fault: "none", closePane: true, last: { applied: false, reason: "unavailable", error: HOST_TIMEOUT }, writes: MAX_WRITES },
    { name: "(i) Canvas answers `{ applied: false }` (its handler has no engine to draw on)", fault: "applied-false", closePane: false, last: { applied: false, reason: "unavailable", error: NOT_OPEN }, writes: MAX_WRITES },
    { name: "(ii) Canvas is not installed (`not_found`)", fault: "missing", closePane: false, last: { applied: false, reason: "unavailable", error: MISSING }, writes: MAX_WRITES },
    { name: "(iii) the call is refused (`denied`, `forbidden`)", fault: "denied", closePane: false, last: { applied: false, reason: "denied", error: DENIED }, writes: 1 },
    { name: "(iv) the apply throws an unexpected error", fault: "error", closePane: false, last: { applied: false, reason: "error", error: BOOM }, writes: MAX_WRITES },
  ];

  it.each(CASES)("$name: the run finishes, lastApply says which, nothing loops", { timeout: 60_000 }, async ({ fault, closePane, last, writes }) => {
    const asha = await join.person(ASHA);
    if (closePane) await join.closePane();
    const t = scenario();
    const { out, run, host, shown, last: got } = await t.go({
      fault,
      before: {
        // Time passes with nothing changing: no apply is tried again on its own.
        1: async () => { const n = t.s.attempts.length; await tick(1500); expect(t.s.attempts).toHaveLength(n); },
        3: async () => { const n = t.s.attempts.length; await tick(1500); expect(t.s.attempts).toHaveLength(n); },
      },
    });

    // The run went on to its normal end and every other tool call ran.
    expect(out.status).toBe("done");
    expect(run.status).toBe("done");
    expect(t.s.notes).toBe(2);
    expect(host.invoked().filter((c) => c.action === "notes.create.v1")).toHaveLength(2);
    expect(host.models()).toHaveLength(REPLIES.length);
    // The model is told nothing it has to deal with: the board tool answered normally and no error text reached it.
    for (const text of [HOST_TIMEOUT, MISSING, DENIED, BOOM, NOT_OPEN]) expect(shown).not.toContain(text);
    expect(JSON.stringify(host.models().map((m) => m.messages))).not.toMatch(/"isError":true|"is_error":true/);

    // The run's record says which condition it was.
    expect(got).toEqual({ at: expect.any(Number), ...last });
    expect(run.liveBoard?.frame).toBeUndefined();

    // Not a loop: one write per board change (and one at the end), the same on every tick of time. A refusal stops the writes.
    expect(t.s.attempts.length).toBeLessThanOrEqual(MAX_WRITES);
    expect(t.s.attempts).toHaveLength(writes);
    expect(join.applies()).toEqual([]);
    expect(join.refused).toEqual([]);
    const settled = t.s.attempts.length;
    await tick(1500);
    expect(t.s.attempts).toHaveLength(settled);

    // Nothing was drawn.
    expect(asha.entry(runIn(join.kv))).toBeUndefined();
  });

  it("the four kinds of lastApply are different from one another", () => {
    const seen = CASES.map((c) => JSON.stringify([c.last.reason, c.last.error]));
    expect(new Set(seen).size).toBe(CASES.length);
    expect(new Set(CASES.map((c) => c.last.reason))).toEqual(new Set(["unavailable", "denied", "error"]));
  });

  // ---- a refusal is final for the run (the writer stops asking), so there is nothing to catch up
  it("(iii) after a refusal nothing more is sent, even when the board is open and healthy", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const t = scenario();
    const { out, last } = await t.go({ fault: "denied", before: { 3: async () => { t.s.fault = "none"; } } });
    expect(out.status).toBe("done");
    expect(last).toMatchObject({ applied: false, reason: "denied" });
    expect(t.s.attempts).toEqual(["denied"]);
    expect(asha.entry(out.runId)).toBeUndefined();
  });

  // ---- coming back
  /** Cases where the way back is the thing becoming available again: the pane opens, Canvas is installed, the error clears. */
  const BACK: { name: string; fault: Fault; closePane: boolean; open: () => Promise<void> }[] = [
    { name: "its pane closed", fault: "none", closePane: true, open: () => join.openPane() },
    { name: "Canvas answering `{ applied: false }`", fault: "applied-false", closePane: false, open: async () => { t0.s.fault = "none"; } },
    { name: "Canvas missing", fault: "missing", closePane: false, open: async () => { t0.s.fault = "none"; } },
    { name: "the apply throwing", fault: "error", closePane: false, open: async () => { t0.s.fault = "none"; } },
  ];
  let t0 = scenario();
  beforeEach(() => { t0 = scenario(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(BACK)("$name at the start of the run, back before turn 4: one apply catches the board up, changes made while away included", { timeout: 60_000 }, async ({ fault, closePane, open }) => {
    const asha = await join.person(ASHA);
    if (closePane) await join.closePane();
    let at4: Marks | undefined;
    const { out, run, last } = await t0.go({
      fault,
      before: {
        4: async () => {
          // Two draws (D0, D1) have been made with the board away (three writes: D0 goes out twice); it shows nothing of them.
          expect(t0.s.attempts).toHaveLength(3);
          expect(join.applies()).toEqual([]);
          expect(asha.entry(runIdNow())).toBeUndefined();
          await open();
          at4 = { attempts: t0.s.attempts.length, applied: 0 };
        },
        5: async () => {
          // The third draw is the only successful apply, and it alone brought the frame to this state.
          expect(join.applies()).toHaveLength(1);
          expect(t0.s.attempts).toHaveLength((at4?.attempts ?? 0) + 1);
          expect(t0.s.attempts.at(-1)).toBe("canvas");
          expect(join.applies()[0].output.applied).toBe(true);
          expectBoard(asha, runIdNow(), AFTER_D2);
        },
      },
    });
    expect(out.status).toBe("done");
    expect(t0.s.notes).toBe(2);
    // The run's end is one more write; the frame is complete and the record says it was taken.
    expect(join.applies()).toHaveLength(2);
    expect(t0.s.attempts).toHaveLength(MAX_WRITES);
    expectBoard(asha, out.runId, FINISHED);
    expect(last).toEqual({ at: expect.any(Number), applied: true });
    expect(run.liveBoard?.frame).toBe(asha.entry(out.runId)?.frame[0]);
    expect(join.refused).toEqual([]);
  });

  it.each(BACK)("$name from turn 2 to turn 4, after a first draw that was taken: the stale board is caught up in one apply", { timeout: 60_000 }, async ({ fault, closePane, open }) => {
    const asha = await join.person(ASHA);
    const away = async () => { if (closePane) await join.closePane(); else t0.s.fault = fault; };
    let stale = false;
    let base = 0;
    const { out, last } = await t0.go({
      before: {
        2: async () => {
          base = join.applies().length;
          expect(base).toBeGreaterThan(0);
          expect(t0.s.attempts).toHaveLength(base);
          expectBoard(asha, runIdNow(), AFTER_D0);
          await away();
        },
        4: async () => {
          // D1 was drawn while away: the board still reads as after D0, and exactly one write was tried and failed.
          expect(join.applies()).toHaveLength(base);
          expect(t0.s.attempts).toHaveLength(base + 1);
          sameStale(asha, runIdNow(), AFTER_D1);
          expectBoard(asha, runIdNow(), AFTER_D0);
          stale = true;
          await open();
        },
        5: async () => {
          // One apply since coming back: D1 and D2 are both on the board, with their statuses, texts, side notes and focus.
          expect(join.applies()).toHaveLength(base + 1);
          expect(t0.s.attempts).toHaveLength(base + 2);
          expectBoard(asha, runIdNow(), AFTER_D2);
        },
      },
    });
    expect(stale).toBe(true);
    expect(out.status).toBe("done");
    expect(join.applies()).toHaveLength(base + 2);
    expectBoard(asha, out.runId, FINISHED);
    expect(last).toEqual({ at: expect.any(Number), applied: true });
  });

  it("back after the last draw: the write at the run's end is the one apply and it also completes the frame", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    await join.closePane();
    const { out, last } = await t0.go({
      before: {
        5: async () => {
          expect(t0.s.attempts).toHaveLength(4);
          expect(join.applies()).toEqual([]);
          await join.openPane();
        },
      },
    });
    expect(out.status).toBe("done");
    expect(join.applies()).toHaveLength(1);
    expect(t0.s.attempts).toEqual(["closed", "closed", "closed", "closed", "canvas"]);
    expectBoard(asha, out.runId, FINISHED);
    expect(last).toEqual({ at: expect.any(Number), applied: true });
  });

  it("the pane closed for a stretch with nothing drawn in it costs nothing: no attempt until the next change", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const { out } = await t0.go({
      before: {
        1: async () => { await join.closePane(); },
        2: async () => { await tick(1500); expect(t0.s.attempts).toHaveLength(2); await join.openPane(); await tick(1500); expect(t0.s.attempts).toHaveLength(2); },
      },
    });
    expect(out.status).toBe("done");
    // D0 (taken), D1, D2, end: the closed pane changed nothing about how many writes there were.
    expect(t0.s.attempts).toHaveLength(MAX_WRITES);
    expectBoard(asha, out.runId, FINISHED);
  });

  // ---- the run ends with the board away
  it("a run that finishes while the board is closed records why, does not loop, and leaves the board as it was drawn", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const { out, run, last } = await t0.go({ before: { 2: async () => { await join.closePane(); } } });
    expect(out.status).toBe("done");
    expect(run.status).toBe("done");
    expect(last).toEqual({ at: expect.any(Number), applied: false, reason: "unavailable", error: HOST_TIMEOUT });
    expect(t0.s.attempts).toEqual(["canvas", "canvas", "closed", "closed", "closed"]);
    expect(join.applies()).toHaveLength(2);
    expectBoard(asha, out.runId, AFTER_D0);
  });

  it("late reopen keeps a person's newer edit without issuing a recovery call or writing either room", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const { out, last } = await t0.go({ before: { 2: async () => { await join.closePane(); } } });
    expect(out.status).toBe("done");
    expect(last).toMatchObject({ applied: false, reason: "unavailable" });
    expectBoard(asha, out.runId, AFTER_D0);

    const step = asha.entry(out.runId)?.steps.a?.[0];
    const shape = step ? asha.shape(step) : undefined;
    if (!step || !shape) throw new Error("the original step was not drawn");
    const text = "Gather the approved numbers";
    await asha.board.update(step, { ...shape, text });
    expect(asha.text(step)).toBe(text);
    const books = join.net.room(LIVEBOARD_ROOM);
    const writes = [join.net.log.length, books.log.length];
    const attempts = t0.s.attempts.length;
    const crossed = join.crossed.length;
    const called = vi.spyOn(mocks, "call");

    await join.openPane();
    await tick(1500);
    expect(called).not.toHaveBeenCalled();
    expect(t0.s.attempts).toHaveLength(attempts);
    expect(join.crossed).toHaveLength(crossed);
    expect([join.net.log.length, books.log.length]).toEqual(writes);
    expect(asha.text(step)).toBe(text);

    // An explicit read reports what Canvas can actually see, not a guessed final version of the run.
    const read = await join.toCanvas(READ_ACTION, { task: out.runId });
    expect(read).toMatchObject({ status: "ok", output: { frames: [{ task: out.runId, status: "active", outline: expect.stringContaining(text) }] } });
    expect([join.net.log.length, books.log.length]).toEqual(writes);
  });

  // FINDING: spec 10.2 ("reopening the pane catches the board up") does not hold for a run that has finished. The Agent pushes
  // the board and never pulls: its last write failed, the run is over, and Canvas has no way to ask a finished run for its doc
  // (the Agent's run record is in the Agent's storage). So the frame stays "active", at the state of the last write that got
  // through, for good. Fixing it needs a new contract (a pull from Canvas, or the Agent re-sending when Canvas opens); it is
  // reported, not patched.
  it.fails("a run that finished while the board was closed: reopening the pane brings the frame to its finished state", { timeout: 60_000 }, async () => {
    const asha = await join.person(ASHA);
    const { out } = await t0.go({ before: { 2: async () => { await join.closePane(); } } });
    expect(out.status).toBe("done");
    await join.openPane();
    await until("the frame is caught up", () => asha.entry(out.runId)?.status === "complete", 5000);
    expectBoard(asha, out.runId, FINISHED);
  });
});
