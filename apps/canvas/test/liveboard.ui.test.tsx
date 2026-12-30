// @vitest-environment happy-dom
// The live board wired into App.tsx (useLiveboard.ts): the Agent's doc is applied through the action handler the app
// registers, a second person on the same team board rewrites a step, and the edit reaches the Agent once. A decline
// then puts the step back and pins the note. The rooms are the SDK's real ones over teamNet.ts's relay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  context: { workspace: "ws_1" } as { workspace: string; project?: string },
  commands: new Set<(c: unknown) => void>(),
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  call: undefined as unknown as (action: string, input: unknown) => Promise<unknown>,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (action: string, fn: (input: unknown) => unknown) => {
    mocks.handlers.set(action, fn);
    return () => { if (mocks.handlers.get(action) === fn) mocks.handlers.delete(action); };
  };
  return {
    ...real,
    mini: {
      visible: false,
      get collab() { return mocks.collab; }, get context() { return mocks.context; }, settings: {},
      view: { params: {} }, on(name: string, fn: (c: unknown) => void) {
        if (name !== "command") return () => {};
        mocks.commands.add(fn);
        return () => { mocks.commands.delete(fn); };
      }, handle, duplicate: real.makeDuplicate(() => () => {}),
      call: (action: string, input: unknown) => mocks.call(action, input),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { cardOf, editCard } from "../src/cards";
import { readRoom, type CanvasRoom } from "../src/collab";
import {
  APPLY_ACTION, EDITS_ACTION, LIVEBOARD_ROOM, READ_ACTION, focusKey, taskKey,
  type ApplyOutput, type BoardEdit, type LiveBoardDoc, type LiveEntry, type ReadOutput, type TaskEntry,
} from "../src/liveboard";
import type { BoxShape, ShapeId } from "../src/model";
import { FOCUS_FRESH_MS, LiveboardEngine, QUIET_MS, agentCursors, type LiveboardRoom } from "../src/useLiveboard";
import { linkParams } from "../src/links";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

const ASHA = { id: "usr_asha", name: "Asha" };
const doc = (more: Partial<LiveBoardDoc> = {}): LiveBoardDoc => ({
  v: 1, task: "run_1", title: "Ship the report", owner: "Me", status: "active",
  steps: [
    { id: "a", text: "Gather the numbers", status: "done" },
    { id: "b", text: "Draft", status: "doing" },
    { id: "c", text: "Send", status: "todo" },
  ],
  focus: "b",
  ...more,
});

let net: ReturnType<typeof relay>;
let el: HTMLElement;
let liveBooks: LiveboardRoom | undefined;
let calls: { action: string; input: unknown }[];

const invoke = async <O,>(action: string, input: unknown): Promise<O> => {
  const fn = mocks.handlers.get(action);
  if (!fn) throw new Error(`no handler for ${action}`);
  let out: unknown;
  await act(async () => { out = await fn(input); });
  await tick();
  return out as O;
};
const sent = () => calls.filter((c) => c.action === EDITS_ACTION).map((c) => c.input as { task: string; link: string; edits: BoardEdit[] });

beforeEach(async () => {
  mocks.context = { workspace: "ws_1" };
  net = relay();
  calls = [];
  mocks.handlers.clear();
  mocks.call = async (action, input) => {
    calls.push({ action, input });
    return action === EDITS_ACTION ? { seen: (input as { edits: BoardEdit[] }).edits.map((e) => e.id) } : {};
  };
  const { collab } = fakeCollab(teamScope("member"), net);
  mocks.collab = collab;
  liveBooks = undefined;
  const room = collab.room.bind(collab);
  vi.spyOn(collab, "room").mockImplementation(async (name, opts) => {
    const opened = await room(name, opts);
    if (name === LIVEBOARD_ROOM) liveBooks = opened as unknown as LiveboardRoom;
    return opened;
  });
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<App />, el); });
  // The board's room opens first, and the live board's books beside it once the board is in.
  await tick(60);
  await tick(60);
  await tick(60);
});
afterEach(() => { render(null, el); el.remove(); });

