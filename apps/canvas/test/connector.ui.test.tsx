// @vitest-environment happy-dom
// Connectors on the canvas itself: the connector tool draws a line from one shape to another that is stored as one more
// entry of the board, deleting a shape takes its lines with it in one undo step, and Alt+Arrow quick-adds a connected
// shape. The room is the SDK's real personal one over a fake kv, read back through a second handle.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { QUICK_GAP } from "../src/connectorOps";
import { validShape, type BoxShape, type Connector, type Shape } from "../src/model";
import { closeMenus, menuRows } from "./fixtures/boardMenus";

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
const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = () => createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async () => { mocks.params = {}; await act(async () => { render(<App />, el); }); await tick(40); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("The canvas is not mounted."); return c; };
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
};
const drag = async (from: [number, number], to: [number, number]) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
  await tick(120);
};
const click = async (x: number, y: number) => { await pointer("pointerdown", x, y); await pointer("pointerup", x, y); await tick(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...o })); }); await tick(120); };
/** What the board holds now, as anyone else opening it would read it. */
const stored = async () => { const r = await room(); const out = new Map(r.entries().map((e) => [e.id as string, e.value])); r.close(); return out; };
const added = (m: Map<string, Shape>) => [...m].filter(([id]) => id !== "me1:1" && id !== "me1:2");
const lines = (m: Map<string, Shape>) => added(m).flatMap(([, s]) => (s.kind === "connector" ? [s as Connector] : []));
const label = () => canvas().getAttribute("aria-label");

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  const shared = await room();
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200, parent: { id: "root", pos: "b" } }) }]);
  shared.close();
});
afterEach(() => { render(null, el); handlers.clear(); });

