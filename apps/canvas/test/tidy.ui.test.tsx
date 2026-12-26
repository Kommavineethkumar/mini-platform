// @vitest-environment happy-dom
// The tidy tools on screen: a drag snaps to a neighbour (and shows a guide), Cmd/Ctrl keeps the grid only, backtick turns
// snapping off; align and distribute are one undo step each. The room is the SDK's real personal one over a fake kv.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { onGlide } from "../src/glideSignal";
import { isBox, validShape, type BoxShape, type Shape } from "../src/model";
import { arrangeRow, closeMenus, menuRows } from "./fixtures/boardMenus";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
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
const drawn: unknown[][] = [];
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : (...args: unknown[]) => { drawn.push([k, ...args]); }),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let host: CollabHost;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number, o: PointerEventInit = {}) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, ...o })); });
};
const keyboard = async (type: "keydown" | "keyup", o: KeyboardEventInit) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...o })); }); await tick(); };
const press = async (from: [number, number], o: PointerEventInit = {}) => { await pointer("pointerdown", ...from, o); await pointer("pointerup", ...from, o); await tick(); };
const button = (label: string) => {
  const b = el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...el.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
const click = async (label: string) => { await act(async () => { button(label).click(); }); await tick(); };
const tidyRow = async (label: string) => {
  const row = await arrangeRow(label);
  if (!row) throw new Error(`no "${label}" in Arrange`);
  await act(async () => { row.click(); });
  await tick();
};
/** What the room holds now, read through a second handle on the same store. */
const saved = async () => {
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  const at = (id: string) => { const s = room.get(id)?.value; if (!isBox(s)) throw new Error(`no ${id}`); return { x: s.x, y: s.y, w: s.w, h: s.h }; };
  const out = { a: at("me1:1"), b: at("me1:2"), c: at("me1:3") };
  room.close();
  return out;
};
/** Each line once, in the order first drawn. */
const distinct = (ls: number[][]) => ls.filter((l, i) => ls.findIndex((o) => o.join() === l.join()) === i);
/** The straight lines stroked since `drawn` was last cleared: the guides (shapes are rects and ellipses). */
const lines = () => {
  const out: number[][] = [];
  drawn.forEach((d, i) => { if (d[0] === "lineTo" && drawn[i - 1]?.[0] === "moveTo") out.push([...(drawn[i - 1].slice(1) as number[]), ...(d.slice(1) as number[])].map(Math.floor)); }); // a guide is drawn on the middle of its screen pixel
  return out;
};

// A at the origin; B's edges are off the grid (203, 37), so snapping to B and snapping to the grid give different answers.
beforeEach(async () => {
  const kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  await room.batch([
    { op: "set", id: "me1:1", value: rect() },
    { op: "set", id: "me1:2", value: rect({ x: 203, y: 37, h: 60, parent: { id: "root", pos: "W" } }) },
    { op: "set", id: "me1:3", value: rect({ x: 500, y: 300, w: 50, h: 50, parent: { id: "root", pos: "X" } }) },
  ]);
  room.close();
  await act(async () => { render(<App />, el); });
  await tick(40);
  drawn.length = 0;
});
afterEach(async () => {
  await keyboard("keyup", { key: "`", code: "Backquote" });
  render(null, el);
});

describe("snapping a drag on the canvas", () => {
  it("snaps to a neighbour's edges, drawing a guide while it holds, and lands there", async () => {
    await pointer("pointerdown", 50, 50);
    await pointer("pointermove", 100, 70);
    drawn.length = 0;
    await pointer("pointermove", 149, 85); // 99 right, 35 down: right edge 4 from B's left, top 2 from B's top
    await tick();
    // The shape in hand lifts over a few frames, and each frame draws the same two guides.
    expect(distinct(lines())).toEqual([[203, 37, 203, 137], [103, 37, 303, 37]]);
    await pointer("pointerup", 149, 85);
    await tick();
    expect((await saved()).a).toMatchObject({ x: 103, y: 37 });
    // The guides go with the gesture.
    drawn.length = 0;
    await press([600, 500]);
    expect(lines()).toEqual([]);
    // One undo step puts it back.
    await click("Undo");
    expect((await saved()).a).toMatchObject({ x: 0, y: 0 });
  });

  it("with Cmd/Ctrl held snaps to the grid only, with no guide", async () => {
    await pointer("pointerdown", 50, 50, { ctrlKey: true });
    drawn.length = 0;
    await pointer("pointermove", 149, 85, { ctrlKey: true });
    await tick();
    expect(lines()).toEqual([]);
    await pointer("pointerup", 149, 85, { ctrlKey: true });
    await tick();
    expect((await saved()).a).toMatchObject({ x: 96, y: 32 });
  });

  it("with backtick held follows the pointer exactly, and snaps again once it is let go", async () => {
    await keyboard("keydown", { key: "`", code: "Backquote" });
    await pointer("pointerdown", 50, 50);
    await pointer("pointermove", 149, 85);
    await pointer("pointerup", 149, 85);
    await tick();
    expect((await saved()).a).toMatchObject({ x: 99, y: 35 });
    await keyboard("keyup", { key: "`", code: "Backquote" });
    await pointer("pointerdown", 149, 85);
    await pointer("pointermove", 153, 87); // 4 right, 2 down: onto B's left and top
    await pointer("pointerup", 153, 87);
    await tick();
    expect((await saved()).a).toMatchObject({ x: 103, y: 37 });
  });

  it("snaps a resize by a handle to a neighbour's edge", async () => {
    await press([50, 50]); // select A: its handles show
    await pointer("pointerdown", 100, 50); // the east handle
    await pointer("pointermove", 199, 50);
    await pointer("pointerup", 199, 50);
    await tick();
    expect((await saved()).a).toEqual({ x: 0, y: 0, w: 203, h: 100 });
  });

  describe("of a rotated shape", () => {
    // A turned a quarter: its box on the canvas is the same square, and the handle on its right at (100, 50) is the shape's
    // own north one. Pulling it right makes the shape taller along its own sides, and its other side stays at x = 0.
    beforeEach(async () => {
      const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
      await room.batch([{ op: "set", id: "me1:1", value: rect({ rot: Math.PI / 2 }) }]);
      room.close();
      render(null, el);
      await act(async () => { render(<App />, el); });
      await tick(40);
      drawn.length = 0;
    });

    it("snaps the size to the grid, not to a neighbour's edge, and draws no guide", async () => {
      await press([50, 50]);
      await pointer("pointerdown", 100, 50);
      await pointer("pointermove", 199, 50);
      expect(lines()).toEqual([]);
      await pointer("pointerup", 199, 50);
      await tick();
      expect((await saved()).a).toEqual({ x: 50, y: -50, w: 100, h: 200 }); // 199 → 200; B's edge would have made it 203
    });

    it("with backtick held follows the pointer exactly", async () => {
      await keyboard("keydown", { key: "`", code: "Backquote" });
      await press([50, 50]);
      await pointer("pointerdown", 100, 50);
      await pointer("pointermove", 199, 50);
      await pointer("pointerup", 199, 50);
      await tick();
      // 199 tall puts the centre on a half; x and y are written whole, so the far side is within half a unit of where it was.
      expect((await saved()).a).toEqual({ x: 50, y: -49, w: 100, h: 199 });
    });
  });
});

describe("align and distribute", () => {
  it("offers nothing for one shape, align for two, distribute for three", async () => {
    expect(el.querySelector('button[aria-label="Arrange"]')).toBeNull();
    await press([50, 50]);
    expect(await arrangeRow("Align top")).toBeNull();
    expect(await arrangeRow("Bring to front")).not.toBeNull();
    await closeMenus();
    await press([250, 60], { shiftKey: true });
    expect((await arrangeRow("Align top"))?.disabled).toBe(false);
    expect((await arrangeRow("Tidy up"))?.disabled).toBe(false);
    expect(await arrangeRow("Distribute horizontally")).toBeNull();
    await closeMenus();
    await press([520, 320], { shiftKey: true });
    expect((await arrangeRow("Distribute horizontally"))?.disabled).toBe(false);
    await closeMenus();
  });

  it("names the arrangement controls and exposes the same shortcuts available from the canvas", async () => {
    await press([50, 50]);
    await press([250, 60], { shiftKey: true });
    await press([520, 320], { shiftKey: true });
    expect(button("Arrange").getAttribute("aria-haspopup")).toBe("menu");
    expect(await arrangeRow("Align left")).not.toBeNull();
    // Front, back, tidy up, make a stack, six aligns and the way to the two distributes.
    expect(menuRows("Arrange selected shapes")).toHaveLength(11);
    expect((await arrangeRow("Tidy up"))?.getAttribute("aria-keyshortcuts")).toBe("Alt+G");
    expect((await arrangeRow("Align left"))?.getAttribute("aria-keyshortcuts")).toBe("Alt+A");
    expect((await arrangeRow("Distribute vertically"))?.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+V");
    await closeMenus();
  });

  it("aligns the selection in one step that Undo takes back and Redo replays", async () => {
    await press([50, 50]);
    await press([250, 60], { shiftKey: true });
    await press([520, 320], { shiftKey: true });
    await tidyRow("Align top");
    expect(await saved()).toMatchObject({ a: { x: 0, y: 0 }, b: { x: 203, y: 0 }, c: { x: 500, y: 0 } });
    await click("Undo");
    expect(await saved()).toMatchObject({ a: { x: 0, y: 0 }, b: { x: 203, y: 37 }, c: { x: 500, y: 300 } });
    await click("Redo");
    expect(await saved()).toMatchObject({ b: { y: 0 }, c: { y: 0 } });
  });

  it("glides the shapes an undo or a redo puts back, and not the drag that moved them", async () => {
    const heard: number[] = [], off = onGlide((ms) => heard.push(ms));
    await pointer("pointerdown", 50, 50, { ctrlKey: true });
    await pointer("pointermove", 149, 85, { ctrlKey: true });
    await pointer("pointerup", 149, 85, { ctrlKey: true });
    await tick();
    expect((await saved()).a).toMatchObject({ x: 96, y: 32 });
    expect(heard).toEqual([]);
    await click("Undo");
    expect((await saved()).a).toMatchObject({ x: 0, y: 0 });
    expect(heard).toHaveLength(1);
    await click("Redo");
    expect(heard).toHaveLength(2);
    off();
  });

  it("tidies up into even rows with equal gaps in one step, from the menu or with Alt+G, and says when there is nothing to do", async () => {
    await press([50, 50]);
    await press([250, 60], { shiftKey: true });
    await press([520, 320], { shiftKey: true });
    const before = await saved();
    await tidyRow("Tidy up");
    const after = await saved(), [a, b, c] = [after.a, after.b, after.c].map((s) => { if (!s) throw new Error("no shape"); return s; });
    expect(a).toMatchObject({ x: 0, y: 0 });
    // Two in the first row, the third under the first, the same space across as down.
    expect(b?.y).toBe(0);
    expect(c?.x).toBe(0);
    expect((b?.x ?? 0) - 100).toBe((c?.y ?? 0) - 100);
    // No note from Labs, but a word for a screen reader.
    expect(el.querySelector(".lineup-note")).toBeNull();
    expect(el.textContent).toContain("3 shapes tidied up in even rows.");
    await keyboard("keydown", { key: "g", code: "KeyG", altKey: true });
    expect(el.textContent).toContain("These shapes are already tidy.");
    await click("Undo");
    expect(await saved()).toEqual(before);
  });

  it("distributes three shapes evenly, and answers the keyboard shortcuts", async () => {
    await press([50, 50]);
    await press([250, 60], { shiftKey: true });
    await press([520, 320], { shiftKey: true });
    await tidyRow("Distribute horizontally"); // 550 wide, 250 of it shapes: gaps of 150
    expect((await saved()).b).toMatchObject({ x: 250, y: 37 });
    await click("Undo");
    expect((await saved()).b).toMatchObject({ x: 203, y: 37 });
    await keyboard("keydown", { key: "å", code: "KeyA", altKey: true }); // Option+A on a Mac types å: the physical key counts
    expect(await saved()).toMatchObject({ a: { x: 0 }, b: { x: 0 }, c: { x: 0 } });
    await keyboard("keydown", { key: "V", code: "KeyV", altKey: true, shiftKey: true });
    expect(await saved()).toMatchObject({ a: { y: 0 }, b: { y: 170 }, c: { y: 300 } }); // 350 tall, 210 of it shapes: gaps of 70
  });

  it("two shapes are resized by a corner of the box round them: Shift keeps the proportions, and one Undo puts both back", async () => {
    const before = await saved();
    await press([20, 20]);
    await press([253, 60], { shiftKey: true });
    // The box round them is 303 by 100, and its corner is drawn 4 px outside it.
    await pointer("pointerdown", 307, 104);
    await pointer("pointermove", 400, 104, { shiftKey: true });
    await pointer("pointermove", 610, 104, { shiftKey: true });
    await pointer("pointerup", 610, 104, { shiftKey: true });
    await vi.waitFor(async () => {
      const now = await saved();
      expect(now.a.w).toBe(now.a.h);
      expect(now.a.w).toBeGreaterThan(195);
      expect(now.b.x).toBeGreaterThan(400);
      expect(now.c).toEqual(before.c);
    });
    await click("Undo");
    await vi.waitFor(async () => { expect(await saved()).toEqual(before); });
  });
});
