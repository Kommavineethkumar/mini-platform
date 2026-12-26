// @vitest-environment happy-dom
// A chat's own board (chatBoard.ts), both sides joined as in liveboard.join.test.tsx: the Agent's real worker and the real
// Canvas app. A task is drawn on the board of the chat it runs in, which lives on this device only; the team's shared board
// and its books hear nothing of it. The person opens it from the task, changes it there, and the Agent hears.
import { describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  params: {} as Record<string, string>,
  commands: new Set<(c: unknown) => void>(),
  titles: [] as (string | undefined)[],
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
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      get view() { return { params: mocks.params }; }, on(name: string, fn: (c: unknown) => void) {
        if (name !== "command") return () => {};
        mocks.commands.add(fn);
        return () => { mocks.commands.delete(fn); };
      }, handle, duplicate: real.makeDuplicate(() => () => {}),
      call: (action: string, input: unknown) => mocks.call(action, input),
      ui: { setTitle: (_: string, sub?: string) => { mocks.titles.push(sub); }, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { mini, type MiniCollab } from "@mini/sdk";
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { boardPane } from "../../agent/src/ui/boardModel";
import { ON, call, fakeCtx, say, type CapArgs } from "../../agent/test/liveboardHost";
import { chatBoard } from "../src/chatBoard";
import type { CanvasRoom } from "../src/collab";
import { APPLY_ACTION, LIVEBOARD_ROOM, READ_ACTION, type ReadOutput } from "../src/liveboard";
import type { BoxShape } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { AGENT, joinHarness, tick, until } from "./liveboardJoin";

const join = joinHarness(mocks);
const ONE = "conv_11111111-aaaa-4bbb-8ccc-000000000001", TWO = "conv_22222222-aaaa-4bbb-8ccc-000000000002";
const STEPS = [{ id: "a", text: "Gather the numbers", status: "doing" }, { id: "b", text: "Send", status: "todo" }];
type Out = { status: string; runId: string; conversationId: string };

const ask = (host: { ctx: unknown }, conversationId?: string) =>
  worker["agent.ask.v1"]({ prompt: "ship the report", ...(conversationId ? { conversationId } : {}) } as never, host.ctx as never) as Promise<Out>;
const draws = (title: string, steps: unknown[] = STEPS) => (_: CapArgs, n: number) => (n === 0 ? call("t1", "board_draw", { title, steps }) : say("Done."));
/** The words on a board kept on this device, read as another view of Canvas would. */
const words = async (name: string) => {
  const room = await (mocks.collab as MiniCollab).room(name, { scope: "personal" }) as unknown as CanvasRoom;
  try { return room.entries().map((e) => (e.value as Partial<BoxShape>).text ?? "").join("\n"); } finally { room.close(); }
};
/** What reached the shared board: its own marker is written when Canvas opens it, and nothing else should be. */
const drawnForTeam = () => join.net.log.filter((op) => op.op !== "arr");
const board = (chat: string) => chatBoard(chat) as string;
/** The pane as the shell opens it from the task: the view that is there gets the new params. */
const follow = async (run: Run) => {
  const { params } = boardPane(run.liveBoard?.link, run.liveBoard?.board);
  await act(async () => { for (const fn of mocks.commands) fn({ name: "view.params", args: params }); });
  await tick(120);
  await tick(120);
};

describe("a chat's own board", () => {
  it("draws each chat on its own board, and sends the team nothing", { timeout: 30_000 }, async () => {
    const first = await ask(fakeCtx(draws("Ship the report"), ON, join.kv, join.toCanvas), ONE);
    const second = await ask(fakeCtx(draws("Plan the offsite"), ON, join.kv, join.toCanvas), TWO);
    expect([first.status, second.status]).toEqual(["done", "done"]);
    expect(join.applies().map((a) => a.output.applied)).not.toContain(false);
    expect(await words(board(ONE))).toContain("Ship the report");
    expect(await words(board(ONE))).not.toContain("Plan the offsite");
    expect(await words(board(TWO))).toContain("Plan the offsite");
    expect(drawnForTeam()).toEqual([]);
    expect(join.net.room(LIVEBOARD_ROOM).log).toEqual([]);
    expect(join.refused).toEqual([]);
  });

  it("gives a bot's chat, and a chat with an id of its own kind, a private board too", { timeout: 30_000 }, async () => {
    const ids = ["bot_11111111-aaaa-4bbb-8ccc-000000000001", "chat from another app", "conv_UPPER.case"];
    for (const id of ids) {
      const out = await ask(fakeCtx(draws(`For ${id}`), ON, join.kv, join.toCanvas), id);
      expect(join.run<Run>(out.runId).liveBoard?.lastApply, id).toMatchObject({ applied: true });
      expect(await words(board(id)), id).toContain(`For ${id}`);
    }
    expect(drawnForTeam()).toEqual([]);
    expect(join.refused).toEqual([]);
  });

  it("opens from the task on that chat's board, says whose board it is, and finds the drawing", { timeout: 30_000 }, async () => {
    const out = await ask(fakeCtx(draws("Ship the report"), ON, join.kv, join.toCanvas), ONE);
    const run = join.run<Run>(out.runId);
    expect(run.liveBoard?.board).toEqual({ session: ONE });
    expect(boardPane(run.liveBoard?.link, run.liveBoard?.board).params).toMatchObject({ board: board(ONE), go: run.liveBoard?.frame });
    await follow(run);
    expect(mocks.titles.at(-1)).toBe("This chat's board, on this device only");
    await until("Canvas selects the linked frame", () => !!document.querySelector('canvas[aria-label$="1 selected"]'));
  });

  it("hears a change made on the open chat board while the task runs, and the next step draws there", { timeout: 60_000 }, async () => {
    let shown = "";
    const respond = async (args: CapArgs, n: number) => {
      if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS, focus: "a" });
      if (n === 1) {
        await until("the board is drawn", () => join.applies().some((a) => a.output.applied));
        const id = [...join.kv.keys()].find((k) => k.startsWith("run:"))?.slice(4) as string;
        await until("the run has the link", () => !!join.run<Run>(id).liveBoard?.link);
        await follow(join.run<Run>(id));
        return call("t2", "board_draw", { steps: [{ ...STEPS[0], detail: ["Reading the sheet"], expanded: true }, STEPS[1]], focus: "a" });
      }
      if (n === 2) {
        await until("the open board drew it", () => join.applies().filter((a) => a.output.applied).length > 1);
        // Another view of the same board on this device writes the change; the open one hears it through the shell's relay
        // in the app. Here the open Canvas is the only view, so the person's own edit goes through its room.
        const canvas = (globalThis as { __room?: CanvasRoom }).__room;
        if (!canvas) throw new Error("no room");
        const step = canvas.entries().find((e) => (e.value as Partial<BoxShape>).text?.includes("Send"));
        if (!step) throw new Error("the step is not on the chat's board");
        await act(async () => { await canvas.update(step.id, { ...step.value, text: "Send on Friday" } as never); });
        await tick(QUIET_MS + 400);
        await until("Canvas has told the Agent", () => join.deliveries().length > 0);
        return call("t3", "notes__create__v1", { text: "numbers" });
      }
      if (n === 3) {
        shown = JSON.stringify(args.messages);
        return call("t4", "board_respond", { edit: join.deliveries()[0].input.edits[0].id, verdict: "follow" });
      }
      return say("Done.");
    };
    const real = mocks.collab as MiniCollab;
    mocks.collab = Object.assign(Object.create(Object.getPrototypeOf(real)), real, {
      room: async (name: string, o: never) => { const r = await real.room(name, o); if (name === board(ONE)) (globalThis as { __room?: unknown }).__room = r; return r; },
    });
    await join.closePane(); await join.openPane();
    const out = await ask(fakeCtx(respond, ON, join.kv, join.toCanvas), ONE);
    expect(out.status).toBe("done");
    expect(shown).toContain("Send on Friday");
    expect(join.applies().every((a) => a.output.applied)).toBe(true);
    expect(drawnForTeam()).toEqual([]);
    expect(join.refused).toEqual([]);
  });

  it("catches up after Canvas was closed: the next step draws the newest state, once", { timeout: 60_000 }, async () => {
    const respond = async (_: CapArgs, n: number) => {
      if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS });
      if (n === 1) { await until("drawn", () => join.applies().length > 0); await join.closePane(); return call("t2", "board_draw", { steps: STEPS.map((s) => ({ ...s, text: `${s.text} again` })) }); }
      if (n === 2) { await tick(100); await join.openPane(); return call("t3", "board_draw", { steps: [{ id: "a", text: "Found them", status: "done" }, ...STEPS.slice(1).map((s) => ({ ...s, text: `${s.text} again` }))] }); }
      return say("Done.");
    };
    const out = await ask(fakeCtx(respond, ON, join.kv, join.toCanvas), ONE);
    expect(out.status).toBe("done");
    const text = await words(board(ONE));
    expect(text.split("Send again")).toHaveLength(2);
    expect(text).toContain("Found them");
  });

  it("draws at once in a Canvas that has only just opened", async () => {
    await join.closePane();
    const opening = join.openPane();
    await until("Canvas takes calls", () => mocks.handlers.has(APPLY_ACTION));
    const doc = { v: 1, task: "run_x", title: "Ship the report", status: "active", steps: STEPS };
    expect(await mocks.handlers.get(APPLY_ACTION)?.({ doc, board: { session: ONE } }, { actor: AGENT })).toMatchObject({ applied: true });
    await opening;
    expect(await words(board(ONE))).toContain("Ship the report");
  });

  it("draws with no pane open, in the hidden Canvas the shell mounts for the call, and the pane opened later shows it", async () => {
    await join.closePane();
    const visible = Object.getOwnPropertyDescriptor(mini, "visible");
    Object.defineProperty(mini, "visible", { configurable: true, get: () => false });
    try {
      const opening = join.openPane();
      await until("Canvas takes calls", () => mocks.handlers.has(APPLY_ACTION));
      const doc = { v: 1, task: "run_x", title: "Ship the report", status: "active", steps: STEPS };
      expect(await mocks.handlers.get(APPLY_ACTION)?.({ doc, board: { ws: "-", session: ONE } }, { actor: AGENT })).toMatchObject({ applied: true });
      await opening;
    } finally {
      await join.closePane();
      if (visible) Object.defineProperty(mini, "visible", visible); else delete (mini as { visible?: boolean }).visible;
    }
    await join.openPane();
    expect(await words(board(ONE))).toContain("Ship the report");
  });

  it("reads a chat's board only for that chat, and takes no board name that is not one", async () => {
    await ask(fakeCtx(draws("Ship the report"), ON, join.kv, join.toCanvas), ONE);
    const read = (b: unknown) => mocks.handlers.get(READ_ACTION)?.({ board: b }, { actor: AGENT }) as Promise<ReadOutput>;
    expect((await read({ session: ONE })).frames.map((f) => f.title)).toEqual(["Ship the report"]);
    expect((await read({ session: TWO })).frames).toEqual([]);
    expect((await read({})).frames).toEqual([]);
    const doc = { v: 1, task: "run_x", title: "T", status: "active", steps: [] };
    for (const session of ["", 7, null, {}, "x".repeat(300)])
      expect(await mocks.handlers.get(APPLY_ACTION)?.({ doc, board: { session } }, { actor: AGENT })).toEqual({ applied: false });
  });
});
