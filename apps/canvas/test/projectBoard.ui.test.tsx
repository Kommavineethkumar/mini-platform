// @vitest-environment happy-dom
// A project's own board in the real Canvas (useProjectBoard.tsx; docs/design/projects.md, "On a board"): laid out on Mini's word into a board
// of the person's own, new things offered while that board is open and added only on a press, and New board told to Mini. A personal canvas
// is real; `mini.ui`, `mini.kv`, `mini.sidebar` and the commands Mini sends are faked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { BOARD_LAY, BOARD_MADE, BOARD_TOLD, type BoardThing } from "@mini/types/projectBoard";

type Handler = (input: unknown) => unknown;
const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown,
  rows: new Map<string, SidebarEntry>(), commands: [] as ((c: { name: string; args?: unknown }) => void)[],
  sidebar: new Map<string, (args: { id: string; action?: string }) => unknown>(), handlers: new Map<string, (input: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    settings: {}, view: { params: {}, instance: "v1" }, visible: true,
    on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
    handle: (name: string, fn: Handler) => { mocks.handlers.set(name, fn); return () => { mocks.handlers.delete(name); }; },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    sidebar: {
      list: async () => [...mocks.rows.values()],
      upsert: async (e: SidebarEntry[]) => { for (const r of e) mocks.rows.set(r.id, r); return e.length; },
      remove: async (ids: string[]) => { for (const id of ids) mocks.rows.delete(id); return ids.length; },
      set: vi.fn(async () => 0), on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { mocks.sidebar.set(cmd, fn); return () => { mocks.sidebar.delete(cmd); }; } },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, mini, type SidebarEntry, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { boardsKey, type Boards } from "../src/boards";
import { validShape, type BoxShape } from "../src/model";
import { memoKey } from "../src/projectBoard";
import { watchProjectBoard } from "../src/useProjectBoard";
import { NOTICE_EXIT_MS } from "../src/useLeaving";
import { closeMenus, moreRow } from "./fixtures/boardMenus";

const must = <T,>(v: T | undefined | null, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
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
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
function fakeCollab(scope: CollabScope) {
  const host: CollabHost = { kv: fakeKv() as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  return { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() } as MiniCollab;
}

const root = document.createElement("div");
document.body.append(root);
let kv: ReturnType<typeof fakeKv>;
const posted: unknown[] = [];
const parent = { postMessage: (m: unknown) => { posted.push(m); } };
const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** A board opens, is drawn and told to the sidebar; a notice that was let go takes a moment to fade. */
const settle = async () => { for (let i = 0; i < 6; i++) await tick(20); await tick(NOTICE_EXIT_MS); };

beforeEach(async () => {
  mocks.handlers.clear(); mocks.sidebar.clear(); mocks.rows.clear(); mocks.commands = []; posted.length = 0;
  Object.defineProperty(window, "parent", { configurable: true, value: parent });
  kv = fakeKv();
  mocks.collab = fakeCollab(SCOPE); mocks.kv = kv;
  watchProjectBoard(mini as never); // as main.tsx does, before the app is drawn
  await tell({});
  await act(async () => { render(<App />, root); });
  await settle();
});
afterEach(() => { render(null, root); Object.defineProperty(window, "parent", { configurable: true, value: window }); });

const page = (id: string, title: string): BoardThing => ({ app: "dev.mini.browser", appName: "Browser", kind: "tab", id, title, url: `https://${id}.test/` });
const note = (id: string, title: string): BoardThing => ({ app: "dev.mini.notes", appName: "Notes", kind: "item", id, title });
const TRIP = [page("a", "Tram 28"), note("n1", "Packing list")];
const label = () => must(root.querySelector("canvas"), "canvas").getAttribute("aria-label");
const line = () => root.querySelector<HTMLElement>(".project-offer");
const lay = async (args: unknown) => { let out: unknown; await act(async () => { out = await must(mocks.handlers.get(BOARD_LAY), "the lay handler")(args); }); await settle(); return (out as { board: string }).board; };
const tell = async (args: unknown) => { await act(async () => { for (const f of mocks.commands) f({ name: BOARD_TOLD, args }); }); await settle(); };
const press = async (name: string) => { await act(async () => { must([...must(line(), "the offer").querySelectorAll("button")].find((b) => b.textContent === name), name).click(); }); await settle(); };
const shapesOf = async (board: string) => { const r = await (mocks.collab as MiniCollab).room<BoxShape, never>(board, { validate: validShape, scope: "personal" }); const out = r.entries().map((e) => e.value); r.close(); return out; };

it("lays a project out on a board of the person's own, named after it, and opens it", async () => {
  const board = await lay({ name: "Trip", about: "Four days in Lisbon", things: TRIP });
  expect(board).toMatch(/^canvas\.copy\.[a-z0-9-]+$/);
  expect(label()).toBe("Canvas with 5 shapes");
  expect(root.querySelector(".board-name")?.textContent).toBe("Trip");
  expect((kv.store.get(boardsKey("local:ws_1")) as Boards).boards.map((b) => b.title)).toEqual(["Trip"]);
  const texts = (await shapesOf(board)).map((s) => s.text);
  expect(texts).toEqual(expect.arrayContaining(["Trip\nFour days in Lisbon", "Browser", "Tram 28\na.test", "Notes", "Packing list"]));
  // What this device keeps beside it names nothing, and the person did not press New board: Mini puts it in the project itself.
  expect(JSON.stringify(kv.store.get(memoKey(board)))).not.toMatch(/Tram|Packing|a\.test/);
  expect(posted.filter((m) => (m as { type?: string }).type === BOARD_MADE)).toEqual([]);
  expect(line()).toBeNull();
});

it("refuses what does not read, and makes nothing of it", async () => {
  for (const bad of [null, {}, { name: "Trip", things: [] }, { name: "", things: TRIP }, { name: "Trip", things: [{ ...TRIP[0], url: "file:///x" }] }]) {
    await expect((async () => must(mocks.handlers.get(BOARD_LAY))(bad))()).rejects.toThrow("Canvas could not read that project.");
  }
  expect(label()).toBe("Canvas with 0 shapes");
});

it("offers what is new in one line and puts it on only with Add, as one step of Undo that is not offered again", async () => {
  const board = await lay({ name: "Trip", things: TRIP });
  await tell({ board, name: "Trip", things: TRIP });
  expect(line()).toBeNull();
  const more = [...TRIP, page("b", "Fado houses"), note("n2", "Presents")];
  await tell({ board, name: "Trip", things: more });
  expect(line()?.textContent).toContain("2 new in Trip");
  expect(line()?.textContent).toContain("Fado houses, Presents");
  expect(label()).toBe("Canvas with 5 shapes");
  const before = await shapesOf(board);
  await press("Add");
  expect(label()).toBe("Canvas with 7 shapes, 2 selected");
  expect(line()).toBeNull();
  // Everything that was there is as it was.
  expect(await shapesOf(board)).toEqual(expect.arrayContaining(before));
  await act(async () => { must(root.querySelector("canvas")).dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true })); });
  await settle();
  expect(label()).toMatch(/^Canvas with 5 shapes/);
  await tell({ board, name: "Trip", things: [...more] });
  expect(line()).toBeNull();
});

