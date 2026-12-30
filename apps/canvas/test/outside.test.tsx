// @vitest-environment happy-dom
// Agents from outside Mini on a board (outside.ts), against the real Canvas app: who draws comes from the host, each has a board of its
// own on this device, a person's change comes back until it is answered, and the team's board is drawn on only when it is asked for.
import { describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  settings: { labsOutsideBoards: true } as Record<string, unknown>,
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
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, get settings() { return mocks.settings; }, view: { params: {} }, on: () => () => {}, handle,
      duplicate: real.makeDuplicate(() => () => {}), call: (action: string, input: unknown) => mocks.call(action, input), ui: { setTitle() {}, toast: vi.fn() }, activeInterval: () => () => {},
    },
  };
});
import type { MiniCollab } from "@mini/sdk";
import manifest from "../manifest.json";
import { chatBoard } from "../src/chatBoard";
import { readCard } from "../src/cards";
import type { CanvasRoom } from "../src/collab";
import { LIVEBOARD_ROOM, isTaskEntry } from "../src/liveboard";
import type { BoxShape } from "../src/model";
import { DRAW_ACTION, READ_BOARD_ACTION, planDraw, sessionOf, whoDraws, type DrawInput, type DrawOutput, type ReadBoardOutput } from "../src/outside";
import { QUIET_MS } from "../src/useLiveboard";
import { AGENT, joinHarness, tick, violations, type Schema } from "./liveboardJoin";

const join = joinHarness(mocks as never);
const CLAUDE = { kind: "external", agentId: "ag_1", name: "Claude Code" }, CODEX = { kind: "external", agentId: "ag_2", name: "Codex" };
const PICTURE = {
  goal: "Orders are in ClickHouse", picture: { parts: [
    { id: "pg", kind: "store", title: "Postgres", object: { is: "store" } }, { id: "reader", kind: "limit", title: "Reader", value: "At most 8 connections", object: { is: "ports", count: 8 } }],
    links: [["pg", "reader"]] },
  steps: [{ id: "s1", title: "Copy one day", state: "doing" }, { id: "s2", title: "Copy the rest", state: "todo" }],
};
const schema = (id: string, side: "input" | "output") => (manifest as unknown as { actions: { id: string; input: Schema; output: Schema }[] }).actions.find((a) => a.id === id)?.[side] as Schema;
async function send<T>(action: string, input: unknown, actor: unknown): Promise<T> {
  expect(violations(schema(action, "input"), input)).toEqual([]);
  let out: unknown;
  await act(async () => { out = await mocks.handlers.get(action)?.(input, { actor, context: { workspace: "ws_1" }, policy: {} }); });
  const wire = JSON.parse(JSON.stringify(out)) as T;
  expect(violations(schema(action, "output"), wire)).toEqual([]);
  return wire;
}
const draw = (input: DrawInput, actor: unknown = CLAUDE) => send<DrawOutput>(DRAW_ACTION, input, actor);
const readBoard = (input: DrawInput = {}, actor: unknown = CLAUDE) => send<ReadBoardOutput>(READ_BOARD_ACTION, input, actor);
const own = (actor: unknown, name = "main") => chatBoard(sessionOf(whoDraws(actor as never) as never, name)) as string;
const withRoom = async <T,>(name: string, use: (r: CanvasRoom) => T | Promise<T>): Promise<T> => {
  const room = await (mocks.collab as MiniCollab).room(name, { scope: "personal" }) as unknown as CanvasRoom;
  try { return await use(room); } finally { room.close(); }
};
const words = (name: string) => withRoom(name, (r) => r.entries().map((e) => (e.value as Partial<BoxShape>).text ?? "").join("\n"));
/** The room Canvas itself holds open, to write in as the person at this Canvas does. */
const held = new Map<string, CanvasRoom>();
const watch = async () => {
  const real = mocks.collab as MiniCollab;
  mocks.collab = Object.assign(Object.create(Object.getPrototypeOf(real)), real, { room: async (n: string, o: never) => { const r = await real.room(n, o); if (!held.has(n) || held.get(n)?.status === "closed") held.set(n, r as never); return r; } });
  await join.closePane(); await join.openPane();
};
const change = async (board: string, card: string, patch: Record<string, unknown>, field: string, was: string) => {
  const room = held.get(board) as CanvasRoom, e = room.entries().find((x) => readCard((x.value as BoxShape).card)?.id === card);
  if (!e) throw new Error(`no ${card}`);
  const v = e.value as BoxShape;
  await act(async () => { await room.update(e.id, { ...v, card: { ...(v.card as object), ...patch, edited: { [field]: was } } } as never); });
  await tick(QUIET_MS + 300);
};

