// @vitest-environment happy-dom
// The Agent's setups and work on a board of the person's own, in the real Canvas (useWorkBoard.tsx): laid out when the Agent's page asks,
// once, with what is new offered later and added only on a press. The Agent and Mini are played by a few lines.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, settings: { labsThings: true } as Record<string, unknown>, answer: null as unknown, beat: new Set<() => void>(),
  rows: new Map<string, SidebarEntry>(), commands: [] as ((c: { name: string; args?: unknown }) => void)[],
  sidebar: new Map<string, (args: { id: string; action?: string }) => unknown>(), handlers: new Map<string, (input: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get settings() { return mocks.settings; }, view: { params: {}, instance: "v1" }, visible: true,
    on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
    handle: (name: string, fn: (input: unknown) => unknown) => { mocks.handlers.set(name, fn); return () => { mocks.handlers.delete(name); }; },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    sidebar: {
      list: async () => [...mocks.rows.values()],
      upsert: async (e: SidebarEntry[]) => { for (const r of e) mocks.rows.set(r.id, r); return e.length; },
      remove: async (ids: string[]) => { for (const id of ids) mocks.rows.delete(id); return ids.length; },
      set: vi.fn(async () => 0), on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { mocks.sidebar.set(cmd, fn); return () => { mocks.sidebar.delete(cmd); }; } },
    activeInterval: (fn: () => void) => { mocks.beat.add(fn); return () => { mocks.beat.delete(fn); }; }, call: async () => mocks.answer, cap: async () => ({ actions: [{ id: "agent.setups.overview.v1" }] }), onActive: () => () => {},
  },
}));
import { createCollabRoom, type SidebarEntry, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { boardsKey, type Boards } from "../src/boards";
import { validShape, type BoxShape } from "../src/model";
import { READS } from "../src/thingReads";
import { thingOf } from "../src/things";
import { NOTICE_EXIT_MS } from "../src/useLeaving";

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
  mocks.settings = { labsThings: true }; mocks.beat.clear();
  await act(async () => { render(<App />, root); });
  await settle();
});
afterEach(() => { render(null, root); Object.defineProperty(window, "parent", { configurable: true, value: window }); });

const row = (chat: string, title: string, o: object = {}) => ({ chat, title, at: 1, stands: "working", run: `r_${chat}`, setup: { id: "s1", name: "Performance" }, ...o });
const SETUPS = [{ id: "s1", name: "Performance", about: "Faster.", used: 1 }, { id: "s2", name: "Research", about: "Find out.", used: 0 }];
const agent = (work: object[]) => { mocks.answer = { setups: SETUPS, work, gone: [] }; };
const ask = async () => { await act(async () => { for (const f of mocks.commands) f({ name: "view.params", args: { layWork: "all" } }); }); await settle(); };
const label = () => must(root.querySelector("canvas"), "canvas").getAttribute("aria-label");
const line = () => root.querySelector<HTMLElement>(".project-offer");
const press = async (name: string) => { await act(async () => { must([...must(line(), "the offer").querySelectorAll("button")].find((b) => b.textContent === name), name).click(); }); await settle(); };
const boards = () => (kv.store.get(boardsKey("local:ws_1")) as Boards).boards;
const beat = async () => { await act(async () => { for (const f of [...mocks.beat]) f(); }); await settle(); };
const shapesOf = async (board: string) => { const r = await (mocks.collab as MiniCollab).room<BoxShape, never>(board, { validate: validShape, scope: "personal" }), out = r.entries().map((e) => e.value); r.close(); return out; };

it("lays every setup and its work out on one board, and opens that one again when asked again", async () => {
  expect(READS.work).toBe("agent.setups.overview.v1");
  agent([row("c1", "Faster start"), row("c2", "Loose end", { setup: undefined })]);
  await ask();
  expect(boards().map((b) => b.title)).toEqual(["Agent work"]);
  const board = must(boards()[0]).id, shapes = await shapesOf(board);
  expect(shapes.map((s) => s.text)).toEqual(expect.arrayContaining(["Performance", "Faster start", "Without a setup", "Loose end", "Setups with no work yet", "Research"]));
  expect(shapes.flatMap((s) => thingOf(s, false)?.kind ?? []).sort()).toEqual(["setup", "setup", "work", "work"]);
  // What this device keeps beside it names nothing.
  expect(JSON.stringify([...kv.store].filter(([k]) => k.includes("workboard")))).not.toMatch(/Faster|Loose|\bc1\b/);
  await ask();
  expect(boards()).toHaveLength(1);
});

it("offers work that started since in one line, and puts it in its setup's frame only with Add", async () => {
  agent([row("c1", "Faster start")]);
  await ask();
  expect(line()).toBeNull();
  const before = label();
  agent([row("c1", "Faster start"), row("c3", "Smaller download")]);
  await beat();
  expect(line()?.textContent).toContain("1 new task by the Agent");
  expect(line()?.textContent).toContain("Smaller download");
  expect(label()).toBe(before);
  await press("Add");
  expect(line()).toBeNull();
  const shapes = await shapesOf(must(boards()[0]).id), frame = must(shapes.find((s) => s.text === "Performance" && s.kind === "frame")), added = must(shapes.find((s) => s.text === "Smaller download"));
  expect(added.x + added.w).toBeLessThanOrEqual(frame.w);
  await beat();
  expect(line()).toBeNull();
  agent([row("c1", "Faster start"), row("c3", "Smaller download"), row("c4", "Third")]);
  await beat();
  await press("Not now");
  await beat();
  expect(line()).toBeNull();
});

it("says how to turn the cards on when they are off, and makes nothing", async () => {
  mocks.settings = {};
  await act(async () => { render(null, root); });
  await act(async () => { render(<App />, root); });
  await settle();
  agent([row("c1", "Faster start")]);
  await ask();
  expect(document.body.textContent).toContain("turn on Cards from your other apps");
  expect((kv.store.get(boardsKey("local:ws_1")) as Boards | undefined)?.boards ?? []).toEqual([]);
});

it("opens the Agent work board when an app sends the canvas.open intent with layWork", async () => {
  agent([row("c1", "Release check")]);
  await act(async () => {
    for (const f of mocks.commands) f({ name: "view.params", args: { intent: "canvas.open", data: { layWork: "all" } } });
  });
  await settle();
  expect(boards().map((b) => b.title)).toEqual(["Agent work"]);
});
