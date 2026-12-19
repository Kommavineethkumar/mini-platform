// @vitest-environment happy-dom
// Pour (Labs) in Canvas: with the Canvas's own `labsPour` switch off nothing of it shows; on, the hovering Add menu offers the
// board's own shape tools and a tile adds that shape (the toolbar's click-to-place). The pocket's copy and pour-back
// (pourBoard.ts) keep frames, lines and words, lift a piece out of its frame, and never touch the shapes they copied.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, settings: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
const commands = vi.hoisted(() => new Set<(c: { name: string; args: unknown }) => void>());
const settingsListeners = vi.hoisted(() => new Set<(s: Record<string, unknown>) => void>());
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, get settings() { return mocks.settings; },
      view: { get params() { return mocks.params; } },
      on(event: string, cb: (value: Record<string, unknown>) => void) {
        if (event === "settings") { settingsListeners.add(cb); return () => { settingsListeners.delete(cb); }; }
        if (event !== "command") return () => {};
        commands.add(cb);
        return () => { commands.delete(cb); };
      },
      handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { buildTree, validShape, type BoxShape as Shape, type Connector, type Doc, type Shape as AnyShape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { pieceBounds, pieceLabel, pieceOf, pourOps } from "../src/pourBoard";
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };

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
const canvasLabel = () => el.querySelector("canvas")?.getAttribute("aria-label");
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };
const pill = () => el.querySelector<HTMLButtonElement>(".pour-pill");
const tiles = () => [...el.querySelectorAll<HTMLElement>(".pour-tile")].map((t) => t.getAttribute("aria-label") ?? t.textContent?.trim());

beforeEach(async () => {
  kv = fakeKv();
  mocks.settings = {};
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.setTitle = vi.fn();
  const shared = await room("canvas");
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }]);
  shared.close();
});
afterEach(() => { render(null, el); handlers.clear(); commands.clear(); settingsListeners.clear(); });

