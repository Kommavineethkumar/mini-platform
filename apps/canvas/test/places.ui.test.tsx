// @vitest-environment happy-dom
// Pins as places in the real Canvas: pinning a board is the person's press on the toolbar's Pin button; the board is then a
// sidebar row with the place actions, and "Back to where you were" returns to the view, zoom and selection kept, or, when
// what the spot was on is gone, fits the board and says so. Going back never writes to the board. A personal canvas (its
// room in the collab host's own kv) is real; `mini.ui`, `mini.kv` and `mini.sidebar` are faked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), workspace:"local:ws_1",
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: mocks.workspace }; },
    settings: {}, view: { params: {} }, on: () => () => {},
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    sidebar: { set: mocks.set, on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { mocks.handlers.set(cmd, fn); return () => { mocks.handlers.delete(cmd); }; } },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { placesKey, type BoardSpot, type Places } from "../src/place";
import { validShape, type BoxShape as Shape, type Shape as BoardShape } from "../src/model";
import type { Coords } from "../src/collab";
import { fakeCollab as fakeTeam, relay, teamScope } from "./teamNet";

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
let roomKv: ReturnType<typeof fakeKv>, appKv: ReturnType<typeof fakeKv>;
beforeEach(async () => {
  mocks.handlers.clear(); mocks.set.mockClear(); mocks.toast.mockReset(); mocks.workspace = "local:ws_1";
  const f = fakeCollab(SCOPE);
  roomKv = f.kv; appKv = fakeKv();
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

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const canvas = () => must(host.querySelector("canvas"), "canvas");
const pointer = async (type: string, wx: number, wy: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
};
const clickAt = async (wx: number, wy: number) => { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); };
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = async (b: Element | null) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await tick(60); };
const zoomLabel = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Zoom to fit"]')?.getAttribute("aria-label");
const kept = () => appKv.store.get(placesKey("local:ws_1")) as Places | undefined;
const lastRows = () => must(mocks.set.mock.calls.at(-1), "a publish")[0] as { id: string; title: string; subtitle?: string; actions: { id: string }[] }[];
const command = async (cmd: string, args: { id: string; action?: string }) => {
  let out: unknown;
  await act(async () => { out = await must(mocks.handlers.get(cmd), cmd)(args); });
  await tick(60);
  return out;
};
const roomState = () => JSON.stringify([...roomKv.store.entries()]);
const toasts = () => mocks.toast.mock.calls.map((c) => c[0]);

/** Select the right rectangle, zoom in once, and press Pin. */
async function pinOnRight() {
  await clickAt(450, 150);
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
  await click(button("Zoom in"));
  await click(button("Pin this board"));
}

it("publishes nothing until the board is pinned, then the board as a place", async () => {
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.handlers.has("activate") && mocks.handlers.has("action")).toBe(true);
  await pinOnRight();
  expect(button("Pin this board")?.getAttribute("aria-pressed")).toBe("true");
  expect(kept()?.pins).toMatchObject([{ key: SCOPE.key, spot: { zoom: 1.25, sel: [RIGHT], anchor: { id: RIGHT, x: 400, y: 100 } } }]);
  const rows = lastRows();
  expect(rows).toEqual([{ id: SCOPE.key, kind: "item", title: "My space", subtitle: "Canvas on this device", lastActiveAt: expect.any(Number), actions: [
    { id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" },
  ] }]);
  expect(JSON.stringify(rows)).not.toContain(RIGHT); // the spot stays in Canvas
  expect(toasts()).toContain("Pinned My space to the sidebar");
});

it("ignores the old board’s Pin button as soon as the host changes workspace", async () => {
  const board = roomState();
  const oldPin = must(button("Pin this board"),"old pin button");
  mocks.workspace = "local:ws_2";
  await click(oldPin);
  expect(kept()).toBeUndefined();
  expect(appKv.store.has(placesKey("local:ws_2"))).toBe(false);
  expect(mocks.set).not.toHaveBeenCalled();
  expect(roomState()).toBe(board);
  mocks.workspace = "local:ws_1";
  await click(button("Pin this board"));
  expect(kept()?.pins).toMatchObject([{ key:SCOPE.key }]);
  mocks.workspace = "local:ws_2";
  expect(await command("action", { id:SCOPE.key,action:"spot" })).toEqual({ done:false });
  expect(appKv.store.has(placesKey("local:ws_2"))).toBe(false);
  expect(mocks.set).toHaveBeenCalledTimes(1);
});