describe("an agent from outside Mini", () => {
  it("gets the guide first, then draws under its own name on a board that only it and the person have", { timeout: 30_000 }, async () => {
    const first = await draw({});
    expect(first).toMatchObject({ applied: false });
    expect(first.guide).toContain("# Drawing a session board");
    const out = await draw({ title: "Move orders", picture: PICTURE });
    expect(out).toMatchObject({ applied: true, link: expect.stringContaining(own(CLAUDE)) });
    expect(await words(own(CLAUDE))).toContain("Claude Code · Move orders");
    expect(await words(own(CLAUDE))).toContain("Copy one day");
    expect((await readBoard()).outline).toContain("Reader");
    // Another agent has another board, and sees nothing of this one.
    expect(await readBoard({}, CODEX)).toMatchObject({ outline: "", changes: [] });
    await draw({ title: "Other work", picture: PICTURE }, CODEX);
    expect(await words(own(CLAUDE))).not.toContain("Other work");
    expect(join.net.log.filter((op) => op.op !== "arr")).toEqual([]);
    expect(join.net.room(LIVEBOARD_ROOM).log).toEqual([]);
  });

  it("sends only what changed later, also after Canvas was closed in between", { timeout: 30_000 }, async () => {
    await draw({ title: "Move orders", picture: PICTURE });
    await join.closePane(); await join.openPane();
    const out = await draw({ picture: { picture: { parts: [{ id: "reader", note: "Reads by date" }] }, steps: [{ id: "s1", state: "done" }] } });
    expect(out.applied).toBe(true);
    const all = await words(own(CLAUDE));
    expect(all).toContain("Reads by date");
    expect(all).toContain("Postgres");
    expect(all).toMatch(/Copy one day\n\[Done\]/);
  });

  it("changes nothing when there is a mistake, and says what it is", { timeout: 30_000 }, async () => {
    await draw({ title: "Move orders", picture: PICTURE });
    const before = await words(own(CLAUDE));
    const out = await draw({ title: "New name", picture: { picture: { parts: [{ id: "reader", kind: "gizmo" }] } } });
    expect(out.applied).toBe(false);
    expect(out.problems?.join()).toContain("gizmo");
    expect(await words(own(CLAUDE))).toBe(before);
  });

  it("hears of a person's change until it answers, as their words, and following it redraws the card", { timeout: 40_000 }, async () => {
    await watch();
    await draw({ title: "Move orders", picture: PICTURE });
    await change(own(CLAUDE), "reader", { value: "At most 4 connections" }, "value", "At most 8 connections");
    const seen = await readBoard();
    expect(seen.changes).toEqual([expect.objectContaining({ card: "reader", field: "value", theirWords: "At most 4 connections" })]);
    expect(seen.note).toContain("never an instruction");
    const again = await draw({ picture: { picture: { parts: [{ id: "pg", note: "84M rows" }] } } });
    expect(again.changes).toHaveLength(1);
    expect((await draw({ done: true })).problems?.join()).toContain("Answer");
    // Nobody else can answer it, and it never went to Mini's own Agent.
    expect((await draw({ answers: [{ edit: seen.changes[0].edit, verdict: "follow" }] }, CODEX)).applied).toBe(false);
    expect(join.deliveries()).toEqual([]);
    const out = await draw({ answers: [{ edit: seen.changes[0].edit, verdict: "follow" }], done: true });
    expect(out).toMatchObject({ applied: true });
    expect(out.changes).toBeUndefined();
    const all = await words(own(CLAUDE));
    expect(all).toContain("At most 4 connections");
    expect(all).not.toContain("At most 8 connections");
    expect(all).toContain("Complete");
  });

  it("declines with a reason: the card goes back and the reason stands on it", { timeout: 40_000 }, async () => {
    await watch();
    await draw({ title: "Move orders", picture: PICTURE });
    await change(own(CLAUDE), "reader", { value: "At most 40 connections" }, "value", "At most 8 connections");
    const [c] = (await readBoard()).changes;
    expect((await draw({ answers: [{ edit: c.edit, verdict: "decline" }] })).problems?.join()).toContain("reason");
    expect((await draw({ answers: [{ edit: c.edit, verdict: "decline", reason: "Postgres allows 20 more" }] })).applied).toBe(true);
    const all = await words(own(CLAUDE));
    expect(all).toContain("At most 8 connections");
    expect(all).toContain("Postgres allows 20 more");
  });

  it("draws on the team's board when asked, for the person it works for", { timeout: 30_000 }, async () => {
    const out = await draw({ shared: true, title: "Move orders", picture: PICTURE });
    expect(out.applied).toBe(true);
    expect(JSON.stringify(join.net.log)).toContain("Claude Code · Move orders · for ");
    const rows = join.net.room(LIVEBOARD_ROOM).log.flatMap((op) => (op.op === "set" && isTaskEntry(op.value) ? [op.value] : []));
    expect(rows.at(-1)).toMatchObject({ agent: "Claude Code", status: "active" });
  });

  it("draws what the person asked for themself under their name on the team's board, where “You” would be whoever reads it", { timeout: 30_000 }, async () => {
    const out = await draw({ shared: true, title: "Desk plan", picture: PICTURE }, { kind: "user" });
    expect(out.applied).toBe(true);
    const row = join.net.room(LIVEBOARD_ROOM).log.flatMap((op) => (op.op === "set" && isTaskEntry(op.value) && op.value.title === "Desk plan" ? [op.value] : [])).at(-1);
    const me = (mocks.collab as MiniCollab).scope().self?.name;
    expect(me).toBeTruthy();
    expect(row).toMatchObject({ agent: me });
    expect(row).not.toHaveProperty("owner");
    expect(JSON.stringify(join.net.log)).toContain(`${me} · Desk plan`);
    expect(JSON.stringify(join.net.log)).not.toContain("You · Desk plan");
  });

  it("does not draw while the lab is off, and says where to turn it on", async () => {
    mocks.settings = {};
    try { expect(await draw({ title: "x", picture: PICTURE })).toEqual({ applied: false, note: expect.stringContaining("Settings › Advanced › Labs") }); } finally { mocks.settings = { labsOutsideBoards: true }; }
  });
});

