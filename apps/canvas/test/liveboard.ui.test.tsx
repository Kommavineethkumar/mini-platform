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
  handlers: new Map<string, (input: unknown) => unknown>(),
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
import type { CanvasRoom } from "../src/collab";
import {
  APPLY_ACTION, EDITS_ACTION, LIVEBOARD_ROOM, READ_ACTION, taskKey,
  type ApplyOutput, type BoardEdit, type LiveBoardDoc, type LiveEntry, type ReadOutput, type TaskEntry,
} from "../src/liveboard";
import type { BoxShape, ShapeId } from "../src/model";
import { QUIET_MS, type LiveboardRoom } from "../src/useLiveboard";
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