describe("Connectors on the canvas", () => {
  it("draws a connector from one shape to another with the connector tool, stored as one more shape of the board", async () => {
    await mount();
    expect(label()).toBe("Canvas with 2 shapes");
    await key("l");
    await drag([50, 50], [250, 50]);
    const board = await stored();
    expect(board.size).toBe(3);
    expect(lines(board)).toEqual([expect.objectContaining({
      kind: "connector", from: { shape: "me1:1", side: "auto" }, to: { shape: "me1:2", side: "auto" }, route: "elbow", toHead: "arrow", fromHead: "none",
    })]);
    expect(validShape("x:1", lines(board)[0])).toBeNull();
    // The new line is selected and the tool is back on Select, as after drawing any shape.
    expect(label()).toBe("Canvas with 3 shapes, 1 selected");
    // Moving a shape writes the shape only: the line follows from where its shapes are.
    await drag([250, 90], [250, 298]); // 208 down: a multiple of the grid, so snapping leaves it where it was dropped
    const after = await stored();
    expect(after.get("me1:2")).toMatchObject({ x: 200, y: 208 });
    expect(lines(after)).toEqual(lines(board));
  });

  it("leaves a free end where the drag was released on nothing, and draws nothing for a drag back onto the same shape", async () => {
    await mount();
    await key("l");
    await drag([50, 50], [150, 400]);
    expect(lines(await stored())).toEqual([expect.objectContaining({ from: { shape: "me1:1", side: "auto" }, to: { x: 150, y: 400 } })]);
    await key("l");
    await drag([210, 10], [290, 90]);
    expect((await stored()).size).toBe(3);
  });

  it.each([
    { name: "a box beyond the last loose preview", move: [150, 50], release: [250, 50], to: { shape: "me1:2", side: "auto" } },
    { name: "empty canvas after hovering a box", move: [250, 50], release: [250, 165], to: { x: 250, y: 165 } },
  ] as const)("saves a new connector at its actual release on $name", async ({ move, release, to }) => {
    await mount();
    await key("l");
    await pointer("pointerdown", 50, 50);
    await pointer("pointermove", move[0], move[1]);
    expect(lines(await stored())).toEqual([]);
    await pointer("pointerup", release[0], release[1]);
    await vi.waitFor(async () => expect(lines(await stored())).toEqual([
      expect.objectContaining({ from: { shape: "me1:1", side: "auto" }, to }),
    ]));
    await key("z", { ctrlKey: true });
    expect(lines(await stored())).toEqual([]);
  });

  it("types a line's label where it was double-clicked, keeps it there, and starts in the middle again once it was emptied", async () => {
    const shared = await room();
    const line: Connector = { kind: "connector", parent: { id: "root", pos: "Z" }, from: { x: 0, y: 200 }, to: { x: 400, y: 200 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" };
    await shared.batch([{ op: "set", id: "me1:9", value: line }]);
    shared.close();
    const kept = async () => { const r = await room(), c = r.entries().find((e) => e.id === "me1:9")?.value as Connector; r.close(); return c; };
    await mount();
    const field = () => el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
    const type = async (words: string) => {
      const f = field();
      if (!f) throw new Error("nothing to type in");
      await act(async () => { f.value = words; f.dispatchEvent(new InputEvent("input", { bubbles: true })); });
      await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    };
    const twice = (x: number) => act(async () => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: x + 40, clientY: 240, bubbles: true })); });
    await twice(100);
    await vi.waitFor(() => expect(field()).not.toBeNull());
    const at = Number.parseFloat(field()?.style.left ?? "") + Number.parseFloat(field()?.style.width ?? "") / 2;
    expect(at).toBeCloseTo(140, 0);
    await type("yes");
    await vi.waitFor(async () => expect(await kept()).toMatchObject({ text: "yes", labelAt: 0.25 }));
    // Pressed anywhere, the label it has is the one that opens, and it stays put.
    await twice(100);
    await vi.waitFor(() => expect(field()?.value).toBe("yes"));
    await type("");
    await vi.waitFor(async () => expect(await kept()).not.toHaveProperty("labelAt"));
  });

  it("slides a line's label along it, rests it in the middle, and opens it with a double-click", async () => {
    const shared = await room();
    const line: Connector = { kind: "connector", parent: { id: "root", pos: "Z" }, from: { x: 0, y: 200 }, to: { x: 400, y: 200 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent", text: "yes" };
    await shared.batch([{ op: "set", id: "me1:9", value: line }]);
    shared.close();
    const kept = async () => { const r = await room(), c = r.entries().find((e) => e.id === "me1:9")?.value as Connector; r.close(); return c; };
    await mount();
    // Pressed a little above the line, on the words: they stay under the hand and nothing else moves.
    await pointer("pointermove", 200, 193);
    expect(canvas().style.cursor).toBe("grab");
    await drag([200, 193], [100, 150]);
    await vi.waitFor(async () => expect(await kept()).toEqual({ ...line, labelAt: 0.25 }));
    // Let go near the middle, it goes to the middle; one undo step puts it back.
    await drag([100, 200], [195, 200]);
    await vi.waitFor(async () => expect(await kept()).toEqual(line));
    await key("z", { ctrlKey: true });
    await vi.waitFor(async () => expect((await kept()).labelAt).toBe(0.25));
    // Escape leaves it where it was, and a press alone only selects the line.
    await pointer("pointerdown", 100, 200);
    await pointer("pointermove", 300, 200);
    await key("Escape");
    await pointer("pointerup", 300, 200);
    await click(100, 193);
    expect(label()).toBe("Canvas with 3 shapes, 1 selected");
    expect((await kept()).labelAt).toBe(0.25);
    await act(async () => { canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 140, clientY: 233, bubbles: true })); });
    await vi.waitFor(() => expect(el.querySelector<HTMLTextAreaElement>("textarea.text-edit")?.value).toBe("yes"));
  });

  it("saves a reattached connector at its actual release and leaves a click or cancel alone", async () => {
    await mount();
    await key("l");
    await drag([50, 50], [250, 50]);
    const before = await stored();
    expect(lines(before)).toHaveLength(1);
    await click(200, 50); // pressing the existing endpoint is not a change
    expect(await stored()).toEqual(before);
    await pointer("pointerdown", 200, 50);
    await pointer("pointermove", 155, 60);
    await pointer("pointercancel", 250, 165);
    expect(await stored()).toEqual(before);

    await pointer("pointerdown", 200, 50);
    await pointer("pointermove", 155, 60);
    await pointer("pointerup", 250, 165);
    await vi.waitFor(async () => expect(lines(await stored())).toEqual([
      expect.objectContaining({ from: { shape: "me1:1", side: "auto" }, to: { x: 250, y: 165 } }),
    ]));
    await key("z", { ctrlKey: true });
    expect(await stored()).toEqual(before);
  });

  it("L is the Connector key and the toolbar says so; C picks no tool, with a shape selected or without", async () => {
    await mount();
    const picked = () => el.querySelector('[role="tablist"][aria-label="Tool"] [role="tab"][aria-selected="true"]');
    expect(picked()?.textContent).toBe("Select");
    await key("c");
    expect(picked()?.textContent).toBe("Select");
    await click(50, 50);
    await key("c");
    expect(picked()?.textContent).toBe("Select");
    await key("C", { shiftKey: true });
    expect(picked()?.textContent).toBe("Select");
    await key("l");
    expect(picked()?.textContent).toBe("Connector");
    expect(picked()?.querySelector("[title]")?.getAttribute("title")).toBe("Connector (L)");
    const keys = [...el.querySelectorAll('[role="tablist"][aria-label="Tool"] [title]')].map((t) => t.getAttribute("title")?.slice(-2, -1));
    expect(keys).toEqual(["V", "R", "T", "S", "L", "B"]);
    await act(async () => { el.querySelector<HTMLButtonElement>('button[aria-label="Pick a shape"]')?.click(); });
    const shapes = menuRows("Shapes").map((b) => b.getAttribute("aria-keyshortcuts")).filter(Boolean);
    expect(shapes).toEqual(["R", "O", "D", "P", "H", "Y", "G", "F"]);
    expect(new Set([...keys, ...shapes.filter((k) => k !== "R")]).size).toBe(13);
    await closeMenus();
    expect(lines(await stored())).toEqual([]);
  });

  it("deletes a shape's connectors with it, and one undo brings the shape and the line back", async () => {
    await mount();
    await key("l");
    await drag([50, 50], [250, 50]);
    const before = await stored();
    await click(50, 50);
    await key("Delete");
    expect([...(await stored()).keys()]).toEqual(["me1:2"]);
    await key("z", { ctrlKey: true });
    expect(await stored()).toEqual(before);
  });

  it("quick-adds beside, not on top of, a teammate's visible newer shape", async () => {
    const newer = { ...rect({ x: 200, y: 100 + QUICK_GAP }), kind: "future-sparkle", tint: "gold" } as unknown as Shape;
    const peer = await room();
    await peer.update("peer:1", newer);
    peer.close();
    const before = await stored();

    await mount();
    await click(250, 50);
    await key("ArrowDown", { altKey: true });
    const after = await stored();
    const newShape = [...after.entries()].find(([id, shape]) => !before.has(id) && shape.kind === "rect")?.[1];
    expect(newShape).toMatchObject({ x: 200 + 100 + QUICK_GAP / 2, y: 100 + QUICK_GAP });
    expect(after.get("peer:1")).toEqual(newer);
    expect(lines(after)).toHaveLength(1);
    await key("z", { ctrlKey: true });
    expect(await stored()).toEqual(before);
  });

  it("quick-adds a connected shape with Alt+Arrow, chains from the new shape, and undoes each as one step", async () => {
    await mount();
    await click(250, 50);
    expect(label()).toBe("Canvas with 2 shapes, 1 selected");
    await key("ArrowDown", { altKey: true });
    const one = await stored();
    expect(one.size).toBe(4);
    const [id, made] = added(one).find(([, s]) => s.kind !== "connector") as [string, BoxShape];
    expect(made).toMatchObject({ kind: "rect", x: 200, y: 100 + QUICK_GAP, w: 100, h: 100, fill: "accent", stroke: "accent" });
    expect(lines(one)).toEqual([expect.objectContaining({ from: { shape: "me1:2", side: "bottom" }, to: { shape: id, side: "top" }, toHead: "arrow" })]);
    // The new shape is selected, so the same keys carry on from it.
    expect(label()).toBe("Canvas with 4 shapes, 1 selected");
    await key("ArrowRight", { altKey: true });
    const two = await stored();
    expect(two.size).toBe(6);
    expect(lines(two).map((c) => c.from)).toContainEqual({ shape: id, side: "right" });
    await key("z", { ctrlKey: true });
    expect(await stored()).toEqual(one);
    // A plain arrow still nudges, and writes no connector.
    await key("ArrowRight");
    expect((await stored()).size).toBe(4);
  });
});
