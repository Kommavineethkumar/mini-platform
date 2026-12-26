// @vitest-environment happy-dom
// The board as a prototype in the real Canvas: linking from the panel and by dragging the handle, the start, what does not add up, and
// playing it with links, keys, Back and Start again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabRole, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), commands: [] as ((c: { name: string; args?: unknown }) => void)[] }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get context() { return { workspace: "ws_1" }; }, settings: {}, view: { params: {} }, handle, duplicate: real.makeDuplicate(handle),
      on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
      ui: { setTitle: () => {}, toast: (...a: unknown[]) => mocks.toast(...a) }, activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { commands } from "../src/commands";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { linkOf } from "../src/prototype";
import { boardAction, closeMenus } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;


const ASHA = { id: "usr_asha", name: "Asha" };
const HOME = "s1:1" as ShapeId, LIST = "s1:2" as ShapeId, LAST = "s1:3" as ShapeId, OPEN = "s1:4" as ShapeId, ROW = "s1:5" as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "neutral", stroke: "neutral", ...o });
/** Every place is on the board: Canvas moves a board of this age to places inside frames as it opens. */
const SEED: [ShapeId, Shape][] = [
  [HOME, shape({ kind: "frame", w: 240, h: 160, text: "Home" })], [LIST, shape({ kind: "frame", x: 300, w: 240, h: 160, text: "List", parent: { id: "root", pos: "b" } })], [LAST, shape({ kind: "frame", x: 0, y: 260, w: 240, h: 160, text: "Thanks", parent: { id: "root", pos: "c" } })],
  [OPEN, shape({ parent: { id: HOME, pos: "a" }, x: 20, y: 20, text: "Open the list" })], [ROW, shape({ parent: { id: LIST, pos: "a" }, x: 320, y: 20, text: "First row" })],
];
const el = document.createElement("div");
document.body.append(el);
let net: ReturnType<typeof relay>;
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const board = () => fakeCollab(teamScope("member", ASHA), net).collab.room<Shape, never>("canvas");
const seedBoard = async () => { const r = await board(); await r.batch(SEED.map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 }))); r.close(); };
const mount = async (role: CollabRole = "member") => {
  const device = fakeCollab(teamScope(role), net);
  mocks.collab = device.collab; mocks.kv = device.kv;
  await act(async () => { render(<App />, el); });
  await tick(100);
};
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
const press = async (b: Element | null | undefined, what = "that") => { if (!b) throw new Error(`no ${what}`); await act(async () => { (b as HTMLElement).click(); }); await tick(60); };
const down = async (x: number, y: number, o: MouseEventInit = {}) => { await act(async () => {
  for (const type of ["pointerdown", "pointerup"]) { const e = new MouseEvent(type, { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true, button: 0, ...o }); Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: "mouse" } }); canvas().dispatchEvent(e); }
}); await tick(); };
const run = async (id: string) => { const c = commands.list().find((x) => x.id === id); if (!c) throw new Error(`no command ${id}`); await act(async () => { await c.run({ selection: [], readOnly: false, doc: new Map(), presenting: false }); }); await tick(60); };
const button = (root: ParentNode | null | undefined, words: string) => [...(root?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);
const shapes = () => [...net.entries].filter(([, e]) => !e.tomb).map(([id, e]) => [id as ShapeId, e.value as BoxShape] as const);
const at = (id: ShapeId) => shapes().find(([k]) => k === id)?.[1];
const eventually = (f: () => void) => vi.waitFor(async () => { await tick(60); f(); }, { timeout: 6000, interval: 20 });

beforeEach(() => { net = relay(); mocks.toast.mockReset(); mocks.commands = []; });
afterEach(async () => { await closeMenus(); await act(async () => { render(null, el); }); });

const pane = () => el.querySelector<HTMLElement>(".proto-pane"), play = () => el.querySelector<HTMLElement>(".proto-play");
const link = (id: ShapeId) => linkOf(at(id));
const choose = async (label: string, value: string) => {
  const field = [...(pane()?.querySelectorAll("label") ?? [])].find((l) => l.textContent?.startsWith(label)), s = field && document.getElementById(field.htmlFor) as HTMLSelectElement | null;
  if (!s) throw new Error(`no ${label}`);
  await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await tick(60);
};
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(60); };
const screen = () => play()?.querySelector(".canvas-present-title")?.textContent;
const spot = (words: string) => [...(play()?.querySelectorAll<HTMLButtonElement>(".proto-spot") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith(words));
const seedLinks = async () => { const r = await board(); for (const [id, to, more] of [[OPEN, LIST, {}], [ROW, LAST, { on: "key", key: "n" }]] as const) { const was = r.get(id)?.value; if (was) await r.patch(id, { proto: { v: 1, to, on: "press", how: "none", ...more } } as Partial<Shape>, was); } r.close(); };

it("links a shape from the panel, with how it is set off and how the screen changes, and Undo takes it back", async () => {
  await seedBoard();
  await mount();
  await boardAction("Prototype", el);
  await tick(60);
  expect(pane()?.textContent).toContain("Select a shape on a frame");
  await down(60, 40);
  await choose("Goes to", LIST);
  expect(link(OPEN)).toMatchObject({ to: LIST, on: "press", how: "slide", from: "right" });
  expect(el.querySelectorAll(".proto-line")).toHaveLength(1);
  await choose("When", "key");
  await choose("Screen change", "fade");
  expect(link(OPEN)).toEqual({ v: 1, to: LIST, on: "key", key: "Enter", how: "fade", ms: 320 });
  expect(pane()?.textContent).toContain("Cannot be reached");
  await press([...(pane()?.querySelectorAll(".part-change") ?? [])].find((b) => b.textContent?.startsWith("Thanks")), "the lost frame");
  expect(canvas().getAttribute("aria-label")).toContain("1 selected");
  await choose("Starts on", LAST);
  expect(at(LAST)).toMatchObject({ starts: true });
  await press(el.querySelector('.bar button[aria-label="Undo"]'), "Undo");
  expect(at(LAST)?.starts).toBeUndefined();
});

it("links by dragging the round handle onto a frame, and nothing when it is let go beside one", async () => {
  await seedBoard();
  await mount();
  await run("panel.prototype").catch(() => boardAction("Prototype", el));
  await down(60, 40);
  const handle = () => el.querySelector<HTMLElement>(".proto-handle"), to = async (x: number, y: number) => { for (const [type, px, py] of [["pointerdown", 120, 40], ["pointermove", x, y], ["pointerup", x, y]] as const) await act(async () => {
    const e = new MouseEvent(type, { clientX: px, clientY: py, bubbles: true, cancelable: true, button: 0 }); Object.defineProperty(e, "pointerId", { value: 1 }); handle()?.dispatchEvent(e);
  }); await tick(60); };
  expect(handle()).toBeTruthy();
  await to(2000, 2000);
  expect(link(OPEN)).toBeUndefined();
  await to(380, 60);
  expect(link(OPEN)).toMatchObject({ to: LIST });
});

it("plays from the start, goes on by a press and by a key, back, again, and leaves where it was", async () => {
  await seedBoard();
  await seedLinks();
  await mount();
  await run("prototype.play");
  expect(screen()).toBe("Home");
  expect(play()?.querySelector<HTMLButtonElement>('button[aria-label="Back"]')?.disabled).toBe(true);
  expect(spot("Open the list, goes to List")).toBeTruthy();
  await press(play()?.querySelector(".proto-ground"), "the ground");
  expect(play()?.hasAttribute("data-hints")).toBe(true);
  await press(spot("Open the list"), "the link");
  expect(screen()).toBe("List");
  await key("n");
  expect(screen()).toBe("Thanks");
  expect(play()?.textContent).toContain("Nothing leads on from here.");
  await key("ArrowLeft");
  expect(screen()).toBe("List");
  await key("r");
  expect(screen()).toBe("Home");
  await key("Escape");
  expect(play()).toBeNull();
  expect(canvas().getAttribute("aria-label")).toContain("1 selected");
  expect(shapes()).toHaveLength(SEED.length);
});

it("goes on by itself after its time, and follows what a teammate changes while it plays", async () => {
  await seedBoard();
  const r = await board(), was = r.get(HOME)?.value;
  if (was) await r.patch(HOME, { proto: { v: 1, to: LIST, on: "after", after: 200, how: "none" } } as Partial<Shape>, was);
  await mount();
  await run("prototype.play");
  expect(screen()).toBe("Home");
  await eventually(() => expect(screen()).toBe("List"));
  const list = r.get(LIST)?.value;
  if (list) await r.patch(LIST, { text: "All items" } as Partial<Shape>, list);
  r.close();
  await eventually(() => expect(screen()).toBe("All items"));
});

it("a viewer can play it and see where a shape leads, and change nothing", async () => {
  await seedBoard();
  await seedLinks();
  await mount("viewer");
  await boardAction("Prototype", el);
  await tick(60);
  await down(60, 40);
  expect(pane()?.textContent).toContain("Pressed: goes to List.");
  expect(pane()?.querySelector("select")).toBeNull();
  expect(el.querySelector(".proto-handle")).toBeNull();
  await press(button(pane(), "Play"), "Play");
  expect(screen()).toBe("Home");
});