it("does not publish a saved pin or say it pinned after the workspace changes", async () => {
  let finish!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { finish=resolve; });
  const saving = new Promise<void>(resolve => { entered=resolve; });
  const save = appKv.set;
  const writes: string[] = [];
  appKv.set = async (key,value) => {
    if (key === placesKey("local:ws_1")) { writes.push(key); entered(); await held; }
    await save(key,value);
  };
  const before = roomState();
  try {
    await act(() => must(button("Pin this board"), "pin button").click());
    await saving;
    mocks.workspace = "local:ws_2";
    await act(async () => finish());
    await tick();
    expect(writes).toEqual([placesKey("local:ws_1")]);
    expect(kept()?.pins).toMatchObject([{ key:SCOPE.key }]);
    expect(appKv.store.has(placesKey("local:ws_2"))).toBe(false);
    expect(mocks.set).not.toHaveBeenCalled();
    expect(toasts()).not.toContain("Pinned My space to the sidebar");
    expect(roomState()).toBe(before);
  } finally { finish(); }
});

it("does not apply a saved view after the workspace changes during its read", async () => {
  await pinOnRight();
  await clickAt(-20,500);
  const before = roomState();
  const zoom = zoomLabel();
  const selection = canvas().getAttribute("aria-label");
  expect(selection).toBe("Canvas with 2 shapes");
  let finish!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { finish=resolve; });
  const reading = new Promise<void>(resolve => { entered=resolve; });
  const get = appKv.get;
  appKv.get = async key => {
    if (key === placesKey("local:ws_1")) { entered(); await held; }
    return get(key);
  };
  try {
    const going = command("action",{ id:SCOPE.key,action:"place" });
    await reading;
    mocks.workspace = "local:ws_2";
    finish();
    expect(await going).toEqual({ done:false });
    expect(canvas().getAttribute("aria-label")).toBe(selection);
    expect(zoomLabel()).toBe(zoom);
    expect(roomState()).toBe(before);
  } finally { finish(); }
});

it.each(["zoom", "selection"] as const)("does not override newer %s while a saved spot is read on the same board", async change => {
  await click(button("Layers"));
  const layer = (id: string) => must(host.querySelector<HTMLButtonElement>(`button[data-layer-id="${id}"]`), "layer");
  await click(layer(RIGHT));
  expect(layer(RIGHT).getAttribute("aria-pressed")).toBe("true");
  await click(button("Zoom in"));
  await click(button("Pin this board"));
  const args = { id:SCOPE.key, action:"place" };
  const before = roomState(), saved = copy(kept());
  const write = vi.spyOn(appKv, "set");
  const key = placesKey("local:ws_1"), get = appKv.get;
  let finish!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { finish=resolve; });
  const reading = new Promise<void>(resolve => { entered=resolve; });
  const read = vi.spyOn(appKv, "get").mockImplementation(async k => {
    if (k === key) { entered(); await held; }
    return get(k);
  });
  try {
    const going = Promise.resolve(must(mocks.handlers.get("action"), "action")(args));
    await reading;
    if (change === "zoom") await click(button("Zoom out"));
    else await click(layer(LEFT));
    const latestZoom = zoomLabel(), latestSelection = canvas().getAttribute("aria-label");
    if (change === "zoom") expect(latestZoom).toBe("Zoom to fit, now 100%");
    else expect(layer(LEFT).getAttribute("aria-pressed")).toBe("true");
    const focus = must(button("Zoom in"), "Zoom in");
    focus.focus();
    expect(document.activeElement).toBe(focus);
    let stale: unknown;
    await act(async () => { finish(); stale = await going; });
    expect(zoomLabel()).toBe(latestZoom);
    expect(canvas().getAttribute("aria-label")).toBe(latestSelection);
    expect(document.activeElement).toBe(focus);
    expect(layer(change === "selection" ? LEFT : RIGHT).getAttribute("aria-pressed")).toBe("true");
    expect(stale).toEqual({ done:false });
    expect(read.mock.calls.filter(([k]) => k === key)).toHaveLength(1);

    expect(await command("action", args)).toEqual({ done:true, found:"exact" });
    expect(zoomLabel()).toBe("Zoom to fit, now 125%");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(document.activeElement).toBe(canvas());
    expect(layer(RIGHT).getAttribute("aria-pressed")).toBe("true");
    expect(read.mock.calls.filter(([k]) => k === key)).toHaveLength(2);
    expect(kept()).toEqual(saved);
    expect(write).not.toHaveBeenCalled();
    expect(roomState()).toBe(before);
  } finally { finish(); }
});

