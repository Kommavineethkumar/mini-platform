// @vitest-environment happy-dom
// Canvas's delivery of people's edits to the Agent (`agent.run.board.v1`), on a fake clock. The real hook (useLiveboard.ts)
// and engine run in a tiny component over the SDK's real rooms (teamNet.ts); a second person edits the board from her own
// rooms. Only `mini.call` is stood in for, by a spy that records each call's time (the fake clock) and payload and answers
// as the test says. The rooms and the app are set up on the real clock; the clock is faked for the scenario itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import agentManifest from "../../agent/manifest.json";
import { CANVAS_ROOM, conversion, readRoom, roomOps, type CanvasRoom, type Coords } from "../src/collab";
import {
  APPLY_ACTION, EDITS_ACTION, EDITS_PER_CALL, LIVEBOARD_ROOM, editBatches, taskKey,
  type ApplyOutput, type BoardEdit, type LiveBoardDoc, type LiveEntry, type PendingEdit, type TaskEntry,
} from "../src/liveboard";
import { applyOp, newClientId, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { QUIET_MS, RETRIES, RETRY_MS, useLiveboard, type LiveboardHost } from "../src/useLiveboard";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}

const ASHA = { id: "usr_asha", name: "Asha" };
const TASK = "run_1";
/** The attempts an edit gets before only the next apply sends it again: the first, then `RETRIES` retries. */
const ATTEMPTS = RETRIES + 1;
const HOUR = 60 * 60_000;

const doc = (more: Partial<LiveBoardDoc> = {}): LiveBoardDoc => ({
  v: 1, task: TASK, title: "Ship the report", owner: "Me", status: "active",
  steps: [
    { id: "a", text: "Gather the numbers", status: "done" },
    { id: "b", text: "Draft", status: "doing" },
    { id: "c", text: "Send", status: "todo" },
  ],
  focus: "b",
  ...more,
});

interface Sent { at: number; input: { task: string; link?: string; edits: BoardEdit[] } }
type Reply = (call: Sent, n: number) => unknown;

let net: ReturnType<typeof relay>;
let el: HTMLElement;
let canvas: CanvasRoom;
let asha: { board: CanvasRoom; books: Awaited<ReturnType<MiniCollab["room"]>> & { get(id: string): { value: unknown } | undefined; update(id: string, v: unknown): Promise<unknown> } };
let handlers: Map<string, (input: unknown) => unknown>;
let calls: Sent[];
let reply: Reply;
let t0: number;
let steps: Record<string, ShapeId>;

const spy = vi.fn(async (action: string, input: unknown): Promise<unknown> => {
  if (action !== EDITS_ACTION) return {};
  const sent: Sent = { at: Date.now() - t0, input: input as Sent["input"] };
  calls.push(sent);
  return reply(sent, calls.length);
});
const ids = (c: Sent) => c.input.edits.map((e) => e.id);
const ack = (c: Sent) => ({ seen: ids(c) });
const nothing: Reply = () => { throw new Error("the Agent is not there"); };

function Probe(props: { collab: MiniCollab; host: LiveboardHost }) {
  useLiveboard(props.collab, canvas, props.host, (action, fn) => {
    handlers.set(action, fn as (input: unknown) => unknown);
    return () => { handlers.delete(action); };
  }, 0);
  return null;
}

/** An apply waits for the room to number what it drew (a poll on the clock), so the clock runs a little while it does. */
const apply = async (d: LiveBoardDoc = doc()): Promise<ApplyOutput> => {
  const fn = handlers.get(APPLY_ACTION);
  if (!fn) throw new Error("the live board registered no apply handler");
  const done = Promise.resolve(fn({ doc: d })) as Promise<ApplyOutput>;
  await wait(200);
  return done;
};
const closeRooms = () => { canvas.close(); asha.board.close(); asha.books.close(); };
/** Let `ms` of the fake clock pass, with every promise that settles in between. */
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const entryOf = (): TaskEntry => {
  const v = asha.books.get(taskKey(TASK))?.value as LiveEntry | undefined;
  if (v?.kind !== "task") throw new Error("no task entry");
  return v;
};
/** Asha rewrites one step's text on the board. */
const edit = async (step: string, text: string) => {
  const id = steps[step], was = asha.board.get(id);
  if (!was) throw new Error(`step ${step} is not on the board`);
  await asha.board.update(id, { ...(was.value as BoxShape), text } as never);
  await wait(0);
};
/** Something on the board changed that is no edit to the frame: it only starts the quiet period. */
const touch = async () => { await asha.board.update(steps.a, { ...(asha.board.get(steps.a)?.value as BoxShape) } as never); await wait(0); };

