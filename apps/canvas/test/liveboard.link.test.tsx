// @vitest-environment happy-dom
// The live board's link, end to end: the link Canvas writes into the Agent's run (a real worker against the real Canvas
// app), then the pane the Agent's view opens from it (boardPane), then what Canvas's own parser makes of those params.
// The Agent's view and Canvas parse the same link twice, each with its own code; this holds them to each other.
import { describe, expect, it, vi } from "vitest";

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
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { boardPane } from "../../agent/src/ui/boardModel";
import { ON, call, fakeCtx, say } from "../../agent/test/liveboardHost";
import { LINK_APP, LINK_VIEW, linkIsHere, linkOfParams, resolveLink } from "../src/links";
import type { Doc, Shape, ShapeId } from "../src/model";
import { ASHA, joinHarness, tick } from "./liveboardJoin";

const join = joinHarness(mocks);

describe("the link on a task's board", () => {
  it("the link Canvas writes opens, through the Agent's pane, on the very frame Canvas drew", { timeout: 30_000 }, async () => {
    const asha = await join.person(ASHA);
    const steps = [{ id: "a", text: "Gather", status: "doing" }, { id: "b", text: "Send", status: "todo" }];
    const host = fakeCtx((_args, n) => (n === 0 ? call("t1", "board_draw", { title: "Ship it", steps }) : say("Done.")), ON, join.kv, join.toCanvas);
    const out = await worker["agent.ask.v1"]({ prompt: "ship it" } as never, host.ctx as never) as { status: string; runId: string };
    await tick(200);
    expect(out.status).toBe("done");
    const run = join.run<Run>(out.runId);
    const frame = asha.entry()?.frame[0];
    const link = run.liveBoard?.link;
    if (!frame || !link) throw new Error("the board was not drawn or the run kept no link");

    // What the Agent's view opens: Canvas's app and view, in the pane, with the link's own params.
    const pane = boardPane(link, undefined);
    expect(pane).toMatchObject({ app: LINK_APP, view: LINK_VIEW, slot: "pane" });
    expect(pane.params).toMatchObject({ go: frame, ws: "ws_1" });

    // Canvas reads those params as a link to this board, in this workspace, and finds the frame on the board.
    const target = linkOfParams(pane.params);
    expect(target).not.toBeNull();
    if (!target) return;
    expect(target.ids).toEqual([frame]);
    expect(linkIsHere(target, { workspace: "ws_1", project: null })).toBe(true);
    expect(linkIsHere(target, { workspace: "ws_2", project: null })).toBe(false);
    const doc: Doc = new Map(asha.board.entries().map((e) => [e.id as ShapeId, e.value as Shape]));
    expect(resolveLink(target, doc)).toEqual({ kind: "found", ids: [frame], missing: 0 });
    expect(join.refused).toEqual([]);
  });
});
