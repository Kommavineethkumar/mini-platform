// @vitest-environment happy-dom
// Copy to another workspace in the real Canvas (useCarry.ts): where it is offered, what goes to the shell, and a board that came from
// another workspace opening for the first time. The shell is a stand-in for `window.parent`; the rooms are real, over a fake storage.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { COPY_LAB } from "@mini/types/boardCopy";

type Command = { name: string; args?: unknown };
const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>,
  commands: [] as ((c: Command) => void)[], follows: [] as ((s: Record<string, unknown>) => void)[], handlers: new Map<string, (a: { id: string; action?: string }) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get context() { return { workspace: "local:ws_1" }; }, get settings() { return mocks.settings; },
    view: { get params() { return mocks.params; }, instance: "v1" }, visible: true,
    on: (name: string, fn: never) => {
      const all = (name === "command" ? mocks.commands : name === "settings" ? mocks.follows : []) as never[];
      all.push(fn);
      return () => { all.splice(all.indexOf(fn), 1); };
    },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    sidebar: { list: async () => [], upsert: async () => 0, remove: async () => 0, set: async () => 0, on: (c: string, fn: (a: { id: string; action?: string }) => unknown) => { mocks.handlers.set(c, fn); return () => {}; } },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { readShapes } from "../src/boardClipboard";
