// @vitest-environment happy-dom
// The colour bar on the board: it shows over a selection, a pick recolours every selected shape as one undo step, and it
// steps aside for people who can only read, while presenting or typing, while the board is being pressed on and while
// Align glides the shapes under it; and a new selection brings it in afresh rather than jumping it there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, labsDroplet: false }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, get settings() { return { labsDroplet: mocks.labsDroplet }; },
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { ColourBar, type ColourBarProps } from "../src/ColourBar";
import { tellGlide } from "../src/glideSignal";
import { GLIDE_MS } from "../src/motion";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { boardAction } from "./fixtures/boardMenus";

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
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
let host: CollabHost;
let active: CanvasRoom | undefined;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const bar = () => el.querySelector<HTMLElement>(".colour-bar");
const chip = (name: string) => el.querySelector<HTMLButtonElement>(`.colour-bar button[aria-label="${name}"]`);
const press = async (type: string, x: number, y: number) => {
  const canvas = el.querySelector("canvas");
  if (!canvas) throw new Error("no canvas");
  await act(async () => { canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, pointerId: 1 })); });
};
const open = async (seed: Record<string, Shape>) => {
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  await room.batch(Object.entries(seed).map(([id, value]) => ({ op: "set" as const, id, value })));
  room.close();
  await act(async () => { render(<App />, el); });
  await tick(40);
};
const fills = () => Object.fromEntries((active?.entries() ?? []).map((e) => [e.id, (e.value as BoxShape).fill]));

beforeEach(() => {
  const kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
    const room = await createCollabRoom(host, name, opts);
    if (name === "canvas") active = room as unknown as CanvasRoom;
    return room;
  }) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
});
afterEach(() => { render(null, el); active = undefined; mocks.labsDroplet = false; });