it("does not finish a newer shared label edit when the saved spot read settles", async () => {
  await act(() => render(null, host));
  const net = relay(), scope = teamScope("member");
  const teammate = fakeTeam(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  const board = await teammate.collab.room<Shape, Coords>("canvas", { validate: validShape });
  const key = placesKey(scope.workspaceId);
  let finish!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const reading = new Promise<void>(resolve => { entered = resolve; });
  try {
    await board.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: LEFT, value: shape({ x: 100, y: 100, text: "Shared label" }), ifSeq: 0 },
      { op: "set", id: RIGHT, value: shape({ x: 400, y: 100, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
    ]);
    const spot: BoardSpot = { v: 1, cx: 450, cy: 150, zoom: 1.25, sel: [RIGHT], anchor: { id: RIGHT, x: 400, y: 100 }, at: 2 };
    appKv.store.set(key, { v: 1, pins: [{ key: scope.key, title: "Design", kind: "workspace", at: 1, spot }] });
    mocks.collab = fakeTeam(scope, net).collab; mocks.workspace = scope.workspaceId;
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes"));
    await clickAt(150, 150);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    const get = appKv.get;
    const read = vi.spyOn(appKv, "get").mockImplementation(async k => {
      if (k === key) { entered(); await held; }
      return get(k);
    });
    const args = { id: scope.key, action: "place" };
    const going = Promise.resolve(must(mocks.handlers.get("action"), "action")(args));
    await reading;
    // Ordinary double-click on the same selected shape does not change selection or viewport.
    await clickAt(150, 150); await clickAt(150, 150);
    await act(() => {
      canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 190, clientY: 190, bubbles: true }));
    });
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"));
    expect(document.activeElement).toBe(editor);
    const draft = "  Still editing my shared label  ";
    await act(() => {
      editor.value = draft;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const writes = net.log.length, zoom = zoomLabel();
    let stale: unknown;
    await act(async () => { finish(); stale = await going; });
    expect(document.activeElement).toBe(editor);
    expect(editor.isConnected).toBe(true);
    expect(editor.value).toBe(draft);
    expect(stale).toEqual({ done: false });
    expect(zoomLabel()).toBe(zoom);
    expect(net.log).toHaveLength(writes);
    expect(read.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
    // Deliberately finish the edit, then a fresh Back goes to the saved view.
    await act(() => editor.blur());
    await vi.waitFor(() => expect(board.get(LEFT)?.value).toMatchObject({ text: draft }));
    expect(await command("action", args)).toEqual({ done: true, found: "exact" });
    expect(document.activeElement).toBe(canvas());
    expect(read.mock.calls.filter(([k]) => k === key)).toHaveLength(2);
    expect(net.log).toHaveLength(writes + 1);
  } finally { finish(); board.close(); }
});

it("keeps an unreadable saved spot distinct from no saved spot and allows a deliberate retry", async () => {
  await pinOnRight();
  await clickAt(-20,500);
  const before = (canvas().getAttribute("aria-label"));
  const get = appKv.get;
  appKv.get = async key => {
    if (key === placesKey("local:ws_1")) throw new Error("Temporary fixture read failure");
    return get(key);
  };
  const args = { id:SCOPE.key,action:"place" };
  expect(await command("action",args)).toEqual({ done:false });
  expect(host.textContent).toContain("Could not read the saved spot. Try again.");
  expect(canvas().getAttribute("aria-label")).toBe(before);
  appKv.get = get;
  expect(await command("action",args)).toEqual({ done:true,found:"exact" });
  expect(canvas().getAttribute("aria-label")).toContain("1 selected");
});

it("goes back to the view, zoom and selection kept, and never writes to the board", async () => {
  await pinOnRight();
  const spot = must(kept()?.pins[0]?.spot, "spot");
  // Wander off: deselect, pan away and zoom out.
  await clickAt(-20, 500);
  await act(async () => { canvas().dispatchEvent(new WheelEvent("wheel", { deltaX: 900, deltaY: 700, bubbles: true, cancelable: true })); });
  await click(button("Zoom out")); await click(button("Zoom out"));
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
  const before = roomState();
  // What the Places section sends: show the board, then go back to the spot.
  expect(await command("activate", { id: SCOPE.key })).toEqual({ opened: true });
  expect(await command("action", { id: SCOPE.key, action: "place" })).toEqual({ done: true, found: "exact" });
  expect(zoomLabel()).toBe("Zoom to fit, now 125%");
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
  expect(roomState()).toBe(before);
  // The view is the kept one: keeping a spot again keeps the same middle.
  expect(await command("action", { id: SCOPE.key, action: "spot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toMatchObject({ cx: spot.cx, cy: spot.cy, zoom: spot.zoom, sel: [RIGHT] });
  expect(toasts()).toContain("Mini will bring you back to this selection on My space");
});

it.each(["place", "forgetSpot"] as const)("does not %s an unconfirmed missing spot on an offline shared Canvas", async action => {
  await act(() => render(null, host));
  mocks.handlers.clear();
  mocks.set.mockClear();
  const net = relay(), scope = teamScope("member");
  const teammate = fakeTeam(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  const board = await teammate.collab.room<Shape, Coords>("canvas", { validate: validShape });
  try {
    await board.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: LEFT, value: shape({ x: 100, y: 100 }), ifSeq: 0 },
    ]);
    const spot: BoardSpot = { v: 1, cx: 450, cy: 150, zoom: 1.2, sel: [RIGHT], anchor: { id: RIGHT, x: 400, y: 100 }, at: 2 };
    const pins: Places = { v: 1, pins: [{ key: scope.key, title: "Design", kind: "workspace", at: 1, spot }] };
    const storage = placesKey(scope.workspaceId);
    appKv.store.set(storage, pins);
    const own = fakeTeam(scope, net);
    mocks.collab = own.collab; mocks.workspace = scope.workspaceId;
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(lastRows()[0]?.actions.some(a => a.id === "forgetSpot")).toBe(true));
    const writes = net.log.length;
    const save = vi.spyOn(appKv, "set");
    await act(() => net.status("offline"));
    await vi.waitFor(() => expect(host.textContent).toMatch(/offline/i));
    const view = canvas().getAttribute("aria-label"), zoom = zoomLabel();
    expect(await command("action", { id: scope.key, action })).toEqual({ done: false });
    expect(canvas().getAttribute("aria-label")).toBe(view);
    expect(zoomLabel()).toBe(zoom);
    expect(toasts()).not.toContain("Your spot here moved, so the board opens to fit everything.");
    expect(appKv.store.get(storage)).toEqual(pins);
    expect(save).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(lastRows()[0]?.actions.some(a => a.id === "forgetSpot")).toBe(false));
    expect(net.log).toHaveLength(writes);

    await act(() => net.status("live"));
    await act(async () => { await board.update(RIGHT, shape({ x: 400, y: 100, parent: { id: "root", pos: "W" } })); });
    await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("2 shapes"));
    expect(await command("action", { id: scope.key, action: "place" })).toEqual({ done: true, found: "exact" });
    expect(canvas().getAttribute("aria-label")).toContain("1 selected");
    await act(() => net.status("offline"));
    expect(await command("action", { id: scope.key, action: "place" })).toEqual({ done: true, found: "exact" });
    expect(appKv.store.get(storage)).toEqual(pins);
    expect(save).not.toHaveBeenCalled();
    expect(net.log).toHaveLength(writes + 1);
  } finally { board.close(); }
});

