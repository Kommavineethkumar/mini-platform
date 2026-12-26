// @vitest-environment happy-dom
// The library on the real Canvas: the panel from the shape menu, its search, keys and tabs, a press and a drag that put a piece on the
// board, the same panel changing a shape and a picture, and a board that is view only. The 2D context is faked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "ws_1" }; },
    get settings() { return mocks.settings; }, view: { params: {} }, on: () => () => {}, ui: { setTitle: vi.fn(), toast: vi.fn() }, activeInterval: () => () => {},
  },
}));
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { commands } from "../src/commands";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

const must = <T,>(v: T | undefined | null, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 1000], ["clientHeight", 700]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const host = document.createElement("div");
document.body.append(host);
let net: ReturnType<typeof relay>;
const opened: { close(): void }[] = [];
beforeEach(() => { net = relay(); mocks.kv = fakeKv(); mocks.settings = {}; });
afterEach(() => { render(null, host); for (const r of opened.splice(0)) r.close(); mocks.collab = undefined; });

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const teammate = async (name = "Asha"): Promise<CanvasRoom> => {
  const room = (await fakeCollab(teamScope("member", { id: `usr_${name.toLowerCase()}`, name }), net).collab.room<Shape, never>("canvas")) as unknown as CanvasRoom;
  opened.push(room);
  return room;
};
const mount = async (role: CollabRole = "member") => { mocks.collab = fakeCollab(teamScope(role), net).collab; await act(async () => { render(<App />, host); }); await tick(40); };
const T = "ash:1" as ShapeId;
const board = async (o: Partial<BoxShape> = {}, role: CollabRole = "member") => {
  const asha = await teammate();
  await asha.batch([{ op: "arr", key: "coords", value: { relativeAfter: 0 } }, { op: "set", id: T, value: { kind: "rect", parent: { id: "root", pos: "V" }, x: 100, y: 100, w: 120, h: 90, rot: 0, fill: "accent", stroke: "accent", text: "Ship", ...o } as BoxShape, ifSeq: 0 }]);
  await mount(role);
  return asha;
};
const all = () => [...net.entries.entries()].filter(([, e]) => !!e.value).map(([id, e]) => ({ id, ...(e.value as BoxShape) }));
const button = (label: string, root: ParentNode = document) => must([...root.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=menuitemradio], [role=tab]")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label), label);
const press = async (label: string) => { const b = button(label); await act(async () => { b.click(); }); await tick(); };
const panel = () => host.querySelector<HTMLElement>(".library");
const search = async (q: string) => { await act(async () => { const f = must(panel()?.querySelector<HTMLInputElement>("input")); f.value = q; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const names = () => [...must(panel()).querySelectorAll(".lib-piece")].map((b) => b.getAttribute("title"));
const key = async (k: string) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };
const openIt = async () => { await press("Pick a shape"); await press("More shapes and stickers…"); };

it("opens from the shape menu, and a press puts a piece in the middle of the view, one after another", async () => {
  await mount();
  await openIt();
  expect(document.activeElement).toBe(panel()?.querySelector("input"));
  expect(names()).toContain("Speech bubble");
  await press("Add Star");
  await press("Add Star");
  const [a, b] = all();
  expect([a?.kind, b?.kind, all().length]).toEqual(["star", "star", 2]);
  // Never one hidden under another.
  expect(b?.x).not.toBe(a?.x);
  expect(panel()?.querySelector(".lib-group h3")?.textContent).toBe("Recently used");
  await press("Stickers");
  await press("Add Agreed sticker");
  expect(all()[2]).toMatchObject({ kind: "sticker", art: "agreed", fill: "none", stroke: "none" });
  await press("Icons");
  await press("Add Bell icon");
  expect(all()[3]).toMatchObject({ kind: "icon", art: "bell", fill: "neutral" });
  await press("Undo");
  expect(all()).toHaveLength(3);
});
it("searches everything at once, and the keyboard goes through the pieces, adds one and goes back to the board", async () => {
  await mount();
  await openIt();
  await search("heart");
  expect(names()).toEqual(["Heart", "Love"]);
  await key("ArrowDown");
  expect(document.activeElement?.getAttribute("title")).toBe("Heart");
  await key("ArrowRight");
  expect(document.activeElement?.getAttribute("title")).toBe("Love");
  await act(async () => { (document.activeElement as HTMLElement).click(); }); await tick();
  expect(all()[0]).toMatchObject({ kind: "sticker", art: "love" });
  await key("ArrowUp"); await key("ArrowUp");
  expect(document.activeElement?.tagName).toBe("INPUT");
  await search("nothing like it");
  expect(panel()?.textContent).toContain("Nothing called");
  await key("Escape");
  expect(panel()?.querySelector("input")?.value).toBe("");
  await key("Escape");
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(host.querySelector("canvas"));
});
it("carries a piece onto the board, and lets it go where it was let go", async () => {
  await mount();
  const stage = must(host.querySelector<HTMLElement>(".stage"));
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0 }) as DOMRect;
  await openIt();
  must(panel()).getBoundingClientRect = () => ({ left: 0, top: 0, right: 290, bottom: 600, width: 290, height: 600, x: 0, y: 0 }) as DOMRect;
  const move = async (type: string, x: number, y: number, el: EventTarget = window) => { await act(async () => { el.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, button: 0, bubbles: true })); }); };
  const star = button("Add Star");
  await move("pointerdown", 50, 50, star); await move("pointermove", 100, 80);
  expect(panel()?.querySelector(".lib-ghost")?.hasAttribute("data-out")).toBe(false);
  await move("pointerup", 100, 80);
  expect(all()).toHaveLength(0);
  await move("pointerdown", 50, 50, star); await move("pointermove", 600, 400);
  expect(panel()?.querySelector(".lib-ghost")?.hasAttribute("data-out")).toBe(true);
  await move("pointerup", 600, 400); await tick();
  const s = must(all()[0]);
  // The view starts at (-40, -40), and the piece's middle is under the pointer.
  expect([s.kind, s.x + s.w / 2, s.y + s.h / 2]).toEqual(["star", 560, 360]);
  expect(panel()?.querySelector(".lib-ghost")).toBeNull();
  // The next press counts, also one with the keyboard, which has no pointer to begin it.
  await tick(); await press("Add Heart");
  expect(all().map((x) => x.kind)).toEqual(["star", "heart"]);
});
it("puts a piece where it can be seen when the library lies over the foot of a narrow board", async () => {
  await mount();
  const stage = must(host.querySelector<HTMLElement>(".stage")), rect = (top: number, bottom: number) => ({ left: 0, top, right: 1000, bottom, width: 1000, height: bottom - top, x: 0, y: top }) as DOMRect;
  stage.getBoundingClientRect = () => rect(0, 700);
  await openIt();
  must(panel()).getBoundingClientRect = () => rect(400, 700);
  await press("Add Star");
  const s = must(all()[0]);
  expect(s.y + s.h / 2 + 40).toBe(200);
});
it("changes the selected shape, and the picture of a sticker by a double press, each as one undo step", async () => {
  await board();
  await act(async () => { const c = must(host.querySelector("canvas")); for (const t of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(t, { clientX: 190, clientY: 190, button: 0, bubbles: true, pointerId: 1 })); }); await tick();
  await act(async () => { must(commands.list().find((c) => c.id === "library.shape"), "command").run({} as never); await new Promise((r) => setTimeout(r, 40)); });
  expect(panel()?.querySelector("h2")?.textContent).toBe("Change shape");
  await press("Change to Cloud");
  expect(all()[0]).toMatchObject({ kind: "cloud", text: "Ship", fill: "accent", w: 120 });
  await press("Undo");
  expect(all()[0]?.kind).toBe("rect");
});
it("changes a sticker's picture from a double press on it", async () => {
  await board({ kind: "sticker", art: "love", text: undefined, fill: "none", stroke: "none" } as never);
  await act(async () => { must(host.querySelector("canvas")).dispatchEvent(new MouseEvent("dblclick", { clientX: 190, clientY: 190, button: 0, bubbles: true })); }); await tick();
  expect(panel()?.querySelector("h2")?.textContent).toBe("Change picture");
  expect(host.querySelector("textarea.text-edit")).toBeNull();
  await press("Change to Rocket sticker");
  expect(all()[0]).toMatchObject({ kind: "sticker", art: "rocket" });
});
it("is not on a board that is view only, and closes when the access goes", async () => {
  await board({}, "viewer");
  expect(commands.list().find((c) => c.id === "library.open")).toBeDefined();
  expect(host.querySelector('[aria-label="Pick a shape"]')).toBeNull();
  await act(async () => { must(commands.list().find((c) => c.id === "library.open")).run({} as never); await new Promise((r) => setTimeout(r, 40)); });
  expect(panel()).toBeNull();
});
