// @vitest-environment happy-dom
// The board's starting points and its calm toolbar (docs/apps/canvas.md, "Starting a board" and "The toolbar"): the empty
// board's first step and layouts, "Start from a layout…" later on, Undo and Redo as steady icon buttons, the zoom menu,
// and, on a narrow pane, every control that folds into More still reachable there, by the command menu and by key.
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
import { commands, menuRows as menuRowsOf } from "../src/commands";
import type { CanvasRoom } from "../src/collab";
import { validShape, type Shape } from "../src/model";
import { STARTERS } from "../src/starters";
import { menuRows, moreRow, openMenu, zoomRow } from "./fixtures/boardMenus";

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
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const open = async (seed: Record<string, Shape> = {}) => {
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  const ops = Object.entries(seed).map(([id, value]) => ({ op: "set" as const, id, value }));
  if (ops.length) await room.batch(ops);
  room.close();
  await act(async () => { render(<App />, el); });
  await tick(40);
};

beforeEach(() => {
  const kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
});
afterEach(() => { render(null, el); });


const canvasLabel = () => el.querySelector("canvas")?.getAttribute("aria-label") ?? "";
const barButton = (label: string) => el.querySelector<HTMLButtonElement>(`.bar button[aria-label="${label}"]`);
const press = async (b: Element | null | undefined) => { if (!b) throw new Error("no button"); await act(async () => { (b as HTMLElement).click(); }); await tick(60); };