it.each(["selection", "anchor"] as const)("keeps a saved spot with a folded %s until that branch is unfolded", async hidden => {
  await act(() => render(null, host));
  mocks.handlers.clear();
  mocks.set.mockClear();
  const net = relay(), scope = teamScope("member");
  const teammate = fakeTeam(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  const board = await teammate.collab.room<BoardShape, Coords>("canvas", { validate: validShape });
  const storage = placesKey(scope.workspaceId);
  const mindRoot = shape({ x: 100, y: 100, mind: {} });
  const child = shape({ x: 400, y: 100, mind: {}, parent: { id: "root", pos: "W" } });
  const line: BoardShape = { kind: "connector", parent: { id: "root", pos: "X" }, from: { shape: LEFT, side: "right" },
    to: { shape: RIGHT, side: "left" }, route: "straight", fromHead: "none", toHead: "none", stroke: "neutral" };
  const spot: BoardSpot = { v: 1, cx: 450, cy: 150, zoom: 1.25, sel: hidden === "anchor" ? [] : [LEFT, RIGHT],
    anchor: hidden === "anchor" ? { id: RIGHT, x: 400, y: 100 } : { id: LEFT, x: 100, y: 100 }, at: 2 };
  const pins: Places = { v: 1, pins: [{ key: scope.key, title: "Design", kind: "workspace", at: 1, spot }] };
  const args = { id: scope.key, action: "place" };
  try {
    await board.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: LEFT, value: mindRoot, ifSeq: 0 },
      { op: "set", id: RIGHT, value: child, ifSeq: 0 },
      { op: "set", id: "abc:3", value: line, ifSeq: 0 },
    ]);
    appKv.store.set(storage, pins);
    const own = fakeTeam(scope, net);
    mocks.collab = own.collab; mocks.workspace = scope.workspaceId;
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(lastRows()[0]?.actions.some(a => a.id === "place")).toBe(true));
    // The existing board uses connected Mind Map shapes; a second member folds its root.
    await act(async () => { await board.update(LEFT, { ...mindRoot, mind: { folded: true } }); });
    await tick(60);
    const view = canvas().getAttribute("aria-label"), zoom = zoomLabel();
    const focus = must(button("Zoom in"), "Zoom in");
    focus.focus();
    const read = vi.spyOn(appKv, "get"), write = vi.spyOn(appKv, "set");
    const foldedWrites = net.log.length;
    expect(await command("action", args)).toEqual({ done: false });
    expect(canvas().getAttribute("aria-label")).toBe(view);
    expect(zoomLabel()).toBe(zoom);
    expect(document.activeElement).toBe(focus);
    expect(toasts()).toContain("Part of this saved spot is in a folded Mind Map branch. Unfold the branch to go back.");
    expect(lastRows()[0]?.actions.map(a => a.id)).toContain("place");
    expect(lastRows()[0]?.actions.map(a => a.id)).not.toContain("forgetSpot");
    expect(read.mock.calls.filter(([k]) => k === storage)).toHaveLength(1);
    expect(appKv.store.get(storage)).toEqual(pins);
    expect(write).not.toHaveBeenCalled();
    expect(net.log).toHaveLength(foldedWrites);

    await act(async () => { await board.update(LEFT, mindRoot); });
    await tick(60);
    const unfoldedWrites = net.log.length;
    expect(zoomLabel()).toBe(zoom);
    expect(document.activeElement).toBe(focus);
    expect(await command("action", args)).toEqual({ done: true, found: "exact" });
    expect(zoomLabel()).toBe("Zoom to fit, now 125%");
    expect(canvas().getAttribute("aria-label")).toBe(hidden === "anchor" ? view : view + ", 2 selected");
    expect(document.activeElement).toBe(canvas());
    expect(read.mock.calls.filter(([k]) => k === storage)).toHaveLength(2);
    expect(appKv.store.get(storage)).toEqual(pins);
    expect(write).not.toHaveBeenCalled();
    expect(net.log).toHaveLength(unfoldedWrites);
  } finally { board.close(); }
});