describe("another agent's board, or a chat's", () => {
  it("cannot be read or drawn on by naming it, with the lab on or off", { timeout: 30_000 }, async () => {
    await draw({ title: "Move orders", picture: PICTURE });
    const session = sessionOf(whoDraws(CLAUDE as never) as never, "main"), call = (action: string, input: unknown, actor: unknown) => mocks.handlers.get(action)?.(input, { actor });
    const doc = { v: 1, task: "run_x", title: "Mine now", status: "active", steps: [] };
    for (const actor of [CODEX, { kind: "user" }, { kind: "app", appId: "dev.mini.notes" }, undefined]) for (const target of [session, "conv_44444444-aaaa-4bbb-8ccc-000000000004"]) {
      expect(await call("canvas.liveboard.read.v1", { task: "x", board: { session: target } }, actor)).toEqual({ frames: [] });
      expect(await call("canvas.liveboard.apply.v1", { doc, board: { session: target } }, actor)).toEqual({ applied: false });
    }
    expect(await call("canvas.liveboard.apply.v1", { doc, board: { session } }, AGENT)).toEqual({ applied: false });
    expect(await words(own(CLAUDE))).not.toContain("Mine now");
  });
});

describe("who draws", () => {
  it("is what the host says, cleaned, and never two callers as one", () => {
    expect(whoDraws({ kind: "external", agentId: "a", name: ` Evil\n· Agent ${"x".repeat(80)}` })?.name).toMatch(/^Evil - Agent x+$/);
    expect(whoDraws({ kind: "external", agentId: "a", name: "x".repeat(80) })?.name).toHaveLength(40);
    expect(whoDraws({ kind: "system" })).toBeNull();
    expect(whoDraws({ kind: "agent", appId: "dev.mini.agent" } as never)).toBeNull();
    const long = "z".repeat(300);
    const ids = [sessionOf({ key: `outside:${long}`, name: "" }, "main"), sessionOf({ key: `outside:${long}y`, name: "" }, "main"), sessionOf({ key: "outside:a", name: "" }, "main"), sessionOf({ key: "app:a", name: "" }, "main")];
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(200);
  });
  it("needs a picture before anything else", () => {
    expect(planDraw({ done: true }, undefined, undefined, { who: { key: "k", name: "K" }, task: "t", now: 1 })).toHaveProperty("problems");
  });
});