beforeEach(async () => {
  net = relay();
  calls = [];
  handlers = new Map();
  reply = ack;
  spy.mockClear();
  const mine = fakeCollab(teamScope("member"), net).collab as MiniCollab;
  canvas = await mine.room<Shape, Coords>(CANVAS_ROOM, { validate: validShape }) as CanvasRoom;
  const ops = conversion(canvas);
  if (ops.length) await canvas.batch(ops);
  let n = 0;
  const client = newClientId();
  const board = () => readRoom(canvas).doc;
  const host: LiveboardHost = {
    board,
    commitConfirmed: async (ops: DocOp[]) => {
      const before = board();
      let after: Doc = before;
      for (const o of ops) after = applyOp(after, o);
      const writes = roomOps(before, after, ops.map((o) => o.id));
      const receipts = new Set<number>();
      try { await canvas.batch(writes, { onApplied: index => { receipts.add(index); } }); }
      catch { return "unconfirmed"; }
      return writes.length && receipts.size === writes.length ? "confirmed" : "unconfirmed";
    },
    nextId: () => `${client}:${++n}` as ShapeId,
    place: () => ({ workspace: "ws_1", project: null }),
    link: (frame) => `mini://board/${frame}`,
    call: (action, input) => spy(action, input),
  };
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<Probe collab={mine} host={host} />, el); });
  const hers = fakeCollab(teamScope("member", ASHA), net).collab as MiniCollab;
  asha = {
    board: await hers.room<Shape, Coords>(CANVAS_ROOM, { validate: validShape }) as CanvasRoom,
    books: await hers.room<LiveEntry, never>(LIVEBOARD_ROOM) as never,
  };
  // The engine is up once its room has opened and registered the handlers; the real clock does that.
  for (let i = 0; i < 40 && !handlers.has(APPLY_ACTION); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  expect(handlers.has(APPLY_ACTION)).toBe(true);
  // The handler answers `applied: false` until the live board's room has opened and the engine is up.
  let real: ApplyOutput = { applied: false };
  for (let i = 0; i < 40 && !real.applied; i++) {
    await act(async () => { real = await (handlers.get(APPLY_ACTION) as (i: unknown) => Promise<ApplyOutput>)({ doc: doc() }); });
    if (!real.applied) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  }
  expect(real.applied).toBe(true);
  for (let i = 0; i < 40 && !asha.books.get(taskKey(TASK)); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  steps = Object.fromEntries(Object.entries(entryOf().steps).map(([k, w]) => [k, w[0]]));
  // Nothing of the live board's own writing may count as an edit: let it settle, then fake the clock.
  await act(async () => { await new Promise((r) => setTimeout(r, QUIET_MS + 300)); });
  expect(calls).toEqual([]);
  vi.useFakeTimers();
  t0 = Date.now();
});

afterEach(() => {
  render(null, el);
  el.remove();
  vi.useRealTimers();
});

