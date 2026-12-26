// @vitest-environment happy-dom
// Layers: a row is renamed where it is (LayerRename.tsx), and a right-click on it opens the board's own menu for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {}, get kv() { return mocks.kv; },
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle: () => () => {},
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape as Shape } from "../src/model";
import { boardAction, closeMenus, menuRows, openMenu, rowLabel } from "./fixtures/boardMenus";
import { connector } from "./fixtures/boards";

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
  mocks.kv = kv;
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.setTitle = vi.fn();
  const shared = await room("canvas");
  await shared.batch([{ op: "set", id: "me1:1", value: rect() }, { op: "set", id: "me1:2", value: rect({ x: 200, text: "Second" }) },
    { op: "set", id: "me1:3", value: rect({ kind: "frame", x: 400, parent: { id: "root", pos: "W" } }) }, { op: "set", id: "me1:4", value: rect({ x: 600, text: "Two\nlines", parent: { id: "root", pos: "X" } }) },
    { op: "set", id: "me1:5", value: rect({ kind: "text", x: 800, text: "Loose", parent: { id: "root", pos: "Y" } }) }, { op: "set", id: "me1:6", value: connector({ parent: { id: "root", pos: "Z" }, from: { shape: "me1:1", side: "auto" }, to: { shape: "me1:2", side: "auto" } }) as unknown as Shape }]);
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

const row = (id: string) => el.querySelector<HTMLButtonElement>(`ul.layers button[data-layer-id="${id}"]`);
const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`no ${what}`); return v; };
const field = () => el.querySelector<HTMLInputElement>("ul.layers input.layer-rename");
const type = async (text: string) => { const f = need(field(), "field"); await act(async () => { f.value = text; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
const twice = async (id: string) => { await act(async () => { need(row(id), id).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })); }); await tick(); };
const words = async (id: string) => (await shapes()).get(id)?.text;
const layers = async () => { await mount(); await boardAction("Layers", el); await tick(); };
const rightClick = async (id: string) => {
  const e = new MouseEvent("contextmenu", { clientX: 700, clientY: 90, button: 2, bubbles: true, cancelable: true }), b = need(row(id), id);
  await act(async () => { b.focus(); b.dispatchEvent(e); });
  await tick();
  return e.defaultPrevented;
};
const labels = () => menuRows("Selected shapes").map(rowLabel);
const choose = async (label: string) => { const r = need(menuRows("Selected shapes").find((b) => rowLabel(b) === label), label); await act(async () => { r.click(); }); await tick(60); };

/** How many times the board drew the faint outline of a shape pointed at (render.ts `UNDER_ALPHA`, then its line's width) while `run` went on. */
const outlined = async (run: () => Promise<void>): Promise<number> => {
  let n = 0, faint = false;
  const was = HTMLCanvasElement.prototype.getContext;
  const g = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: (_t, k, v) => { if (faint && k === "lineWidth") n++; faint = k === "globalAlpha" && v === 0.35; return true; } });
  HTMLCanvasElement.prototype.getContext = (() => g) as unknown as typeof was;
  try { await run(); await tick(60); } finally { HTMLCanvasElement.prototype.getContext = was; }
  return n;
};
const over = (on: Element, type = "pointerover", pointerType = "mouse") => act(async () => { on.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType })); });

