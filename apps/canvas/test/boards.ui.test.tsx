// @vitest-environment happy-dom
// More boards in the real Canvas (useBoards.ts): made, named, opened and deleted from Mini's sidebar and the More menu. A personal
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
  linkable: [] as unknown[], open: undefined as ((key: string) => unknown) | undefined,
  places: undefined as unknown, stored: new Set<(d: unknown) => void>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: mocks.workspace }; },
    settings: {}, view: { params: {}, instance: "v1" }, visible: true, get places() { return mocks.places; },
    shared: { show: () => {}, linkable: (item: unknown) => { mocks.linkable.push(item); }, onOpen: (cb: (key: string) => unknown) => { mocks.open = cb; return () => { mocks.open = undefined; }; } },
    on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); if (name === "storage.changed") mocks.stored.add(fn as (d: unknown) => void); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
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
import { App } from "../src/App";
import { validShape, type BoxShape as Shape } from "../src/model";
import { closeMenus, moreRow } from "./fixtures/boardMenus";
import { CHAT_BOARD_TITLE } from "../src/chatBoard";
import { boardsKey, cameBack, movedAway, type Boards } from "../src/boards";
import { OWN_BOARD_GONE } from "../src/sharedBoard";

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
let appKv: ReturnType<typeof fakeKv>, boardKv: ReturnType<typeof fakeKv>;
beforeEach(async () => {
  mocks.handlers.clear(); mocks.rows.clear(); mocks.commands = []; mocks.places = undefined; mocks.stored.clear(); mocks.set.mockClear(); mocks.toast.mockReset(); mocks.workspace = "local:ws_1";
  const f = fakeCollab(SCOPE);
  appKv = fakeKv(); boardKv = f.kv;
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

it("shows the shared board as a row, with nothing else made", async () => {
  await settle();
  expect(titles()).toEqual(["My space"]);
  expect(active()).toEqual(["My space"]);
  expect(host.querySelector(".board-name")).toBeNull();
});

it("makes a board from the sidebar, asks its name, and goes from one to the other and back", async () => {
  await command("create", { id: "" });
  await settle();
  expect(label()).toBe("Canvas with 0 shapes");
  // The made-up name shows behind an empty field: selected words would bring up what Mini offers for selected text.
  expect([nameField()?.value, nameField()?.placeholder]).toEqual(["", "Board 2"]);
  await typeName("Launch plan");
  expect(titles()).toEqual(["My space", "Launch plan"]);
  expect(active()).toEqual(["Launch plan"]);
  expect(own("Launch plan")).toMatchObject({ ownerInstance: "v1", subtitle: "Board on this device" });
  await command("activate", { id: SCOPE.key });
  expect(label()).toBe("Canvas with 2 shapes");
  expect(active()).toEqual(["My space"]);
  await command("activate", { id: own("Launch plan").id });
  await settle();
  expect(label()).toBe("Canvas with 0 shapes");
  // Coming back does not ask for the name again.
  expect(nameField()).toBeNull();
  expect(host.querySelector(".board-name")?.textContent).toBe("Launch plan");
});

it("keeps each board's own view, so going back shows it as it was left", async () => {
  const zoom = () => /(\d+)%/.exec(host.textContent ?? "")?.[1];
  await click(await row("Zoom in"));
  await click(await row("Zoom in"));
  await tick(300);
  const was = zoom();
  expect(was).not.toBe("100");
  await command("create", { id: "" });
  await tick(300);
  expect(zoom()).toBe("100");
  await command("activate", { id: SCOPE.key });
  await tick(300);
  expect(zoom()).toBe(was);
});

it("makes one from the More menu, and Rename… in the sidebar asks for its name there", async () => {
  await click(await row("New board"));
  await typeName("");
  expect(titles()).toEqual(["My space", "Board 2"]); // an empty name keeps the one it had
  await command("activate", { id: SCOPE.key });
  await command("action", { id: own("Board 2").id, action: "rename" });
  await settle();
  await typeName("Ideas");
  expect(titles()).toEqual(["My space", "Ideas"]);
});

it("offers Comments on the shared board only: a board of this device has none, and would wait for them for ever", async () => {
  const comments = () => [...document.querySelectorAll("button")].some((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith("Comments"));
  expect(comments()).toBe(true);
  await click(await row("New board"));
  await settle();
  expect(comments()).toBe(false);
  await command("activate", { id: SCOPE.key });
  await settle();
  expect(comments()).toBe(true);
});

it("deletes a board with Undo, and goes to the shared one when it was open", async () => {
  await command("create", { id: "" });
  await settle();
  await typeName("Old");
  const id = own("Old").id;
  await command("action", { id, action: "delete" });
  await settle();
  expect(titles()).toEqual(["My space"]);
  expect(label()).toBe("Canvas with 2 shapes");
  expect(toasts()).toContain("Deleted “Old”");
  expect(kept()?.gone.map((b) => b.id)).toEqual([id]);
  await act(async () => { for (const f of mocks.commands) f({ name: "toast.action", args: { action: "Undo" } }); });
  await settle();
  expect(titles()).toEqual(["My space", "Old"]);
  expect(kept()?.gone).toEqual([]);
});

it("empties a board deleted a while ago the next time Canvas opens", async () => {
  await command("create", { id: "" });
  await settle();
  const id = own("Board 2").id;
  const r = await (mocks.collab as MiniCollab).room<Shape, never>(id, { validate: validShape, scope: "personal" });
  await r.batch([{ op: "set", id: LEFT, value: shape({}), ifSeq: 0 }]);
  r.close();
  await act(async () => { render(null, host); });
  const b = must(kept(), "the list");
  appKv.store.set(boardsKey("local:ws_1"), { ...b, boards: [], gone: [{ id, title: "Board 2", at: 1 }] });
  await act(async () => { render(<App />, host); });
  await settle();
  expect(kept()).toEqual({ v: 1, boards: [], gone: [] });
  const again = await (mocks.collab as MiniCollab).room<Shape, never>(id, { validate: validShape, scope: "personal" });
  expect(again.entries()).toEqual([]);
  again.close();
});

it("goes to a whole board that view params name: {} is the shared one, { board } one of this device (linked work on a task)", async () => {
  const params = async (p: unknown) => {
    await act(async () => { for (const f of mocks.commands) f({ name: "view.params", args: { ...(p as object), params: p } }); });
    await settle();
  };
  await command("create", { id: "" });
  await settle();
  const id = own("Board 2").id;
  await params({ chat: true });
  expect(active()).toEqual(["Board 2"]);
  await params({});
  expect(label()).toBe("Canvas with 2 shapes");
  expect(active()).toEqual(["My space"]);
  // An empty board, or one from another device, is not here to go to: the board on screen stays.
  await params({ board: id });
  expect(active()).toEqual(["My space"]);
  const r = await (mocks.collab as MiniCollab).room<Shape, never>(id, { validate: validShape, scope: "personal" });
  await r.batch([{ op: "set", id: LEFT, value: shape({}), ifSeq: 0 }]);
  r.close();
  await params({ board: id });
  expect(label()).toBe("Canvas with 1 shape");
  expect(active()).toEqual(["Board 2"]);
});

it("shows a chat's board as that, not as another copy of the board on the list, and takes such a row off again", async () => {
  const chat = "canvas.session.44444444-aaaa-4bbb-8ccc-000000000004", old = "canvas.session.44444444-aaaa-4bbb-8ccc-000000000005", named = "canvas.session.44444444-aaaa-4bbb-8ccc-000000000006";
  appKv.store.set(boardsKey("local:ws_1"), { v: 1, boards: [{ id: old, title: "Copy of the board", at: 1 }, { id: named, title: "Venue research", at: 1 }], gone: [] });
  const { mini } = await import("@mini/sdk");
  vi.mocked(mini.ui.setTitle).mockClear();
  const r = await (mocks.collab as MiniCollab).room<Shape, never>(chat, { validate: validShape, scope: "personal" });
  await r.batch([{ op: "set", id: LEFT, value: shape({}), ifSeq: 0 }]);
  r.close();
  await act(async () => { for (const fn of mocks.commands) fn({ name: "view.params", args: { params: { board: chat } } }); });
  await settle();
  await vi.waitFor(() => expect(mini.ui.setTitle).toHaveBeenLastCalledWith("Canvas", CHAT_BOARD_TITLE));
  expect(kept()?.boards.map((b) => b.title)).toEqual(["Venue research"]);
  expect(host.textContent).not.toContain("Copy of the board");
  // The way back to the shared board is there as before.
  await command("activate", { id: SCOPE.key });
  expect(label()).toBe("Canvas with 2 shapes");
});

it("goes to a board the launcher found while Canvas is open, an empty one too, and stays for one that is not on the list", async () => {
  const found = async (board: string) => {
    const p = { board, listed: true };
    await act(async () => { for (const f of mocks.commands) f({ name: "view.params", args: { ...p, params: p } }); });
    await settle();
  };
  await command("create", { id: "" });
  await settle();
  const id = own("Board 2").id;
  await command("activate", { id: must([...mocks.rows.values()].find((r) => r.title === "My space"), "the shared board").id });
  expect(active()).toEqual(["My space"]);
  await found("canvas.copy.nowhere");
  expect(active()).toEqual(["My space"]);
  await found(id);
  expect(active()).toEqual(["Board 2"]);
});

it("names the board on screen for links to other apps, opens one by its key, and says so for one that is gone or a team's", async () => {
  const send = async (key: string) => { await act(async () => { mocks.open?.(key); }); await settle(); };
  expect(mocks.linkable.at(-1)).toEqual({ key: "mine:canvas", title: "Personal canvas" });
  await command("create", { id: "" });
  await typeName("Launch plan");
  const { id } = own("Launch plan"), LAUNCH = { key: `mine:${id}`, title: "Launch plan" };
  expect(mocks.linkable.at(-1)).toEqual(LAUNCH);
  await send("mine:canvas");
  expect(active()).toEqual(["My space"]);
  await send(`mine:${id}`); // still empty, and it opens all the same
  expect(active()).toEqual(["Launch plan"]);
  expect(host.textContent).not.toContain(OWN_BOARD_GONE);
  await command("action", { id, action: "delete" });
  await send(`mine:${id}`);
  expect(host.textContent).toContain(OWN_BOARD_GONE);
  expect(active()).toEqual(["My space"]);
  await send("mine:canvas.team.launch1");
  expect(host.textContent).toContain(OWN_BOARD_GONE);
  expect(mocks.linkable.at(-1)).toEqual({ key: "mine:canvas", title: "Personal canvas" });
});

// "Move or copy to another workspace" (docs/design/move-work.md). Mini's window asks where and has the worker do it; here it is played.
const MOVE = "Move or copy to another workspace…";
const withPlaces = async (o: { can?: boolean; move?: unknown; follow?: unknown } = {}) => {
  mocks.places = { canMove: async () => o.can ?? true, move: o.move ?? vi.fn(async () => true), follow: o.follow ?? vi.fn(async () => false) };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await settle();
};
const actionsOf = (title: string) => (own(title).actions ?? []).map((a) => a.id);
/** What the worker does to the list, as Mini tells the page of it. */
const written = async (next: Boards) => {
  appKv.store.set(boardsKey("local:ws_1"), copy(next));
  await act(async () => { for (const f of mocks.stored) f({ workspace: "local:ws_1", key: boardsKey("local:ws_1") }); });
  await settle();
};

it("offers to move a board only when there is another workspace to take it to", async () => {
  await command("create", { id: "" });
  await typeName("Launch plan");
  expect(await row(MOVE)).toBeNull();
  await closeMenus();
  expect(actionsOf("Launch plan")).not.toContain("move");
  await withPlaces({ can: false });
  expect(actionsOf("Launch plan")).not.toContain("move");
  await withPlaces();
  expect(actionsOf("Launch plan")).toContain("move");
  expect(await row(MOVE)).toBeTruthy();
  await closeMenus();
});

it("asks Mini to move the board by its key and name, and says so when Mini could not", async () => {
  const move = vi.fn(async () => true);
  await withPlaces({ move });
  await click(await row(MOVE));
  expect(move.mock.calls).toEqual([[{ key: "mine:canvas", title: "Personal canvas" }]]);
  await command("create", { id: "" });
  await typeName("Launch plan");
  const { id } = own("Launch plan");
  await command("activate", { id: "canvas" });
  await command("action", { id, action: "move" });
  expect(move.mock.calls.at(-1)).toEqual([{ key: `mine:${id}`, title: "Launch plan" }]);
  expect(toasts()).toEqual([]);
  move.mockResolvedValueOnce(false);
  await command("action", { id, action: "move" });
  expect(`${host.textContent} ${toasts().join(" ")}`).toContain("Mini could not open that now. Try again.");
});

it("keeps what is being typed before Mini reads the board", async () => {
  let read: unknown;
  await withPlaces({ move: async () => { read = [...boardKv.store].filter(([k]) => k.startsWith("collab/v1/p/canvas/e/")).map(([, e]) => (e as { value: Shape }).value.text); return true; } });
  canvas().focus();
  for (const type of ["pointerdown", "pointerup"]) await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: 190, clientY: 190, bubbles: true, button: 0, pointerId: 1 })); });
  await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
  const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "the text field");
  await act(async () => { field.value = "Half a thought"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(await row(MOVE));
  expect(read).toContain("Half a thought");
});