describe("Canvas's delivery of edits, on a fake clock", () => {
  it("the constants are the ones the code exports, and the batch size is the Agent manifest's maxItems for edits", () => {
    const input = agentManifest.actions.find((a) => a.id === EDITS_ACTION)?.input as { properties?: { edits?: { maxItems?: number } } } | undefined;
    const max = input?.properties?.edits?.maxItems;
    expect(EDITS_PER_CALL).toBe(max);
    expect(EDITS_PER_CALL).toBe(200);
    expect([QUIET_MS, RETRY_MS, RETRIES]).toEqual([1200, 10_000, 3]);
  });

  it("QUIET PERIOD: a burst of edits is not sent until the board has been quiet for QUIET_MS; more edits push it back; one call carries the burst", async () => {
    await edit("a", "Gather every number");
    await wait(QUIET_MS - 200);
    await edit("b", "Draft it with charts");
    const second = Date.now() - t0;
    await wait(QUIET_MS - 200);
    await edit("c", "Send it on Friday");
    const third = Date.now() - t0;
    // Each edit restarted the wait: the first is now older than QUIET_MS, and still nothing has gone.
    expect(third).toBeGreaterThan(QUIET_MS);
    await wait(QUIET_MS - 1);
    expect(calls).toHaveLength(0);
    await wait(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].at).toBeGreaterThanOrEqual(third + QUIET_MS);
    expect(calls[0].at).toBeLessThan(third + QUIET_MS + 50);
    expect(second).toBeLessThan(third);
    expect(calls[0].input.task).toBe(TASK);
    expect(calls[0].input.link).toContain("mini://board/");
    expect(calls[0].input.edits.map((e) => e.after)).toEqual(
      expect.arrayContaining(["Gather every number", "Draft it with charts", "Send it on Friday"]),
    );
    expect(calls[0].input.edits).toHaveLength(3);
    await wait(HOUR);
    expect(calls).toHaveLength(1);
  });

  it("RETRY: the ids the Agent's reply omits are resent after RETRY_MS, not before, and acknowledged ids are not resent", async () => {
    reply = (c, n) => (n === 1 ? { seen: [ids(c)[0]] } : ack(c));
    await edit("a", "Gather every number");
    await edit("b", "Draft it with charts");
    await edit("c", "Send it on Friday");
    await wait(QUIET_MS);
    expect(calls).toHaveLength(1);
    const [first] = calls, all = ids(first);
    expect(all).toHaveLength(3);
    await wait(RETRY_MS - 1);
    expect(calls).toHaveLength(1);
    await wait(1);
    expect(calls).toHaveLength(2);
    expect(calls[1].at - first.at).toBe(RETRY_MS);
    expect(ids(calls[1])).toEqual(all.slice(1));
    // All taken now: nothing more, however long.
    await wait(HOUR);
    expect(calls).toHaveLength(2);
  });

  it("RETRY: a call that rejects, or answers nothing usable, sends the same ids again after RETRY_MS", async () => {
    reply = (c, n) => { if (n === 1) throw new Error("no Agent"); return n === 2 ? undefined : ack(c); };
    await edit("b", "Draft it with charts");
    await wait(QUIET_MS);
    expect(calls).toHaveLength(1);
    await wait(RETRY_MS - 1);
    expect(calls).toHaveLength(1);
    await wait(1);
    expect(calls).toHaveLength(2);
    expect(ids(calls[1])).toEqual(ids(calls[0]));
    await wait(RETRY_MS - 1);
    expect(calls).toHaveLength(2);
    await wait(1);
    expect(calls).toHaveLength(3);
    expect(ids(calls[2])).toEqual(ids(calls[0]));
    expect(calls[2].at - calls[1].at).toBe(RETRY_MS);
    await wait(HOUR);
    expect(calls).toHaveLength(3);
  });

  it("RETRY: an id in the reply that was not sent in that call is not taken as acknowledged", async () => {
    reply = (c, n) => (n === 1 ? { seen: ["not-an-edit-of-this-call"] } : ack(c));
    await edit("b", "Draft it with charts");
    await wait(QUIET_MS);
    await wait(RETRY_MS);
    expect(calls).toHaveLength(2);
    expect(ids(calls[1])).toEqual(ids(calls[0]));
  });

  it("CAP: an Agent that never answers is tried ATTEMPTS times, RETRY_MS apart, and then not again however far the clock goes; no tight loop", async () => {
    reply = nothing;
    await edit("b", "Draft it with charts");
    await wait(QUIET_MS);
    await wait(HOUR);
    expect(calls).toHaveLength(ATTEMPTS);
    expect(calls.map((c) => c.at - calls[0].at)).toEqual(Array.from({ length: ATTEMPTS }, (_, i) => i * RETRY_MS));
    for (const c of calls) expect(ids(c)).toEqual(ids(calls[0]));
    await wait(24 * HOUR);
    expect(calls).toHaveLength(ATTEMPTS);
    // A later change on the board starts the quiet period, but it does not revive an id that has used its attempts.
    await touch();
    await wait(QUIET_MS + RETRY_MS);
    expect(calls).toHaveLength(ATTEMPTS);
    // Nothing is left running that would send more: after the cap only the (stopped) clock's own bookkeeping may remain.
    render(null, el);
    closeRooms();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("REDELIVERY: after the cap, the next apply for the task sends the still-unseen ids again", async () => {
    let up = false;
    reply = (c) => (up ? ack(c) : nothing(c, 0));
    await edit("b", "Draft it with charts");
    await wait(QUIET_MS);
    await wait(HOUR);
    expect(calls).toHaveLength(ATTEMPTS);
    const stuck = ids(calls[0]);
    up = true;
    const out = await apply();
    expect(out.applied).toBe(true);
    await wait(0);
    expect(calls).toHaveLength(ATTEMPTS + 1);
    expect(ids(calls[ATTEMPTS])).toEqual(stuck);
    // Taken this time: no further sends.
    await wait(HOUR);
    expect(calls).toHaveLength(ATTEMPTS + 1);
  });

  it("REDELIVERY: an apply that arrives while retries are still open does not double-send an id already on its way", async () => {
    let release: (v: unknown) => void = () => {};
    reply = (c, n) => (n === 1 ? new Promise((r) => { release = r; }).then(() => ack(c)) : ack(c));
    await edit("b", "Draft it with charts");
    await wait(QUIET_MS);
    expect(calls).toHaveLength(1);
    await apply();
    expect(calls).toHaveLength(1);
    release(undefined);
    await wait(HOUR);
    expect(calls).toHaveLength(1);
  });

  describe("batches", () => {
    // A room's entry holds 32 KiB, so the most pending edits one task can hold is a little under 300 (and detection keeps 40).
    const COUNT = 250;
    const synthetic = (): Record<string, PendingEdit> => Object.fromEntries(Array.from({ length: COUNT }, (_, i) => {
      const id = `e${String(i).padStart(4, "0")}`;
      return [id, { mark: "new", edit: { id, by: { id: "u", name: "A" }, at: 1, kind: "change" } } as PendingEdit];
    }));
    const ORDER = Object.keys(synthetic());
    /** Edits the Agent has not taken, as detection would have kept them, and a change on the board to start the quiet period. */
    const pile = async () => {
      await asha.books.update(taskKey(TASK), { ...entryOf(), edits: synthetic() });
      await wait(0);
      expect(Object.keys(entryOf().edits ?? {})).toHaveLength(COUNT);
      await touch();
      await wait(QUIET_MS);
    };

    it("BATCHES: 250 pending edits go out in calls of at most 200, each id once, in a stable order", async () => {
      await pile();
      expect(calls.map((c) => c.input.edits.length)).toEqual([200, 50]);
      expect(calls.every((c) => c.input.edits.length <= EDITS_PER_CALL)).toBe(true);
      expect(calls.every((c) => c.input.task === TASK)).toBe(true);
      expect(calls.flatMap(ids)).toEqual(ORDER);
      expect(calls[1].at).toBe(calls[0].at);
      await wait(HOUR);
      expect(calls).toHaveLength(2);
    });

    it("BATCHES: closes without sending edits still waiting behind an in-flight batch", async () => {
      let release!: () => void;
      reply = (c, n) => n === 1 ? new Promise<void>(resolve => { release = resolve; }).then(() => ack(c)) : ack(c);
      await pile();
      expect(calls.flatMap(ids)).toEqual(ORDER.slice(0, EDITS_PER_CALL));
      render(null, el);
      release();
      await wait(HOUR);
      expect(calls.flatMap(ids)).toEqual(ORDER.slice(0, EDITS_PER_CALL));
    });

    it("BATCHES: a partly acknowledged round resends only the missing ids, in order, in one call of at most 200", async () => {
      // Round one: the first call is taken for its first 100 ids, the second for its first 20.
      reply = (c, n) => (n === 1 ? { seen: ids(c).slice(0, 100) } : n === 2 ? { seen: ids(c).slice(0, 20) } : ack(c));
      await pile();
      expect(calls).toHaveLength(2);
      const missing = [...ORDER.slice(100, 200), ...ORDER.slice(220)];
      await wait(RETRY_MS - 1);
      expect(calls).toHaveLength(2);
      await wait(1);
      expect(calls).toHaveLength(3);
      expect(calls[2].at - calls[1].at).toBe(RETRY_MS);
      expect(ids(calls[2])).toEqual(missing);
      expect(calls[2].input.edits.length).toBeLessThanOrEqual(EDITS_PER_CALL);
      await wait(HOUR);
      expect(calls).toHaveLength(3);
    });

    it("BATCHES: a round that fails part-way sends what it did not take again, in batches of at most 200", async () => {
      reply = (c, n) => { if (n === 2) throw new Error("dropped"); return ack(c); };
      await pile();
      expect(calls.flatMap(ids)).toEqual(ORDER);
      await wait(RETRY_MS);
      expect(calls).toHaveLength(3);
      expect(ids(calls[2])).toEqual(ORDER.slice(200));
      await wait(HOUR);
      expect(calls).toHaveLength(3);
    });

    it("BATCHES: 450 edits (more than a room's entry can hold) split into 200, 200 and 50, in order, each id once", () => {
      const more = Array.from({ length: 450 }, (_, i): BoardEdit => ({ id: `e${String(i).padStart(4, "0")}`, by: { id: "u", name: "A" }, at: 1, kind: "change" }));
      const batches = editBatches(more);
      expect(batches.map((b) => b.length)).toEqual([200, 200, 50]);
      expect(batches.flat().map((e) => e.id)).toEqual(more.map((e) => e.id));
      expect(new Set(batches.flat().map((e) => e.id)).size).toBe(450);
    });
  });

  describe("a finished task", () => {
    it("FINISHED RUN: ids the Agent acknowledges are never sent again, however far the clock goes", async () => {
      await edit("b", "Draft it with charts");
      await wait(QUIET_MS);
      expect(calls).toHaveLength(1);
      await apply();
      await wait(HOUR);
      expect(calls).toHaveLength(1);
      expect(Object.values(entryOf().edits ?? {}).every((p) => p.sent === 1)).toBe(true);
    });

    it("FINISHED RUN: when the run finishes (the frame is complete), retries of ids it never took stop", async () => {
      reply = nothing;
      await edit("b", "Draft it with charts");
      await wait(QUIET_MS);
      expect(calls).toHaveLength(1);
      await apply(doc({ status: "complete", focus: undefined }));
      await wait(HOUR);
      expect(calls).toHaveLength(1);
    });

    it("FINISHED RUN: new edits in a completed task's frame are not delivered at all, and its next apply sends nothing", async () => {
      await apply(doc({ status: "complete", focus: undefined }));
      await wait(QUIET_MS);
      expect(entryOf().status).toBe("complete");
      await edit("b", "Draft it with charts");
      await wait(QUIET_MS + RETRY_MS);
      await wait(HOUR);
      expect(calls).toEqual([]);
      expect(Object.keys(entryOf().edits ?? {})).toEqual([]);
      await apply(doc({ status: "complete", focus: undefined }));
      await wait(HOUR);
      expect(calls).toEqual([]);
    });
  });

  it("NO LOOP: a permanently failing Agent costs at most ATTEMPTS calls per edit over a day, and unmounting leaves no timer", async () => {
    reply = nothing;
    await edit("a", "Gather every number");
    await edit("b", "Draft it with charts");
    await wait(24 * HOUR);
    expect(calls.length).toBeLessThanOrEqual(ATTEMPTS);
    expect(calls).toHaveLength(ATTEMPTS);
    render(null, el);
    closeRooms();
    expect(vi.getTimerCount()).toBe(0);
    const n = calls.length;
    await wait(24 * HOUR);
    expect(calls).toHaveLength(n);
  });

  it("UNMOUNT: closing the board while a retry is waiting sends nothing more and leaves no timer", async () => {
    reply = nothing;
    await edit("b", "Draft it with charts");
    await wait(QUIET_MS);
    expect(calls).toHaveLength(1);
    const running = vi.getTimerCount();
    render(null, el);
    // The retry's timer is gone with the board; what is left is the rooms' own (they hold the test's other people),
    // which run out by themselves.
    expect(vi.getTimerCount()).toBeLessThan(running);
    await wait(RETRY_MS);
    expect(calls).toHaveLength(1);
    await wait(HOUR);
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).toHaveLength(1);
  });
});