describe("a row of Layers", () => {
  it("outlines its shape on the board while it is pointed at or has the keyboard, and not under a finger", async () => {
    await layers();
    const list = need(el.querySelector("ul.layers"), "list"), first = need(row("me1:1"), "row"), second = need(row("me1:2"), "row");
    expect(await outlined(async () => { await over(first, "pointerover", "touch"); })).toBe(0);
    expect(await outlined(() => over(first))).toBeGreaterThan(0);
    expect(await outlined(() => over(list, "pointerleave"))).toBe(0);
    expect(await outlined(async () => { await act(async () => { second.focus(); }); })).toBeGreaterThan(0);
    expect(await outlined(async () => { await act(async () => { second.blur(); }); })).toBe(0);
  });

  afterEach(closeMenus);

  it("takes a frame's name on a double-click, kept as one line, and hands the row the keyboard back", async () => {
    await layers();
    await twice("me1:3");
    expect(document.activeElement).toBe(field());
    expect(field()?.getAttribute("aria-label")).toBe("Name of the frame");
    await type("  Next   week ");
    await key("Enter", {}, need(field(), "field"));
    expect(await words("me1:3")).toBe("Next week");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(row("me1:3"));
    expect(row("me1:3")?.textContent).toContain("Next week");
    await key("z", { metaKey: true });
    expect(await words("me1:3")).toBeUndefined();
  });

  it("is named from the keyboard with F2, keeps the words on a press elsewhere, and leaves them on Escape", async () => {
    await layers();
    await key("F2", {}, need(row("me1:2"), "row"));
    expect(field()?.value).toBe("Second");
    await type("Third");
    await key("Escape", {}, need(field(), "field"));
    expect(await words("me1:2")).toBe("Second");
    expect(document.activeElement).toBe(row("me1:2"));
    await key("F2", {}, need(row("me1:2"), "row"));
    await type("Third");
    await act(async () => { field()?.blur(); });
    await tick();
    expect(await words("me1:2")).toBe("Third");
  });

  it("labels a line, and an emptied text box stays on the board", async () => {
    await layers();
    await twice("me1:6");
    expect(field()?.getAttribute("aria-label")).toBe("Label of the connector");
    await type("yes");
    await key("Enter", {}, need(field(), "field"));
    expect(await words("me1:6")).toBe("yes");
    await twice("me1:5");
    await type("");
    await key("Enter", {}, need(field(), "field"));
    expect(await words("me1:5")).toBe("Loose");
  });

  it("opens words over several lines on the board, where there is room for them", async () => {
    await layers();
    await twice("me1:4");
    expect(field()).toBeNull();
    expect(el.querySelector<HTMLTextAreaElement>("textarea.text-edit")?.value).toBe("Two\nlines");
  });

  it("opens the board's menu on a right-click, picks the row first, and renames in the row from there", async () => {
    await layers();
    expect(await rightClick("me1:3")).toBe(true);
    expect(row("me1:3")?.getAttribute("aria-pressed")).toBe("true");
    expect(labels()).toEqual(["Name this frame", "Cut", "Copy", "Paste", "Duplicate", "Bring to front", "Send to back", "Copy link to this frame", "Delete", "More…"]);
    await choose("Name this frame");
    expect(openMenu("Selected shapes")).toBeNull();
    expect(document.activeElement).toBe(field());
    await type("Plan");
    await key("Enter", {}, need(field(), "field"));
    expect(await words("me1:3")).toBe("Plan");
  });

  it("keeps a selection the row is part of, and opens the menu from the keyboard", async () => {
    await layers();
    await act(async () => { need(row("me1:1"), "row").click(); });
    await act(async () => { need(row("me1:2"), "row").dispatchEvent(new MouseEvent("click", { shiftKey: true, bubbles: true })); });
    await key("F10", { shiftKey: true }, need(row("me1:2"), "row"));
    expect(stage().getAttribute("aria-label")).toContain("2 selected");
    await choose("Delete");
    expect([...(await shapes()).keys()].sort()).toEqual(["me1:3", "me1:4", "me1:5"]);
  });
});