import { boardsKey } from "../src/boards";
import { waitingKey } from "../src/carry";
import { commands } from "../src/commands";
import { validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { watchCarry } from "../src/useCarry";
import { selectionRows, type ContextActs } from "../src/BoardContextMenu";
import { closeMenus, moreRow } from "./fixtures/boardMenus";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
const ROW = "Copy to another workspace…", BOARD = "canvas.copy.came-1";
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const host = document.createElement("div");
document.body.append(host);
const sent: Record<string, unknown>[] = [];
let kv: ReturnType<typeof fakeKv>, unwatch = () => {};
const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const shell = async (name: string, args: unknown) => { await act(async () => { for (const fn of [...mocks.commands]) fn({ name, args }); }); await settle(); };
const mount = async (o: { params?: Record<string, unknown>; settings?: Record<string, unknown>; role?: "viewer" } = {}) => {
  const scope: CollabScope = { ...personalCollabScope("local:ws_1", { workspace: "Design" }), ...(o.role ? { role: o.role, readOnly: true } : {}) } as CollabScope;
  const rooms: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => "local:ws_1", appId: () => "dev.mini.canvas" };
  mocks.collab = { scope: () => scope, onScope: rooms.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(rooms, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.params = o.params ?? {}; mocks.settings = o.settings ?? { labsCarry: true };
  unwatch = watchCarry({ on: (_e, fn) => { mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; } });
  await act(async () => { render(<App />, host); });
  await settle();
};
const label = () => host.querySelector("canvas")?.getAttribute("aria-label");

beforeEach(async () => {
  kv = fakeKv(); mocks.kv = kv; sent.length = 0;
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: Record<string, unknown>) => { sent.push(m); } } as unknown as Window);
  const scope = personalCollabScope("local:ws_1", { workspace: "Design" });
  const r = await createCollabRoom<Shape, never>({ kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => "local:ws_1", appId: () => "dev.mini.canvas" }, "canvas", { validate: validShape });
  await r.batch([
    { op: "set", id: "abc:1", value: shape({ kind: "frame", text: "Launch", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
    { op: "set", id: "abc:2", value: shape({ x: 20, y: 20, text: "Plan", parent: { id: "abc:1", pos: "V" } }), ifSeq: 0 },
  ]);
  r.close();
});
afterEach(async () => { await shell(COPY_LAB, { on: false }); await closeMenus(); await act(async () => { render(null, host); }); unwatch(); vi.restoreAllMocks(); });

const asks = () => sent.filter((m) => m.type === "board.copy");
const listed = () => commands.list().filter((c) => c.id.endsWith(".carry")).map((c) => c.label);

it("is offered only with its switch on and somewhere to copy to, and goes when either does", async () => {
  await mount({ settings: {} });
  await shell(COPY_LAB, { on: true });
  expect(await moreRow(ROW, host)).toBeNull();
  expect(listed()).toEqual([]);
  await closeMenus();
  await act(async () => { for (const fn of [...mocks.follows]) fn({ labsCarry: true }); });
  expect(await moreRow(ROW, host)).not.toBeNull();
  expect(listed()).toEqual(["Copy this board to another workspace", "Copy selection to another workspace"]);
  await closeMenus();
  await shell(COPY_LAB, { on: false });
  expect(await moreRow(ROW, host)).toBeNull();
  expect(listed()).toEqual([]);
});

it("hands the shell the whole board from More, and changes nothing here", async () => {
  await mount();
  await shell(COPY_LAB, { on: true });
  const before = JSON.stringify([...kv.store]);
  const row = await moreRow(ROW, host);
  await act(async () => { row?.click(); });
  await settle();
  expect(asks()).toHaveLength(1);
  expect(asks()[0]).toMatchObject({ mini: 1, title: "Copy of Design", scope: "board", count: 2 });
  expect([...(readShapes(asks()[0].shapes as string)?.doc.values() ?? [])].map((s) => (s as Shape).text)).toEqual(["Launch", "Plan"]);
  expect(JSON.stringify([...kv.store])).toBe(before);
});

it("copies a selected frame from the command menu, on a view-only board too", async () => {
  await mount({ role: "viewer" });
  await shell(COPY_LAB, { on: true });
  const named = (id: string) => commands.list().find((x) => x.id === id), c = named("edit.carry");
  const ctx = { selection: ["abc:1"] as ShapeId[], readOnly: true, doc: new Map() as Doc, presenting: false };
  expect(c?.enabled?.({ ...ctx, selection: [] })).toBe(false);
  expect(c?.enabled?.({ ...ctx, presenting: true })).toBe(false);
  expect(c?.enabled?.(ctx)).toBe(true);
  await act(async () => { await named("edit.selectAll")?.run(ctx); });
  await act(async () => { await c?.run(ctx); });
  expect(asks()).toMatchObject([{ title: "Launch", scope: "frame", count: 2 }]);
});

it("has its row behind More… for shapes, in reach where the board is view only, and none without another workspace", () => {
  const doc = new Map([["abc:1", shape({ kind: "frame" })]]) as unknown as Doc, order = [...doc.keys()], carry = vi.fn();
  const o = { doc, order, selection: order, readOnly: false }, acts = { selectAlike() {} } as unknown as ContextActs;
  const words = (rows: { label: string }[]) => rows.map((r) => r.label);
  expect(words(selectionRows({ ...o, carry }, acts).more)).toContain(ROW);
  expect(words(selectionRows({ ...o, carry }, acts).groups.flat())).not.toContain(ROW);
  expect(words(selectionRows({ ...o, carry, readOnly: true }, acts).groups.flat())).toContain(ROW);
  expect(words([...selectionRows(o, acts).groups.flat(), ...selectionRows(o, acts).more])).not.toContain(ROW);
});

const arrived = () => {
  kv.store.set(boardsKey("local:ws_1"), { v: 1, gone: [], boards: [{ id: BOARD, title: "Roadmap", at: 1 }] });
  kv.store.set(waitingKey(BOARD), { v: 1, top: ["c:1"], shapes: [["c:1", shape({ text: "From there" })], ["c:2", shape({ x: 200 })], ["c:3", shape({ x: 400 })]] });
};
it("fills a board that came from another workspace as it is first opened, and leaves the shared one alone", async () => {
  arrived();
  await mount({ params: { board: BOARD, copied: true }, settings: {} });
  expect(label()).toBe("Canvas with 3 shapes");
  expect(host.querySelector(".board-name")?.textContent).toBe("Roadmap");
  expect(kv.store.has(waitingKey(BOARD))).toBe(false);
  expect([...kv.store.keys()].filter((k) => k.startsWith("collab/v1/p/canvas/e/"))).toHaveLength(2);
});
it("goes to it when Canvas is already open there, and only for a board of the person's own", async () => {
  arrived();
  await mount();
  expect(label()).toBe("Canvas with 2 shapes");
  await shell("view.params", { board: BOARD });
  await shell("view.params", { board: "canvas.session.abc", copied: true });
  expect(label()).toBe("Canvas with 2 shapes");
  await shell("view.params", { board: BOARD, copied: true });
  expect(label()).toBe("Canvas with 3 shapes");
});