describe("Pour in Canvas", () => {
  it("returns from the focused Add sheet when Alt+A closes it", async () => {
    mocks.settings = { labsPour: true };
    await mount();
    const before = copy([...kv.store]);
    const set = vi.spyOn(kv, "set");
    const del = vi.spyOn(kv, "delete");
    const exchange = vi.spyOn(kv, "compareExchange");
    const stage = must(el.querySelector("canvas")), add = must(pill());
    const sheet = () => el.querySelector<HTMLElement>('.pour-sheet[aria-label="Add to this board"]');
    const key = (target: Element, init: KeyboardEventInit) => act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    });
    const toggle = (target: Element) => key(target, { key: "a", code: "KeyA", altKey: true });
    const openFrom = async (target: HTMLElement) => {
      target.focus();
      await toggle(target);
      return vi.waitFor(() => {
        const row = must(sheet()?.querySelector<HTMLButtonElement>('button[role="menuitem"]'));
        expect(document.activeElement).toBe(row);
        return row;
      }, { timeout: 4000 });
    };

    try {
      const esc = await openFrom(stage);
      await key(esc, { key: "Escape", code: "Escape" });
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(add);

      await openFrom(stage);
      stage.focus();
      expect(document.activeElement).toBe(stage);
      await toggle(stage);
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(stage);

      const owned = await openFrom(stage);
      await toggle(owned);
      expect(sheet()).toBeNull();
      expect(owned.isConnected).toBe(false);
      expect(add.isConnected).toBe(true);
      expect(set).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect(exchange).not.toHaveBeenCalled();
      expect([...kv.store]).toEqual(before);
      expect(document.activeElement).toBe(add);
    } finally {
      set.mockRestore();
      del.mockRestore();
      exchange.mockRestore();
    }
  });

  describe("Pour live Lab retirement", () => {
    it.each([false, true])("hands focus back only when the Add sheet owned it (outside=%s)", async (outsideOwnsFocus) => {
      mocks.settings = { labsPour: true };
      await mount();
      const stage = must(el.querySelector("canvas"));
      expect(canvasLabel()).toBe("Canvas with 1 shape");
      const originalPill = must(pill());
      const sheet = () => el.querySelector<HTMLElement>('.pour-sheet[aria-label="Add to this board"]');
      const before = copy([...kv.store]);
      const writes = [vi.spyOn(kv, "set"), vi.spyOn(kv, "delete"), vi.spyOn(kv, "compareExchange")];
      try {
        stage.focus();
        // The shortcut opens only the local sheet, not any tile or pocket action.
        await act(async () => { stage.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", altKey: true, bubbles: true, cancelable: true })); });
        const row = await vi.waitFor(() => {
          const first = must(sheet()?.querySelector<HTMLButtonElement>('button[role="menuitem"]'));
          expect(document.activeElement).toBe(first);
          return first;
        }, { timeout: 4000 });
        const outside = must(el.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'));
        if (outsideOwnsFocus) outside.focus();
        expect(document.activeElement).toBe(outsideOwnsFocus ? outside : row);
        const setOn = (on: boolean) => act(async () => {
          mocks.settings = { labsPour: on };
          expect(settingsListeners.size).toBeGreaterThan(0);
          for (const listener of settingsListeners) listener(mocks.settings);
        });
        await setOn(false);
        expect(sheet()).toBeNull();
        expect(pill()).toBeNull();
        expect(originalPill.isConnected).toBe(false);
        expect(row.isConnected).toBe(false);
        expect(stage.isConnected).toBe(true);
        const activeAfterOff = document.activeElement;

        await setOn(true);
        expect(pill()?.isConnected).toBe(true);
        expect(sheet()).toBeNull();
        expect(canvasLabel()).toBe("Canvas with 1 shape");
        expect([...kv.store]).toEqual(before);
        for (const write of writes) expect(write).not.toHaveBeenCalled();
        expect(activeAfterOff).toBe(outsideOwnsFocus ? outside : stage);
        expect(document.activeElement).toBe(outsideOwnsFocus ? outside : stage);
      } finally {
        for (const write of writes) write.mockRestore();
      }
    });
  });

  it("shows nothing while the Canvas's switch is off", async () => {
    await mount();
    expect(canvasLabel()).toBe("Canvas with 1 shape");
    expect(el.querySelector(".pour-dock")).toBeNull();
    expect(el.querySelector(".pour-layer")).toBeNull();
  });

  it.each([false, true])("selecting a diagram in view only follows the arrows only with Flow on (%s) and does not offer Pour", async (on) => {
    mocks.settings = { labsFlow: on, labsPour: true };
    const seed = await room("canvas");
    const line: Connector = { kind: "connector", route: "straight", fromHead: "none", toHead: "arrow", parent: { id: "root", pos: "Y" }, from: { shape: "me1:1", side: "auto" }, to: { shape: "me1:2", side: "auto" }, stroke: "accent" } as Connector;
    await seed.batch([
      { op: "set", id: "me1:1", value: rect({ x: 100, y: 200 }) },
      { op: "set", id: "me1:2", value: rect({ x: 390, y: 200, parent: { id: "root", pos: "W" } }) },
      { op: "set", id: "me1:3", value: line },
    ]);
    const before = seed.entries();
    seed.close();
    host.scope = () => ({ ...scope, capabilities: { ...scope.capabilities, canWrite: false, canArrange: false } });
    await mount();
    expect(el.querySelector(".canvas-app")?.hasAttribute("data-readonly")).toBe(true);
    expect(pill()).toBeNull();
    const canvas = must(el.querySelector("canvas"));
    for (const type of ["pointerdown", "pointerup"]) {
      await act(async () => { canvas.dispatchEvent(new PointerEvent(type, { clientX: 190, clientY: 290, bubbles: true, button: 0, pointerId: 1 })); });
    }
    await tick(80);
    expect(canvasLabel()).toContain("1 selected");
    const said = must(el.querySelector(".sr-only[role=status][aria-live=polite]")).textContent;
    if (on) expect(said).toContain("Leads to 1 shape.");
    else expect(said).not.toContain("Leads to");
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(must(el.querySelector(".sr-only[role=status][aria-live=polite]")), { childList: true, characterData: true, subtree: true });
    for (const x of [280, 190]) {
      for (const type of ["pointerdown", "pointerup"]) {
        await act(async () => { canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: x === 280 ? 360 : 290, bubbles: true, button: 0, pointerId: 1 })); });
      }
      await tick(80);
      if (x === 280) {
        expect(canvasLabel()).not.toContain("selected");
        changes.mockClear();
      }
    }
    expect(canvasLabel()).toContain("1 selected");
    observer.disconnect();
    if (on) {
      expect(must(el.querySelector(".sr-only[role=status][aria-live=polite]")).textContent).toContain("Leads to 1 shape.");
      expect(changes).toHaveBeenCalled();
    }
    const read = await room("canvas");
    expect(read.entries()).toEqual(before);
    read.close();
  });

  it("switched on, offers the board's shape tools and a tile adds that shape", async () => {
    mocks.settings = { labsPour: true };
    await mount();
    expect(pill()).not.toBeNull();
    expect(must(pill()).getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => { must(pill()).click(); });
    expect(tiles()).toEqual(["Sticky note", "Text", "Rectangle", "Ellipse", "Frame", "Diamond"]);
    expect(el.querySelector(".pour-more")?.textContent).toContain("More (3)");
    const sticky = must([...el.querySelectorAll<HTMLElement>(".pour-tile")].find((t) => (t.getAttribute("aria-label") ?? t.textContent)?.includes("Sticky note")));
    await act(async () => { sticky.click(); });
    await tick(60);
    expect(canvasLabel()).toBe("Canvas with 2 shapes, 1 selected");
    const shared = await room("canvas");
    expect(shared.entries().map((e) => (e.value as Shape).kind).sort()).toEqual(["rect", "sticky"]);
    shared.close();

    // The new sticky is selected: the sheet offers to keep it, and the pocket pours a copy back out.
    await act(async () => { must(pill()).click(); });
    const keep = el.querySelector<HTMLButtonElement>(".pour-keep");
    expect(keep?.textContent).toContain("Keep the selected shape in the pocket");
    await act(async () => { must(keep).click(); });
    await tick();
    expect(el.querySelector(".stage .sr-only[role=status]")?.textContent).toContain("Kept Sticky note in the pocket");
    expect(canvasLabel()).toBe("Canvas with 2 shapes, 1 selected");
    await act(async () => { must(pill()).click(); });
    const back = el.querySelector<HTMLButtonElement>('[aria-label="Pour back Sticky note"]');
    expect(back).not.toBeNull();
    await act(async () => { must(back).click(); });
    await tick(60);
    expect(canvasLabel()).toBe("Canvas with 3 shapes, 1 selected");
    const undo = must(el.querySelector<HTMLButtonElement>('.bar button[aria-label="Undo"]'));
    for (const count of [2, 1]) {
      await vi.waitFor(() => expect(undo.disabled).toBe(false));
      await act(async () => { undo.click(); });
      await vi.waitFor(() => expect(canvasLabel()).toContain(`Canvas with ${count} shape`));
      const read = await room("canvas");
      expect(read.entries().map(e => e.value.kind).sort()).toEqual(count === 2 ? ["rect", "sticky"] : ["rect"]);
      read.close();
    }
    await vi.waitFor(() => expect(undo.disabled).toBe(true));
  });
});

