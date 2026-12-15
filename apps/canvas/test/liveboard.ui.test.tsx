// @vitest-environment happy-dom
// The live board wired into App.tsx (useLiveboard.ts): the Agent's doc is applied through the action handler the app
// registers, a second person on the same team board rewrites a step, and the edit reaches the Agent once. A decline
// then puts the step back and pins the note. The rooms are the SDK's real ones over teamNet.ts's relay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  commands: new Set<(c: unknown) => void>(),
  active: new Set<(shown: boolean) => void>(),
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
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on(name: string, fn: (c: unknown) => void) {
        if (name !== "command") return () => {};
        mocks.commands.add(fn);
        return () => { mocks.commands.delete(fn); };
      }, handle, duplicate: real.makeDuplicate(() => () => {}),
      onActive(fn: (shown: boolean) => void) { mocks.active.add(fn); return () => { mocks.active.delete(fn); }; },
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
import { isShapeId, type BoxShape, type ShapeId } from "../src/model";
import { personalCollabScope } from "@mini/types";
import { QUIET_MS, type LiveboardRoom } from "../src/useLiveboard";
import { linkParams } from "../src/links";
import { fakeCollab, relay, teamScope } from "./teamNet";
import { readyMini } from "../../../sdk/js/test/harness";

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

const remount = async (collab: MiniCollab) => {
  await act(() => { render(null, el); });
  mocks.collab = collab;
  await act(() => { render(<App />, el); });
  await tick(60);
};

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

  it("returns an available empty outline without a room open, write or action", async () => {
    const collab = mocks.collab as MiniCollab, opened = vi.mocked(collab.room).mock.calls.length;
    const boardWrites = net.log.length, bookWrites = net.room(LIVEBOARD_ROOM).log.length;
    expect(await invoke<ReadOutput>(READ_ACTION, { task: "no_task" })).toEqual({ frames: [] });
    expect(vi.mocked(collab.room).mock.calls).toHaveLength(opened);
    expect(net.log).toHaveLength(boardWrites);
    expect(net.room(LIVEBOARD_ROOM).log).toHaveLength(bookWrites);
    expect(calls).toEqual([]);
  });

  it.each(["board", "books"] as const)("reports unavailable when the already-open %s goes offline", async (which) => {
    const { applied } = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ status: "complete", focus: undefined }) });
    expect(applied).toBe(true);
    const transport = which === "board" ? net : net.room(LIVEBOARD_ROOM);
    const opened = vi.mocked((mocks.collab as MiniCollab).room).mock.calls.length;
    const before = [net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    await act(() => { transport.status("offline"); });
    await expect(invoke(READ_ACTION, { task: "run_1" })).rejects.toMatchObject({ code: "not_found" });
    expect(vi.mocked((mocks.collab as MiniCollab).room).mock.calls).toHaveLength(opened);
    expect([net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual(before);
    await act(() => { transport.status("live"); });
    expect((await invoke<ReadOutput>(READ_ACTION, { task: "run_1" })).frames).toHaveLength(1);
  });

  it("does not return a half-written outline while the live-board turn waits for bookkeeping", async () => {
    const books = net.room(LIVEBOARD_ROOM);
    books.pause();
    const apply = invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ status: "complete", focus: undefined }) });
    try {
      await vi.waitFor(() => expect(books.waiting).toBe(1));
      expect(net.log.filter(op => op.op === "set")).not.toHaveLength(0);
      await expect(invoke(READ_ACTION, { task: "run_1" })).rejects.toMatchObject({ code: "not_found" });
      expect(books.waiting).toBe(1);
      expect(books.log).toHaveLength(0);
    } finally { books.resume(); await apply; }
    expect((await invoke<ReadOutput>(READ_ACTION, { task: "run_1" })).frames).toMatchObject([{ task: "run_1", title: "Ship the report" }]);
  });

  it("does not reuse outline metadata after the corresponding board handle changes generation", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ status: "complete", focus: undefined }) })).applied).toBe(true);
    await act(() => { net.replace(); });
    await vi.waitFor(() => expect(el.textContent).toContain("This canvas was replaced"));
    const before = [net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    await expect(invoke(READ_ACTION, { task: "run_1" })).rejects.toMatchObject({ code: "not_found" });
    expect([net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual(before);
  });


  it("keeps a live team viewer's confirmed empty read available", async () => {
    await remount(fakeCollab(teamScope("viewer"), net).collab);
    await vi.waitFor(async () => expect(await invoke<ReadOutput>(READ_ACTION, { board: { ws: "ws_1" } })).toEqual({ frames: [] }));
    expect(net.log.filter(op => op.op === "set" || op.op === "del")).toHaveLength(0);
    expect(calls).toEqual([]);
  });


  it.each(["self", "orgId", "account"] as const)("does not treat missing current %s as a matched team viewer", async (missing) => {
    const unverified = { ...teamScope("viewer"), [missing]: undefined };
    const collab = fakeCollab(unverified, net).collab;
    const room = collab.room.bind(collab);
    let canvas: CanvasRoom | undefined, books: LiveboardRoom | undefined;
    vi.spyOn(collab, "room").mockImplementation(async (name, opts) => {
      const r = await room(name, opts);
      if (name === "canvas") canvas = r as unknown as CanvasRoom;
      if (name === LIVEBOARD_ROOM) books = r as unknown as LiveboardRoom;
      return r;
    });
    await remount(collab);
    await vi.waitFor(() => expect([canvas?.status, books?.status]).toEqual(["live", "live"]));
    // Simulate a team viewer fallback without a signed-in person or complete team identity.
    await expect(invoke(READ_ACTION, {})).rejects.toMatchObject({ code: "not_found" });
    expect(calls).toEqual([]);
  });

  it("retires an outline when the same metadata handle is replaced with the same task and shape IDs", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ status: "complete", focus: undefined }) })).applied).toBe(true);
    const books = liveBooks;
    if (!books) throw new Error("the existing metadata room did not open");
    const transport = net.room(LIVEBOARD_ROOM) as ReturnType<typeof relay>;
    const exact = books.get(taskKey("run_1"));
    expect(exact?.value).toMatchObject({ title: "Ship the report" });
    let replaced = false;
    const off = books.subscribe("replaced", () => { replaced = true; });
    try {
      await act(() => { transport.replace(); });
      await vi.waitFor(() => expect(replaced).toBe(true));
      expect(liveBooks).toBe(books);
      expect(books.status).toBe("live");
      expect(books.get(taskKey("run_1"))).toMatchObject({ id: exact?.id, seq: exact?.seq, value: exact?.value });
      const before = [net.log.length, transport.log.length, calls.length];
      await expect(invoke(READ_ACTION, { task: "run_1" })).rejects.toMatchObject({ code: "not_found" });
      expect([net.log.length, transport.log.length, calls.length]).toEqual(before);
      expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ status: "complete", focus: undefined, title: "New plan" }) })).applied).toBe(true);
    } finally { off(); }
  });

  it("distinguishes a sidecar still opening from a confirmed empty board, without a second open", async () => {
    const collab = fakeCollab(teamScope("member"), net).collab;
    let release!: () => void, opening = false;
    const pending = new Promise<void>(r => { release = r; });
    const room = collab.room.bind(collab);
    const opens = vi.spyOn(collab, "room").mockImplementation(async (name, opts) => {
      if (name === LIVEBOARD_ROOM) { opening = true; await pending; }
      return room(name, opts);
    });
    await remount(collab);
    try {
      await vi.waitFor(() => expect(opening).toBe(true));
      const count = opens.mock.calls.length;
      await expect(invoke(READ_ACTION, {})).rejects.toMatchObject({ code: "not_found" });
      expect(opens.mock.calls).toHaveLength(count);
    } finally { release(); }
    await tick(60);
    expect(await invoke<ReadOutput>(READ_ACTION, {})).toEqual({ frames: [] });
  });

  it("reports unavailable even when two live handles have the right room names but belong to different readers", async () => {
    const primary = fakeCollab(teamScope("member"), net).collab;
    const other = fakeCollab(teamScope("member", ASHA), relay()).collab;
    const room = primary.room.bind(primary);
    let opened: LiveboardRoom | undefined;
    const spy = vi.spyOn(primary, "room").mockImplementation(async (name, opts) => {
      if (name !== LIVEBOARD_ROOM) return room(name, opts);
      const r = await other.room(name, opts);
      opened = r as unknown as LiveboardRoom;
      return r;
    });
    await remount(primary);
    await vi.waitFor(() => expect(opened?.status).toBe("live"));
    const before = spy.mock.calls.length;
    expect(before).toBeGreaterThan(1);
    await expect(invoke(READ_ACTION, {})).rejects.toMatchObject({ code: "not_found" });
    expect(spy.mock.calls).toHaveLength(before);
    expect(calls).toEqual([]);
  });


  it("answers the real SDK for the mounted read handler, with no policy fetch or disguised empty success", async () => {
    const sdk = await readyMini();
    try {
      const read = mocks.handlers.get(READ_ACTION);
      if (!read) throw new Error("the App did not register Read outline");
      sdk.mini.handle(READ_ACTION, read);
      const before = sdk.calls.length;
      sdk.shell.send({ type: "command", id: "exact", name: READ_ACTION, args: {} });
      sdk.shell.send({ type: "command", id: "other", name: READ_ACTION, args: { board: { ws: "ws_2" } } });
      const result = (id: string) => sdk.shell.fromApp.find(m => m.type === "commandResult" && m.re === id);
      await vi.waitFor(() => expect(result("exact")).toMatchObject({ output: { frames: [] } }));
      await vi.waitFor(() => expect(result("other")).toMatchObject({
        handled: true, error: { code: "not_found", message: "The requested Canvas board is not open and ready." },
      }));
      expect(result("other")).not.toHaveProperty("output");
      expect(sdk.calls).toHaveLength(before);
    } finally { sdk.shell.close(); }
  });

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
      await expect(invoke(READ_ACTION, { task: "run_1" })).rejects.toMatchObject({ code: "not_found" });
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

  it("refuses a doc for another workspace's board, and refuses an outline for it", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ task: "run_9" }) })).applied).toBe(true);
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(), board: { ws: "ws_2" } });
    expect(out).toEqual({ applied: false });
    await expect(invoke(READ_ACTION, { board: { ws: "ws_2" } })).rejects.toMatchObject({ code: "not_found" });
  });
});