describe("starting a board", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("adds a layout from the empty board as one step: selected, and one Undo takes it all away", async () => {
    await open();
    const cards = [...el.querySelectorAll<HTMLButtonElement>(".first-run [data-starter]")];
    expect(cards.map((c) => c.textContent)).toEqual(["Brainstorm", "Look back", "Flow chart", "User journey"]);
    await press(el.querySelector('[data-starter="brainstorm"]'));
    expect(canvasLabel()).toBe("Canvas with 7 shapes, 7 selected");
    await press(barButton("Undo"));
    expect(canvasLabel()).toBe("Canvas with 0 shapes");
    expect(barButton("Redo")?.disabled).toBe(false);
  });

  it("the first step puts a sticky note on the board, open for typing", async () => {
    await open();
    await press([...el.querySelectorAll<HTMLButtonElement>(".first-run button")].find((b) => b.textContent?.includes("Add a sticky note")));
    expect(canvasLabel()).toBe("Canvas with 1 shape, 1 selected");
    expect(el.querySelector("textarea.text-edit")).not.toBeNull();
  });

  it("a picked tool takes the card out of its way and says what it does, and Escape brings both back", async () => {
    await open();
    const key = (k: string, on: EventTarget = document.body) => act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await key("s");
    await vi.waitFor(() => expect(el.querySelector(".first-run")).toBeNull());
    expect(el.querySelector(".tool-hint")?.textContent).toBe("Click to add a sticky note, or drag to size it. Esc goes back to Select.");
    expect(el.querySelector(".canvas-app")?.getAttribute("data-tool")).toBe("sticky");
    await key("Escape", el.querySelector(".bar button") as Element);
    await vi.waitFor(() => expect(el.querySelector(".first-run:not([data-leaving])")).not.toBeNull());
    expect(el.querySelector(".tool-hint")).toBeNull();
    expect(el.querySelector(".canvas-app")?.getAttribute("data-tool")).toBe("select");
  });

  it("offers the layouts later too: More, then a dialog, and in the command menu", async () => {
    await open();
    await press(el.querySelector('[data-starter="flow"]'));
    await press(await moreRow("Start from a layout…", el));
    const dialog = document.querySelector('[role="dialog"][aria-label="Start from a layout"], [role="alertdialog"][aria-label="Start from a layout"]');
    expect(dialog).not.toBeNull();
    // The one used last is on top, and the picture beside the list is of the one picked.
    expect(dialog?.querySelector(".gallery-group h3")?.textContent).toBe("Used last");
    expect(dialog?.querySelector("[data-starter]")?.getAttribute("data-starter")).toBe("flow");
    await press(dialog?.querySelector('[data-starter="retro"]'));
    expect(canvasLabel()).toMatch(/^Canvas with 12 shapes/); // picked, not added yet
    expect(dialog?.querySelector(".gallery-look h3")?.textContent).toBe("Look back");
    await press([...(dialog?.querySelectorAll(".gallery-look button") ?? [])].find((b) => b.textContent === "Add to the board"));
    expect(document.querySelector(".canvas-gallery")).toBeNull();
    expect(canvasLabel()).toMatch(/^Canvas with 21 shapes, 3 selected/);
    await press(barButton("Undo"));
    expect(canvasLabel()).toMatch(/^Canvas with 12 shapes/);
    const ids = commands.list().map((c) => c.id);
    expect(ids).toContain("layout.pick");
    for (const id of ["brainstorm", "retro", "flow", "journey", "roadmap", "week"]) expect(ids).toContain(`layout.add:${id}`);
    // Each is found by what is typed; with nothing typed only the first few are listed.
    const labels = (q: string) => menuRowsOf(commands.list(), q).map((r) => r.command.label);
    expect(labels("")).not.toContain("Add layout: Roadmap");
    expect(labels("roadmap")).toContain("Add layout: Roadmap");
    // Another word for a layout never puts it before what a command is called.
    const plain = labels("table"), first = plain.findIndex((l) => l.startsWith("Add layout: "));
    expect(first).toBeGreaterThan(plain.findIndex((l) => /table/i.test(l)));
  });

  it("the gallery narrows by group and by words, and is worked with the keys", async () => {
    await open();
    await press([...el.querySelectorAll(".first-run button")].find((b) => b.textContent === `All ${STARTERS.length} layouts…`));
    const dialog = document.querySelector(".canvas-gallery") as HTMLElement, cards = () => [...dialog.querySelectorAll<HTMLElement>("[data-card]")], picked = () => dialog.querySelector(".gallery-look h3")?.textContent;
    const key = (k: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    expect(cards()).toHaveLength(STARTERS.length);
    await press([...dialog.querySelectorAll(".gallery-views button")].find((b) => b.textContent === "Research"));
    expect(cards()).toHaveLength(STARTERS.filter((s) => s.group === "research").length);
    await press([...dialog.querySelectorAll(".gallery-views button")].find((b) => b.textContent === "All layouts"));
    const search = dialog.querySelector("input") as HTMLInputElement;
    const type = async (t: string) => { await act(async () => { search.value = t; search.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
    await type("zzz");
    expect(cards()).toHaveLength(0);
    expect(dialog.textContent).toContain("No layout has these words");
    await type("decision");
    expect(dialog.querySelector('[role="status"]')?.textContent).toMatch(/^\d layouts found$/);
    search.focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(cards()[0]);
    const first = picked();
    await key("ArrowRight");
    expect(document.activeElement).toBe(cards()[1]);
    expect(picked()).not.toBe(first);
    expect(cards().filter((c) => c.tabIndex === 0)).toHaveLength(1);
    await key("Enter");
    await tick(60);
    expect(document.querySelector(".canvas-gallery")).toBeNull();
    expect(canvasLabel()).not.toBe("Canvas with 0 shapes");
  });

  it("on a narrow pane a card opens its picture over the list, with a way back", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {} }));
    await open();
    await press([...el.querySelectorAll(".first-run button")].find((b) => b.textContent?.endsWith("layouts…") && b.textContent.startsWith("All")));
    const dialog = document.querySelector(".canvas-gallery") as HTMLElement, button = (t: string) => [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
    expect(dialog.querySelector(".gallery-look")).toBeNull();
    await press(dialog.querySelector('[data-starter="roadmap"]'));
    expect(dialog.querySelector(".gallery-look h3")?.textContent).toBe("Roadmap");
    expect(dialog.querySelector("[data-card]")).toBeNull();
    await press(button("All layouts"));
    expect(dialog.querySelector(".gallery-look")).toBeNull();
    await press(dialog.querySelector('[data-starter="roadmap"]'));
    await press(button("Add to the board"));
    expect(canvasLabel()).toMatch(/^Canvas with 17 shapes/);
  });
});