describe("the colour bar on the board", () => {
  it("shows over a selected shape once the press lifts, with the current colour marked in words and a check", async () => {
    await open({ "me1:1": rect({ x: 100, y: 200 }) });
    expect(bar()).toBeNull();
    await press("pointerdown", 190, 290);
    expect(bar()).toBeNull();
    await press("pointerup", 190, 290);
    // A labelled group of toggle buttons: Tab reaches each chip (a toolbar would promise arrow keys instead).
    expect(bar()?.tagName).toBe("FIELDSET");
    expect(bar()?.getAttribute("aria-label")).toBe("Colour");
    const buttons = [...(bar()?.querySelectorAll("button") ?? [])];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Neutral", "Accent", "Green", "Blue", "Red", "Purple"]);
    expect(buttons.every((b) => b.title === b.getAttribute("aria-label"))).toBe(true);
    expect(chip("Accent")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("Accent")?.querySelector("svg")).not.toBeNull();
    expect(chip("Green")?.querySelector("svg")).toBeNull();
    expect(bar()?.textContent).not.toContain("!");
  });

  it("uses the liquid bar instead of the classic chips, undoes one colour change and lets go with Done", async () => {
    mocks.labsDroplet = true;
    await open({ "me1:1": rect({ x: 100, y: 200 }) });
    await press("pointerdown", 190, 290);
    await press("pointerup", 190, 290);
    expect(bar()).toBeNull();
    const toolbar = () => el.querySelector('.canvas-droplet [role="toolbar"]');
    const colour = () => toolbar()?.querySelector<HTMLButtonElement>('button[aria-label^="Colour:"]');
    expect(colour()?.getAttribute("aria-label")).toBe("Colour: Accent");
    await act(async () => { colour()?.click(); });
    const red = [...el.querySelectorAll<HTMLButtonElement>('.canvas-droplet [role="menuitemradio"]')].find((b) => b.textContent?.includes("Red"));
    await act(async () => { red?.click(); });
    await vi.waitFor(() => expect(fills()).toEqual({ "me1:1": "danger" }));
    expect(colour()?.getAttribute("aria-label")).toBe("Colour: Red");
    const undo = el.querySelector<HTMLButtonElement>('.bar button[aria-label="Undo"]');
    await vi.waitFor(() => expect(undo?.disabled).toBe(false));
    await act(async () => { undo?.click(); });
    await vi.waitFor(() => expect(fills()).toEqual({ "me1:1": "accent" }));
    expect(colour()?.getAttribute("aria-label")).toBe("Colour: Accent");
    await vi.waitFor(() => expect(undo?.disabled).toBe(true));
    const done = [...(toolbar()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === "Done");
    done?.focus();
    expect(document.activeElement).toBe(done);
    await act(async () => { done?.click(); });
    await vi.waitFor(() => expect(toolbar()).toBeNull(), { timeout: 2000 });
    expect(document.activeElement).toBe(el.querySelector("canvas"));
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).not.toContain("selected");
    expect(fills()).toEqual({ "me1:1": "accent" });
  });

  it("does not steal focus moved elsewhere while Done gathers the liquid bar", async () => {
    mocks.labsDroplet = true;
    await open({ "me1:1": rect({ x: 100, y: 200 }) });
    await press("pointerdown", 190, 290);
    await press("pointerup", 190, 290);
    const done = el.querySelector<HTMLButtonElement>('.canvas-droplet button[title="Done"]');
    const more = el.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
    if (!done || !more) throw new Error("Missing Done or More");
    await act(async () => { done.focus(); done.click(); more.focus(); });
    await vi.waitFor(() => expect(el.querySelector(".canvas-droplet")).toBeNull(), { timeout: 2000 });
    expect(document.activeElement).toBe(more);
  });

  it.each(["foreground", "blurred", "parked"] as const)("hands back Done focus only while Canvas stays in front (%s)", async state => {
    mocks.labsDroplet = true;
    await open({ "me1:1": rect({ x: 100, y: 200 }) });
    await press("pointerdown", 190, 290);
    await press("pointerup", 190, 290);
    const done = el.querySelector<HTMLButtonElement>('.canvas-droplet button[title="Done"]');
    const board = el.querySelector("canvas");
    if (!done || !board) throw new Error("Missing Done or canvas");
    const roomFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await act(() => {
        done.focus();
        expect(document.activeElement).toBe(done);
        done.click();
        if (state === "blurred") roomFocus.mockReturnValue(false);
        if (state === "parked") document.documentElement.setAttribute("data-frame-hidden", "");
      });
      await vi.waitFor(() => expect(el.querySelector(".canvas-droplet")).toBeNull(), { timeout: 2000 });
      if (state === "foreground") expect(document.activeElement).toBe(board);
      else expect(document.activeElement).not.toBe(board);
      expect(fills()).toEqual({ "me1:1": "accent" });
    } finally {
      document.documentElement.removeAttribute("data-frame-hidden");
      roomFocus.mockRestore();
    }
  });

  it("keeps a newer Layers selection when an earlier Done finishes gathering", async () => {
    mocks.labsDroplet = true;
    await open({
      "me1:1": rect({ x: 100, y: 200 }),
      "me1:2": rect({ x: 300, y: 200, parent: { id: "root", pos: "W" } }),
    });
    await boardAction("Layers", el);
    const row = (id: string) => el.querySelector<HTMLButtonElement>(`ul.layers [data-layer-id="${id}"]`);
    const first = row("me1:1"), newer = row("me1:2");
    if (!first || !newer) throw new Error("Missing Layers rows");
    await act(() => { first.click(); });
    const done = el.querySelector<HTMLButtonElement>('.canvas-droplet button[title="Done"]');
    if (!done) throw new Error("Missing Done");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 550)); });
    await act(() => { done.focus(); done.click(); newer.focus(); newer.click(); });
    expect(newer.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 850)); });
    expect(newer.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(newer);
    const currentDone = el.querySelector<HTMLButtonElement>('.canvas-droplet button[title="Done"]');
    if (!currentDone || currentDone === done) throw new Error("Missing fresh Done");
    await act(() => { currentDone.click(); });
    await vi.waitFor(() => expect(newer.getAttribute("aria-pressed")).toBe("false"), { timeout: 2000 });
    expect(fills()).toEqual({ "me1:1": "accent", "me1:2": "accent" });
  });

  it("recolours every selected shape as one step that one Undo takes back", async () => {
    await open({ "me1:1": rect({ x: 100, y: 200 }), "me1:2": rect({ x: 300, y: 200, fill: "ok", stroke: "ok", parent: { id: "root", pos: "W" } }) });
    // A marquee around both.
    await press("pointerdown", 60, 150);
    await press("pointermove", 500, 400);
    await press("pointerup", 500, 400);
    expect(bar()?.getAttribute("aria-label")).toBe("Colour of 2 shapes");
    // Mixed: nothing is marked as current.
    expect(bar()?.querySelector('[aria-pressed="true"]')).toBeNull();
    await act(async () => { chip("Red")?.click(); });
    await tick();
    expect(fills()).toEqual({ "me1:1": "danger", "me1:2": "danger" });
    expect(chip("Red")?.getAttribute("aria-pressed")).toBe("true");
    const undo = [...el.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => b.getAttribute("aria-label") === "Undo");
    await act(async () => { undo?.click(); });
    await tick();
    expect(fills()).toEqual({ "me1:1": "accent", "me1:2": "ok" });
  });
});

