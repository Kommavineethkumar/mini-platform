// @vitest-environment happy-dom
// The next sticky note beside one (nextNote.ts): Tab while typing makes it, in the same colour, open for typing.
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
import { NOTE_GAP, nextNoteOps } from "../src/nextNote";
import { applyOp, validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the board"); return v; };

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
const note = (o: Partial<Shape> = {}): Shape => ({ ...rect({ kind: "sticky", w: 160, h: 160, fill: "progress", stroke: "none" }), ...o });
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
  await shared.batch([{ op: "set", id: "me1:1", value: note({ fill: "ok" }) }, { op: "set", id: "me1:2", value: rect({ x: 900 }) }]);
  shared.close();
});
afterEach(() => { render(null, el); });


const A = "a:1" as ShapeId, B = "a:2" as ShapeId, F = "a:3" as ShapeId, N = "a:9" as ShapeId;
const board = (o: Record<string, Shape>) => new Layout(new Map(Object.entries(o)) as Doc);
const next = (l: Layout, from = A) => { const ops = nextNoteOps(l, from, N); return ops ? must(ops.reduce(applyOp, l.doc).get(N)) as Shape : null; };

describe("where the next note goes", () => {
  it("is to the right, in the same colour and size, with none of the words or marks", () => {
    const made = next(board({ [A]: note({ x: 40, y: 20, fill: "ok", text: "One", notInApp: { at: 1 } }) }));
    expect(made).toMatchObject({ kind: "sticky", x: 40 + 160 + NOTE_GAP, y: 20, w: 160, h: 160, fill: "ok", stroke: "none", rot: 0 });
    expect(made).not.toHaveProperty("text");
    expect(made).not.toHaveProperty("notInApp");
  });

  it("keeps the space of the row it is in, and passes a spot that is taken", () => {
    expect(next(board({ [B]: note({ x: 0 }), [A]: note({ x: 200 }) }))?.x).toBe(400);
    expect(next(board({ [A]: note(), [B]: rect({ x: 190, w: 100 }) }))?.x).toBe(290 + NOTE_GAP);
  });

  it("stays in the note's frame and goes on in a new row at its edge", () => {
    const inside = { id: F, pos: "V" }, frame = rect({ kind: "frame", x: 1000, w: 600, h: 600 });
    const l = board({ [F]: frame, [A]: note({ x: 24, y: 24, parent: inside }) });
    expect(next(l)).toMatchObject({ x: 208, y: 24, parent: { id: F } });
    const full = board({ [F]: frame, [B]: note({ x: 24, y: 24, parent: inside }), [N.replace("9", "4")]: note({ x: 208, y: 24, parent: inside }), [A]: note({ x: 392, y: 24, parent: inside }) });
    expect(next(full)).toMatchObject({ x: 24, y: 208, parent: { id: F } });
  });

  it("does not hand on the height a lot of words took, and is for sticky notes only", () => {
    expect(next(board({ [A]: note({ h: 400 }) }))?.h).toBe(160);
    expect(next(board({ [A]: rect() }))).toBeNull();
  });
});

describe("Tab while typing in a note", () => {
  const stage = () => el.querySelector("canvas") as HTMLCanvasElement;
  const field = () => el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
  const press = async (on: Element, key: string, o: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
    await act(async () => { on.dispatchEvent(e); });
    await tick();
    return e.defaultPrevented;
  };
  const type = async (text: string) => { const f = must(field()); await act(async () => { f.value = text; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
  const notes = async () => { const r = await room("canvas"); const all = r.entries().map((e) => e.value as Shape).filter((s) => s.kind === "sticky").sort((a, b) => a.x - b.x); r.close(); return all; };
  const open = async () => {
    await mount();
    await act(async () => { for (const t of ["pointerdown", "pointerup"]) stage().dispatchEvent(new PointerEvent(t, { clientX: 100, clientY: 100, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
    await tick();
    await press(stage(), "Enter");
  };

  it("keeps the words and opens the next note beside it, again and again", async () => {
    await open();
    const first = must(field()).dataset.shape;
    await type("One");
    expect(await press(must(field()), "Tab")).toBe(true);
    expect(must(field()).dataset.shape).not.toBe(first);
    expect(must(field()).value).toBe("");
    await type("Two");
    await press(must(field()), "Tab");
    await type("Three");
    await press(must(field()), "Escape");
    expect((await notes()).map((n) => [n.text, n.x, n.fill])).toEqual([["One", 0, "ok"], ["Two", 184, "ok"], ["Three", 368, "ok"]]);
  });

  it("goes on out of an empty note, and Shift+Tab always does", async () => {
    await open();
    expect(await press(must(field()), "Tab")).toBe(false);
    await type("One");
    expect(await press(must(field()), "Tab", { shiftKey: true })).toBe(false);
    expect(await notes()).toHaveLength(1);
  });
});
