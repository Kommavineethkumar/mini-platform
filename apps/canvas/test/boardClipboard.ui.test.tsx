// @vitest-environment happy-dom
// Copy, cut and paste on the real board (useBoardClipboard.ts): the browser's clipboard events, and the three commands.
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
import { commands } from "../src/commands";
import { validShape, type BoxShape as Shape, type ShapeId } from "../src/model";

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
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200 }) }]);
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

/** The clipboard as a browser hands it to a copy or a paste: what was set, by type. */
type Clip = Map<string, string>;
const clipboard = async (type: "copy" | "cut" | "paste", data: Clip, on: EventTarget = stage()) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (k: string) => data.get(k) ?? "", setData: (k: string, v: string) => { data.set(k, v); } } });
  await act(async () => { on.dispatchEvent(e); });
  await tick(60);
  return e.defaultPrevented;
};
const label = () => stage().getAttribute("aria-label");
const said = () => [...el.querySelectorAll('[role="status"]')].map((n) => n.textContent).join(" ");
const made = async () => [...(await shapes()).entries()].filter(([id]) => !id.startsWith("me1:")).map(([, s]) => s);

describe("copy, cut and paste on the board", () => {
  it("Mod+C puts the shapes and their words on the clipboard, and Mod+V puts copies in the middle of the view", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    const data: Clip = new Map();
    expect(await clipboard("copy", data)).toBe(true);
    expect(data.get("text/plain")).toBe("Rectangle\nRectangle");
    expect(said()).toContain("Copied 2 shapes.");
    expect((await shapes()).size).toBe(2);
    expect(await clipboard("paste", data)).toBe(true);
    // The view's middle is 360, 260: two shapes 300 wide together and 100 tall.
    expect((await made()).map((s) => [s.x, s.y]).sort()).toEqual([[210, 210], [410, 210]]);
    expect(label()).toBe("Canvas with 4 shapes, 2 selected");
    // One step back takes both off again.
    await key("z", { metaKey: true });
    expect((await shapes()).size).toBe(2);
  });

  it("still brings the shapes back when the clipboard kept only their words", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    const data: Clip = new Map();
    await clipboard("copy", data);
    const words: Clip = new Map([["text/plain", `${data.get("text/plain") ?? ""}\r\n`]]);
    expect(await clipboard("paste", words)).toBe(true);
    expect(await made()).toHaveLength(2);
  });

  it("Mod+X takes the shapes off the board, with Undo, and Mod+V brings them back", async () => {
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    const data: Clip = new Map();
    expect(await clipboard("cut", data)).toBe(true);
    expect((await shapes()).size).toBe(0);
    expect(el.textContent).toContain("Undo");
    await clipboard("paste", data);
    expect((await shapes()).size).toBe(2);
  });

  it("offers the copied shapes on the card of an empty board, beside its one main button", async () => {
    const card = () => [...el.querySelectorAll<HTMLButtonElement>(".first-run-go button")];
    await mount();
    stage().focus();
    await key("a", { metaKey: true });
    await clipboard("cut", new Map());
    expect(card().map((b) => b.textContent)).toEqual(["Add a sticky note", "Paste 2 shapes"]);
    expect(card().filter((b) => b.classList.contains("primary"))).toHaveLength(1);
    // The shapes it names, not whatever else is on the clipboard by now.
    await act(async () => { card()[1]?.click(); });
    await tick(60);
    expect(await shapes()).toHaveProperty("size", 2);
    expect(label()).toContain("2 selected");
    expect(document.activeElement).toBe(stage());
    await key("z", { metaKey: true });
    expect((await shapes()).size).toBe(0);
  });

  it("leaves the clipboard alone with nothing selected, and in a field", async () => {
    await mount();
    stage().focus();
    const data: Clip = new Map();
    expect(await clipboard("copy", data)).toBe(false);
    expect(data.size).toBe(0);
    await key("a", { metaKey: true });
    const field = document.createElement("input");
    document.body.append(field);
    expect(await clipboard("copy", data, field)).toBe(false);
    await clipboard("copy", data);
    expect(await clipboard("paste", data, field)).toBe(false);
    field.remove();
    expect((await shapes()).size).toBe(2);
  });

  it("puts plain words down as a text box, selected and not left open", async () => {
    await mount();
    stage().focus();
    expect(await clipboard("paste", new Map([["text/plain", "Ask the team\r\nabout Friday\n"]]))).toBe(true);
    const [box] = await made();
    expect(box).toMatchObject({ kind: "text", text: "Ask the team\nabout Friday", fill: "none" });
    expect(label()).toBe("Canvas with 3 shapes, 1 selected");
    expect(el.querySelector("textarea.text-edit")).toBeNull();
    expect(await clipboard("paste", new Map([["text/plain", "  \n"]]))).toBe(false);
  });

  it("offers the three as commands: copy and cut with a selection, paste always", async () => {
    await mount();
    const offered = (selection: string[], readOnly = false) => commands.available({ selection: selection as ShapeId[], readOnly, doc: new Map(), presenting: false }).map((c) => c.id).filter((id) => /^edit\.(copy|cut|paste)$/.test(id));
    expect(offered([])).toEqual(["edit.paste"]);
    expect(offered(["me1:1"])).toEqual(["edit.copy", "edit.cut", "edit.paste"]);
    expect(offered(["me1:1"], true)).toEqual(["edit.copy"]);
  });
});