const localOutline = "View task outline";
const outlineDialog = () => el.querySelector<HTMLElement>('[role="dialog"][aria-label="Task outline"]');
const moreButton = () => el.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]')!;
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find(b => b.textContent?.trim() === label);
const click = async (b: HTMLElement | undefined | null, name?: string) => {
  if (!b) throw new Error("expected the Canvas control: " + (name ?? "button"));
  await act(async () => { b.click(); await Promise.resolve(); });
};
const showLayers = async () => { await click(moreButton()); await click(button("Layers"), "Layers"); };
const selectLayer = async (id: string, additive = false) => {
  const layer = [...el.querySelectorAll<HTMLButtonElement>("button[data-layer-id]")].find(row => row.dataset.layerId === id);
  expect(layer).toBeDefined();
  layer?.focus();
  await act(() => { layer!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: additive })); });
};
const showMore = async () => { moreButton().focus(); await click(moreButton()); await click(button("More…"), "More…"); };
const closeMore = async () => { await click(moreButton()); };
const fin = () => doc({ status: "complete", focus: undefined });
const openConfirmedTask = async () => {
  const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
  if (!isShapeId(out.frame)) throw new Error("no confirmed task");
  await showLayers();
  await selectLayer(out.frame);
  await showMore();
  await click(button(localOutline), localOutline);
  expect(outlineDialog()).not.toBeNull();
  return out.frame;
};