describe("the toolbar", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("keeps Undo and Redo in place as icon buttons whose tooltips name the key", async () => {
    await open();
    const undo = barButton("Undo"), redo = barButton("Redo");
    expect(undo?.disabled).toBe(true);
    expect(redo?.disabled, "Redo is greyed out, not hidden").toBe(true);
    expect(undo?.title).toMatch(/Undo.*Z/);
    expect(redo?.title).toMatch(/Redo.*Z/);
    // Each tool tab names its key in its tooltip.
    for (const t of el.querySelectorAll(".bar [role=tab] .tool-tab")) expect(t.getAttribute("title")).toMatch(/\([A-Z]\)$/);
  });

  it("opens the zoom figure as a menu: fit, 100%, the selection, in and out", async () => {
    await open();
    await press(el.querySelector('[data-starter="flow"]'));
    const zoom = el.querySelector<HTMLButtonElement>('.bar button[aria-label^="Zoom, now"]');
    expect(zoom?.getAttribute("aria-haspopup")).toBe("menu");
    expect(await zoomRow("Zoom to fit", el)).not.toBeNull();
    expect(menuRows("Zoom").map((r) => r.querySelector(".t")?.textContent?.trim())).toEqual(["Zoom to fit", "Zoom to 100%", "Zoom to selection", "Zoom in", "Zoom out"]);
  });

  it("shows Copy link beside Delete while something is selected", async () => {
    await open();
    await press(el.querySelector('[data-starter="brainstorm"]'));
    const group = el.querySelector('.bar .sel-group');
    expect([...(group?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Delete", "Arrange", "Copy link to selection"]);
    // One named group for a screen reader: a fieldset (role group) called "Selection".
    expect(group?.tagName).toBe("FIELDSET");
    expect(group?.getAttribute("aria-label")).toBe("Selection");
  });

  it("on a narrow pane, folds Comments and the zoom into More, floats the selection's actions, and loses nothing", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {} }));
    await open();
    expect(el.querySelector(".bar")?.hasAttribute("data-narrow")).toBe(true);
    expect(el.querySelector('.bar button[aria-label^="Zoom, now"]')).toBeNull();
    expect(el.querySelector('.bar button[aria-label^="Comments"]')).toBeNull();
    // The tools keep their names for screen readers and tooltips.
    expect([...el.querySelectorAll(".bar [role=tab]")].map((t) => t.textContent)).toEqual(["Select", "Rectangle", "Text", "Sticky note", "Connector", "Draw"]);
    expect(await moreRow("Comments", el)).not.toBeNull();
    expect(await moreRow("Zoom to fit", el)).not.toBeNull();
    expect(await moreRow("Zoom in", el)).not.toBeNull();
    const more = openMenu("More");
    if (more) await act(async () => { more.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await tick();
    await press(el.querySelector('[data-starter="flow"]'));
    expect(el.querySelector('.bar .sel-group')).toBeNull();
    expect(el.querySelector('.stage .sel-float button[aria-label="Delete"]')).not.toBeNull();
    expect(el.querySelector('.stage fieldset.sel-float')?.getAttribute("aria-label")).toBe("Selection");
    // The command menu keeps every one of them.
    const labels = commands.list().map((c) => c.label);
    for (const l of ["Zoom to fit", "Zoom in", "Zoom out", "Copy link to selection", "Delete selection", "Undo", "Redo"]) expect(labels).toContain(l);
  });
});
