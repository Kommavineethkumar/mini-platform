// @vitest-environment happy-dom
// What a person and the Agent do at the same moment on a chat's own board, and what happens to words that are being typed when the
// board moves on: the real Canvas app, with its storage as slow as asked. Both sides joined: liveboard.join.cards.test.tsx.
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
import { chatBoard } from "../src/chatBoard";
import { cardOf } from "../src/cards";
import type { CanvasRoom } from "../src/collab";
import { APPLY_ACTION, type BoardEdit } from "../src/liveboard";
import type { Shape, ShapeId } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { AGENT, joinHarness, tick, until } from "./liveboardJoin";
import { fakeCollab, teamScope } from "./teamNet";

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
let room: CanvasRoom | undefined;
/** The real app's own room for the chat's board, so a test reads and drags what the person has on screen. */
let made: ReturnType<typeof fakeCollab> | undefined;
const net = () => { if (!made) throw new Error("not started"); return made; };
const watchRoom = async () => {
  made = fakeCollab(teamScope("member"), join.net);
  const real = made.collab as MiniCollab;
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
/** Selects a card and presses Enter, as a person without a mouse would. */
const open = async (card: string) => {
  await go({ go: cardShape(card).id, board: BOARD, ws: "ws_1" });
  await until("the card is selected", () => !!canvas().getAttribute("aria-label")?.includes("1 selected"));
  await press("Enter");
  if (!form()) throw new Error("the card's fields did not open");
};
const fill = async (fields: Record<string, string>) => {
  for (const [label, v] of Object.entries(fields)) await act(async () => {
    const l = [...(form()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label), el = l && form()?.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`);
    if (!el) throw new Error(`no field ${label}`);
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
/** Keeps the change; `then` runs in the same moment. */
const keep = async (then?: () => unknown) => { await act(async () => { form()?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); then?.(); }); await tick(50); };
const edit = async (card: string, fields: Record<string, string>, then?: () => unknown) => { await open(card); await fill(fields); await keep(then); };
const OTHER = "conv_44444444-aaaa-4bbb-8ccc-000000000004", OTHER_BOARD = chatBoard(OTHER) as string;
const DOC = { v: 1, task: "run_x", title: "Move orders", status: "active", focus: "a", steps: STEPS, board: MOVE };
type Applied = { applied: boolean; frame?: string };
const send = async (doc: unknown = DOC, more: Record<string, unknown> = {}): Promise<Applied> => await mocks.handlers.get(APPLY_ACTION)?.({ doc, board: { session: CHAT }, ...more }, { actor: AGENT }) as Applied;
const drawn = async (doc?: unknown, more?: Record<string, unknown>) => { expect(await send(doc, more)).toMatchObject({ applied: true }); await tick(60); };
const withCard = (id: string, change: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ ...DOC, ...more, board: { ...MOVE, picture: { ...MOVE.picture, parts: MOVE.picture.parts.map((p) => (p.id === id ? { ...p, ...change } : p)) } } });
let heard: BoardEdit[] = [];
/** The chat's board drawn once and on screen; what Canvas tells the Agent is kept in `heard`. */
const start = async () => {
  heard = [];
  mocks.call = async (_, input) => { const e = (input as { edits?: BoardEdit[] }).edits ?? []; heard.push(...e); return { seen: e.map((x) => x.id) }; };
  await watchRoom();
  await drawn();
  const frame = (await send()).frame as string;
  await go({ go: frame, board: BOARD, ws: "ws_1" });
  await until("the board is on screen", () => shapes().length > 0);
  await tick(200);
};
const slowly = (ms: number) => { const { kv } = net(); const set = kv.set.bind(kv); kv.set = async (k: string, v: unknown) => { await new Promise((r) => setTimeout(r, ms)); return set(k, v); }; };
const quiet = () => tick(QUIET_MS + 400);
const form = () => join.pane()?.querySelector("form.card-edit") ?? null;
const canvas = () => join.pane()?.querySelector("canvas") as HTMLCanvasElement;
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { canvas().focus(); canvas().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });

describe("a person and the Agent at the same moment", () => {
  for (const ms of [0, 5]) it(`keeps a title the person has just written while the Agent draws the same card (storage ${ms} ms)`, { timeout: 30_000 }, async () => {
    await start();
    if (ms) slowly(ms);
    await edit("house", { Title: "ClickHouse Cloud" }, () => send(withCard("house", { note: "Tables by month" })));
    await quiet();
    expect(cardShape("house").card.title).toBe("ClickHouse Cloud");
    expect(heard).toContainEqual(expect.objectContaining({ card: "house", field: "title", after: "ClickHouse Cloud" }));
  });

  it("keeps a card where the person has just put it while the Agent draws it", { timeout: 30_000 }, async () => {
    await start();
    slowly(5);
    const at = cardShape("house").at;
    await go({ go: cardShape("house").id, board: BOARD, ws: "ws_1" });
    await act(async () => { canvas().focus(); canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true })); void send(withCard("house", { note: "Tables by month" })); await new Promise((r) => setTimeout(r, 0)); });
    await quiet();
    await drawn(withCard("house", { note: "Tables by month" }));
    expect(cardShape("house").at.x).toBe(at.x + 10);
    expect(cardShape("house").card.note).toBe("Tables by month");
  });

  it("takes a change back when the person undoes it, before and after the Agent has heard of it", { timeout: 30_000 }, async () => {
    await start();
    await edit("reader", { Value: "At most 4 connections" });
    await press("z", { ctrlKey: true });
    await quiet();
    expect(heard).toEqual([]);
    await edit("reader", { Value: "At most 4 connections" });
    await quiet();
    expect(heard.map((e) => e.after)).toEqual(["At most 4 connections"]);
    await press("z", { ctrlKey: true });
    await quiet();
    expect(heard.map((e) => [e.field, e.before, e.after])).toEqual([["value", "At most 8 connections", "At most 4 connections"], ["value", "At most 4 connections", "At most 8 connections"]]);
    // Only the last of the two is still open: answering it settles the card.
    await drawn(withCard("reader", { note: "By month" }), { resolve: [{ edit: heard[1].id, verdict: "follow" }] });
    expect(cardShape("reader").card).toMatchObject({ value: "At most 8 connections", note: "By month" });
  });
});

describe("a board that is left while something is under way", () => {
  for (const ms of [0, 100]) it(`draws a task once when the person opens another chat's board ${ms} ms into its first drawing`, { timeout: 30_000 }, async () => {
    await start();
    await send(DOC, { board: { session: OTHER } });
    const other = (await send(DOC, { board: { session: OTHER } })).frame as string;
    slowly(15);
    const second = { ...DOC, task: "run_z", title: "Second task" }, first = send(second);
    await new Promise((r) => setTimeout(r, ms));
    await go({ go: other, board: OTHER_BOARD, ws: "ws_1" });
    await first;
    await tick(1200);
    await drawn(second);
    const r = await (mocks.collab as MiniCollab).room(BOARD, { scope: "personal" }) as unknown as CanvasRoom;
    expect(r.entries().filter((e) => (e.value as { kind: string; text?: string }).kind === "frame" && (e.value as { text?: string }).text?.includes("Second task"))).toHaveLength(1);
    r.close();
  });

  it("keeps the words in an open card when the Agent takes the card away, and says so", { timeout: 30_000 }, async () => {
    await start();
    await open("house");
    await fill({ Note: "Ask Priya about the tables" });
    await act(async () => { await drawn({ ...DOC, board: { ...MOVE, picture: { parts: MOVE.picture.parts.slice(0, 2), links: [["orders", "reader"]] } } }); });
    expect(form()?.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Ask Priya about the tables");
    await keep();
    expect(form()?.textContent).toContain("no longer on the board");
  });

  it("does not leave for another board while a card is open, and goes once it is closed", { timeout: 30_000 }, async () => {
    await start();
    await send(DOC, { board: { session: OTHER } });
    const other = (await send(DOC, { board: { session: OTHER } })).frame as string;
    await open("house");
    await fill({ Note: "Half a thought" });
    await go({ go: other, board: OTHER_BOARD, ws: "ws_1" });
    expect(form()?.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Half a thought");
    await keep();
    await tick(300);
    await until("the other board is on screen", () => mocks.titles.length > 0 && !form());
    expect((await (async () => { const r = await (mocks.collab as MiniCollab).room(BOARD, { scope: "personal" }) as unknown as CanvasRoom; const t = r.entries().map((e) => cardOf(e.value as Shape)?.note); r.close(); return t; })())).toContain("Half a thought");
  });
});