describe("local task outline", () => {
  it("lets the exact team viewer read the selected task in order without contacting or writing to the board", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
    expect(out.applied).toBe(true);
    const asha = await hers(), target = asha.entry()!;
    const outside = asha.board.get(target.steps.a[0])!;
    await asha.board.update(outside.id, { ...outside.value, parent: { id: "root", pos: "z" }, text: "Not inside the frame" } as BoxShape);
    const viewer = fakeCollab(teamScope("viewer"), net).collab;
    const opens = vi.spyOn(viewer, "room");
    await remount(viewer);
    await vi.waitFor(async () => expect((await invoke<ReadOutput>(READ_ACTION, {})).frames).toHaveLength(1));
    await showLayers();
    await selectLayer(target.frame[0]);
    const before = [opens.mock.calls.length, net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    await showMore();
    await click(button(localOutline), localOutline);
    expect(outlineDialog()?.textContent).toContain("Ship the report");
    expect([...outlineDialog()!.querySelectorAll("li")].map(li => li.textContent)).toEqual(["Draft / [In progress] (Agent)", "Send / [Not started] (Agent)"]);
    expect(outlineDialog()?.textContent).not.toContain("Not inside the frame");
    expect(outlineDialog()?.contains(document.activeElement)).toBe(true);
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(outlineDialog()).toBeNull();
    expect(document.activeElement).toBe(moreButton());
    expect([opens.mock.calls.length, net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual(before);
  });

  it("keeps genuinely empty frames separate from unavailable, and unrelated focus after invalidation", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: { ...fin(), steps: [] } });
    expect(out.applied).toBe(true);
    await showLayers();
    await selectLayer(out.frame!);
    await showMore();
    await click(button(localOutline), localOutline);
    expect(outlineDialog()?.textContent).toContain("No outline steps yet.");
    const outside = el.querySelector<HTMLButtonElement>('button[aria-label="Export"]')!;
    expect(outside).not.toBe(moreButton());
    outside.focus();
    expect(document.activeElement).toBe(outside);
    const before = [net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    await act(() => { net.room(LIVEBOARD_ROOM).status("offline"); net.room(LIVEBOARD_ROOM).status("live"); });
    expect(outlineDialog()?.textContent).toContain("This task outline is no longer available.");
    expect(outlineDialog()?.textContent).not.toMatch(/No outline steps yet|Ship the report/);
    await click(outlineDialog()?.querySelector("button"));
    expect(document.activeElement).toBe(outside);
    expect([net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual(before);
    await showMore();
    await click(button(localOutline), localOutline);
    expect(outlineDialog()?.textContent).toContain("No outline steps yet.");
  });

  it("clears an open outline on independent bookkeeping access removal, without an open, write, or action", async () => {
    await openConfirmedTask();
    const opens = vi.mocked((mocks.collab as MiniCollab).room);
    const before = [opens.mock.calls.length, net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    expect(outlineDialog()?.textContent).toContain("Gather the numbers");
    await act(() => { net.room(LIVEBOARD_ROOM).status("access-removed"); });
    expect(outlineDialog()?.textContent).toContain("This task outline is no longer available.");
    expect(outlineDialog()?.textContent).not.toMatch(/Gather the numbers|Ship the report/);
    expect([opens.mock.calls.length, net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual(before);
  });

  it("retires rather than hot-swapping the reviewed task when a teammate changes it", async () => {
    const frame = await openConfirmedTask();
    const asha = await hers(), step = asha.entry()!.steps.a[0], box = asha.board.get(step)!.value as BoxShape;
    const before = [net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    expect(outlineDialog()?.textContent).toContain("Gather the numbers");
    await act(async () => { await asha.board.update(step, { ...box, text: "Use newer reviewer notes" }); });
    expect(outlineDialog()?.textContent).toContain("This task outline is no longer available.");
    expect(outlineDialog()?.textContent).not.toMatch(/Gather the numbers|Use newer reviewer notes|Ship the report/);
    expect([net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual([before[0]! + 1, before[1], before[2]]);
    await click(outlineDialog()?.querySelector("button"));
    await selectLayer(frame);
    await showMore();
    await click(button(localOutline), localOutline);
    expect(outlineDialog()?.textContent).toContain("Use newer reviewer notes");
  });

  it.each(["board", "bookkeeping"] as const)("invalidates on independent %s replacement, even when IDs and text survive", async (which) => {
    await openConfirmedTask();
    const transport = (which === "board" ? net : net.room(LIVEBOARD_ROOM)) as ReturnType<typeof relay>;
    await act(() => { transport.replace(); });
    await vi.waitFor(() => expect(outlineDialog()?.textContent).toContain("This task outline is no longer available."));
    expect(outlineDialog()?.textContent).not.toContain("Gather the numbers");
    await click(outlineDialog()?.querySelector("button"));
    await showMore();
    expect(button(localOutline)).toBeUndefined();
  });

  it("requires an exact single recorded frame and retires the preview when the active selection changes", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
    const asha = await hers(), task = asha.entry()!, step = task.steps.a[0];
    await asha.board.update("demo:1", { ...asha.board.get(out.frame!)!.value, text: "Ordinary frame" } as BoxShape);
    await showLayers();
    for (const id of [step, "demo:1"] as const) {
      await selectLayer(id);
      await showMore();
      expect(button(localOutline)).toBeUndefined();
      await closeMore();
    }
    await selectLayer(out.frame!);
    await selectLayer(step, true);
    await showMore();
    expect(button(localOutline)).toBeUndefined();
    await closeMore();
    await selectLayer(out.frame!);
    await showMore();
    await click(button(localOutline), localOutline);
    await selectLayer(step);
    expect(outlineDialog()?.textContent).toContain("This task outline is no longer available.");
    expect(outlineDialog()?.textContent).not.toContain("Gather the numbers");
  });

  it("retires the already-open outline on a team role change and never restores old text on its own", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() })).applied).toBe(true);
    const asha = await hers(), frame = asha.entry()!.frame[0];
    const client = fakeCollab(teamScope("member"), net), opens = vi.spyOn(client.collab, "room");
    await remount(client.collab);
    await vi.waitFor(async () => expect((await invoke<ReadOutput>(READ_ACTION, {})).frames).toHaveLength(1));
    await showLayers();
    await selectLayer(frame);
    const counts = () => [net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    const before = counts(), previousOpens = opens.mock.calls.length;
    await showMore();
    await click(button(localOutline), localOutline);
    expect(outlineDialog()?.textContent).toContain("Gather the numbers");
    expect(opens.mock.calls).toHaveLength(previousOpens);
    await act(() => { client.setScope(teamScope("viewer")); });
    expect(outlineDialog()?.textContent).toContain("This task outline is no longer available.");
    expect(outlineDialog()?.textContent).not.toContain("Gather the numbers");
    // Mini itself reopens the two rooms on role changes. The outline itself sends no writes or action.
    expect(counts()).toEqual(before);
    await click(outlineDialog()?.querySelector("button"));
    await vi.waitFor(async () => expect((await invoke<ReadOutput>(READ_ACTION, {})).frames).toHaveLength(1));
    await selectLayer(frame);
    const currentOpens = opens.mock.calls.length;
    await showMore();
    await click(button(localOutline), localOutline);
    expect(outlineDialog()?.textContent).toContain("Gather the numbers");
    expect(opens.mock.calls).toHaveLength(currentOpens);
    expect(counts()).toEqual(before);
  });

  it("does not carry a selected team task into a personal copy even with the same frame ID and value", async () => {
    const frame = await openConfirmedTask();
    const asha = await hers();
    const own = mocks.collab as MiniCollab;
    const name = "canvas.copy.outline";
    const copy = await own.room(name, { scope: "personal" }) as CanvasRoom;
    await copy.update(frame, asha.board.get(frame)!.value);
    await act(() => { for (const command of mocks.commands) command({ name: "view.params", args: linkParams([frame], name) }); });
    // The existing link flow deliberately waits until the current dialog is closed.
    await click(outlineDialog()?.querySelector("button"));
    await vi.waitFor(() => expect(el.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
    await showMore();
    expect(button(localOutline)).toBeUndefined();
    copy.close();
  });

  it("never offers team reasoning on a personal workspace with the same task-shaped card", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
    const asha = await hers(), frame = asha.entry()!.frame[0];
    expect(out.frame).toBe(frame);
    const personal = fakeCollab(personalCollabScope("ws_1"), net).collab;
    const board = await personal.room("canvas") as CanvasRoom;
    await board.update(frame, asha.board.get(frame)!.value);
    await remount(personal);
    await showLayers();
    await selectLayer(frame);
    await showMore();
    expect(button(localOutline)).toBeUndefined();
    board.close();
  });

  it("gives honest feedback if the exact task becomes unavailable after its menu item is visible", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
    await showLayers();
    await selectLayer(out.frame!);
    await showMore();
    const action = button(localOutline);
    expect(action).toBeDefined();
    const opens = vi.mocked((mocks.collab as MiniCollab).room);
    const before = [opens.mock.calls.length, net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length];
    await act(() => { net.room(LIVEBOARD_ROOM).status("offline"); action!.click(); });
    expect(outlineDialog()?.textContent).toContain("This task outline is no longer available.");
    expect(outlineDialog()?.textContent).not.toMatch(/Gather the numbers|Ship the report/);
    expect([opens.mock.calls.length, net.log.length, net.room(LIVEBOARD_ROOM).log.length, calls.length]).toEqual(before);
  });

  it("does not restore the menu focus when Escape closes a parked pane's already-open outline", async () => {
    await openConfirmedTask();
    const dialog = outlineDialog()!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    await act(() => { for (const signal of mocks.active) signal(false); });
    expect(outlineDialog()).toBe(dialog);
    expect(dialog.textContent).toContain("This task outline is no longer available.");
    expect(dialog.contains(document.activeElement)).toBe(true);
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(outlineDialog()).toBeNull();
    expect(document.activeElement).not.toBe(moreButton());
  });

  it("cannot introduce false steps or throw when stored edit attribution is incomplete or multiline", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
    const asha = await hers(), task = asha.entry()!;
    const books = await fakeCollab(teamScope("member", ASHA), net).collab.room<LiveEntry, never>(LIVEBOARD_ROOM);
    const edits = {
      a: { mark: "new", edit: { id: "a", kind: "change", at: 1, shape: task.steps.a[0] } },
      b: { mark: "new", edit: { id: "b", kind: "change", at: 1, shape: task.steps.b[0], by: { id: "usr_asha", name: "Asha\n- not a separate step" } } },
    } as unknown as NonNullable<TaskEntry["edits"]>;
    await act(async () => { await books.update(taskKey("run_1"), { ...task, edits }); });
    await showLayers();
    await selectLayer(out.frame!);
    await showMore();
    await click(button(localOutline), localOutline);
    const rows = [...outlineDialog()!.querySelectorAll("li")].map(li => li.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Gather the numbers / [Done] (Agent, edited by Someone)");
    expect(rows[1]).toContain("Draft / [In progress] (Agent, edited by Asha - not a separate step)");
    books.close();
  });

  it("does not pick between distinct recorded tasks pointing at one frame", async () => {
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: fin() });
    const asha = await hers();
    const books = await fakeCollab(teamScope("member", ASHA), net).collab.room<LiveEntry, never>(LIVEBOARD_ROOM);
    await act(async () => { await books.update(taskKey("other"), { ...asha.entry()!, title: "Ambiguous" }); });
    await showLayers();
    await selectLayer(out.frame!);
    await showMore();
    expect(button(localOutline)).toBeUndefined();
    books.close();
  });
});