it("keeps Not now, and forgets what it kept once the board is gone for good", async () => {
  const board = await lay({ name: "Trip", things: TRIP });
  await tell({ board, name: "Trip", things: [...TRIP, page("b", "Fado houses")] });
  await press("Not now");
  expect(line()).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe(label());
  await act(async () => { render(null, root); });
  await act(async () => { render(<App />, root); });
  await settle();
  await act(async () => { await must(mocks.sidebar.get("activate"))({ id: board }); });
  await settle();
  await tell({ board, name: "Trip", things: [...TRIP, page("b", "Fado houses")] });
  expect(label()).toBe("Canvas with 5 shapes");
  expect(line()).toBeNull();
  const list = kv.store.get(boardsKey("local:ws_1")) as Boards;
  kv.store.set(boardsKey("local:ws_1"), { ...list, boards: [], gone: [{ id: board, title: "Trip", at: 1 }] });
  await act(async () => { render(null, root); });
  await act(async () => { render(<App />, root); });
  await settle();
  expect(kv.store.has(memoKey(board))).toBe(false);
});

it("shows nothing on another board, once Mini takes its word back, and for a word that does not read", async () => {
  const board = await lay({ name: "Trip", things: TRIP }), word = { board, name: "Trip", things: [...TRIP, page("b", "Fado houses")] };
  await tell(word);
  expect(line()).not.toBeNull();
  await tell({});
  expect(line()).toBeNull();
  await tell(word);
  expect(line()).not.toBeNull();
  await act(async () => { await must(mocks.sidebar.get("activate"))({ id: SCOPE.key }); });
  await settle();
  expect(line()).toBeNull();
  await tell({ ...word, board: "canvas" });
  expect(line()).toBeNull();
});

it("tells Mini of a board made with New board, and not of one made from the sidebar", async () => {
  const made = () => posted.filter((m) => (m as { type?: string }).type === BOARD_MADE);
  const row = must(await moreRow("New board", root), "New board");
  await act(async () => { row.click(); });
  await settle(); await closeMenus();
  const boards = () => (kv.store.get(boardsKey("local:ws_1")) as Boards).boards;
  expect(boards()).toHaveLength(1);
  const told = [{ mini: 1, type: BOARD_MADE, board: boards()[0]?.id }];
  expect(made()).toEqual(told);
  await act(async () => { await must(mocks.sidebar.get("create"))({ id: "" }); });
  await settle();
  expect(boards()).toHaveLength(2);
  expect(made()).toEqual(told);
});
