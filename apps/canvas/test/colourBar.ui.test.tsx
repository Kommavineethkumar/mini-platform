// @vitest-environment happy-dom
// The colour bar on the board: it shows over a selection, a pick recolours every selected shape as one undo step, and it
// steps aside for people who can only read, while presenting or typing, while the board is being pressed on and while
// Align glides the shapes under it; and a new selection brings it in afresh rather than jumping it there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, toast: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: mocks.toast },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { ColourBar, wordless, type ColourBarProps } from "../src/ColourBar";
import { tellGlide } from "../src/glideSignal";
import { GLIDE_MS } from "../src/motion";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";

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
afterEach(() => { render(null, el); active = undefined; });

describe("the colour bar on the board", () => {
  it("shows over a selected shape once the press lifts, with the current colour marked in words and a check", async () => {
    await open({ "me1:1": rect({ x: 100, y: 200 }) });
    expect(bar()).toBeNull();
    await press("pointerdown", 190, 290);
    expect(bar()).toBeNull();
    await press("pointerup", 190, 290);
    // A labelled group of toggle buttons: Tab reaches each chip (a toolbar would promise arrow keys instead).
    expect(bar()?.getAttribute("role")).toBe("group");
    expect(bar()?.getAttribute("aria-label")).toBe("Colour");
    const buttons = [...(bar()?.querySelectorAll<HTMLButtonElement>("button.colour-chip") ?? [])];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Neutral", "Accent", "Green", "Blue", "Red", "Purple"]);
    expect(buttons.every((b) => b.title === b.getAttribute("aria-label"))).toBe(true);
    expect(chip("Accent")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("Accent")?.querySelector("svg")).not.toBeNull();
    expect(chip("Green")?.querySelector("svg")).toBeNull();
    expect(bar()?.textContent).not.toContain("!");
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

  it("leaves the keyboard on the board after a press on a colour or in the toolbar, and says a new colour without a notice", async () => {
    await open({ "me1:1": rect({ x: 100, y: 200 }) });
    await press("pointerdown", 190, 290);
    await press("pointerup", 190, 290);
    const canvas = el.querySelector("canvas")!, undo = [...el.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => b.getAttribute("aria-label") === "Undo")!;
    /** A press with the mouse: the button takes the focus unless the page keeps it, as a browser does. */
    const mouse = async (on: HTMLElement) => { await act(async () => {
      if (on.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))) on.focus();
      on.click();
    }); };
    canvas.focus();
    await mouse(chip("Red")!);
    await tick();
    expect(document.activeElement).toBe(canvas);
    expect([...el.querySelectorAll('.sr-only[role="status"]')].map((x) => x.textContent).join(" ")).toContain("Colour changed to Red.");
    expect(mocks.toast).not.toHaveBeenCalled();
    await mouse(undo);
    await tick();
    expect(document.activeElement).toBe(canvas);
    expect(fills()).toEqual({ "me1:1": "accent" });
    // Somebody who came to the bar with Tab stays there.
    chip("Green")!.focus();
    await mouse(chip("Red")!);
    expect(document.activeElement).toBe(chip("Red"));
  });

  it("offers Add text on a shape without words, which opens the editor on it, and not once it has some", async () => {
    await open({ "me1:1": rect({ x: 100, y: 200 }), "me1:2": rect({ x: 400, y: 200, text: "Two", parent: { id: "root", pos: "W" } }) });
    const add = () => el.querySelector<HTMLButtonElement>(".colour-bar .add-text");
    await press("pointerdown", 450, 250);
    await press("pointerup", 450, 250);
    expect(bar()).not.toBeNull();
    expect(add()).toBeNull();
    await press("pointerdown", 150, 250);
    await press("pointerup", 150, 250);
    expect(add()?.textContent).toBe("Add text");
    await act(async () => { add()?.click(); });
    const field = await vi.waitFor(() => { const f = el.querySelector<HTMLTextAreaElement>('textarea[data-shape="me1:1"]'); expect(f).not.toBeNull(); return f as HTMLTextAreaElement; });
    await act(async () => { field.value = "Order comes in"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    // More words than fit: the field is as tall as the box at once, about the same middle.
    const middle = () => Number.parseFloat(field.style.top) + Number.parseFloat(field.style.height) / 2, was = middle();
    await act(async () => { field.value = Array.from({ length: 9 }, () => "word").join("\n"); field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(Number.parseFloat(field.style.height)).toBeGreaterThan(150);
    expect(middle()).toBe(was);
    await act(async () => { field.value = "Order comes in"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { field.blur(); field.dispatchEvent(new FocusEvent("blur")); });
    await vi.waitFor(() => { expect((active?.entries() ?? []).map((e) => (e.value as BoxShape).text)).toEqual(["Order comes in", "Two"]); expect(bar()).not.toBeNull(); });
    expect(add()).toBeNull();
  });

  it("offers the size of the words beside the colours, for a text box alone too, and sets it for all as one step", async () => {
    const text = (o: Partial<BoxShape>) => rect({ kind: "text", fill: "none", stroke: "none", text: "Title", w: 200, h: 40, ...o });
    await open({ "me1:1": text({ x: 100, y: 200 }), "me1:2": rect({ x: 400, y: 200, text: "Two", textSize: "small", parent: { id: "root", pos: "W" } }) });
    const size = () => el.querySelector<HTMLButtonElement>(".colour-bar .size-chip");
    await press("pointerdown", 150, 250);
    await press("pointerup", 150, 250);
    expect(bar()?.getAttribute("aria-label")).toBe("Text");
    expect(bar()?.querySelectorAll("button")).toHaveLength(1);
    expect(size()?.getAttribute("aria-label")).toBe("Text style, size Normal");
    await press("pointerdown", 60, 150);
    await press("pointermove", 700, 400);
    await press("pointerup", 700, 400);
    expect(size()?.getAttribute("aria-label")).toBe("Text style, size mixed");
    await act(async () => { size()?.click(); });
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"][aria-label="Text style"] [role="group"][aria-label="Size"] button')];
    await vi.waitFor(() => expect(rows().map((r) => r.textContent)).toEqual(["Small", "Normal", "Large"]));
    await act(async () => { rows()[2]?.click(); });
    const sizes = () => (active?.entries() ?? []).map((e) => (e.value as BoxShape).textSize);
    await vi.waitFor(() => { expect(sizes()).toEqual(["large", "large"]); expect(size()?.getAttribute("aria-label")).toBe("Text style, size Large"); });
    const undo = await vi.waitFor(() => {
      const b = [...el.querySelectorAll<HTMLButtonElement>(".bar button")].find((x) => x.getAttribute("aria-label") === "Undo");
      expect(b?.disabled).toBe(false);
      return b as HTMLButtonElement;
    });
    await act(async () => { undo.click(); });
    await vi.waitFor(() => expect(sizes()).toEqual([undefined, "small"]));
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

  it("offers Add text only for one shape that can hold words and is free to change", () => {
    const a = "a" as ShapeId, b = "b" as ShapeId, docWith = (...all: BoxShape[]) => new Map(all.map((s, i) => [i ? b : a, s])) as Doc;
    expect(wordless(docWith(rect()), [a])).toBe(a);
    expect(wordless(docWith(rect({ kind: "sticky", text: "  " })), [a])).toBe(a);
    for (const s of [rect({ text: "Go" }), rect({ kind: "frame" }), rect({ kind: "text", text: "" }), rect({ locked: true })]) expect(wordless(docWith(s), [a])).toBeNull();
    expect(wordless(docWith(rect(), rect()), [a, b])).toBeNull();
    expect(wordless(docWith(rect()), [])).toBeNull();
  });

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

  it("on a crowded board stands where it hides least, and a line counts for less than a shape", () => {
    const S = "a" as ShapeId;
    const line = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 305 }, to: { x: 700, y: 340 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" } as Shape;
    const around = (below: Shape, box: BoxShape) => {
      const doc = new Map<ShapeId, Shape>([[S, rect({ x: 300, y: 200 })], ["n" as ShapeId, rect({ x: 200, y: 60, w: 300, h: 130 })], ["l" as ShapeId, rect({ x: 60, y: 200, w: 230 })], ["r" as ShapeId, rect({ x: 410, y: 200, w: 300 })], ["b" as ShapeId, below]]) as Doc;
      const { stage } = mount({ doc, bounds: (id) => (id === ("b" as ShapeId) ? box : doc.get(id) as BoxShape), selection: [S], near: () => [...doc.keys()] });
      return stage.querySelector<HTMLElement>(".colour-bar");
    };
    Object.defineProperties(HTMLElement.prototype, { clientWidth: { configurable: true, get: () => 800 }, clientHeight: { configurable: true, get: () => 600 } });
    try {
      // The note above would be hidden along the whole bar; the one below only at its top edge.
      const low = rect({ x: 200, y: 340, w: 300 });
      expect(around(low, low)?.hasAttribute("data-below")).toBe(true);
      const full = rect({ x: 200, y: 305, w: 300 });
      expect(around(full, full)?.hasAttribute("data-below")).toBe(false);
      expect(around(line, rect({ x: 0, y: 305, w: 700, h: 35 }))?.hasAttribute("data-below")).toBe(true);
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });

  it("does not cover the name of the frame the selection is in, while there is room elsewhere", () => {
    const F = "f" as ShapeId, A = "a" as ShapeId;
    const at = (x: number) => {
      const doc = new Map<ShapeId, Shape>([[F, { ...rect({ x: 100, y: 200, w: 500, h: 300 }), kind: "frame", text: "Plan for spring" } as Shape], [A, rect({ x, y: 210 })]]) as Doc;
      const { stage } = mount({ doc, bounds: (id) => doc.get(id) as BoxShape | undefined, selection: [A], near: () => [F, A] });
      return stage.querySelector<HTMLElement>(".colour-bar");
    };
    Object.defineProperties(HTMLElement.prototype, { clientWidth: { configurable: true, get: () => 800 }, clientHeight: { configurable: true, get: () => 600 } });
    try {
      // The name stands over the frame's top left corner: a shape there has the bar below it.
      expect(at(110)?.hasAttribute("data-below")).toBe(true);
      // Further along the frame there is no name above it.
      expect(at(400)?.style.top).toBe(`${210 - 10 - 36}px`);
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

  it("leaves a locked shape its colour: not there for one alone, and passing it by among others", () => {
    const some = new Map<ShapeId, Shape>([["a" as ShapeId, { ...rect({ x: 100, y: 200 }), locked: true } as Shape], ["b" as ShapeId, rect({ x: 300, y: 200 })]]) as Doc;
    const bounds = (id: ShapeId) => some.get(id) as BoxShape | undefined;
    expect(mount({ doc: some, bounds }).stage.querySelector(".colour-bar")).toBeNull();
    const { stage, commit } = mount({ doc: some, bounds, selection: ["a" as ShapeId, "b" as ShapeId] });
    act(() => { stage.querySelector<HTMLButtonElement>('[data-fill="danger"]')?.click(); });
    expect(commit).toHaveBeenCalledWith([expect.objectContaining({ id: "b" })]);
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
  it("is not on the board", async () => {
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
  });
});