describe("a frame's fold", () => {
  const fold = () => el.querySelector<HTMLButtonElement>('ul.layers [data-layer-fold="me1:3"]');
  const press = async () => { await act(async () => { need(fold(), "fold").click(); }); await tick(); };
  const listed = () => [...el.querySelectorAll<HTMLButtonElement>("ul.layers button[data-layer-id]")].map((b) => b.dataset.layerId);
  beforeEach(async () => {
    const shared = await room("canvas");
    await shared.batch([{ op: "set", id: "me1:7", value: rect({ x: 400, text: "Inside", parent: { id: "me1:3", pos: "V" } }) }, { op: "set", id: "me1:8", value: rect({ x: 400, text: "Also inside", parent: { id: "me1:3", pos: "W" } }) }]);
    shared.close();
  });

  it("puts a frame above what it holds, folds that away, and is remembered on this device", async () => {
    await layers();
    expect(listed().slice(3, 6)).toEqual(["me1:3", "me1:8", "me1:7"]);
    expect(fold()?.getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelectorAll("[data-layer-fold]")).toHaveLength(1);
    await press();
    expect(listed()).not.toContain("me1:7");
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    expect(fold()?.getAttribute("aria-label")).toContain("2 layers inside");
    expect(fold()?.textContent).toBe("2");
    render(null, el);
    await layers();
    await vi.waitFor(() => expect(listed()).not.toContain("me1:7"));
    await press();
    expect(listed()).toContain("me1:7");
  });

  it("opens by itself for a selection inside, and a search looks inside without opening it for good", async () => {
    await layers();
    await press();
    const find = need(el.querySelector<HTMLInputElement>(".layers-find input"), "search");
    const search = async (text: string) => { await act(async () => { find.value = text; find.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(); };
    await search("also");
    expect(listed()).toEqual(["me1:8"]);
    await search("");
    expect(listed()).not.toContain("me1:8");
    // Everything selected: the frame itself is, so nothing inside it is being looked for.
    await key("a", { metaKey: true });
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    // A press on the shape inside, on the board (its view starts at -40, -40).
    await key("Escape");
    await act(async () => { for (const type of ["pointerdown", "pointerup"]) stage().dispatchEvent(new PointerEvent(type, { clientX: 460, clientY: 60, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
    await tick();
    expect(row("me1:8")?.getAttribute("aria-pressed")).toBe("true");
    // Folded by hand with the selection inside, it stays folded.
    await press();
    expect(listed()).not.toContain("me1:8");
  });

  it("folds or opens every frame from the small menu, which is there only when a frame holds something", async () => {
    await layers();
    const more = need(el.querySelector<HTMLElement>('.layers-find button[aria-label="Fold or open frames"]'), "menu button");
    const choose = async (label: string) => { await act(async () => { more.click(); }); await tick(); const r = need(menuRows("Fold or open frames").find((b) => rowLabel(b) === label), label); expect(r.getAttribute("aria-disabled") === "true" || (r as HTMLButtonElement).disabled).toBe(false); await act(async () => { r.click(); }); await tick(); };
    await choose("Fold all");
    expect(listed()).not.toContain("me1:7");
    await choose("Open all");
    expect(listed()).toContain("me1:7");
    for (const [id, shiftKey] of [["me1:7", false], ["me1:8", true]] as const) await act(async () => { need(row(id), id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey })); });
    await key("Delete");
    await vi.waitFor(() => expect(el.querySelector('.layers-find button[aria-label="Fold or open frames"]')).toBeNull());
  });

  it("is gone through with the arrow keys, and nothing on the board moves", async () => {
    await layers();
    const at = () => (document.activeElement as HTMLElement).dataset.layerId;
    const go = (k: string, o: KeyboardEventInit = {}) => key(k, o, document.activeElement as HTMLElement);
    const before = JSON.stringify([...(await shapes())]);
    await act(async () => { need(row("me1:4"), "row").focus(); });
    expect(await go("ArrowDown")).toBe(true);
    expect(at()).toBe("me1:3");
    // Right goes into an open frame, Left back to it, then folds it; Right opens it again.
    await go("ArrowRight");
    expect(at()).toBe("me1:8");
    await go("ArrowLeft");
    expect([at(), listed().includes("me1:8")]).toEqual(["me1:3", true]);
    await go("ArrowLeft");
    expect([at(), listed().includes("me1:8")]).toEqual(["me1:3", false]);
    await go("ArrowRight");
    expect([at(), listed().includes("me1:8")]).toEqual(["me1:3", true]);
    await go("End");
    expect(at()).toBe(listed().at(-1));
    await go("Home");
    expect(at()).toBe(listed()[0]);
    expect(await go("ArrowUp")).toBe(true);
    expect(at()).toBe(listed()[0]);
    expect(JSON.stringify([...(await shapes())])).toBe(before);
  });

  it("is one Tab stop, and Shift with the arrows selects the rows it passes", async () => {
    await layers();
    const stops = () => [...el.querySelectorAll<HTMLButtonElement>("ul.layers button[data-layer-id]")].filter((b) => b.tabIndex === 0).map((b) => b.dataset.layerId);
    expect(stops()).toEqual([listed()[0]]);
    await act(async () => { need(row("me1:3"), "row").focus(); });
    await tick();
    expect(stops()).toEqual(["me1:3"]);
    await key("ArrowDown", { shiftKey: true }, need(row("me1:3"), "row"));
    await key("ArrowDown", { shiftKey: true }, document.activeElement as HTMLElement);
    expect(listed().filter((id) => row(need(id, "id"))?.getAttribute("aria-pressed") === "true")).toEqual(["me1:3", "me1:8", "me1:7"]);
    expect(stops()).toEqual(["me1:7"]);
  });

  it("moves a row with Alt+Up and Alt+Down, into a frame and out again, keeps the keyboard on it, and says where it went", async () => {
    await layers();
    const alt = (k: string, to = document.activeElement as HTMLElement) => key(k, { altKey: true }, to);
    const parents = async () => (await shapes()).get("me1:4")?.parent.id;
    expect(listed().slice(2, 6)).toEqual(["me1:4", "me1:3", "me1:8", "me1:7"]);
    await act(async () => { need(row("me1:4"), "row").focus(); });
    expect(await alt("ArrowDown")).toBe(true);
    expect(listed().slice(2, 6)).toEqual(["me1:3", "me1:4", "me1:8", "me1:7"]);
    expect(await parents()).toBe("me1:3");
    expect((document.activeElement as HTMLElement).dataset.layerId).toBe("me1:4");
    expect(row("me1:4")?.getAttribute("aria-pressed")).toBe("true");
    expect(el.textContent).toContain("put in Frame 1.");
    await alt("ArrowUp");
    expect(listed().slice(2, 6)).toEqual(["me1:4", "me1:3", "me1:8", "me1:7"]);
    expect(await parents()).toBe("root");
    expect((document.activeElement as HTMLElement).dataset.layerId).toBe("me1:4");
    // One undo step each.
    await key("z", { metaKey: true });
    expect(await parents()).toBe("me1:3");
  });

  describe("dragging a row", () => {
    const list = () => need(el.querySelector<HTMLElement>("ul.layers"), "list");
    const H = 30;
    let was: typeof HTMLElement.prototype.getBoundingClientRect;
    beforeEach(() => {
      was = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        if (this.matches("ul.layers")) return new DOMRect(0, 0, 220, 600);
        const li = this.closest("li[data-flip-key]");
        return li ? new DOMRect(0, [...list().querySelectorAll("li[data-flip-key]")].indexOf(li) * H, 220, H) : was.call(this);
      };
    });
    afterEach(() => { HTMLElement.prototype.getBoundingClientRect = was; });
    const send = (type: string, on: Element, y: number, o: PointerEventInit = {}) => act(async () => { on.dispatchEvent(new PointerEvent(type, { clientX: 80, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 7, pointerType: "mouse", bubbles: true, cancelable: true, ...o })); });
    const yOf = (id: string, part = 0.5) => (listed().indexOf(id) + part) * H;
    const marked = () => [...list().querySelectorAll<HTMLElement>("li[data-drop]")].map((li) => `${li.dataset.flipKey} ${li.dataset.drop}`);

    it("shows a line where it will land, lands there, and the release picks nothing else", async () => {
      await layers();
      const from = need(row("me1:5"), "row");
      await send("pointerdown", from, yOf("me1:5"));
      await send("pointermove", list(), yOf("me1:5") + 2);
      expect(list().hasAttribute("data-dragging")).toBe(false);
      await send("pointermove", list(), yOf("me1:2", 0.8));
      expect(marked()).toEqual(["me1:2 below"]);
      expect(from.closest("li")?.hasAttribute("data-held")).toBe(true);
      await send("pointerup", list(), yOf("me1:2", 0.8));
      await act(async () => { need(row("me1:2"), "row").click(); });
      await tick();
      expect(marked()).toEqual([]);
      expect(list().querySelector("[data-held]")).toBeNull();
      expect(listed().indexOf("me1:5")).toBe(listed().indexOf("me1:2") + 1);
      expect(row("me1:5")?.getAttribute("aria-pressed")).toBe("true");
      expect(row("me1:2")?.getAttribute("aria-pressed")).toBe("false");
    });

    it("goes into a frame in the middle of its row, and Escape leaves everything as it was", async () => {
      await layers();
      const before = listed();
      await send("pointerdown", need(row("me1:5"), "row"), yOf("me1:5"));
      await send("pointermove", list(), yOf("me1:3"));
      expect(marked()).toEqual(["me1:3 in"]);
      await key("Escape", {}, list());
      expect(marked()).toEqual([]);
      await send("pointerup", list(), yOf("me1:3"));
      expect(listed()).toEqual(before);
      await tick();
      await send("pointerdown", need(row("me1:5"), "row"), yOf("me1:5"));
      await send("pointermove", list(), yOf("me1:3"));
      await send("pointerup", list(), yOf("me1:3"));
      await tick();
      expect((await shapes()).get("me1:5")?.parent.id).toBe("me1:3");
    });

    it("starts afresh after a press that was let go outside the list", async () => {
      await layers();
      await send("pointerdown", need(row("me1:5"), "row"), yOf("me1:5"));
      await send("pointerdown", need(row("me1:4"), "row"), yOf("me1:4"));
      await send("pointermove", list(), yOf("me1:3"));
      expect(row("me1:4")?.closest("li")?.hasAttribute("data-held")).toBe(true);
      expect(row("me1:5")?.closest("li")?.hasAttribute("data-held")).toBe(false);
      await send("pointercancel", list(), yOf("me1:3"));
      expect(marked()).toEqual([]);
    });

    it("leaves a finger to scroll the list", async () => {
      await layers();
      await send("pointerdown", need(row("me1:5"), "row"), yOf("me1:5"), { pointerType: "touch" });
      await send("pointermove", list(), yOf("me1:2"), { pointerType: "touch" });
      expect(marked()).toEqual([]);
    });
  });

  it("is reached from the search with Down", async () => {
    await layers();
    const find = need(el.querySelector<HTMLInputElement>(".layers-find input"), "search");
    await act(async () => { find.focus(); });
    await key("ArrowDown", {}, find);
    expect((document.activeElement as HTMLElement).dataset.layerId).toBe(listed()[0]);
  });
});

describe("Layers from the keyboard", () => {
  const at = () => (document.activeElement as HTMLElement | null)?.dataset.layerId;

  it("takes the keyboard when it was opened from there, on its first row", async () => {
    await mount();
    await key("Tab");
    await boardAction("Layers", el);
    await tick(80);
    expect(need(at(), "a focused row")).toBe(el.querySelector<HTMLElement>("ul.layers button[data-layer-id]")?.dataset.layerId);
  });

  it("starts at the shape that is picked", async () => {
    await mount();
    await key("a", { ctrlKey: true });
    await key("Escape");
    await boardAction("Layers", el);
    await tick(80);
    await act(async () => { need(row("me1:2"), "row").click(); });
    await boardAction("Layers", el);
    await tick(400);
    await key("Tab");
    await boardAction("Layers", el);
    await tick(120);
    expect(at()).toBe("me1:2");
    await boardAction("Layers", el);
    await tick(400);
    await act(async () => { stage().focus(); stage().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); stage().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await boardAction("Layers", el);
    await tick(120);
    expect(at()).toBeUndefined();
  });
});

describe("the lock and the eye of a row", () => {
  const mark = (id: string, what: string) => need(row(id)?.closest("li")?.querySelector<HTMLButtonElement>(`[data-layer-mark="${what}"]`), `${what} of ${id}`);
  const press = async (id: string, what: string) => { await act(async () => { mark(id, what).click(); }); await tick(60); };
  /** The board is seen from -40, -40 at 100%: client = board + 40. */
  const click = async (x: number, y: number) => {
    for (const type of ["pointerdown", "pointerup"]) await act(async () => { stage().dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
    await tick();
  };
  const picked = () => [...el.querySelectorAll<HTMLElement>("ul.layers button[aria-pressed=true]")].map((b) => b.dataset.layerId);

  it("a locked shape is passed by when pressed on the board, still picked in Layers, and free again once unlocked", async () => {
    await layers();
    expect(mark("me1:2", "locked").getAttribute("aria-label")).toBe("Lock Rectangle: Second");
    expect(mark("me1:2", "locked").querySelector(".open-lock")).not.toBeNull();
    await press("me1:2", "locked");
    await vi.waitFor(async () => { expect((await shapes()).get("me1:2")).toMatchObject({ locked: true, text: "Second" }); });
    expect(mark("me1:2", "locked").getAttribute("aria-label")).toBe("Unlock Rectangle: Second");
    expect(mark("me1:2", "locked").querySelector("svg:not(.open-lock)")).not.toBeNull();
    expect(need(row("me1:2"), "row").textContent).toContain("locked");
    await click(250, 50);
    expect(picked()).toEqual([]);
    await act(async () => { need(row("me1:2"), "row").click(); });
    expect(picked()).toEqual(["me1:2"]);
    // The arrow keys do not move it either.
    await key("ArrowRight");
    expect((await shapes()).get("me1:2")?.x).toBe(200);
    await press("me1:2", "locked");
    await vi.waitFor(async () => { expect((await shapes()).get("me1:2")).not.toHaveProperty("locked"); });
    await click(50, 50);
    await click(250, 50);
    expect(picked()).toEqual(["me1:2"]);
  });

  it("the keys leave a locked shape alone and one line says so, and Delete takes only the others", async () => {
    await layers();
    await press("me1:2", "locked");
    await vi.waitFor(async () => { expect((await shapes()).get("me1:2")).toMatchObject({ locked: true }); });
    const says = () => [...el.querySelectorAll(".toast-wrap:not([data-leaving]) .mini-toast")].map((t) => t.textContent ?? "").join("|");
    await act(async () => { need(row("me1:2"), "row").click(); });
    await key("Delete");
    await vi.waitFor(() => expect(says()).toContain("1 locked shape stayed. Unlock it in Layers first."));
    await key("ArrowRight", { ctrlKey: true, shiftKey: true });
    await key("[");
    expect((await shapes()).get("me1:2")).toEqual({ ...(await shapes()).get("me1:2"), x: 200, w: 100, locked: true });
    // Both picked: the free one goes, the locked one is still there and still picked, and Undo is offered with the count.
    await click(50, 50);
    await act(async () => { need(row("me1:2"), "row").dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    expect(picked().sort()).toEqual(["me1:1", "me1:2"]);
    await key("Delete");
    await vi.waitFor(async () => { expect([...(await shapes()).keys()]).not.toContain("me1:1"); });
    expect((await shapes()).has("me1:2")).toBe(true);
    await vi.waitFor(() => expect(says()).toContain("Deleted 1 shape. 1 locked shape stayed."));
    expect(says()).toContain("Undo");
    expect(picked()).toEqual(["me1:2"]);
  });

  it("a hidden shape and the line joined to it leave the board; Layers says so, and one Undo brings them back", async () => {
    await layers();
    await act(async () => { need(row("me1:2"), "row").click(); });
    await press("me1:2", "hidden");
    await vi.waitFor(async () => { expect((await shapes()).get("me1:2")).toMatchObject({ hidden: true }); });
    expect(picked()).toEqual([]);
    expect(need(row("me1:2"), "row").textContent).toContain("hidden");
    expect(need(row("me1:6"), "line").closest("li")?.dataset.off).toBe("");
    expect(mark("me1:2", "hidden").title).toContain("not drawn or exported");
    await click(250, 50);
    expect(picked()).toEqual([]);
    await key("a", { ctrlKey: true });
    expect(picked()).not.toContain("me1:2");
    expect(picked()).toContain("me1:1");
    await key("z", { ctrlKey: true });
    await vi.waitFor(async () => { expect((await shapes()).get("me1:2")).not.toHaveProperty("hidden"); });
  });

  it("says how many are hidden above the list, and Show all brings them back in one step", async () => {
    await layers();
    const line = () => el.querySelector(".layers-hidden");
    expect(line()).toBeNull();
    for (const id of ["me1:1", "me1:2"]) { await press(id, "hidden"); }
    await vi.waitFor(() => expect(line()?.querySelector("span")?.textContent).toBe("2 hidden"));
    const all = need(line()?.querySelector<HTMLButtonElement>("button"), "Show all");
    await act(async () => { all.focus(); all.click(); });
    await vi.waitFor(async () => { expect([...(await shapes()).values()].some((s) => "hidden" in s)).toBe(false); });
    expect(line()).toBeNull();
    expect((document.activeElement as HTMLElement).dataset.layerId).toBeDefined();
    await key("z", { ctrlKey: true });
    await vi.waitFor(() => expect(line()?.querySelector("span")?.textContent).toBe("2 hidden"));
  });

  it("the arrow keys still go from row to row, and Tab reaches the lock and the eye of the row they are on alone", async () => {
    await layers();
    const stops = () => [...el.querySelectorAll<HTMLElement>("ul.layers button")].filter((b) => b.tabIndex === 0).map((b) => b.dataset.layerId ?? b.dataset.layerMark);
    const top = need(el.querySelector<HTMLButtonElement>("ul.layers button[data-layer-id]"), "row");
    await act(async () => { top.focus(); });
    expect(stops()).toEqual([top.dataset.layerId, "locked", "hidden"]);
    await key("ArrowDown", {}, mark(top.dataset.layerId as string, "hidden"));
    expect((document.activeElement as HTMLElement).dataset.layerId).toBeDefined();
    expect(document.activeElement).not.toBe(top);
  });
});
