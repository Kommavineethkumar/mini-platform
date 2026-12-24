// @vitest-environment happy-dom
// Import and Save as a board file in the real Canvas (bring/useBoardFiles.tsx). A personal
// canvas (its rooms in the collab host's own kv) is real; `mini.ui`, `mini.kv` and `mini.sidebar` are faked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), workspace:"local:ws_1",
  rows: new Map<string, SidebarEntry>(), commands: [] as ((c: { name: string; args?: unknown }) => void)[],
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: mocks.workspace }; },
    settings: {}, view: { params: {}, instance: "v1" }, visible: true,
    on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    sidebar: {
      list: async () => [...mocks.rows.values()],
      upsert: async (e: SidebarEntry[]) => { for (const r of e) mocks.rows.set(r.id, r); return e.length; },
      remove: async (ids: string[]) => { for (const id of ids) mocks.rows.delete(id); return ids.length; },
      set: mocks.set, on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { mocks.handlers.set(cmd, fn); return () => { mocks.handlers.delete(cmd); }; } },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type SidebarEntry, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../../src/App";
import { validShape, type BoxShape as Shape } from "../../src/model";
import { moreRow } from "../fixtures/boardMenus";
import { boardsKey, type Boards } from "../../src/boards";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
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
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return { collab, kv };
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const LEFT = "abc:1", RIGHT = "abc:2";

const host = document.createElement("div");
document.body.append(host);
let appKv: ReturnType<typeof fakeKv>;
beforeEach(async () => {
  mocks.handlers.clear(); mocks.rows.clear(); mocks.commands = []; mocks.set.mockClear(); mocks.toast.mockReset(); mocks.workspace = "local:ws_1";
  const f = fakeCollab(SCOPE);
  appKv = fakeKv();
  const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
  await r.batch([
    { op: "set", id: LEFT, value: shape({ x: 100, y: 100, parent: { id: "root", pos: "V" } }), ifSeq: 0 },
    { op: "set", id: RIGHT, value: shape({ x: 400, y: 100, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
  ]);
  r.close();
  mocks.collab = f.collab; mocks.kv = appKv;
  await act(async () => { render(<App />, host); });
  await tick(40);
});
afterEach(() => { render(null, host); });

/** A room opens, is drawn, and is told to the sidebar: each in a turn of its own. */
const settle = async () => { for (let i = 0; i < 5; i++) await tick(20); };
const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const canvas = () => must(host.querySelector("canvas"), "canvas");
/** A row of the board's More menu (Zoom, Layers and Pin live there). */
const row = (label: string) => moreRow(label, host);
const click = async (b: Element | null) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await settle(); };
const kept = () => appKv.store.get(boardsKey("local:ws_1")) as Boards | undefined;
const command = async (cmd: string, args: { id: string; action?: string }) => {
  let out: unknown;
  await act(async () => { out = await must(mocks.handlers.get(cmd), cmd)(args); });
  await settle();
  return out;
};
const toasts = () => mocks.toast.mock.calls.map((c) => c[0]);

const label = () => canvas().getAttribute("aria-label");
const titles = () => [...mocks.rows.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((r) => r.title);
const active = () => [...mocks.rows.values()].filter((r) => r.state?.active).map((r) => r.title);
const nameField = () => host.querySelector<HTMLInputElement>('input[aria-label="Board name"]');
const typeName = async (t: string) => {
  const f = must(nameField(), "the name field");
  await act(async () => { f.value = t; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
};
const own = (title: string) => must([...mocks.rows.values()].find((r) => r.title === title), title);

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const press = async (label: string) => { await click([...(dialog() ?? document).querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null); };
const choose = async (name: string, text: string) => {
  const input = must(dialog()?.querySelector<HTMLInputElement>('input[type="file"]') ?? null, "the file button");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const undo = async () => { await act(async () => { for (const c of [...mocks.commands]) c({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); await settle(); };
const DRAWING = JSON.stringify({ type: "excalidraw", elements: ["One", "Two"].map((t, i) => ({ id: t, type: "text", x: i * 200, y: 0, width: 100, height: 25, text: t })) });

it("puts a drawing on a new board, and Undo takes that board away again", async () => {
  await click(await row("Import a board…"));
  await choose("Plan.excalidraw", DRAWING);
  expect(dialog()?.textContent).toContain("Excalidraw drawing with 2 shapes.");
  await press("Add 2 shapes");
  await settle();
  expect(titles()).toEqual(["My space", "Plan"]);
  expect(label()).toBe("Canvas with 2 shapes");
  expect(toasts()).toContain("Added the board “Plan” with 2 shapes.");
  await undo();
  expect(titles()).toEqual(["My space"]);
  expect(label()).toBe("Canvas with 2 shapes");
});

it("puts it beside what is there, and takes it back later from the same window", async () => {
  await click(await row("Import a board…"));
  await choose("Plan.excalidraw", DRAWING);
  await press("This board");
  await press("Add 2 shapes");
  expect(label()).toContain("Canvas with 4 shapes");
  await click(await row("Import a board…"));
  await settle();
  expect(dialog()?.textContent).toContain("2 shapes from Plan.excalidraw");
  await press("Take them back");
  expect(dialog()).toBeNull();
  expect(label()).toContain("Canvas with 2 shapes");
});

it("says why a file cannot be read, and changes nothing", async () => {
  await click(await row("Import a board…"));
  await choose("notes.json", '{"a":1}');
  expect(dialog()?.textContent).toContain("Canvas doesn’t know this kind of file.");
  expect([...(dialog()?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.startsWith("Add"))).toBe(false);
});