it("leaves the list and the screen once a board has moved, and comes back to both on Undo", async () => {
  await withPlaces();
  await command("create", { id: "" });
  await typeName("Launch plan");
  const { id } = own("Launch plan"), before = must(kept(), "the list");
  expect(active()).toEqual(["Launch plan"]);
  const gone = must(movedAway(before, id, "tok_12345678", Date.now()), "the board that left");
  await written(gone);
  expect(titles()).toEqual(["My space"]);
  expect(active()).toEqual(["My space"]);
  expect(label()).toBe("Canvas with 2 shapes");
  await written(must(cameBack(gone, id, "tok_12345678"), "the board that came back"));
  expect(titles()).toEqual(["My space", "Launch plan"]);
  expect(active()).toEqual(["Launch plan"]);
});

it("goes to a moved board where it is now, and says that it is gone only when Mini does not know it", async () => {
  const follow = vi.fn(async () => true);
  await withPlaces({ follow });
  await command("create", { id: "" });
  await typeName("Launch plan");
  const { id } = own("Launch plan"), send = async () => { await act(async () => { mocks.open?.(`mine:${id}`); }); await settle(); };
  await written(must(movedAway(must(kept(), "the list"), id, "tok_12345678", Date.now()), "the board that left"));
  await send();
  expect(follow.mock.calls).toEqual([[{ key: `mine:${id}` }]]);
  expect(host.textContent).not.toContain(OWN_BOARD_GONE);
  follow.mockResolvedValue(false);
  await send();
  expect(host.textContent).toContain(OWN_BOARD_GONE);
  expect(active()).toEqual(["My space"]);
});
