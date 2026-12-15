// @vitest-environment happy-dom
// Two people on one team board (App.tsx over the relay in teamNet.ts), each with their own Canvas:
//  - one turns a frame's clipping on, and the other's board hides the same shape from a click at the same point;
//  - one resizes a turned shape by its handle, and the other ends with the same x, y, w, h and rot
//    (tools.ts resizeTurned, the change "a turned shape resizes along its own sides").
// Pages and canvases are the mindmap.team.ui.test.tsx ones: the view starts at world (-40, -40), so client = world + 40.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; },
      // Inspect is behind the Labs switch "Review round".
      settings: { labsReviewRound: true },
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isBox, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { reach } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const INSPECT = "Inspect";

/** One person's Canvas: its place on the page, the room it opened, and their hands on it. */
function person(scope: CollabScope) {
  const el = document.createElement("div");
  document.body.append(el);
  let room: CanvasRoom | undefined;
  const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
  const pointer = async (type: string, wx: number, wy: number) => {
    await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
  };
  const me = {
    async open() {
      const c = fakeCollab(scope, net);
      const open = c.collab.room;
      const collab: MiniCollab = { ...c.collab, room: (async (name: string, opts?: never) => { const r = await open(name, opts); if (name === "canvas") room = r as unknown as CanvasRoom; return r; }) as MiniCollab["room"] };
      mocks.collab = collab;
      await act(async () => { render(<App />, el); });
      await tick(40);
    },
    close() { render(null, el); el.remove(); },
    /** The board as this person's Canvas has it. */
    doc: () => { if (!room) throw new Error("no room is open"); return new Map(room.entries().map((e) => [e.id as ShapeId, e.value])); },
    async press(wx: number, wy: number) { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); },
    async drag(from: [number, number], to: [number, number]) {
      await pointer("pointerdown", ...from);
      await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      await pointer("pointermove", ...to);
      await pointer("pointerup", ...to);
      await tick();
    },
    async key(k: string, o: KeyboardEventInit = {}) { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(); },
    async click(label: string) {
      // The Inspect panel is loaded on first use, so its buttons can arrive a little after the click that opens it.
      const find = () => [...el.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
      let b = find() ?? await reach(label, el) ?? undefined;
      for (let i = 0; !b && i < 100; i++) { await tick(20); b = find(); }
      if (!b) throw new Error(`no button "${label}"`);
      await act(async () => { b.click(); });
      await tick();
    },
    /** Draws with the tool named `tool`, from `from` to `to`. */
    async draw(tool: string, from: [number, number], to: [number, number]) { await me.click(tool); await me.drag(from, to); },
    async typeInto(label: string, value: string) {
      const f = el.querySelector<HTMLInputElement>(`input[aria-label^="${label}"]`);
      if (!f) throw new Error(`no field ${label}`);
      await act(async () => { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
      await tick();
    },
  };
  return me;
}

let net: ReturnType<typeof relay>;
let mine: ReturnType<typeof person>, asha: ReturnType<typeof person>;
beforeEach(async () => {
  net = relay();
  mine = person(teamScope("member"));
  asha = person(teamScope("member", { id: "usr_asha", name: "Asha" }));
  await mine.open();
  await asha.open();
});
afterEach(() => { mine.close(); asha.close(); mocks.collab = undefined; });

const boxes = (doc: Map<ShapeId, Shape>) => [...doc].filter((e): e is [ShapeId, BoxShape] => isBox(e[1]));
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe("a frame's clipping, seen by a teammate", () => {
  /** A frame at (0,0), 200 square, and a rect whose centre (195, 100) is inside it but that reaches past its right edge: world x 120..270, y 50..150. */
  async function board() {
    await mine.draw("Frame", [0, 0], [200, 200]);
    await mine.draw("Rectangle", [120, 50], [270, 150]);
    const doc = asha.doc();
    const frame = need(boxes(doc).find(([, s]) => s.kind === "frame"));
    const rect = need(boxes(doc).find(([, s]) => s.kind === "rect"));
    // Both are Asha's board too, and the rect is the frame's child: that is what makes the frame cut it.
    expect(rect[1].parent.id).toBe(frame[0]);
    expect({ x: rect[1].x, y: rect[1].y, w: rect[1].w, h: rect[1].h }).toEqual({ x: 120, y: 50, w: 150, h: 100 });
    return { frame: frame[0], rect: rect[0] };
  }
  /** Presses at a point and then Delete: whatever the click picked is gone, and nothing is if it picked nothing. */
  async function clickAndDelete(who: typeof mine, x: number, y: number) {
    await who.click("Select");
    await who.press(x, y);
    await who.key("Delete");
    await tick(40);
  }

  it("without clipping, a click on the part past the frame picks the rect on both boards", async () => {
    const { rect } = await board();
    await clickAndDelete(asha, 250, 100);
    expect(mine.doc().has(rect)).toBe(false);
    expect(asha.doc().has(rect)).toBe(false);
  });

  it("one person turns clipping on: the other's board has it, and the same click picks nothing there or here", async () => {
    const { frame, rect } = await board();
    await mine.click("Select");
    await mine.press(10, 10); // the frame, away from its child
    await mine.click(INSPECT);
    await mine.click("Clip to frame");
    await tick(60);
    expect(asha.doc().get(frame)).toMatchObject({ clip: true });
    expect(mine.doc().get(frame)).toMatchObject({ clip: true });
    // The past-the-edge part: hit by neither person now, so Delete finds nothing selected to take.
    await clickAndDelete(asha, 250, 100);
    await clickAndDelete(mine, 250, 100);
    expect(asha.doc().has(rect)).toBe(true);
    expect(mine.doc().has(rect)).toBe(true);
    // Inside the frame it is still there to be picked, on the other person's board as on the first's.
    await clickAndDelete(asha, 150, 100);
    expect(asha.doc().has(rect)).toBe(false);
    expect(mine.doc().has(rect)).toBe(false);
  });

  it("turning it off again puts the field away on the other board too", async () => {
    const { frame } = await board();
    await mine.click("Select");
    await mine.press(10, 10);
    await mine.click(INSPECT);
    await mine.click("Clip to frame");
    await tick(60);
    await mine.click("Show all");
    await tick(60);
    expect(Object.keys(need(asha.doc().get(frame)))).not.toContain("clip");
  });
});

describe("a turned shape resized by a handle, seen by a teammate", () => {
  it("ends with the same x, y, w, h and rot on both boards, and the opposite side where it was", async () => {
    // A 200 by 100 rect at (100, 100), centre (200, 150), turned 90°. Its east handle (own point (300, 150), offset (100, 0)
    // from the centre) turns to (0, 100): the board point (200, 250). Dragged 40 down, which is along its own east, the
    // width grows by 40 to 240. The west side stays: own point (100, 150), offset (-100, 0), now (0, -100): (200, 50). The
    // new centre is 120 from it along the same line: (200, 170). So x = 200 - 120 = 80, y = 170 - 50 = 120, w 240, h 100.
    await mine.draw("Rectangle", [100, 100], [300, 200]);
    const [id] = need(boxes(mine.doc())[0]);
    await mine.click("Select");
    await mine.press(200, 150);
    await mine.click(INSPECT);
    await mine.typeInto("Rotation", "90");
    const turned = need(boxes(asha.doc()).find(([k]) => k === id))[1];
    near(turned.rot, Math.PI / 2);
    expect({ x: turned.x, y: turned.y, w: turned.w, h: turned.h }).toEqual({ x: 100, y: 100, w: 200, h: 100 });

    await mine.drag([200, 250], [200, 290]);
    await tick(60);
    const hers = need(boxes(asha.doc()).find(([k]) => k === id))[1], his = need(boxes(mine.doc()).find(([k]) => k === id))[1];
    for (const s of [hers, his]) {
      near(s.x, 80); near(s.y, 120); near(s.w, 240); near(s.h, 100); near(s.rot, Math.PI / 2);
    }
    expect(hers).toEqual(his);
  });
});