describe("a Pour action belongs to the board that started it", () => {
  const copyBoard = "canvas.copy.pour-fixture";
  const switchBoard = async () => {
    await act(async () => { for (const cb of commands) cb({ name: "view.params", args: { board: copyBoard, go: "copy:1" } }); });
    await vi.waitFor(() => expect(mocks.setTitle).toHaveBeenLastCalledWith("Canvas", "A copy on this device"));
  };
  const seedCopy = async () => {
    const copy = await room(copyBoard);
    await copy.batch([{ op: "set", id: "copy:1", value: rect({ kind: "ellipse" }) }]);
    copy.close();
  };
  const tile = (name: string) => must([...el.querySelectorAll<HTMLButtonElement>(".pour-tile")].find((t) => t.textContent?.includes(name)));
  const press = async (control: HTMLButtonElement) => { await act(async () => { control.click(); }); };

  it("drops an accepted tile's deferred callback after navigating, and a fresh tile still works", async () => {
    mocks.settings = { labsPour: true, labsFlow: true };
    await seedCopy();
    await mount();
    await press(must(pill()));
    const sticky = tile("Sticky note");
    const held: FrameRequestCallback[] = [];
    const raf = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => { held.push(cb); return 9999; });
    try { await press(sticky); } finally { raf.mockRestore(); }
    expect(held.length).toBeGreaterThan(0);
    await switchBoard();
    await tick(60);
    await act(async () => { for (const cb of held) cb(performance.now()); });
    await tick(80);
    const copied = await room(copyBoard);
    expect(copied.entries().map((e) => e.value.kind)).toEqual(["ellipse"]);
    copied.close();
    const original = await room("canvas");
    expect(original.entries().map((e) => e.value.kind)).toEqual(["rect"]);
    original.close();

    await press(must(pill()));
    await press(tile("Sticky note"));
    await vi.waitFor(() => expect(canvasLabel()).toBe("Canvas with 2 shapes, 1 selected"));
    const after = await room(copyBoard);
    expect(after.entries().map((e) => e.value.kind).sort()).toEqual(["ellipse", "sticky"]);
    after.close();
  });

  it("does not carry a selection copied to the ephemeral pocket to the new board", async () => {
    mocks.settings = { labsPour: true, labsFlow: true };
    await seedCopy();
    await mount();
    await press(must(pill()));
    await press(tile("Sticky note"));
    await vi.waitFor(() => expect(canvasLabel()).toBe("Canvas with 2 shapes, 1 selected"));
    await press(must(pill()));
    await press(must(el.querySelector<HTMLButtonElement>(".pour-keep")));
    await press(must(pill()));
    expect(el.querySelector('[aria-label="Pour back Sticky note"]')).not.toBeNull();
    await switchBoard();
    await tick(60);
    if (!el.querySelector(".pour-sheet")) await press(must(pill()));
    expect(el.querySelector('[aria-label="Pour back Sticky note"]')).toBeNull();
    const after = await room(copyBoard);
    expect(after.entries().map((e) => e.value.kind)).toEqual(["ellipse"]);
    after.close();
  });
});