/** Asha's own rooms on the same board: the board itself, and the live board's books. */
const hers = async () => {
  const collab = fakeCollab(teamScope("member", ASHA), net).collab as MiniCollab;
  const board = await collab.room("canvas") as unknown as CanvasRoom;
  const books = await collab.room<LiveEntry, never>(LIVEBOARD_ROOM);
  const entry = () => books.get(taskKey("run_1"))?.value as TaskEntry | undefined;
  const text = (id: ShapeId) => (board.get(id)?.value as BoxShape | undefined)?.text ?? "";
  return { board, entry, text, texts: () => board.entries().map((e) => (e.value as Partial<BoxShape>).text ?? "") };
};

describe("the live board in the app", () => {
  it("answers both actions while the app is up", () => {
    expect([...mocks.handlers.keys()].filter((key) => key.startsWith("canvas.liveboard.")).sort()).toEqual([APPLY_ACTION, READ_ACTION].sort());
  });

  it("ignores malformed cursor timestamps rather than scheduling a non-finite timeout", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() })).applied).toBe(true);
    const asha = await hers();
    const task = asha.entry();
    if (!task) throw new Error("the team task is not ready");
    const board = readRoom(asha.board).doc;
    const cursors = (at: number) => agentCursors([
      { id: taskKey("run_1"), value: task },
      { id: focusKey("run_1"), value: { v: 1, kind: "focus", step: "b", at } },
    ], board, Date.now());
    expect(cursors(Date.now())).toHaveLength(1);
    expect(cursors(Number.NaN)).toEqual([]);
    expect(cursors(Infinity)).toEqual([]);
    asha.board.close();
  });

  it("retires stale Agent cursors independently on a quiet board, without changing the tasks", async () => {
    for (const task of ["run_1", "run_2"]) {
      expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ task }) })).applied).toBe(true);
    }
    const books = liveBooks;
    if (!books) throw new Error("the live board did not open");
    const visible = () => [...el.querySelectorAll(".peer-cursor")].filter((c) => c.textContent?.includes("Agent")).length;
    vi.useFakeTimers();
    try {
      const focus = async (task: string, remaining: number) => {
        const at = Date.now() - FOCUS_FRESH_MS + remaining;
        await act(async () => { await books.update(focusKey(task), { v: 1, kind: "focus", step: "b", at }); });
      };
      const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await focus("run_1", 100);
      await focus("run_2", 200);
      expect(visible()).toBe(2);
      await advance(50);
      await focus("run_1", 300); // A fresh signal on the same step supersedes its old deadline.
      const writes = net.room(LIVEBOARD_ROOM).log.length;
      await advance(100);
      expect(visible()).toBe(2);
      await advance(100);
      expect(visible()).toBe(1);
      await advance(150);
      expect(visible()).toBe(0);
      expect(net.room(LIVEBOARD_ROOM).log).toHaveLength(writes);
      expect(sent()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("draws the doc for everyone, tells the Agent of a person's edit once, and a decline puts the step back", { timeout: 30_000 }, async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() });
    expect(out.applied).toBe(true);
    expect(out.frame).toBeTruthy();
    expect(out.link).toContain("ws_1");

    const asha = await hers();
    await tick(60);
    const entry = asha.entry();
    if (!entry) throw new Error("the live board kept no entry for the task");
    expect(entry.frame[0]).toBe(out.frame);
    const step = entry.steps.b[0];
    expect(asha.text(step)).toContain("Draft");
    // The Agent's cursor is on the step it is working on.
    expect(el.textContent).toContain("Agent");

    // Nothing the live board wrote itself is read back as an edit.
    await tick(QUIET_MS + 300);
    expect(sent()).toEqual([]);

    const was = asha.board.get(step);
    if (!was) throw new Error("the step is not on the board");
    await act(async () => { await asha.board.update(step, { ...was.value, text: "Draft it with charts" } as never); });
    await tick(QUIET_MS + 400);
    expect(sent()).toHaveLength(1);
    const [{ task, link, edits }] = sent();
    expect(task).toBe("run_1");
    expect(link).toBe(out.link);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ kind: "change", step: "b", shape: step, by: ASHA, after: "Draft it with charts" });
    expect(edits[0].before).toContain("Draft");

    // The board going quiet again, and another person's unrelated shape, send nothing more.
    await tick(QUIET_MS + 400);
    expect(sent()).toHaveLength(1);

    const read = await invoke<ReadOutput>(READ_ACTION, { task: "run_1" });
    expect(read.frames).toHaveLength(1);
    expect(read.frames[0].outline).toContain("Draft it with charts");
    expect(read.frames[0].outline).toContain("Draft it with charts (Agent, edited by Asha)");

    const note = "Charts would double the run time";
    const again = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(), resolve: [{ edit: edits[0].id, verdict: "decline", note }] });
    expect(again.applied).toBe(true);
    await tick(60);
    expect(asha.text(step)).toContain("Draft");
    expect(asha.text(step)).not.toContain("with charts");
    expect(asha.texts().some((t) => t.includes(note))).toBe(true);
    expect(asha.entry()?.edits?.[edits[0].id]).toBeUndefined();

    // Putting the step back is the live board's own write: it is not an edit.
    await tick(QUIET_MS + 400);
    expect(sent()).toHaveLength(1);
  });


  it.each([false, true])("does not report Agent Liveboard applied until the teammate-visible write is confirmed (partial: %s)", async partial => {
    const asha = await hers();
    const teammateShape = "asha1:1" as ShapeId;
    await act(async () => {
      await asha.board.update(teammateShape, { kind: "rect", parent: { id: "root", pos: "V" },
        x: 10, y: 15, w: 120, h: 70, rot: 0, fill: "neutral", stroke: "neutral", text: "Teammate's own work" });
    });
    await tick();
    const before = net.log.length;
    net.refuseAfter(partial ? 1 : 0); // The incoming plan may get a frame but none of its steps.
    const failed = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() });
    expect(failed, "a refused or partial room write must not acknowledge Apply").toEqual({ applied: false });
    expect(asha.entry()).toBeUndefined();
    expect(net.room(LIVEBOARD_ROOM).log).toHaveLength(0);
    expect(net.log).toHaveLength(before + Number(partial));
    expect(asha.text(teammateShape)).toBe("Teammate's own work");
    expect([...el.querySelectorAll(".peer-cursor .peer-tag")].some(tag => tag.textContent?.endsWith("Agent"))).toBe(false);
    expect(sent()).toEqual([]);
    if (partial) return; // Keep the confirmed portion for the normal check/undo path, not an automatic retry.

    net.refuseAfter(Infinity);
    const fresh = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() });
    expect(fresh.applied).toBe(true);
    expect(asha.entry()?.frame[0]).toBe(fresh.frame);
    expect(asha.board.entries().filter(row => row.value.kind === "frame")).toHaveLength(1);
    expect(asha.text(teammateShape)).toBe("Teammate's own work");
  });
  it("reads only the teammate's change as an edit when their change cut the Agent's drawing short", { timeout: 30_000 }, async () => {
    const card = (id: string, title: string, note: string) => ({ id, kind: "part", title, note });
    const picture = (note: string) => ({ board: { goal: "Move the orders", picture: { parts: ["one", "two", "three", "four"].map((id) => card(id, `Part ${id}`, note)), links: [] } } }) as Partial<LiveBoardDoc>;
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(picture("First")) })).applied).toBe(true);
    const asha = await hers();
    const id = asha.entry()?.extra?.["k:four"]?.[0] as ShapeId, was = asha.board.get(id)?.value as BoxShape;
    // Asha's change is on the board before the Agent's Canvas has heard of it, so only that card is refused.
    net.hold("usr_me");
    await act(async () => { await asha.board.update(id, { ...was, ...editCard(was, { title: "Part four, for Asha" }) } as never); });
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(picture("Second")) })).applied).toBe(false);
    await act(async () => { net.release("usr_me"); });
    await tick(QUIET_MS + 400);
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(picture("Second")) })).applied).toBe(true);
    await tick(QUIET_MS + 400);
    expect(sent().flatMap((c) => c.edits).map((e) => [e.card, e.field, e.after])).toEqual([["four", "title", "Part four, for Asha"]]);
    const notes = asha.board.entries().flatMap((e) => { const c = cardOf(e.value); return c?.as === "part" ? [[c.id, c.note]] : []; }).sort();
    expect(notes).toEqual([["four", "First"], ["one", "Second"], ["three", "Second"], ["two", "Second"]]);
  });
  it("does not draw an Agent update onto the copy opened while the team's board caught up", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() })).applied).toBe(true);
    const asha = await hers(), books = liveBooks;
    const step = asha.entry()?.steps.b[0], was = step && asha.board.get(step);
    if (!books || !was || !step) throw new Error("the team task is not ready");

    const copyId = "p1:1" as ShapeId, copyName = "canvas.copy.test";
    const copy = await (mocks.collab as MiniCollab).room<BoxShape>(copyName, { scope: "personal" });
    await copy.update(copyId, { kind: "rect", parent: { id: "root", pos: "V" }, x: 10, y: 10, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent" });
    await act(async () => { await asha.board.update(step, { ...was.value, text: "Asha's draft" } as never); });
    await tick();

    const update = books.update.bind(books);
    let release!: () => void, entered = false;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(books, "update").mockImplementationOnce(async (...args) => { entered = true; await hold; return update(...args); });
    const fn = mocks.handlers.get(APPLY_ACTION);
    if (!fn) throw new Error("the apply handler is not ready");
    const pending = Promise.resolve(fn({ doc: doc({ title: "Only for the team" }) }));
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      await act(() => { for (const command of mocks.commands) command({ name: "view.params", args: linkParams([copyId], copyName) }); });
      await vi.waitFor(() => expect(el.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
    } finally { release(); }
    await act(async () => { expect(await pending).toEqual({ applied: false }); });
    await tick();
    expect(copy.entries().map((e) => e.id)).toEqual([copyId]);
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected");
    asha.board.close();
    copy.close();
  });

  it("retires a held Agent Apply when the same Canvas room gets a replacement generation", async () => {
    const first = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() });
    expect(first.applied).toBe(true);
    const asha = await hers();
    const step = asha.entry()?.steps.b[0], original = step && asha.board.get(step);
    if (!step || !original) throw new Error("the shared task is not ready");
    await act(async () => { await asha.board.update(step, { ...original.value, text: "The teammate's own change" } as never); });
    await tick();

    const booksRelay = net.room(LIVEBOARD_ROOM);
    const beforeBook = booksRelay.log.length;
    const fn = mocks.handlers.get(APPLY_ACTION);
    if (!fn) throw new Error("the apply handler is not registered");
    booksRelay.pause();
    const pending = Promise.resolve(fn({ doc: doc({ title: "Old plan must not reach the replacement" }) }));
    try {
      await vi.waitFor(() => expect(booksRelay.waiting).toBe(1));
      await act(() => { net.replace(); });
      await vi.waitFor(() => expect(el.textContent).toContain("This canvas was replaced"));
      expect(asha.text(step)).toBe("The teammate's own change");
    } finally { booksRelay.resume(); }
    const boardWrites = net.log.length;
    await act(async () => {
      expect(await pending, "a pending Apply must not succeed on the replacement").toEqual({ applied: false });
    });
    expect(net.log).toHaveLength(boardWrites);
    expect(asha.text(step)).toBe("The teammate's own change");
    expect(asha.entry()?.title).toBe("Ship the report");
    // The companion write was already sent before retirement. It can finish; this isn't a rollback.
    expect(booksRelay.log).toHaveLength(beforeBook + 1);
    expect(Object.values(asha.entry()?.edits ?? {}).map(record => record.edit.after)).toContain("The teammate's own change");

    const fresh = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ title: "Fresh plan on the replacement" }) });
    expect(fresh).toMatchObject({ applied: true, frame: first.frame });
    expect(fresh.link).toContain("ws_1");
    expect(asha.entry()?.title).toBe("Fresh plan on the replacement");
    expect(asha.text(step)).toBe("The teammate's own change");
    expect(net.log.length).toBeGreaterThan(boardWrites);
    asha.board.close();
  });

  it("rejects a queued drawing if this pane moved to another project before the turn began", async () => {
    const fn = mocks.handlers.get(APPLY_ACTION);
    if (!fn) throw new Error("the apply handler is not registered");
    const before = net.log.length;
    // A target with no project must not follow the host into a different project.
    const pending = Promise.resolve(fn({ doc: doc(), board: { ws: "ws_1" } }));
    mocks.context = { workspace: "ws_1", project: "atlas" };
    await act(async () => { expect(await pending).toEqual({ applied: false }); });
    expect(net.log).toHaveLength(before);
    expect(net.room(LIVEBOARD_ROOM).log).toHaveLength(0);
    expect(sent()).toEqual([]);
  });

  it("does not draw or return a link for a different workspace after waiting for a teammate's edit", async () => {
    const first = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() });
    expect(first.applied).toBe(true);
    const asha = await hers();
    const step = asha.entry()?.steps.b[0], original = step && asha.board.get(step);
    if (!step || !original) throw new Error("the shared task is not ready");
    await act(async () => { await asha.board.update(step, { ...original.value, text: "Asha's draft" } as never); });
    await tick();

    const fn = mocks.handlers.get(APPLY_ACTION);
    if (!fn) throw new Error("the apply handler is not registered");
    const books = net.room(LIVEBOARD_ROOM);
    const before = net.log.length;
    books.pause();
    const pending = Promise.resolve(fn({ doc: doc({ title: "Plan in the original workspace" }) }));
    try {
      await vi.waitFor(() => expect(books.waiting).toBe(1));
      mocks.context = { workspace: "ws_2" };
    } finally { books.resume(); }
    await act(async () => { expect(await pending).toEqual({ applied: false }); });
    expect(net.log).toHaveLength(before);
    expect(asha.entry()?.title).toBe("Ship the report");
    expect(asha.text(step)).toBe("Asha's draft");
    expect(sent()).toEqual([]);
    asha.board.close();
  });

  it("refuses a doc for another workspace's board, and reads no frames for it", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ task: "run_9" }) })).applied).toBe(true);
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(), board: { ws: "ws_2" } });
    expect(out).toEqual({ applied: false });
    expect((await invoke<ReadOutput>(READ_ACTION, { board: { ws: "ws_2" } })).frames).toEqual([]);
  });
});

