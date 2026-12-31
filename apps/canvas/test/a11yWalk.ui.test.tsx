// @vitest-environment happy-dom
// The board without a mouse and without seeing it: Page Down and Page Up go from shape to shape as a person reads the board,
// each named with its place, and a dot vote is given and taken back by key or command (shapeWalk.ts, vote.ts). One Canvas on
// a team board, with a teammate's room beside it on the same portal (teamNet.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, toast: (() => {}) as (...a: unknown[]) => void }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: { labsVote: true },
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: (...a: unknown[]) => mocks.toast(...a) },
      activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { liveOf, type CanvasRoom } from "../src/collab";
import { commands } from "../src/commands";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { viewShowing, walkOrder, walkStep } from "../src/shapeWalk";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const id = (n: number) => `s1:${n}` as ShapeId;
const [PLAN, STEP, NOTE, LINE, FAR] = [id(1), id(2), id(3), id(4), id(5)];
const box = (kind: BoxShape["kind"], x: number, y: number, text: string, o: Partial<BoxShape> = {}): BoxShape =>
  ({ kind, parent: { id: "root", pos: "V" }, x, y, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text, ...o });
// Drawn in the order a person would not read them in: the far one first, the frame last.
const board: [ShapeId, Shape][] = [
  [FAR, box("rect", 3000, 60, "Ship", { parent: { id: "root", pos: "a" } })],
  [LINE, { kind: "connector", parent: { id: "root", pos: "b" }, from: { shape: STEP, side: "auto" }, to: { shape: FAR, side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" }],
  [NOTE, box("sticky", 250, 60, "Budget", { parent: { id: PLAN, pos: "a" } })],
  [STEP, box("rect", 20, 60, "First step", { parent: { id: PLAN, pos: "b" } })],
  [PLAN, box("frame", 0, 0, "Plan", { w: 400, h: 300, parent: { id: "root", pos: "c" } })],
];
const layoutOf = (shapes: [ShapeId, Shape][]) => { const l = new Layout(); l.update(new Map(shapes) as Doc); return l; };

describe("the order the shapes are read in", () => {
  it("is rows top to bottom, a frame before what it holds, and a connector after the shape it starts from", () => {
    expect(walkOrder(layoutOf(board))).toEqual([PLAN, STEP, LINE, NOTE, FAR]);
  });
  it("leaves out what a frame cuts away", () => {
    const cut = board.map(([i, s]): [ShapeId, Shape] => [i, i === PLAN ? { ...s, clip: true } as Shape : i === NOTE ? { ...s, x: 900 } as Shape : s]);
    expect(walkOrder(layoutOf(cut))).toEqual([PLAN, STEP, LINE, FAR]);
  });
  it("starts at the first, or going back the last, and stops at either end", () => {
    const order = [PLAN, STEP, NOTE];
    expect(walkStep(order, [], 1)).toEqual({ id: PLAN, at: 0 });
    expect(walkStep(order, [], -1)).toEqual({ id: NOTE, at: 2 });
    expect(walkStep(order, [PLAN], 1)).toEqual({ id: STEP, at: 1 });
    expect(walkStep(order, [NOTE], 1)).toEqual({ id: NOTE, at: 2 });
    expect(walkStep([], [], 1)).toBeNull();
  });
  it("moves the view only when the shape is out of it, at the same zoom", () => {
    const stage = { w: 800, h: 600 }, vp = { x: 0, y: 0, zoom: 1 };
    expect(viewShowing(vp, { x: 100, y: 100, w: 100, h: 100 }, stage)).toBeNull();
    expect(viewShowing(vp, { x: 3000, y: 100, w: 100, h: 100 }, stage)).toEqual({ x: 3000 + 100 - (800 - 48), y: 0, zoom: 1 });
    expect(viewShowing(vp, { x: -500, y: -500, w: 4000, h: 100 }, stage)).toEqual({ x: 0, y: -572, zoom: 1 });
  });
});

const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Long enough for presence to cross: it is sent at most ten times a second. */
const cross = () => tick(180);
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
const key = async (k: string, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(e); });
  await tick(15);
  return e.defaultPrevented;
};
const said = () => (el.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent ?? "").trim();
const count = () => canvas().getAttribute("aria-label");

let net: ReturnType<typeof relay>;
let asha: CanvasRoom;
const mount = async (role: CollabRole = "member") => {
  mocks.collab = fakeCollab(teamScope(role), net).collab;
  await act(async () => { render(<App />, el); });
  await tick();
  canvas().focus();
};
beforeEach(async () => {
  net = relay();
  asha = (await fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab.room<Shape, never>("canvas")) as CanvasRoom;
  await asha.batch(board.map(([i, value]) => ({ op: "set" as const, id: i, value, ifSeq: 0 })));
});
afterEach(() => { render(null, el); asha.close(); mocks.collab = undefined; mocks.toast = () => {}; });

describe("Page Down and Page Up go from shape to shape", () => {
  it("says each shape's name, where it is and how far through the board", async () => {
    await mount();
    expect(await key("PageDown")).toBe(true);
    expect(said()).toBe("Frame: Plan, 2 shapes inside. 1 of 5.");
    await key("PageDown");
    expect(said()).toBe("Rectangle: First step, in Frame: Plan. 2 of 5.");
    await key("PageDown");
    expect(said()).toBe("Connector: First step to Ship. 3 of 5.");
    await key("PageDown"); await key("PageDown");
    expect(said()).toBe("Rectangle: Ship. 5 of 5.");
    await key("PageDown");
    expect(said()).toBe("Rectangle: Ship. The last shape, 5 of 5.");
    await key("PageUp");
    expect(said()).toBe("Sticky note: Budget, in Frame: Plan. 4 of 5.");
    expect(count()).toContain("1 selected");
  });

  it("is a board that takes its own keys, so a screen reader passes them on instead of reading with them", async () => {
    await mount();
    expect(canvas().getAttribute("role")).toBe("application");
    expect(count()).toBe("Canvas with 5 shapes");
  });

  it("leaves Tab alone, and the keys that act on a selection act on it", async () => {
    await mount();
    expect(await key("Tab")).toBe(false);
    await key("PageDown"); await key("PageDown");
    expect(await key("Tab")).toBe(false);
    await key("Delete");
    await vi.waitFor(() => expect(asha.entries().some((e) => e.id === STEP)).toBe(false));
  });

  it("works on a board a person can only read, and is in the command menu", async () => {
    await mount("viewer");
    await key("PageUp");
    expect(said()).toBe("Rectangle: Ship. 5 of 5.");
    const row = commands.list().find((c) => c.id === "select.previous");
    expect(row).toMatchObject({ label: "Select the previous shape", shortcut: "PageUp" });
    await act(async () => { await row?.run({ selection: [], readOnly: true, doc: new Map(), presenting: false }); });
    expect(said()).toBe("Sticky note: Budget, in Frame: Plan. 4 of 5.");
  });
});

describe("a dot vote without a mouse", () => {
  const offered = (selection: ShapeId[]) => commands.available({ selection, readOnly: false, doc: new Map(board) as Doc, presenting: false }).map((c) => c.id).filter((c) => c === "vote.give" || c === "vote.untake");
  const run = async (what: string, selection: ShapeId[] = []) => { await act(async () => { await commands.list().find((c) => c.id === what)?.run({ selection, readOnly: false, doc: new Map(board) as Doc, presenting: false }); }); await tick(15); };

  it("gives the selected shape a dot and takes it back by the period key, saying how many are left", async () => {
    await mount();
    await key("PageDown"); await key("PageDown");
    expect(await key(".")).toBe(false);
    await run("vote.start");
    expect(await key(".")).toBe(true);
    expect(said()).toBe("Dot given to First step. 2 dots left.");
    await key(".", { repeat: true });
    expect(said()).toBe("Dot given to First step. 2 dots left.");
    expect(offered([STEP])).toEqual(["vote.untake"]);
    await key("PageUp");
    await key(".");
    expect(said()).toBe("A frame takes no dot.");
    await key("PageDown");
    expect(said()).toBe("Rectangle: First step, in Frame: Plan, with your dot. 2 of 5.");
    await key(".");
    expect(said()).toBe("Dot taken back from First step. 3 dots left.");
  });

  it("does the same from the command menu, for one shape that takes dots", async () => {
    await mount();
    expect(offered([STEP])).toEqual([]);
    await run("vote.start");
    expect(offered([])).toEqual([]);
    expect(offered([PLAN])).toEqual([]);
    expect(offered([STEP])).toEqual(["vote.give"]);
    await key("PageDown"); await key("PageDown");
    await run("vote.give", [STEP]);
    expect(said()).toBe("Dot given to First step. 2 dots left.");
  });

  it("two people who start one at the same moment have one vote, and none comes after it", async () => {
    await mount();
    await run("vote.start");
    asha.setPresence({ live: liveOf({ vote: { s: 5, dots: 3, shown: false } }) });
    await cross();
    expect(said()).toContain("Asha started a dot vote.");
    asha.setPresence({ live: null });
    await cross();
    expect(said()).toBe("The dot vote has ended.");
    expect(commands.available({ selection: [], readOnly: false, doc: new Map(board) as Doc, presenting: false }).map((c) => c.id)).toContain("vote.start");
  });

  it("tells that a teammate started and ended a vote, and nothing of their dots until the votes are shown", async () => {
    await mount();
    asha.setPresence({ live: liveOf({ vote: { s: 5, dots: 3, shown: false }, ballot: { v: "usr_asha:5", picks: [STEP] } }) });
    await cross();
    expect(said()).toBe("Asha started a dot vote. You have 3 dots: select a note and press the period key to give it one.");
    await key("PageDown"); await key("PageDown");
    expect(said()).toBe("Rectangle: First step, in Frame: Plan. 2 of 5.");
    await key(".");
    await cross();
    asha.setPresence({ live: liveOf({ vote: { s: 5, dots: 3, shown: true }, ballot: { v: "usr_asha:5", picks: [STEP] } }) });
    await cross();
    expect(said()).toBe("Votes shown. First step, 2 dots.");
    await key("PageUp"); await key("PageDown");
    expect(said()).toBe("Rectangle: First step, in Frame: Plan, 2 dots, in the lead. 2 of 5.");
    expect(await key(".")).toBe(false);
    asha.setPresence({ live: null });
    await cross();
    expect(said()).toBe("The dot vote has ended.");
  });
});
