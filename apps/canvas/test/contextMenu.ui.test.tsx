// @vitest-environment happy-dom
// The menu a right-click opens on the board (BoardContextMenu.tsx): its rows for a selection and for the empty board, and
// that they act on what was pressed, where it was pressed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle: () => () => {},
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { boardRows, lockedRows, selectionRows, type ContextActs, type ContextMenu } from "../src/BoardContextMenu";
import { validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { closeMenus, menuRows, openMenu, rowLabel } from "./fixtures/boardMenus";
import { connector } from "./fixtures/boards";
import { leave } from "./leave";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = (name: string) => createCollabRoom<Shape, never>(host, name, { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (params: Record<string, unknown> = {}) => { mocks.params = params; await act(async () => { render(<App />, el); }); await tick(40); };

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.setTitle = vi.fn();
  const shared = await room("canvas");
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200, text: "Second" }) }]);
  shared.close();
});
afterEach(() => { render(null, el); });

const stage = () => el.querySelector("canvas") as HTMLCanvasElement;
const key = async (k: string, o: KeyboardEventInit = {}, on: EventTarget = stage()) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { on.dispatchEvent(e); });
  await tick(130);
  return e.defaultPrevented;
};
/** The board as it is kept: every shape by id. */
const shapes = async (): Promise<Map<string, Shape & { from?: unknown; to?: unknown }>> => {
  const r = await room("canvas");
  const all = new Map(r.entries().map((e) => [e.id, e.value as Shape] as const));
  r.close();
  return all;
};

/** The view starts at -40, -40 at 100%, and the canvas sits at the page origin: client = board + 40. No pointerup follows: once
 *  the menu is open, WebKit sends the board none. */
const rightClick = async (x: number, y: number, pointerType = "mouse") => {
  const at = { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true, button: 2 };
  const e = new MouseEvent("contextmenu", at);
  await act(async () => { stage().dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerId: 1, pointerType })); stage().dispatchEvent(e); });
  await tick();
  return e.defaultPrevented;
};
const labels = (menu: string) => menuRows(menu).map(rowLabel);
const choose = async (menu: string, label: string) => {
  const row = menuRows(menu).find((b) => rowLabel(b) === label);
  if (!row) throw new Error(`no "${label}" in ${menu}`);
  await act(async () => { row.click(); });
  await tick(60);
};
/** A row that waits behind More…. */
const chooseMore = async (row: string) => { await choose("Selected shapes", "More…"); await choose("Selected shapes", row); };
const label = () => stage().getAttribute("aria-label");