it("fits the board and says so when what the spot was on is gone, and offers to forget it", async () => {
  await pinOnRight();
  // The rectangle the spot was on is deleted.
  await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  await tick(700); // the open pinned board is published again once its spot is gone
  expect(lastRows()[0]).toMatchObject({ subtitle: "Your spot here moved · Canvas on this device" });
  expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot"]);
  expect(await command("action", { id: SCOPE.key, action: "place" })).toEqual({ done: true, found: "moved" });
  expect(toasts()).toContain("Your spot here moved, so the board opens to fit everything.");
  expect(zoomLabel()).toBe("Zoom to fit, now 100%");
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
  expect(await command("action", { id: SCOPE.key, action: "forgetSpot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toBeUndefined();
  expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
});

it("does not forget the new spot another Canvas pane saved during Forget the moved spot", async () => {
  await pinOnRight();
  await act(() => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  await vi.waitFor(() => expect(lastRows()[0]?.actions.some(action => action.id === "forgetSpot")).toBe(true));
  const original = must(kept()?.pins[0], "pin with moved spot");
  const other = { key: "j:acc/org/ws/other", title: "Other board", kind: "project", at: original.at + 1 };
  const nextPin = { ...original, spot: { ...must(original.spot), sel: [LEFT], anchor: { id: LEFT, x: 100, y: 100 }, at: original.at + 2 } };
  const key = placesKey("local:ws_1");
  const shared = appKv as typeof appKv & { compareExchange?: (key: string, expected: unknown, next: unknown, ws?: string) => Promise<boolean> };
  const save = vi.spyOn(shared, "set");
  let raced = false;
  const swap = vi.fn(async (where: string, expected: unknown, next: unknown) => {
    if (!raced && where === key) {
      raced = true;
      shared.store.set(key, { v: 1, pins: [other, nextPin] });
    }
    if (JSON.stringify(shared.store.get(where)) !== JSON.stringify(expected)) return false;
    await shared.set(where, next);
    return true;
  });
  shared.compareExchange = swap;
  const board = roomState();
  try {
    const result = await command("action", { id: SCOPE.key, action: "forgetSpot" });
    expect(kept()?.pins, "Forget must preserve the different spot").toEqual([other, nextPin]);
    expect(result).toEqual({ done: false });
    expect(swap).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    const row = must(lastRows().find(row => row.id === SCOPE.key), "refreshed pin");
    expect(row.actions.map(a => a.id)).toEqual(["place", "unpin", "spot"]);
    expect(host.textContent).toContain("This board's saved spot changed in another pane.");
    expect(await command("action", { id: SCOPE.key, action: "place" })).toEqual({ done: true, found: "exact" });
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected");
    expect(roomState()).toBe(board);
  } finally { save.mockRestore(); }
});

it("says plainly when a pinned board is not the one open here, and switches nothing", async () => {
  await pinOnRight();
  appKv.store.set(placesKey("local:ws_1"), { v: 1, pins: [...must(kept()).pins, { key: "w:acct/org/ws_1", title: "Launch", kind: "workspace", at: 1 }] });
  await act(async () => { await must(mocks.handlers.get("action"), "action")({ id: SCOPE.key, action: "spot" }); }); // reads the places again
  expect(await command("activate", { id: "w:acct/org/ws_1" })).toEqual({ opened: false });
  expect(await command("action", { id: "w:acct/org/ws_1", action: "place" })).toEqual({ done: false });
  expect(toasts()).toContain("Launch is not the board open here. Open Canvas there to go back to it.");
  await expect(command("action", { id: "w:acct/org/ws_1", action: "spot" })).rejects.toThrow("Open this board first");
  expect((mocks.collab as MiniCollab).setMode).not.toHaveBeenCalled();
});

it("saves and publishes one pin on a rapid double-click, then allows deliberate unpin", async () => {
  const write = vi.spyOn(appKv,"set");
  try {
    const pin = must(button("Pin this board"),"pin");
    await act(() => { pin.click(); pin.click(); });
    await tick(100);
    expect(write.mock.calls.filter(([key]) => key===placesKey("local:ws_1"))).toHaveLength(1);
    expect(mocks.set).toHaveBeenCalledTimes(1);
    expect(kept()?.pins).toMatchObject([{ key:SCOPE.key }]);
    await click(button("Pin this board"));
    expect(kept()?.pins).toEqual([]);
    expect(write.mock.calls.filter(([key]) => key===placesKey("local:ws_1"))).toHaveLength(2);
  } finally { write.mockRestore(); }
});

it("allows an explicit Pin retry after the first save is refused", async () => {
  const write = vi.spyOn(appKv,"set").mockRejectedValueOnce(new Error("Fixture save refused"));
  try {
    await click(button("Pin this board"));
    expect(host.textContent).toContain("Could not pin this board");
    expect(kept()).toBeUndefined();
    expect(mocks.set).not.toHaveBeenCalled();
    await click(button("Pin this board"));
    expect(kept()?.pins).toMatchObject([{ key:SCOPE.key }]);
    expect(write.mock.calls.filter(([key]) => key===placesKey("local:ws_1"))).toHaveLength(2);
    expect(mocks.set).toHaveBeenCalledTimes(1);
  } finally { write.mockRestore(); }
});

it("preserves a different pin saved by another Canvas pane between read and write", async () => {
  const key = placesKey("local:ws_1");
  const shared = appKv as typeof appKv & { compareExchange?: (key:string,expected:unknown,next:unknown,ws?:string) => Promise<boolean> };
  const put = shared.set;
  const peer = { key:"j:acc/org/ws/other", title:"Other board", kind:"project", at:1 };
  let raced = false;
  const race = (where: string) => {
    if (!raced && where === key) { raced = true; shared.store.set(key,{ v:1,pins:[peer] }); }
  };
  const plain = vi.spyOn(shared,"set").mockImplementation(async (where,value) => { race(where); await put(where,value); });
  const swap = vi.fn(async (where,expected,next,ws) => {
    expect(ws).toBe("local:ws_1");
    race(where);
    if (JSON.stringify(shared.store.get(where)) !== JSON.stringify(expected)) return false;
    await put(where,next);
    return true;
  });
  shared.compareExchange = swap;
  try {
    await click(button("Pin this board"));
    expect(kept()?.pins).toEqual(expect.arrayContaining([
      expect.objectContaining({ key:SCOPE.key }),
      expect.objectContaining({ key:peer.key }),
    ]));
    expect(swap).toHaveBeenCalledTimes(2);
    expect(plain).not.toHaveBeenCalled();
    expect(mocks.set).toHaveBeenCalledTimes(1);
  } finally { plain.mockRestore(); }
});

it("keeps the spot saved by another pane that pins the same board first", async () => {
  const key = placesKey("local:ws_1");
  const remoteSpot: BoardSpot = { v: 1, cx: 450, cy: 150, zoom: 2, sel: [RIGHT], anchor: { id: RIGHT, x: 400, y: 100 }, at: 3 };
  const peerPin = { key: SCOPE.key, title: "My space", kind: "personal", at: 3, spot: remoteSpot };
  const shared = appKv as typeof appKv & { compareExchange?: (key: string, expected: unknown, next: unknown, ws?: string) => Promise<boolean> };
  let raced = false;
  const swap = vi.fn(async (where: string, expected: unknown, next: unknown) => {
    if (!raced && where === key) { raced = true; shared.store.set(key, { v: 1, pins: [peerPin] }); }
    if (JSON.stringify(shared.store.get(where)) !== JSON.stringify(expected)) return false;
    await shared.set(where, next);
    return true;
  });
  shared.compareExchange = swap;
  await clickAt(150, 150);
  expect(button("Pin this board")?.getAttribute("aria-pressed")).toBe("false");
  await click(button("Pin this board"));
  expect(kept()?.pins).toEqual([peerPin]);
  expect(swap).toHaveBeenCalledTimes(1); // The failed CAS saw the peer's pin: no second write was needed.
  expect(button("Pin this board")?.getAttribute("aria-pressed")).toBe("true");
  expect(toasts()).toContain("This board was already pinned. Nothing was changed.");
  expect(await command("action", { id: SCOPE.key, action: "place" })).toEqual({ done: true, found: "exact" });
  expect(zoomLabel()).toBe("Zoom to fit, now 200%");
});

it.each(["removed", "replaced", "updated"] as const)("does not claim to remember a spot on a pin another pane %s", async change => {
  await pinOnRight();
  await clickAt(-20, 500);
  const original = must(kept()?.pins[0], "the reviewed pin");
  const key = placesKey("local:ws_1");
  const other = { key: "j:acc/org/ws/other", title: "Other board", kind: "project", at: original.at + 1 };
  const peerSpot = { ...must(original.spot, "the original spot"), zoom: 2, at: original.at + 2 };
  const nextPin = { ...original, at: change === "updated" ? original.at : original.at + 2, spot: peerSpot };
  const peerPins = change === "removed" ? [other] : [other, nextPin];
  const shared = appKv as typeof appKv & { compareExchange?: (key: string, expected: unknown, next: unknown, ws?: string) => Promise<boolean> };
  const save = vi.spyOn(shared, "set");
  let raced = false;
  const swap = vi.fn(async (where: string, expected: unknown, next: unknown) => {
    if (!raced && where === key) {
      raced = true;
      shared.store.set(key, { v: 1, pins: peerPins });
    }
    if (JSON.stringify(shared.store.get(where)) !== JSON.stringify(expected)) return false;
    await shared.set(where, next);
    return true;
  });
  shared.compareExchange = swap;
  const before = roomState();
  const remember = () => command("action", { id: SCOPE.key, action: "spot" });
  try {
    expect(await remember(), "a stale Remember this spot control must not confirm or overwrite a changed pin").toEqual({ done: false });
    expect(swap).toHaveBeenCalledTimes(1); // First attempt loses atomic compare; the newer pin state is refreshed without another write.
    expect(save).not.toHaveBeenCalled();
    expect(kept()?.pins).toEqual(peerPins);
    expect(lastRows().map(row => row.id)).toEqual(peerPins.map(pin => pin.key).reverse());
    expect(host.textContent).toContain("This board's pin changed in another pane.");
    expect(toasts().join(" ")).not.toContain("Mini will bring you back");
    expect(roomState()).toBe(before);

    if (change === "removed") await click(button("Pin this board"));
    expect(await remember()).toEqual({ done: true });
    expect(kept()?.pins.find(pin => pin.key === SCOPE.key)?.spot).toMatchObject({ zoom: 1.25, sel: [] });
    expect(kept()?.pins).toContainEqual(other);
    expect(toasts().join(" ")).toContain("Mini will bring you back");
    expect(roomState()).toBe(before);
  } finally { save.mockRestore(); }
});

it("does not replace saved pins when an atomic write returns no confirmation", async () => {
  const key = placesKey("local:ws_1");
  const shared = appKv as typeof appKv & { compareExchange?: () => Promise<undefined> };
  const peer = { key:"j:acc/org/ws/other", title:"Other board", kind:"project", at:1 };
  shared.store.set(key,{ v:1,pins:[peer] });
  shared.compareExchange = vi.fn(async () => undefined);
  const plain = vi.spyOn(shared,"set");
  try {
    await click(button("Pin this board"));
    expect(kept()?.pins).toEqual([peer]);
    expect(plain).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(host.textContent).toContain("could not confirm the change");
  } finally { plain.mockRestore(); }
});

it.each(["toolbar", "sidebar"])("does not unpin the spot another pane saves during a %s Unpin", async (surface) => {
  await pinOnRight();
  const original = must(kept()?.pins[0], "the visible pin");
  const newSpot = { ...must(original.spot), zoom: 2, at: original.at + 2 };
  const newPin = { ...original, spot: newSpot };
  const other = { key: "j:acc/org/ws/other", title: "Other board", kind: "project", at: original.at + 1 };
  const shared = appKv as typeof appKv & { compareExchange?: (key: string, expected: unknown, next: unknown, ws?: string) => Promise<boolean> };
  const key = placesKey("local:ws_1");
  const save = vi.spyOn(shared, "set");
  let raced = false;
  const swap = vi.fn(async (where: string, expected: unknown, next: unknown) => {
    if (!raced && where === key) {
      raced = true;
      shared.store.set(key, { v: 1, pins: [newPin, other] });
    }
    if (JSON.stringify(shared.store.get(where)) !== JSON.stringify(expected)) return false;
    await shared.set(where, next);
    return true;
  });
  shared.compareExchange = swap;
  const before = roomState();
  const unpin = () => command("action", { id: SCOPE.key, action: "unpin" });
  try {
    if (surface === "sidebar") expect(await unpin(), "a stale sidebar Unpin must not report success").toEqual({ done: false });
    else await click(button("Pin this board"));
    expect(kept()?.pins, "the other pane's newer spot must not be unpinned").toEqual([newPin, other]);
    expect(swap).toHaveBeenCalledTimes(1); // Lost CAS, then no stale deletion in the retry.
    expect(save).not.toHaveBeenCalled();
    expect(lastRows().map(row => row.id)).toContain(SCOPE.key);
    expect(button("Pin this board")?.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("This board's pin changed in another pane.");
    expect(toasts()).not.toContain("Unpinned My space");

    if (surface === "sidebar") expect(await unpin()).toEqual({ done: true });
    else await click(button("Pin this board"));
    expect(kept()?.pins).toEqual([other]); // Deliberate click now acts on the freshly painted pin.
    expect(swap).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
    if (surface === "toolbar") expect(toasts()).toContain("Unpinned My space");
    expect(roomState()).toBe(before);
  } finally { save.mockRestore(); }
});

it("unpins from the sidebar and from the Pin button", async () => {
  await pinOnRight();
  expect(await command("action", { id: SCOPE.key, action: "unpin" })).toEqual({ done: true });
  expect(kept()?.pins).toEqual([]);
  expect(lastRows()).toEqual([]);
  expect(button("Pin this board")?.getAttribute("aria-pressed")).toBe("false");
  const save = vi.spyOn(appKv, "set");
  try {
    expect(await command("action", { id: SCOPE.key, action: "unpin" })).toEqual({ done: false });
    expect(save).not.toHaveBeenCalled();
  } finally { save.mockRestore(); }
  await click(button("Pin this board"));
  await click(button("Pin this board"));
  expect(kept()?.pins).toEqual([]);
  expect(toasts()).toContain("Unpinned My space");
});