describe("the colour bar on its own", () => {
  const doc = new Map<ShapeId, Shape>([["a" as ShapeId, rect({ x: 100, y: 200 })]]) as Doc;
  const mount = (o: Partial<ColourBarProps> = {}) => {
    const stage = document.createElement("div");
    stage.className = "stage";
    el.append(stage);
    const commit = vi.fn(() => true);
    const props: ColourBarProps = { doc, bounds: (id) => (doc.get(id) as BoxShape | undefined), selection: ["a" as ShapeId], vp: { x: 0, y: 0, zoom: 1 },
      stageRef: { current: stage }, off: false, commit, ...o };
    act(() => { render(<ColourBar {...props} />, stage); });
    return { stage, commit };
  };
  afterEach(() => { for (const s of el.querySelectorAll(".stage")) { render(null, s); s.remove(); } });

  it("sits above the shape, and below it when the shape is at the top", () => {
    const { stage } = mount();
    const b = stage.querySelector<HTMLElement>(".colour-bar");
    expect(b?.style.top).toBe(`${200 - 10 - 36}px`);
    expect(b?.hasAttribute("data-below")).toBe(false);
    const top = mount({ vp: { x: 0, y: 190, zoom: 1 } }).stage.querySelector<HTMLElement>(".colour-bar");
    expect(top?.hasAttribute("data-below")).toBe(true);
  });

  it("keeps off the whole selection and the shape just above it: below, when there is room there", () => {
    // A text box (no colour of its own) selected with the rectangle, and a shape of someone's right above them both.
    const near = new Map<ShapeId, Shape>([
      ["a" as ShapeId, rect({ x: 100, y: 200 })],
      ["t" as ShapeId, { ...rect({ x: 100, y: 160, w: 300, h: 30 }), kind: "text", text: "Heading" } as Shape],
      ["n" as ShapeId, rect({ x: 100, y: 60, h: 80 })],
    ]) as Doc;
    const sized = (o: Partial<ColourBarProps>) => {
      const { stage } = mount({ doc: near, bounds: (id) => near.get(id) as BoxShape | undefined, ...o });
      return stage;
    };
    Object.defineProperties(HTMLElement.prototype, { clientWidth: { configurable: true, get: () => 800 }, clientHeight: { configurable: true, get: () => 600 } });
    try {
      const all = sized({ selection: ["a" as ShapeId, "t" as ShapeId] }).querySelector<HTMLElement>(".colour-bar");
      // Above the text box too, not on it.
      expect(all?.style.top).toBe(`${160 - 10 - 36}px`);
      const flipped = sized({ selection: ["a" as ShapeId, "t" as ShapeId], near: () => ["n" as ShapeId, "t" as ShapeId, "a" as ShapeId] }).querySelector<HTMLElement>(".colour-bar");
      expect(flipped?.hasAttribute("data-below")).toBe(true);
      expect(flipped?.style.top).toBe(`${300 + 10}px`);
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });

  it("writes one edit for a pick", () => {
    const { stage, commit } = mount();
    act(() => { stage.querySelector<HTMLButtonElement>('button[aria-label="Purple"]')?.click(); });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]).toEqual([[{ op: "update", id: "a", patch: { fill: "private", stroke: "private" } }]]);
  });

  it("remembers a sticky's colour for the next new sticky, and not a rectangle's", () => {
    localStorage.removeItem("canvas.stickyColour");
    const { stage } = mount();
    act(() => { stage.querySelector<HTMLButtonElement>('button[aria-label="Purple"]')?.click(); });
    expect(localStorage.getItem("canvas.stickyColour")).toBeNull();
    const notes = new Map<ShapeId, Shape>([["s" as ShapeId, rect({ kind: "sticky", fill: "progress", stroke: "none", x: 100, y: 200 })]]) as Doc;
    const sticky = mount({ doc: notes, bounds: (id) => notes.get(id) as BoxShape | undefined, selection: ["s" as ShapeId] }).stage;
    act(() => { sticky.querySelector<HTMLButtonElement>('button[aria-label="Purple"]')?.click(); });
    expect(localStorage.getItem("canvas.stickyColour")).toBe("private");
    localStorage.removeItem("canvas.stickyColour");
  });

  it("is not shown when off (read-only, presenting, typing), with nothing selected, or for text alone", () => {
    expect(mount({ off: true }).stage.querySelector(".colour-bar")).toBeNull();
    expect(mount({ selection: [] }).stage.querySelector(".colour-bar")).toBeNull();
    const text = new Map<ShapeId, Shape>([["t" as ShapeId, rect({ kind: "text", fill: "none", stroke: "none" })]]) as Doc;
    expect(mount({ doc: text, selection: ["t" as ShapeId] }).stage.querySelector(".colour-bar")).toBeNull();
  });

  it("steps aside while the board is pressed on and comes back when the press lifts", () => {
    const { stage } = mount();
    const canvas = document.createElement("canvas");
    stage.append(canvas);
    act(() => { canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 })); });
    expect(stage.querySelector(".colour-bar")).toBeNull();
    act(() => { window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 })); });
    expect(stage.querySelector(".colour-bar")).not.toBeNull();
  });

  it("steps aside while Align, Distribute or Tidy glide the shapes, and comes back once they are there", () => {
    vi.useFakeTimers();
    try {
      const { stage } = mount();
      expect(stage.querySelector(".colour-bar")).not.toBeNull();
      act(() => tellGlide(GLIDE_MS));
      expect(stage.querySelector(".colour-bar"), "not waiting at the new place before the shapes get there").toBeNull();
      act(() => { vi.advanceTimersByTime(GLIDE_MS - 1); });
      expect(stage.querySelector(".colour-bar")).toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      expect(stage.querySelector(".colour-bar")).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("comes in afresh at a new selection's place instead of jumping there from the last one", () => {
    const two = new Map<ShapeId, Shape>([["a" as ShapeId, rect({ x: 100, y: 200 })], ["b" as ShapeId, rect({ x: 400, y: 200 })]]) as Doc;
    const props = (selection: ShapeId[]): ColourBarProps => ({ doc: two, bounds: (id) => two.get(id) as BoxShape | undefined, selection, vp: { x: 0, y: 0, zoom: 1 },
      stageRef: { current: stage }, off: false, commit: () => true });
    const stage = document.createElement("div");
    stage.className = "stage";
    el.append(stage);
    act(() => { render(<ColourBar {...props(["a" as ShapeId])} />, stage); });
    const first = stage.querySelector(".colour-bar");
    // A recolour or a re-render keeps the same bar.
    act(() => { render(<ColourBar {...props(["a" as ShapeId])} />, stage); });
    expect(stage.querySelector(".colour-bar")).toBe(first);
    // Duplicate hands over a new selection by keyboard: a new bar, so its fade-in plays where it now is.
    act(() => { render(<ColourBar {...props(["b" as ShapeId])} />, stage); });
    const second = stage.querySelector(".colour-bar");
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(first?.isConnected).toBe(false);
  });
});

describe("the colour bar for people who can only read", () => {
  it.each([false, true])("offers no colour when the liquid bar setting is %s", async (on) => {
    mocks.labsDroplet = on;
    const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
    await room.batch([{ op: "set", id: "me1:1", value: rect({ x: 100, y: 200 }) }]);
    room.close();
    // The same board, opened by someone who can only read it.
    host.scope = () => ({ ...scope, capabilities: { ...scope.capabilities, canWrite: false, canArrange: false } });
    await act(async () => { render(<App />, el); });
    await tick(40);
    expect(el.querySelector(".canvas-app")?.hasAttribute("data-readonly")).toBe(true);
    await press("pointerdown", 190, 290);
    await press("pointerup", 190, 290);
    expect(el.querySelector("canvas")?.getAttribute("aria-label")).toContain("1 selected");
    expect(bar()).toBeNull();
    const drops = el.querySelector('.canvas-droplet [role="toolbar"]');
    expect(!!drops).toBe(on);
    expect(el.querySelector('.canvas-droplet [aria-label^="Colour:"]')).toBeNull();
    expect(fills()).toEqual({ "me1:1": "accent" });
  });
});
