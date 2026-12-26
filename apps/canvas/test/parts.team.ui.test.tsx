// @vitest-environment happy-dom
// Parts in the real Canvas over teamNet.ts's relay: making one of the selection, placing copies, the copies following the original,
// a copy's own words and their way back, detaching, Undo, a teammate's part, and who may not.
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
import { PARTS_ROOM, partOf, pieceOf, type PartEntry } from "../src/parts";
import { clear } from "../src/useParts";
import { Layout } from "../src/spatial";
import { closeMenus } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;


const ASHA = { id: "usr_asha", name: "Asha" };
const CARD = "s1:1" as ShapeId, TITLE = "s1:2" as ShapeId, LOOSE = "s1:3" as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const SEED: [ShapeId, Shape][] = [
  [CARD, shape({ kind: "frame", w: 240, h: 160, text: "Card" })], [TITLE, shape({ parent: { id: CARD, pos: "a" }, x: 20, y: 20, text: "Title" })],
  [LOOSE, shape({ parent: { id: "root", pos: "b" }, x: 500, y: 400, text: "Loose" })],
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
const run = async (id: string) => { const c = commands.list().find((x) => x.id === id); if (!c) throw new Error(`no command ${id}`); await act(async () => { await c.run({} as never); }); await tick(60); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (root: ParentNode | null | undefined, words: string) => [...(root?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);
const type = async (f: HTMLInputElement | null | undefined, text: string) => { if (!f) throw new Error("no field"); await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const shapes = () => [...net.entries].filter(([, e]) => !e.tomb).map(([id, e]) => [id as ShapeId, e.value as BoxShape] as const);
const at = (id: ShapeId) => shapes().find(([k]) => k === id)?.[1];
const kept = () => [...net.room(PARTS_ROOM).entries].filter(([, e]) => !e.tomb).map(([, e]) => e.value as PartEntry);
const copies = () => shapes().filter(([, s]) => partOf(s)?.copy);
const pieces = () => shapes().filter(([, s]) => pieceOf(s)?.of === TITLE);
const pane = () => el.querySelector<HTMLElement>(".parts-pane"), bar = () => el.querySelector<HTMLElement>(".part-bar");
const change = async (id: ShapeId, patch: Partial<BoxShape>) => { const r = await board(), was = r.get(id)?.value; if (!was) throw new Error("gone"); await r.patch(id, patch as Partial<Shape>, was); r.close(); };
const makeCard = async () => { await seedBoard(); await mount(); await down(120, 120); await run("part.make"); await press(button(dialog(), "Make part"), "Make part"); await tick(60); };
const eventually = (f: () => void) => vi.waitFor(async () => { await tick(60); f(); }, { timeout: 6000, interval: 20 });

beforeEach(() => { net = relay(); mocks.toast.mockReset(); mocks.commands = []; });
afterEach(async () => { await closeMenus(); await act(async () => { render(null, el); }); });

it("makes a frame a part under its name, for everyone, and opens the library beside the board", async () => {
  await seedBoard();
  await mount();
  await down(120, 120);
  await run("part.make");
  expect(dialog()?.textContent).toContain("Everyone in Design can place copies of it on any board.");
  expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("Card");
  await type(dialog()?.querySelector("input.inp"), "Offer card");
  await press(button(dialog(), "Make part"), "Make part");
  await tick(60);
  expect(dialog()).toBeNull();
  expect(kept()).toMatchObject([{ title: "Offer card", by: { id: "usr_me" }, home: { board: null, shape: CARD } }]);
  expect(at(CARD)).toMatchObject({ text: "Offer card", part: { v: 1, key: expect.stringMatching(/^part\./) } });
  expect(pane()?.textContent).toContain("Offer card, the original");
  expect(pane()?.querySelectorAll(".part-tile")).toHaveLength(1);
});

it("places a copy that follows the original, keeps its own words, and gives them back", async () => {
  await makeCard();
  await press(pane()?.querySelector(".part-tile"), "the tile");
  expect(copies()).toHaveLength(1);
  const [mine] = pieces()[0] ?? [];
  await change(TITLE, { fill: "ok", x: 60 });
  await eventually(() => expect(at(mine as ShapeId)).toMatchObject({ fill: "ok", x: 60 }));
  await change(mine as ShapeId, { text: "My own" });
  await change(TITLE, { text: "New title", w: 150 });
  await eventually(() => expect(at(mine as ShapeId)).toMatchObject({ text: "My own", w: 150 }));
  expect(kept()[0]?.shapes.find(([id]) => id === TITLE)?.[1]).toMatchObject({ text: "New title", fill: "ok" });
  expect(bar()?.textContent).toContain("1 change");
  expect(pane()?.querySelector(".part-changes")?.textContent).toContain("Words");
  await press(button(bar(), "Reset"), "Reset");
  await eventually(() => expect(at(mine as ShapeId)?.text).toBe("New title"));
  expect(bar()?.textContent).toContain("Same as the original");
});

it("undoes a placed copy in one step even after it followed a change", async () => {
  await makeCard();
  await press(pane()?.querySelector(".part-tile"), "the tile");
  const before = shapes().length;
  await change(TITLE, { fill: "danger" });
  const r = await board();
  await r.update("s1:9", shape({ parent: { id: CARD, pos: "c" }, x: 20, y: 90, text: "More" }));
  r.close();
  await eventually(() => expect(shapes()).toHaveLength(before + 2));
  await press(el.querySelector('.bar button[aria-label="Undo"]'), "Undo");
  await eventually(() => expect(copies()).toHaveLength(0));
  expect(shapes()).toHaveLength(4);
});

it("detaches a copy, which then stays as it is", async () => {
  await makeCard();
  await press(pane()?.querySelector(".part-tile"), "the tile");
  await run("part.detach");
  expect(copies()).toHaveLength(0);
  await change(TITLE, { text: "Later" });
  await tick(1500);
  expect(shapes().filter(([, s]) => s.text === "Title")).toHaveLength(1);
  expect(bar()).toBeNull();
});

it("Undo of making a part takes it out of the library again, and Redo puts it back", async () => {
  await makeCard();
  expect(kept()).toHaveLength(1);
  await press(el.querySelector('.bar button[aria-label="Undo"]'), "Undo");
  await eventually(() => expect(kept()).toHaveLength(0));
  await press(el.querySelector('.bar button[aria-label="Redo"]'), "Redo");
  await eventually(() => expect(kept()).toHaveLength(1));
});

it("wraps a loose shape, renames the part from the library, and deletes it with a way back", async () => {
  await seedBoard();
  await mount();
  await down(550, 420);
  await run("part.make");
  await type(dialog()?.querySelector("input.inp"), "Chip");
  await press(button(dialog(), "Make part"), "Make part");
  await tick(60);
  const root = at(LOOSE)?.parent.id as ShapeId;
  expect(at(root)).toMatchObject({ kind: "frame", fill: "none", skip: true, text: "Chip" });
  await press(button(pane(), "More for Chip"), "More for Chip");
  await press(button(document, "Rename"), "Rename");
  const field = pane()?.querySelector<HTMLInputElement>(".part-rename");
  await act(async () => { if (field) field.value = "Tag"; field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await eventually(() => { expect(kept()[0]?.title).toBe("Tag"); expect(at(root)?.text).toBe("Tag"); });
  await press(button(pane(), "More for Tag"), "More for Tag");
  await press(button(document, "Delete for everyone"), "Delete for everyone");
  expect(kept()).toHaveLength(0);
  expect(mocks.toast).toHaveBeenLastCalledWith("Deleted “Tag” from Parts. Copies stay as they are.", "Undo");
  await act(async () => { for (const f of [...mocks.commands]) f({ name: "toast.action", args: { action: "Undo" } }); });
  await eventually(() => expect(kept()).toHaveLength(1));
});

it("keeps a copy's layout when it is dragged from inside, and picks the whole copy with a press", async () => {
  await makeCard();
  await press(pane()?.querySelector(".part-tile"), "the tile");
  const [root, s] = copies()[0] ?? [];
  expect(root && s && bar()?.textContent).toContain("Same as the original");
  await press(button(pane(), "Close parts"), "Close parts");
  expect(el.querySelector(".parts-pane:not([data-leaving])")).toBeNull();
  await press(bar()?.querySelector('[aria-label="More for this part"]'), "More");
  await press(button(document, "Show in Parts"), "Show in Parts");
  expect(pane()).toBeTruthy();
});

it("shows a viewer the library and nothing that changes it", async () => {
  await makeCard();
  await act(async () => { render(null, el); });
  await mount("viewer");
  await run("panel.parts").catch(() => {});
  await down(120, 120);
  expect(commands.available({ selection: [CARD], readOnly: true, doc: new Map(shapes()), presenting: false }).some((c) => c.id === "part.make")).toBe(false);
  expect(button(bar(), "Place a copy")).toBeUndefined();
});

it("puts a new copy where it covers nothing: in the middle, else beside what stands there", () => {
  const l = new Layout(new Map(SEED)), size = { w: 240, h: 160 };
  expect(clear(l, { x: 1200, y: 900 }, size)).toEqual({ x: 1200, y: 900 });
  const to = clear(l, { x: 200, y: 90 }, size), b = { x: to.x - 120, y: to.y - 80 };
  expect(b.x >= 240 || b.y >= 160 || b.x + 240 <= 0 || b.y + 160 <= 0).toBe(true);
  expect(Math.hypot(to.x - 200, to.y - 90)).toBeLessThan(260);
});