describe("the pocket's piece (pourBoard.ts)", () => {
  const id = (n: number) => `me1:${n}` as ShapeId;
  const make = (shapes: [number, AnyShape][]) => { const doc: Doc = new Map(shapes.map(([n, s]) => [id(n), s])); return new Layout(doc, buildTree(doc)); };
  const frame = rect({ kind: "frame", x: 300, y: 200, w: 400, h: 300, fill: "neutral", stroke: "neutral" } as Partial<Shape>);
  const sticky = rect({ kind: "sticky", parent: { id: id(1), pos: "V" }, x: 20, y: 30, w: 160, h: 160, text: "Ship it" } as Partial<Shape>);
  const other = rect({ x: 900, y: 900 });
  const line: Connector = { kind: "connector", parent: { id: "root", pos: "X" }, from: { shape: id(2), side: "auto" }, to: { shape: id(3), side: "auto" }, stroke: "accent" } as Connector;

  it("lifts a shape out of its frame into canvas coordinates, with its words", () => {
    const w = make([[1, frame], [2, sticky]]);
    const piece = must(pieceOf(w, [id(2)]));
    expect(piece.top).toHaveLength(1);
    const s = must(piece.shapes[0]).shape as Shape;
    expect(s.parent.id).toBe("root");
    expect({ x: s.x, y: s.y }).toEqual({ x: 320, y: 230 });
    expect(pieceLabel(piece)).toBe("Sticky note: Ship it");
    expect(pieceBounds(piece)).toEqual({ x: 320, y: 230, w: 160, h: 160 });
  });

  it("keeps a frame with what it holds, and leaves out a line to a shape left behind", () => {
    const w = make([[1, frame], [2, sticky], [3, other], [4, line]]);
    const piece = must(pieceOf(w, [id(1)]));
    expect(piece.top).toHaveLength(1);
    expect(piece.shapes.map((x) => x.shape.kind)).toEqual(["frame", "sticky"]);
    expect(pieceLabel(must(pieceOf(w, [id(1), id(3)])))).toBe("2 shapes");
    const both = must(pieceOf(w, [id(2), id(3)]));
    expect(both.shapes.map((x) => x.shape.kind).sort()).toEqual(["connector", "rect", "sticky"]);
  });

  it("pours back with new ids, centred where asked, on top of the board, lines joined to the new shapes", () => {
    const w = make([[1, frame], [2, sticky], [3, other], [4, line]]);
    const piece = must(pieceOf(w, [id(2), id(3)]));
    let n = 100;
    const { ops, ids } = pourOps(w.doc, w.tree, piece, () => id(++n), { x: 0, y: 0 });
    expect(ops.every((op) => op.op === "create" && !w.doc.has(op.id))).toBe(true);
    expect(ids).toHaveLength(3);
    const made = new Map(ops.map((op) => [op.id, op.op === "create" ? op.shape : null]));
    const c = [...made.values()].find((s) => s?.kind === "connector") as Connector;
    expect(ids).toContain((c.from as { shape: ShapeId }).shape);
    expect(ids).toContain((c.to as { shape: ShapeId }).shape);
    const boxes = ids.map((i) => made.get(i)).filter((x) => x?.kind !== "connector") as Shape[];
    expect(boxes).toHaveLength(2);
    const x0 = Math.min(...boxes.map((b) => b.x)), x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y0 = Math.min(...boxes.map((b) => b.y)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
    expect(Math.abs((x0 + x1) / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs((y0 + y1) / 2)).toBeLessThanOrEqual(1);
    expect(boxes.every((b) => b.parent.id === "root")).toBe(true);
    // What was copied is untouched.
    expect((w.doc.get(id(2)) as Shape).parent.id).toBe(id(1));
  });
});