describe("the rows", () => {
  const acts = Object.fromEntries(["edit", "cut", "copy", "paste", "duplicate", "order", "tidyUp", "copyLink", "remove", "zoomToSelection", "frame", "unframe", "reshape", "textSize", "centreLabel", "add", "selectAll", "selectAlike", "fit", "layouts", "commandMenu", "flag"].map((k) => [k, vi.fn()])) as unknown as ContextActs;
  const A = "a:1" as ShapeId, F = "a:2" as ShapeId, L = "a:3" as ShapeId;
  const doc: Doc = new Map([[A, rect()], [F, rect({ kind: "frame", fill: "ok", stroke: "ok" })], [L, connector()]] as [ShapeId, Shape][]);
  const names = (m: ContextMenu) => m.groups.flat().map((r) => r.label);
  const behind = (m: ContextMenu) => m.more.map((r) => r.label);

  it("copy a look from one shape, and paste it only once there is one", () => {
    const order = [...doc.keys()], looks = { ...acts, copyLook: vi.fn(), pasteLook: undefined } as ContextActs;
    expect(behind(selectionRows({ doc, order, selection: [A], readOnly: false }, looks))).toContain("Copy look");
    expect(behind(selectionRows({ doc, order, selection: [A, F], readOnly: false }, looks))).not.toContain("Copy look");
    expect(behind(selectionRows({ doc, order, selection: [A], readOnly: false }, looks))).not.toContain("Paste look");
    expect(behind(selectionRows({ doc, order, selection: [A, F], readOnly: false }, { ...looks, pasteLook: vi.fn() }))).toContain("Paste look");
    expect(behind(selectionRows({ doc, order, selection: [A], readOnly: true }, { ...looks, pasteLook: vi.fn() }))).toEqual([]);
  });

  it("stay within ten, and name what they act on", () => {
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [A], readOnly: false }, acts))).toEqual(["Edit text", "Cut", "Copy", "Paste here", "Duplicate", "Bring to front", "Send to back", "Copy link to selection", "Delete"]);
    // "More…" is the tenth.
    expect(behind(selectionRows({ doc, order: [...doc.keys()], selection: [A], readOnly: false }, acts))).toEqual(["Bring forward", "Send backward", "Put in a new frame", "Change shape…", "Lock in place", "Hide", "Zoom to selection"]);
    expect(behind(selectionRows({ doc, order: [...doc.keys()], selection: [F], readOnly: false }, acts))).toEqual(["Bring forward", "Send backward", "Put in a new frame", "Remove frame, keep shapes", "Lock in place", "Hide", "Zoom to selection"]);
    expect(behind(selectionRows({ doc, order: [...doc.keys()], selection: [L], readOnly: false }, acts))).toEqual(["Bring forward", "Send backward", "Lock in place", "Hide", "Zoom to selection"]);
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [F], readOnly: false }, acts))).toEqual(expect.arrayContaining(["Name this frame", "Copy link to this frame"]));
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [L], readOnly: false }, acts))[0]).toBe("Edit label");
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [A, F], readOnly: false }, acts))[0]).toBe("Cut");
    // Time for the shape waits behind "More…", last there; a view-only board has no "More…", and it is in the open.
    const time = { label: "Plan time…", run: () => {} }, task = { label: "Make a task", run: () => {} };
    const timed = selectionRows({ doc, order: [...doc.keys()], selection: [A], readOnly: false, task, time }, acts);
    expect(names(timed)).toHaveLength(9);
    expect(names(timed)).not.toContain("Plan time…");
    expect(behind(timed).slice(-2)).toEqual(["Copy link to selection", "Plan time…"]);
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [A], readOnly: true, time }, acts))[0]).toBe("Plan time…");
    // Two or more that can be put in rows: that comes first.
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [A, F], readOnly: false, loose: 2 }, acts))[0]).toBe("Tidy up");
    // One frame with shapes in it: they are what is tidied.
    expect(behind(selectionRows({ doc, order: [...doc.keys()], selection: [F], readOnly: false, loose: 2 }, acts))).toContain("Tidy up this frame");
    expect(names(boardRows({ count: 2, readOnly: false }, acts)).length).toBeLessThanOrEqual(10);
  });

  it("offer the selection to a task behind More…, and beside Copy link on a view-only board", () => {
    const sending = { ...acts, addToTask: vi.fn() };
    const o = { doc, order: [...doc.keys()], selection: [A] };
    const all = selectionRows({ ...o, readOnly: false }, sending);
    expect(names(all).length + 1).toBeLessThanOrEqual(10);
    expect(behind(all).at(-1)).toBe("Add to a task…");
    expect(names(selectionRows({ ...o, readOnly: true }, sending))).toEqual(["Copy", "Copy link to selection", "Add to a task…", "Zoom to selection"]);
  });

  it("offer to pick what is alike only while there is more of it, on a view-only board too", () => {
    const two: Doc = new Map([[A, rect({ kind: "sticky" })], [F, rect({ kind: "sticky", fill: "ok" })], [L, rect({ kind: "pill" })]] as [ShapeId, Shape][]);
    const rows = (selection: ShapeId[], readOnly = false) => selectionRows({ doc: two, order: [...two.keys()], selection, readOnly }, acts);
    const row = rows([A]).more.at(-2);
    expect(behind(rows([A])).slice(-2)).toEqual(["Select alike…", "Zoom to selection"]);
    expect(row?.choices?.map((r) => r.label)).toEqual(["Select all sticky notes", "Select all in this colour"]);
    expect(behind(rows([A, F, L])).slice(-4)).toEqual(["Change shape…", "Lock in place", "Hide", "Zoom to selection"]);
    expect(names(rows([F], true))).toEqual(["Copy", "Copy link to selection", "Select all sticky notes", "Zoom to selection"]);
  });

  it("never go past ten behind More…: the least used wait behind one more row, in the order they had", () => {
    const row = (label: string) => ({ label, run: () => {} });
    const words: Doc = new Map([[A, rect({ kind: "sticky", text: "One" })], [F, rect({ kind: "sticky", text: "Two" })]] as [ShapeId, Shape][]);
    const team = { doc: words, order: [A, F], selection: [A], readOnly: false, task: row("Make a task"), time: row("Plan time…") };
    const menu = selectionRows(team, { ...acts, addToTask: vi.fn() });
    expect(behind(menu)).toEqual(["Put in a new frame", "Change shape…", "Text style…", "Lock in place", "Hide", "Select alike…", "Copy link to selection", "Add to a task…", "Plan time…", "Less used…"]);
    expect(menu.more.at(-1)?.choices?.map((r) => r.label)).toEqual(["Bring forward", "Send backward", "Zoom to selection"]);
    // The fullest one: a frame of a timeline on a team's board.
    const full = selectionRows({ ...team, doc: new Map([...doc, [L, rect({ kind: "frame", fill: "ok" })]]) as Doc, order: [F, L], selection: [F], loose: 2, stand: row("Where it stands…"), dates: [row("Change the dates…")] }, { ...acts, addToTask: vi.fn() });
    expect(full.more).toHaveLength(10);
    expect(new Set([...behind(full), ...(full.more.at(-1)?.choices ?? []).map((r) => r.label)]).size).toBe(15);
  });

  it("offer a view-only board nothing that changes it, and an empty one nothing to select", () => {
    expect(names(selectionRows({ doc, order: [...doc.keys()], selection: [A], readOnly: true }, acts))).toEqual(["Copy", "Copy link to selection", "Zoom to selection"]);
    expect(names(boardRows({ count: 2, readOnly: true }, acts))).toEqual(["Select all", "Zoom to fit", "Command menu"]);
    expect(names(boardRows({ count: 0, readOnly: false }, acts))).toEqual(["Add a sticky note", "Add text", "Paste here", "Start from a layout…", "Command menu"]);
  });

  it("offer both ways for a selection that is only part locked, and Show for what is hidden", () => {
    const part: Doc = new Map([[A, { ...rect(), locked: true }], [F, { ...rect({ kind: "pill" }), hidden: true }], [L, rect()]] as [ShapeId, Shape][]);
    const rows = (selection: ShapeId[]) => behind(selectionRows({ doc: part, order: [L], selection, readOnly: false }, acts));
    expect(rows([A, L])).toEqual(expect.arrayContaining(["Lock in place", "Unlock", "Hide"]));
    expect(rows([F])).toContain("Show");
    expect(rows([F])).not.toContain("Hide");
    expect(rows([L])).not.toContain("Unlock");
  });

  it("offer a locked shape Unlock and nothing that would change it", () => {
    const held: Doc = new Map([[A, { ...rect(), locked: true }], [F, rect({ kind: "pill", fill: "ok" })]] as [ShapeId, Shape][]);
    const rows = selectionRows({ doc: held, order: [F], selection: [A], readOnly: false }, acts);
    expect([names(rows), behind(rows)]).toEqual([["Unlock", "Copy", "Copy link to selection", "Zoom to selection"], []]);
    expect(names(lockedRows({ count: 2, readOnly: false }, acts))).toEqual(["Unlock", ...names(boardRows({ count: 2, readOnly: false }, acts))]);
    expect(names(lockedRows({ count: 2, readOnly: false }, acts)).length).toBeLessThanOrEqual(10);
    expect(names(lockedRows({ count: 2, readOnly: true }, acts))).not.toContain("Unlock");
  });
});

