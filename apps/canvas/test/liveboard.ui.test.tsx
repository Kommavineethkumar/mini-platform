// @vitest-environment happy-dom
// The live board wired into App.tsx (useLiveboard.ts): the Agent's doc is applied through the action handler the app
// registers, a second person on the same team board rewrites a step, and the edit reaches the Agent once. A decline
// then puts the step back and pins the note. The rooms are the SDK's real ones over teamNet.ts's relay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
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
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(() => () => {}),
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
import { QUIET_MS } from "../src/useLiveboard";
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
  mocks.collab = fakeCollab(teamScope("member"), net).collab;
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

  it("refuses a doc for another workspace's board, and reads no frames for it", async () => {
    expect((await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc({ task: "run_9" }) })).applied).toBe(true);
    const out = await invoke<ApplyOutput>(APPLY_ACTION, { doc: doc(), board: { ws: "ws_2" } });
    expect(out).toEqual({ applied: false });
    expect((await invoke<ReadOutput>(READ_ACTION, { board: { ws: "ws_2" } })).frames).toEqual([]);
  });
});
