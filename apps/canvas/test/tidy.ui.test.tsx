// @vitest-environment happy-dom
// The tidy tools on screen: a drag snaps to a neighbour (and shows a guide), Cmd/Ctrl keeps the grid only, backtick turns
// snapping off; align and distribute are one undo step each. The room is the SDK's real personal one over a fake kv.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: new Set<(s: unknown) => void>() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { params: {} }, handle, duplicate: real.makeDuplicate(handle),
      on: (event: string, cb: (s: unknown) => void) => {
        if (event === "settings") mocks.settings.add(cb);
        return () => { mocks.settings.delete(cb); };
      },
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isBox, validShape, type BoxShape, type Shape } from "../src/model";
import { arrangeRow, boardAction, closeMenus, menuRows } from "./fixtures/boardMenus";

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
  drawn.forEach((d, i) => { if (d[0] === "lineTo" && drawn[i - 1]?.[0] === "moveTo") out.push([...(drawn[i - 1].slice(1) as number[]), ...(d.slice(1) as number[])]); });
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

it("returns keyboard focus when the Inspect Lab hides a focused panel", async () => {
  const before = await saved();
  const set = vi.spyOn(host.kv, "set");
  const del = vi.spyOn(host.kv, "delete");
  const exchange = vi.spyOn(host.kv as CollabHost["kv"] & Pick<ReturnType<typeof fakeKv>, "compareExchange">, "compareExchange");
  const settings = (labsReviewRound: boolean) => act(async () => {
    for (const receive of mocks.settings) receive({ labsReviewRound });
  });
  const inspectClose = () => el.querySelector<HTMLButtonElement>('[data-mini-region="inspect"] button[aria-label="Close inspect"]');
  const waitForClose = () => vi.waitFor(() => {
    const close = inspectClose();
    if (!close) throw new Error("no mounted Close inspect button");
    return close;
  }, { timeout: 4000 });
  const openInspect = async () => {
    await boardAction("Inspect", el);
    return waitForClose();
  };

  try {
    await settings(true);
    const more = button("More");
    const explicit = await openInspect();
    explicit.focus();
    expect(document.activeElement).toBe(explicit);
    await act(async () => { explicit.click(); });
    expect(explicit.isConnected).toBe(false);
    expect(document.activeElement).toBe(more);

    const outside = await openInspect();
    const stage = canvas();
    stage.focus();
    expect(document.activeElement).toBe(stage);
    await settings(false);
    expect(outside.isConnected).toBe(false);
    expect(document.activeElement).toBe(stage);

    await settings(true);
    // Use whatever panel is visible after re-enabling; this test does not prescribe reopen behavior.
    const owned = inspectClose() ?? await openInspect();
    owned.focus();
    expect(document.activeElement).toBe(owned);
    await settings(false);
    expect(owned.isConnected).toBe(false);
    expect(more.isConnected).toBe(true);

    expect(set).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    expect(await saved()).toEqual(before);
    expect(document.activeElement).toBe(more);
  } finally {
    await closeMenus();
    set.mockRestore();
    del.mockRestore();
    exchange.mockRestore();
  }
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

  it("repeats the row's gap only while Even gaps is on, saving on release and undoing in one step", async () => {
    const before = await saved();
    for (const labsGaps of [true, false]) {
      await act(async () => { for (const cb of mocks.settings) cb({ labsGaps }); });
      // A ends at 100 and B spans 203..303. Drag C to x=409: repeating their 103 gap gives 406, the grid gives 408.
      await pointer("pointerdown", 525, 325);
      drawn.length = 0;
      await pointer("pointermove", 434, 62);
      await tick();
      const labels = drawn.filter(([op, text]) => op === "fillText" && text === "103");
      expect(new Set(labels.map(([, , x]) => x))).toEqual(new Set(labsGaps ? [151.5, 354.5] : []));
      expect(await saved()).toEqual(before);
      await pointer("pointerup", 434, 62);
      await tick();
      expect(await saved()).toEqual({ ...before, c: { ...before.c, x: labsGaps ? 406 : 408, y: 37 } });
      await click("Undo");
      expect(await saved()).toEqual(before);
    }
  });

  it("stops displaying Even gaps guides once the setting is off during a held drag", async () => {
    const before = await saved();
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const set = vi.spyOn(host.kv, "set");
    const del = vi.spyOn(host.kv, "delete");
    const exchange = vi.spyOn(host.kv as CollabHost["kv"] & Pick<ReturnType<typeof fakeKv>, "compareExchange">, "compareExchange");
    const html = document.documentElement, priorMotion = html.getAttribute("data-motion");
    html.setAttribute("data-motion", "reduced");
    const gaps = (on: boolean) => act(async () => { for (const receive of mocks.settings) receive({ labsGaps: on }); });
    const labels = () => new Set(drawn.filter(([op, text]) => op === "fillText" && text === "103").map(([, , x]) => x));
    const moveToGap = async () => {
      await pointer("pointerdown", 525, 325);
      drawn.length = 0;
      await pointer("pointermove", 434, 62);
      await tick();
    };
    let held = false;
    try {
      await gaps(true);
      held = true;
      await moveToGap();
      expect(labels()).toEqual(new Set([151.5, 354.5]));

      drawn.length = 0;
      await gaps(false);
      await tick();
      const stationaryPaint = drawn.some(([op]) => op === "clearRect");
      const stationaryLabelsAfterOff = labels();
      drawn.length = 0;
      await pointer("pointermove", 435, 62); // Same held gesture, fresh paint, still in the same gap's range.
      await tick();
      expect(drawn.some(([op]) => op === "clearRect")).toBe(true);
      const labelsAfterOff = labels();

      await pointer("pointercancel", 435, 62);
      held = false;
      await gaps(true);
      held = true;
      await moveToGap();
      expect(labels()).toEqual(new Set([151.5, 354.5]));
      await pointer("pointercancel", 434, 62);
      held = false;

      // The reducer's clock never advances to a drag checkpoint; no pointerup can commit.
      expect(set).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect(exchange).not.toHaveBeenCalled();
      expect(await saved()).toEqual(before);
      expect(labelsAfterOff).toEqual(new Set());
      expect(stationaryPaint).toBe(true);
      expect(stationaryLabelsAfterOff).toEqual(new Set());
    } finally {
      if (held) await pointer("pointercancel", 435, 62);
      set.mockRestore();
      del.mockRestore();
      exchange.mockRestore();
      clock.mockRestore();
      if (priorMotion === null) html.removeAttribute("data-motion"); else html.setAttribute("data-motion", priorMotion);
    }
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
    expect((await arrangeRow("Distribute horizontally"))?.disabled).toBe(true);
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
    // Front, back, six aligns and two distributes.
    expect(menuRows("Arrange selected shapes")).toHaveLength(10);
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
});