describe("a right-click on the board", () => {
  afterEach(closeMenus);

  it("sends the shape one step backward, behind More…, and Shift+] brings it forward again", async () => {
    await mount();
    const front = async () => { const all = await shapes(); return (all.get("me1:2")?.parent.pos ?? "") > (all.get("me1:1")?.parent.pos ?? "") || all.get("me1:2")?.parent.pos === all.get("me1:1")?.parent.pos; };
    expect(await front()).toBe(true);
    await rightClick(250, 50);
    await choose("Selected shapes", "More…");
    await choose("Selected shapes", "Less used…");
    await choose("Selected shapes", "Send backward");
    expect(await front()).toBe(false);
    await key("}", { shiftKey: true });
    expect(await front()).toBe(true);
  });

  it("unlocks a locked shape where it is pressed, and picks it", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:2", value: { ...rect({ x: 200, text: "Second" }), locked: true } as Shape }]);
    r.close();
    await mount();
    await rightClick(250, 50);
    expect(openMenu("Selected shapes")).toBeNull();
    expect(labels("Locked shape")[0]).toBe("Unlock");
    expect(menuRows("Locked shape")[0]?.querySelector(".open-lock")).not.toBeNull();
    await choose("Locked shape", "Unlock");
    await vi.waitFor(async () => { expect((await shapes()).get("me1:2")).not.toHaveProperty("locked"); });
    expect(label()).toContain("1 selected");
    await rightClick(250, 50);
    expect(openMenu("Selected shapes")).not.toBeNull();
  });

  it("locks or hides everything selected from More… in one step, and says where hidden shapes went", async () => {
    await mount();
    await key("a", { ctrlKey: true }, stage());
    await rightClick(250, 50);
    await chooseMore("Lock in place");
    await vi.waitFor(async () => { expect([...(await shapes()).values()].map((s) => (s as { locked?: boolean }).locked)).toEqual([true, true]); });
    await key("z", { ctrlKey: true }, stage());
    await vi.waitFor(async () => { expect([...(await shapes()).values()].some((s) => "locked" in s)).toBe(false); });
    await rightClick(250, 50);
    await chooseMore("Hide");
    await vi.waitFor(async () => { expect([...(await shapes()).values()].map((s) => (s as { hidden?: boolean }).hidden)).toEqual([true, true]); });
    const note = await vi.waitFor(() => { const n = el.querySelector(".toast-wrap .mini-toast"); expect(n?.textContent).toContain("Hid 2 shapes. They are still in Layers."); return n as Element; });
    await act(async () => { note.querySelector<HTMLButtonElement>(".ta button")?.click(); });
    await vi.waitFor(async () => { expect([...(await shapes()).values()].some((s) => "hidden" in s)).toBe(false); });
  });

  it("picks the shape under the pointer and acts on it", async () => {
    await mount();
    expect(await rightClick(250, 50)).toBe(true);
    expect(label()).toContain("1 selected");
    expect(labels("Selected shapes")).toContain("Duplicate");
    await choose("Selected shapes", "Duplicate");
    expect(openMenu("Selected shapes")).toBeNull();
    expect([...(await shapes()).values()].filter((s) => s.text === "Second")).toHaveLength(2);
  });

  it("keeps a selection of several when one of them is pressed", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    await rightClick(50, 50);
    expect(label()).toContain("2 selected");
    await choose("Selected shapes", "Delete");
    expect((await shapes()).size).toBe(0);
  });

  it("opens the words of a shape for typing, with the focus in them", async () => {
    await mount();
    await rightClick(250, 50);
    await choose("Selected shapes", "Edit text");
    const field = el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    expect(field?.value).toBe("Second");
    expect(document.activeElement).toBe(field);
  });

  it("puts a sticky note right there on the empty board", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    await rightClick(500, 400);
    expect(label()).not.toContain("selected");
    await choose("Board", "Add a sticky note");
    expect([...(await shapes()).values()].find((s) => s.kind === "sticky")).toMatchObject({ x: 420, y: 320 });
  });

  it("puts a frame round the selection from More…, open for its name, and takes it off again", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    await rightClick(50, 50);
    await act(async () => { menuRows("Selected shapes").find((b) => rowLabel(b) === "More…")?.click(); });
    await choose("Selected shapes", "Put in a new frame");
    const named = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Frame name"]');
    expect(document.activeElement).toBe(named);
    const frame = [...(await shapes()).entries()].find(([, s]) => s.kind === "frame");
    expect(frame?.[1]).toMatchObject({ x: -24, y: -24, w: 348, h: 148 });
    expect([...(await shapes()).values()].filter((s) => s.parent.id === frame?.[0])).toHaveLength(2);
    if (named) await act(async () => { named.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); leave(named); });
    await tick();
    await rightClick(150, 50);
    await act(async () => { menuRows("Selected shapes").find((b) => rowLabel(b) === "More…")?.click(); });
    await choose("Selected shapes", "Remove frame, keep shapes");
    const left = await shapes();
    expect([...left.values()].map((s) => [s.kind, s.x, s.parent.id]).sort()).toEqual([["rect", 0, "root"], ["rect", 200, "root"]]);
  });

  it("changes what a shape is from More…, its words kept, with the kind it is now ticked", async () => {
    await mount();
    await rightClick(250, 50);
    for (const label of ["More…", "Change shape…"]) await act(async () => { menuRows("Selected shapes").find((b) => rowLabel(b) === label)?.click(); });
    expect(labels("Selected shapes").filter((l) => l !== "More shapes…")).toEqual(["Back", "Rectangle", "Ellipse", "Diamond", "Pill", "Hexagon", "Cylinder", "Sticky note"]);
    expect(menuRows("Selected shapes").filter((b) => b.getAttribute("aria-current") === "true").map(rowLabel)).toEqual(["Rectangle"]);
    expect(document.activeElement).toBe(menuRows("Selected shapes")[0]);
    await choose("Selected shapes", "Diamond");
    expect((await shapes()).get("me1:2")).toMatchObject({ kind: "diamond", text: "Second", x: 200, w: 100 });
    expect(label()).toContain("1 selected");
  });

  it("makes the words of everything selected large from More…, in one step that one Undo takes back", async () => {
    await mount();
    await key("a", { ctrlKey: true });
    await rightClick(250, 50);
    await choose("Selected shapes", "More…");
    await choose("Selected shapes", "Text style…");
    expect(labels("Selected shapes")).toEqual(["Back", "Bold", "Italic", "Underline", "Strikethrough", "Bulleted list", "Numbered list", "Text size…", "Place…", "Font…", "Text colour…"]);
    await choose("Selected shapes", "Text size…");
    // Back goes one step, to the row that opened these.
    await choose("Selected shapes", "Back");
    expect(rowLabel(document.activeElement as HTMLButtonElement)).toBe("Text size…");
    await choose("Selected shapes", "Text size…");
    expect(menuRows("Selected shapes").filter((b) => b.getAttribute("aria-current") === "true").map(rowLabel)).toEqual(["Normal"]);
    await choose("Selected shapes", "Large");
    const sizes = async () => [...(await shapes()).values()].map((s) => s.textSize);
    // The one without words has nothing to draw larger.
    await vi.waitFor(async () => expect(await sizes()).toEqual([undefined, "large"]));
    expect(label()).toContain("2 selected");
    await key("z", { ctrlKey: true });
    await vi.waitFor(async () => expect(await sizes()).toEqual([undefined, undefined]));
  });

  it("types in large words at their size", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:2", value: rect({ x: 200, text: "Second", textSize: "large" }) }]);
    r.close();
    await mount();
    await rightClick(250, 50);
    await choose("Selected shapes", "Edit text");
    expect(el.querySelector<HTMLTextAreaElement>("textarea.text-edit")?.style.fontSize).toBe("24px");
  });

  it("picks every shape of a kind from More…, and leaves the row out when they all are", async () => {
    await mount();
    await rightClick(50, 50);
    await act(async () => { menuRows("Selected shapes").find((b) => rowLabel(b) === "More…")?.click(); });
    if (!labels("Selected shapes").includes("Select all rectangles")) await choose("Selected shapes", "Select alike…");
    await choose("Selected shapes", "Select all rectangles");
    expect(label()).toContain("2 selected");
    await rightClick(50, 50);
    await act(async () => { menuRows("Selected shapes").find((b) => rowLabel(b) === "More…")?.click(); });
    expect(labels("Selected shapes").filter((l) => l.startsWith("Select al"))).toEqual([]);
  });

  it("shows the rows behind More… in place of the first ones, under headings, with their keys on the right", async () => {
    await mount();
    await rightClick(250, 50);
    await choose("Selected shapes", "More…");
    expect(labels("Selected shapes")).toEqual(["Back", "Bring forward", "Put in a new frame", "Change shape…", "Text style…", "Copy look", "Lock in place", "Hide", "Select alike…", "Add to a task…", "Less used…"]);
    expect([...(openMenu("Selected shapes")?.querySelectorAll('[role="group"]') ?? [])].map((g) => g.getAttribute("aria-label"))).toEqual(["Arrange", "Change", "Find", "Share and plan"]);
    const rows = menuRows("Selected shapes");
    expect(document.activeElement).toBe(rows[0]);
    expect(rows.find((r) => rowLabel(r) === "Lock in place")?.querySelector(".mi-k")?.textContent).toMatch(/L$/);
    expect(rows.find((r) => rowLabel(r) === "Hide")?.querySelector(".mi-k")?.textContent).toMatch(/H$/);
  });

  it("finds words on the board from the menu and with Mod+F, goes from one to the next, and Escape goes back to where it was", async () => {
    const shared = await room("canvas");
    await shared.batch([{ op: "set", id: "me1:3", value: rect({ x: 5000, y: 4000, text: "Second to last" }) }]);
    shared.close();
    await mount();
    await rightClick(50, 300);
    await choose("Board", "Find on the board");
    const field = () => el.querySelector<HTMLInputElement>(".find-field"), count = () => el.querySelector(".find-count")?.textContent;
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    const press = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };
    await act(async () => { const f = field(); if (f) { f.value = "second"; f.dispatchEvent(new Event("input", { bubbles: true })); } });
    await vi.waitFor(() => expect(count()).toBe("1 of 2"));
    await press("Enter");
    await vi.waitFor(() => expect(count()).toBe("2 of 2"));
    await press("Enter");
    await vi.waitFor(() => expect(count()).toBe("1 of 2"));
    await press("Enter", { shiftKey: true });
    await vi.waitFor(() => expect(count()).toBe("2 of 2"));
    // Mod+F while it is open is the same search, and Escape brings the first view back: a press there picks what stood there.
    await key("f", { code: "KeyF", ctrlKey: true });
    expect(field()?.value).toBe("second");
    await press("Escape");
    await vi.waitFor(() => expect(field()).toBeNull());
    expect(document.activeElement).toBe(stage());
    await vi.waitFor(async () => { await rightClick(250, 50); expect(labels("Selected shapes").length).toBeGreaterThan(0); });
    await closeMenus();
  });

  it("goes back from the kinds to More… and from there to the first rows, with the focus on the row that was pressed", async () => {
    await mount();
    await rightClick(250, 50);
    const first = labels("Selected shapes");
    await choose("Selected shapes", "More…");
    const more = labels("Selected shapes");
    await choose("Selected shapes", "Change shape…");
    await choose("Selected shapes", "Back");
    expect(labels("Selected shapes")).toEqual(more);
    expect(rowLabel(document.activeElement as Element)).toBe("Change shape…");
    await choose("Selected shapes", "Back");
    expect(labels("Selected shapes")).toEqual(first);
    expect(rowLabel(document.activeElement as Element)).toBe("More…");
    expect((await shapes()).get("me1:2")).toMatchObject({ kind: "rect" });
  });

  it("slides a line's label with the arrow keys, and More… puts it back in the middle", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:2", value: rect({ x: 400, text: "Second" }) }, { op: "set", id: "me1:3", value: connector({ parent: { id: "root", pos: "Z" }, from: { shape: "me1:1", side: "right" }, to: { shape: "me1:2", side: "left" }, text: "yes" } as never) as unknown as Shape }]);
    r.close();
    await mount();
    const at = async () => ((await shapes()).get("me1:3") as { labelAt?: number } | undefined)?.labelAt;
    await rightClick(250, 50);
    await choose("Selected shapes", "More…");
    expect(labels("Selected shapes")).not.toContain("Put label in the middle");
    await closeMenus();
    stage().focus();
    await key("ArrowRight", { shiftKey: true });
    await vi.waitFor(async () => expect(await at()).toBeCloseTo(160 / 300, 4));
    await rightClick(260, 50);
    await chooseMore("Put label in the middle");
    await vi.waitFor(async () => expect((await shapes()).get("me1:3")).not.toHaveProperty("labelAt"));
    expect((await shapes()).get("me1:3")).toMatchObject({ text: "yes" });
  });

  it("locks with Shift+L and lets go with it, and hides with Shift+H", async () => {
    await mount();
    await key("a", { ctrlKey: true });
    const flags = async (f: "locked" | "hidden") => [...(await shapes()).values()].map((s) => (s as unknown as Record<string, unknown>)[f] === true);
    await key("L", { shiftKey: true });
    await vi.waitFor(async () => expect(await flags("locked")).toEqual([true, true]));
    await key("L", { shiftKey: true });
    await vi.waitFor(async () => expect(await flags("locked")).toEqual([false, false]));
    await key("H", { shiftKey: true });
    await vi.waitFor(async () => expect(await flags("hidden")).toEqual([true, true]));
    // With nothing selected they pick the tool, as L and H do.
    expect(label()).not.toContain("selected");
    await key("L", { shiftKey: true });
    expect(await flags("locked")).toEqual([false, false]);
  });

  it("opens from Shift+F10 too, and not under a finger held on the board", async () => {
    await mount();
    stage().focus();
    expect(await key("F10", { shiftKey: true })).toBe(true);
    expect(labels("Board")).toContain("Paste here");
    await closeMenus();
    expect(await rightClick(250, 50, "touch")).toBe(true);
    expect(openMenu("Selected shapes")).toBeNull();
  });
});

describe("a look, for everyone", () => {
  it("goes from one shape to another from the menu, in one undo step, and with its keys", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:1", value: rect({ fill: "ok", stroke: "ok" }) }]);
    r.close();
    await mount();
    await rightClick(50, 50);
    await chooseMore("Copy look");
    await rightClick(250, 50);
    await chooseMore("Paste look");
    await vi.waitFor(async () => expect((await shapes()).get("me1:2")).toMatchObject({ fill: "ok", stroke: "ok", text: "Second" }));
    await key("z", { ctrlKey: true });
    await vi.waitFor(async () => expect((await shapes()).get("me1:2")).toMatchObject({ fill: "accent" }));
    expect(await key("√", { code: "KeyV", altKey: true, ctrlKey: true })).toBe(true);
    await vi.waitFor(async () => expect((await shapes()).get("me1:2")).toMatchObject({ fill: "ok" }));
  });
});