// The shell's action handler can mount before its two team rooms. This is one already authorized dispatch,
// not an attempt to fetch a document after the user reopens Canvas.
describe("a final drawing delivered to a newly mounted hidden Canvas", () => {
  const context = { account: "acc_1", org: "org_1", workspace: "ws_1" };
  const sender = { task: "run_1", actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, context };
  const complete = { doc: doc({ status: "complete", focus: undefined }) };

  async function mountCold() {
    const first = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc() });
    expect(first.applied).toBe(true);
    const asha = await hers();
    await act(() => render(null, el));
    const device = fakeCollab(teamScope("member"), net);
    mocks.collab = device.collab;
    const room = device.collab.room.bind(device.collab);
    let coldCanvas: CanvasRoom | undefined, coldBooks: LiveboardRoom | undefined;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(device.collab, "room").mockImplementation(async (name, opts) => {
      if (name === LIVEBOARD_ROOM) await gate;
      const opened = await room(name, opts);
      if (name === "canvas") coldCanvas = opened as unknown as CanvasRoom;
      if (name === LIVEBOARD_ROOM) coldBooks = opened as unknown as LiveboardRoom;
      return opened;
    });
    await act(async () => { render(<App />, el); });
    await tick();
    const handler = mocks.handlers.get(APPLY_ACTION);
    if (!handler) throw new Error("no Live board handler");
    const send = (input = complete, ctx: unknown = sender) => Promise.resolve(handler(input, ctx));
    return { device, asha, first, release, send, coldCanvas: () => coldCanvas, coldBooks: () => coldBooks };
  }

  it("finishes the existing frame once, even though its rooms were still opening at dispatch", async () => {
    const { asha, first, release, send } = await mountCold();
    const before = net.log.length;
    try {
      const answer = send();
      expect(await send()).toEqual({ applied: false });
      expect(net.log).toHaveLength(before);
      release();
      await tick(80);
      expect(await answer).toMatchObject({ applied: true, frame: first.frame });
      expect(asha.entry()?.status).toBe("complete");
      if (!first.frame) throw new Error("the original frame is missing");
      expect(asha.text(first.frame as ShapeId)).toContain("Complete");
      expect(net.log.slice(before)).toEqual([expect.objectContaining({ op: "set", id: first.frame })]);
      expect(sent()).toEqual([]);
    } finally { release(); asha.board.close(); }
  });

  it("does not wait on a different task, sender, workspace or account; reads never trigger it", async () => {
    const { asha, release, send } = await mountCold();
    const before = net.log.length;
    try {
      for (const ctx of [null, { ...sender, task: "run_2" }, { ...sender, actor: { ...sender.actor, appId: "dev.mini.other" } },
        { ...sender, context: { ...context, account: "other" } }, { ...sender, context: { ...context, workspace: "other" } },
        { ...sender, context: { ...context, org: "other" } }, { ...sender, context: { ...context, project: "other" } }]) {
        expect(await send(complete, ctx)).toEqual({ applied: false });
      }
      expect(await send({ doc: doc() })).toEqual({ applied: false });
      expect(mocks.handlers.get(READ_ACTION)?.({ task: "run_1" })).toEqual({ frames: [] });
      release();
      await tick(80);
      expect(net.log).toHaveLength(before);
    } finally { release(); asha.board.close(); }
  });

  it.each(["label", "position"])("refuses a peer's intervening frame %s change at the Portal, even before it reaches this Canvas", async (field) => {
    const { asha, release, send, coldCanvas } = await mountCold();
    const original = asha.entry()?.frame;
    const target = coldCanvas();
    if (!original || !target?.writeNow) throw new Error("no frame or online handler");
    const [id, seq] = original, was = asha.board.get(id)?.value;
    if (was?.kind !== "frame" || !("x" in was) || typeof was.x !== "number") throw new Error("no original frame");
    const peer = field === "label" ? { ...was, text: "Asha's label" } : { ...was, x: was.x + 41 };
    const before = net.log.length;
    const write = target.writeNow.bind(target);
    const attempt = vi.fn<NonNullable<CanvasRoom["writeNow"]>>(async (op, current) => {
      // Post-check, pre-commit. The writer has not seen Asha's new sequence: only the Portal can refuse it.
      net.hold("usr_me");
      await asha.board.update(id, peer);
      return write(op, current);
    });
    target.writeNow = attempt;
    try {
      const answer = send();
      release();
      await tick(90);
      expect(await answer).toEqual({ applied: false });
      expect(attempt).toHaveBeenCalledOnce();
      expect(attempt.mock.calls[0][0]).toMatchObject({ op: "set", id, ifSeq: seq });
      expect(attempt.mock.calls[0][0]).not.toHaveProperty("base");
      expect(asha.board.get(id)?.value).toEqual(peer);
      expect(asha.entry()?.status).toBe("active");
      expect(net.log.slice(before)).toEqual([expect.objectContaining({ id, by: ASHA.id })]);
    } finally { net.release("usr_me"); release(); asha.board.close(); }
  });

  it.each([true, false])("reads expose no optimistic completion before the book receipt (accepted: %s)", async (accept) => {
    const { asha, release, send, coldBooks } = await mountCold();
    const books = net.room(LIVEBOARD_ROOM);
    const read = () => mocks.handlers.get(READ_ACTION)?.({ task: "run_1" });
    books.pause();
    try {
      const answer = send();
      release();
      await tick(80);
      await vi.waitFor(() => expect(books.waiting).toBe(1), { timeout: 1000 });
      // The SDK has an optimistic completed row, but the Portal has not decided whether to store it.
      expect(coldBooks()?.get(taskKey("run_1"))).toMatchObject({ pending: true, value: { status: "complete" } });
      expect(asha.entry()?.status).toBe("active");
      expect(await read()).toEqual({ frames: [] });
      if (!accept) books.refuseAfter(0);
      books.resume();
      expect(await answer).toMatchObject({ applied: accept });
      const status = accept ? "complete" : "active";
      expect(asha.entry()?.status).toBe(status);
      expect(await read()).toMatchObject({ frames: [{ task: "run_1", status }] });
    } finally { books.resume(); release(); asha.board.close(); }
  });

  it("never writes the books or cursor into a replacement room, even with reused IDs and sequences", async () => {
    const { asha, release, send, coldCanvas } = await mountCold();
    const target = coldCanvas(), books = net.room(LIVEBOARD_ROOM);
    if (!target?.writeNow) throw new Error("no online handler");
    const write = target.writeNow.bind(target), before = books.log.length;
    target.writeNow = async (op, current) => {
      const seq = await write(op, current);
      books.replace();
      await tick(25);
      return seq;
    };
    try {
      const answer = send();
      release();
      await tick(90);
      expect(await answer).toEqual({ applied: false });
      expect(books.log).toHaveLength(before);
      expect(asha.entry()?.status).toBe("active");
      expect(sent()).toEqual([]);
    } finally { release(); asha.board.close(); }
  });

  it("does not write when the original deadline expires after room startup, before the queued turn", async () => {
    const { asha, release, send } = await mountCold();
    const before = net.log.length;
    const original = LiveboardEngine.prototype.apply;
    let clock: ReturnType<typeof vi.spyOn> | undefined;
    const apply = vi.spyOn(LiveboardEngine.prototype, "apply").mockImplementationOnce(function(this: LiveboardEngine, input, guard) {
      const queued = original.call(this, input, guard);
      clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 2000);
      return queued;
    });
    try {
      const answer = send();
      release();
      await tick(90);
      expect(await answer).toEqual({ applied: false });
      expect(apply).toHaveBeenCalledOnce();
      expect(net.log).toHaveLength(before);
      expect(asha.entry()?.status).toBe("active");
    } finally { clock?.mockRestore(); apply.mockRestore(); release(); asha.board.close(); }
  });

  it.each(["member edit", "deleted frame", "scope change", "role downgrade", "unmount", "changed steps", "wrong title", "timeout"])("does not draw after: %s", async (why) => {
    const { device, asha, release, send } = await mountCold();
    try {
      const change = why === "changed steps" ? { steps: [] } : why === "wrong title" ? { title: "Another frame" } : {};
      const answer = send({ doc: { ...complete.doc, ...change } });
      const entry = asha.entry();
      if (!entry) throw new Error("the original task is missing");
      if (why === "member edit") {
        const step = entry.steps.b[0];
        const original = asha.board.get(step);
        if (!original) throw new Error("the original step is missing");
        await asha.board.update(step, { ...original.value, text: "Asha's draft" } as never);
      }
      if (why === "deleted frame") {
        // As the board deletes a frame: what is in it goes too, lines first. What is left behind is put on the board (strays.ts).
        const inside = asha.board.entries().filter((e) => e.value.parent.id === entry.frame[0]);
        for (const e of [...inside.filter((x) => x.value.kind === "connector"), ...inside.filter((x) => x.value.kind !== "connector")]) await asha.board.remove(e.id);
        await asha.board.remove(entry.frame[0]);
      }
      if (why === "scope change") { device.setScope(teamScope("member", ASHA)); device.setScope(teamScope("member")); }
      if (why === "role downgrade") device.setScope(teamScope("viewer"));
      if (why === "unmount") await act(() => render(null, el));
      if (why === "timeout") expect(await answer).toEqual({ applied: false });
      const before = net.log.length;
      release();
      await tick(90);
      expect(await answer).toEqual({ applied: false });
      expect(asha.entry()?.status).toBe("active");
      expect(net.log).toHaveLength(before);
      expect(sent()).toEqual([]);
    } finally { release(); asha.board.close(); }
  });
});
