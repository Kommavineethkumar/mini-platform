// @vitest-environment happy-dom
// The live board's link, end to end: the link Canvas writes into the Agent's run (a real worker against the real Canvas
// app), then the pane the Agent's view opens from it (boardPane), then what Canvas's own parser makes of those params.
// The Agent's view and Canvas parse the same link twice, each with its own code; this holds them to each other.
import { describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  context: { workspace: "ws_1" } as { workspace: string; project?: string },
  commands: new Set<(c: unknown) => void>(),
  handlers: new Map<string, (input: unknown) => unknown>(),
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
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { boardPane } from "../../agent/src/ui/boardModel";
import { ON, call, fakeCtx, say } from "../../agent/test/liveboardHost";
import { LINK_APP, LINK_VIEW, linkIsHere, linkOfParams, resolveLink } from "../src/links";
import type { Doc, Shape, ShapeId } from "../src/model";
import { ASHA, joinHarness, tick, until } from "./liveboardJoin";

const join = joinHarness(mocks);

describe("the link on a task's board", () => {
  it.each([{ workspace: "ws_1" }, { workspace: "acct_1/ws_1", project: "atlas" }])(
    "the link Canvas writes opens on the frame Canvas drew in $workspace ($project)",
    { timeout: 30_000 },
    async (context) => {
      mocks.context = context;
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
      expect(pane.params).toEqual({ go: frame, ws: context.workspace, ...("project" in context ? { prj: context.project } : {}) });

      // Canvas reads those params as a link to this board, in this workspace, and finds the frame on the board.
      const target = linkOfParams(pane.params);
      expect(target).not.toBeNull();
      if (!target) return;
      expect(target.ids).toEqual([frame]);
      expect(linkIsHere(target, { workspace: context.workspace, project: context.project ?? null })).toBe(true);
      expect(linkIsHere(target, { workspace: "ws_2", project: null })).toBe(false);
      const doc: Doc = new Map(asha.board.entries().map((e) => [e.id as ShapeId, e.value as Shape]));
      expect(resolveLink(target, doc)).toEqual({ kind: "found", ids: [frame], missing: 0 });
      expect(join.refused).toEqual([]);

      // Send the pane's actual parameters back to the mounted Canvas, as the shell would.
      await act(() => { for (const fn of mocks.commands) fn({ name: "view.params", args: pane.params }); });
      await until("Canvas selects the linked frame", () => !!document.querySelector('canvas[aria-label$="1 selected"]'));
    },
  );
});
