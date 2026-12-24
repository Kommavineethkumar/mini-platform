// @vitest-environment happy-dom
// A card changed by a person on the chat's own board, both sides joined (liveboard.join.test.tsx): the real Canvas with its card
// editor, the real Agent worker, and the host's checks between them.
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
import type { MiniCollab } from "@mini/sdk";
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { boardPane } from "../../agent/src/ui/boardModel";
import { ON, call, fakeCtx, say, type CapArgs } from "../../agent/test/liveboardHost";
import { chatBoard } from "../src/chatBoard";
import { cardOf } from "../src/cards";
import type { CanvasRoom } from "../src/collab";
import { APPLY_ACTION } from "../src/liveboard";
import type { Shape, ShapeId } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { joinHarness, tick, until } from "./liveboardJoin";

const join = joinHarness(mocks);
const CHAT = "conv_33333333-aaaa-4bbb-8ccc-000000000003", BOARD = chatBoard(CHAT) as string;
/** The design's example: orders move from a database to ClickHouse, at most 8 connections at once. */
const MOVE = {
  goal: "Move a year of orders to ClickHouse without slowing the shop",
  picture: {
    parts: [
      { id: "orders", kind: "store", title: "Orders", value: "120 million rows" },
      { id: "reader", kind: "limit", title: "Reader", value: "At most 8 connections", note: "Reads by date", object: { is: "ports", count: 8 } },
      { id: "house", kind: "store", title: "ClickHouse", value: "New store" },
    ],
    links: [["orders", "reader"], ["reader", "house", "new"]],
  },
  checks: { items: [{ id: "load", title: "Shop stays fast", value: "At most 60% load", state: "todo" }] },
};
const STEPS = [{ id: "a", text: "Copy one day", status: "doing" }, { id: "b", text: "Copy the rest", status: "todo" }];
type Out = { status: string; runId: string };
let room: CanvasRoom | undefined;
/** The real app's own room for the chat's board, so a test reads and drags what the person has on screen. */
const watchRoom = async () => {
  const real = mocks.collab as MiniCollab;
  mocks.collab = { ...real, room: async (name: string, o: never) => { const r = await real.room(name, o); if (name === BOARD) room = r as unknown as CanvasRoom; return r; } };
  await join.closePane();
  await join.openPane();
};
const shapes = () => (room?.entries() ?? []) as unknown as { id: ShapeId; value: Shape }[];
const cardShape = (card: string) => {
  const e = shapes().find((x) => cardOf(x.value)?.id === card);
  if (!e) throw new Error(`no card ${card}`);
  return { id: e.id, at: e.value as Shape & { x: number; y: number }, card: cardOf(e.value) as NonNullable<ReturnType<typeof cardOf>> };
};
const go = async (params: Record<string, string>) => { await act(async () => { for (const fn of mocks.commands) fn({ name: "view.params", args: params }); }); await tick(120); await tick(120); };
/** Opens the task's board as the Agent's view does. */
const openBoard = async () => {
  const id = [...join.kv.keys()].find((k) => k.startsWith("run:"))?.slice(4) as string;
  await until("the run has the link", () => !!join.run<Run>(id).liveBoard?.link);
  await go(boardPane(join.run<Run>(id).liveBoard?.link, { session: CHAT }).params);
  await until("the board is on screen", () => shapes().length > 0);
};
/** Selects a card and presses Enter, as a person without a mouse would, and gives back its fields. */
const edit = async (card: string, fields: Record<string, string>) => {
  await go({ go: cardShape(card).id, board: BOARD, ws: "ws_1" });
  const canvas = join.pane()?.querySelector("canvas");
  await until("the card is selected", () => !!canvas?.getAttribute("aria-label")?.includes("1 selected"));
  await act(async () => { canvas?.focus(); canvas?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const form = join.pane()?.querySelector("form.card-edit");
  if (!form) throw new Error("the card's fields did not open");
  for (const [label, v] of Object.entries(fields)) await act(async () => {
    const l = [...form.querySelectorAll("label")].find((x) => x.textContent === label), el = l && form.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`);
    if (!el) throw new Error(`no field ${label}`);
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await tick(50);
};
const told = async (n: number) => { await tick(QUIET_MS + 400); await until(`the Agent has ${n} changes`, () => join.deliveries().flatMap((d) => d.input.edits).length >= n); return join.deliveries().flatMap((d) => d.input.edits); };
const run = (respond: (args: CapArgs, n: number) => Promise<unknown[]> | unknown[]) =>
  worker["agent.ask.v1"]({ prompt: "move the orders", conversationId: CHAT } as never, fakeCtx(respond as never, ON, join.kv, join.toCanvas).ctx as never) as Promise<Out>;
const drawIt = () => call("t0", "board_draw", { title: "Move orders", steps: STEPS, focus: "a", board: MOVE });

describe("a person's change to a card, from the board to the Agent and back", () => {
  it("lowers the connection limit with the slider: the Agent hears it, follows, and says what follows from it on the card", { timeout: 60_000 }, async () => {
    await watchRoom();
    let shown = "";
    const out = await run(async (args, n) => {
      if (n === 0) return drawIt();
      if (n === 1) { await openBoard(); await edit("reader", { Number: "4" }); await told(2); return call("t1", "notes__create__v1", { text: "x" }); }
      if (n === 2) {
        shown = JSON.stringify(args.messages);
        return call("t2", "board_respond", { edit: join.deliveries()[0].input.edits.find((e) => e.field === "value")?.id, verdict: "follow" });
      }
      if (n === 3) return call("t3", "board_respond", { edit: join.deliveries()[0].input.edits.find((e) => e.field === "object")?.id, verdict: "follow" });
      if (n === 4) return call("t4", "board_draw", { board: { picture: { parts: [{ id: "reader", note: "Slower, so the copy runs overnight", why: "You set 4 connections" }] } } });
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    expect(shown).toContain("At most 4 connections");
    const reader = cardShape("reader").card;
    expect(reader).toMatchObject({ value: "At most 4 connections", note: "Slower, so the copy runs overnight", why: "You set 4 connections", object: { is: "ports", count: 4 } });
    expect(reader.edited).toBeUndefined();
    expect(cardShape("load").card).toMatchObject({ value: "At most 60% load" });
  });

  it("keeps the person's value on the board when the Agent declines, with the reason", { timeout: 60_000 }, async () => {
    await watchRoom();
    const out = await run(async (_, n) => {
      if (n === 0) return drawIt();
      if (n === 1) { await openBoard(); await edit("load", { Value: "At most 95% load" }); await told(1); return call("t1", "notes__create__v1", { text: "x" }); }
      if (n === 2) return call("t2", "board_respond", { edit: join.deliveries()[0].input.edits[0].id, verdict: "decline", reason: "The shop times out above 70% load." });
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    const words = shapes().map((s) => JSON.stringify(s.value)).join("\n");
    expect(words).toContain("The shop times out above 70% load.");
    expect(words).toContain("At most 95% load");
  });

  it("keeps it there while the task goes on drawing", { timeout: 60_000 }, async () => {
    await watchRoom();
    const out = await run(async (_, n) => {
      if (n === 0) return drawIt();
      if (n === 1) { await openBoard(); await edit("load", { Value: "At most 95% load" }); await told(1); return call("t1", "notes__create__v1", { text: "x" }); }
      if (n === 2) return call("t2", "board_respond", { edit: join.deliveries()[0].input.edits[0].id, verdict: "decline", reason: "The shop times out above 70% load." });
      if (n < 6) { await tick(150); return call(`t${n}`, "board_draw", { board: { thinking: [{ id: `n${n}`, kind: "noticed", title: `Noticed ${n}` }] } }); }
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(shapes().map((s) => JSON.stringify(s.value)).join("\n")).toContain("At most 95% load");
  });

  it("keeps a card where the person put it, and takes a change made to it in the same moment as the Agent's own", { timeout: 60_000 }, async () => {
    await watchRoom();
    let at = { x: 0, y: 0 };
    const out = await run(async (_, n) => {
      if (n === 0) return drawIt();
      if (n === 1) {
        await openBoard();
        const house = cardShape("house");
        at = { x: house.at.x + 20, y: house.at.y + 10 };
        await go({ go: house.id, board: BOARD, ws: "ws_1" });
        const canvas = join.pane()?.querySelector("canvas");
        for (const key of ["ArrowRight", "ArrowRight", "ArrowDown"]) await act(async () => { canvas?.focus(); canvas?.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey: true, bubbles: true, cancelable: true })); });
        await until("the card has moved", () => cardShape("house").at.x === at.x && cardShape("house").at.y === at.y);
        // The person renames it while the Agent's next drawing of the same card is on its way.
        await edit("house", { Title: "ClickHouse Cloud" });
        return call("t1", "board_draw", { board: { picture: { parts: [{ id: "house", note: "Tables by month" }] } } });
      }
      if (n === 2) { await told(1); return call("t2", "notes__create__v1", { text: "x" }); }
      if (n === 3) return call("t3", "board_respond", { edit: join.deliveries()[0].input.edits.find((e) => e.field === "title")?.id, verdict: "follow" });
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    const house = cardShape("house");
    expect(house.card).toMatchObject({ title: "ClickHouse Cloud", note: "Tables by month" });
    expect({ x: house.at.x, y: house.at.y }).toEqual(at);
  });

  it("does not take a card away while the person's change to it is unanswered", { timeout: 60_000 }, async () => {
    await watchRoom();
    let during = "";
    const out = await run(async (_, n) => {
      if (n === 0) return drawIt();
      if (n === 1) {
        await openBoard();
        await edit("reader", { Note: "Only at night" });
        await told(1);
        const before = join.applies().length;
        const res = call("t1", "board_draw", { board: { picture: { parts: [{ id: "reader", remove: true }] } } });
        setTimeout(() => { void until("drawn", () => join.applies().length > before).then(() => { during = shapes().map((s) => cardOf(s.value)?.id).join(","); }); }, 0);
        return res;
      }
      if (n === 2) { await until("the drawing went out", () => during !== ""); return call("t2", "board_respond", { edit: join.deliveries()[0].input.edits[0].id, verdict: "decline", reason: "The reader is no longer needed." }); }
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(during.split(",")).toContain("reader");
    expect(join.applies().every((a) => a.output.applied)).toBe(true);
    expect(mocks.handlers.has(APPLY_ACTION)).toBe(true);
  });
});
