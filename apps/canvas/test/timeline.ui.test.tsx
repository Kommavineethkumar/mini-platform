// @vitest-environment happy-dom
// A timeline on a real board (TimelinePanels.tsx, timelineAim.ts): the whole Canvas over one team room. What a day is and where a thing
// settles are in timeline.test.ts; the picture is in timelineDraw.test.ts and tools/e2e/canvas-timeline.e2e.mjs.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown>, on: {} as Record<string, ((v: unknown) => void)[]>, kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get settings() { return mocks.settings; },
      view: { params: {} }, handle, duplicate: real.makeDuplicate(handle),
      on: (name: string, fn: (v: unknown) => void) => { mocks.on[name] = [...(mocks.on[name] ?? []), fn]; return () => { mocks.on[name] = (mocks.on[name] ?? []).filter((f) => f !== fn); }; },
      kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, compareExchange: async () => true },
      ui: { setTitle: () => {}, toast: () => {}, openView: () => {} }, activeInterval: () => () => {}, visible: true, onActive: () => () => {},
      cap: async () => ({ actions: [] }), invoke: async () => ({ status: "error" }), call: async () => { throw new Error("nobody here"); },
    },
  };
});
import { App } from "../src/App";
import { commands } from "../src/commands";
import type { BoxShape, Doc, ShapeId } from "../src/model";
import { buildTree } from "../src/model";
import { daysOf, plusDays, startOf, timelineOf, todayKey, weekStart } from "../src/timeline";
import { menuRows, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 1400], ["clientHeight", 900]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const F = "f:1" as ShapeId, N = "n:1" as ShapeId, L = "l:1" as ShapeId;
const days = { v: 1 as const, from: "2027-01-04", by: "day" as const, count: 7 };
const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "sticky", parent: { id: F, pos: "V" }, x: 8, y: 100, w: 160, h: 160, rot: 0, fill: "accent", stroke: "none", ...o });
let net: ReturnType<typeof relay>, seq = 0;
const put = (id: ShapeId, value: BoxShape) => { net.entries.set(id, { value, seq: ++seq, by: "usr_ben" }); };
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
async function open(role: CollabRole = "member") {
  mocks.collab = fakeCollab(teamScope(role, { id: "usr_asha", name: "Asha" }), net).collab;
  await act(async () => { render(<App />, el); });
  await tick(150);
}
const doc = (): Doc => new Map([...net.entries].filter(([, e]) => !e.tomb).map(([id, e]) => [id as ShapeId, e.value as BoxShape]));
const at = (id: ShapeId) => doc().get(id) as BoxShape;
const on = (id: ShapeId) => { const d = doc(), x = daysOf(d, buildTree(d), id); return x && (x.day === x.until ? x.day : `${x.day}/${x.until}`); };
const stage = () => el.querySelector("canvas") as HTMLCanvasElement;
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { stage().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(60); };
const up = async (k: string) => { await act(async () => { stage().dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true })); }); };
/** The view starts at -40, -40 at 100%. */
const pointer = async (type: string, x: number, y: number) => {
  await act(async () => { stage().dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true })); });
  await tick(10);
};
const drag = async (from: [number, number], to: [number, number], over = 0) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await tick(over);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
  await tick(60);
};
/** Longer than a drag waits before it writes where the hand is. */
const LONG = 280;
const press = async (x: number, y: number) => { await pointer("pointerdown", x, y); await pointer("pointerup", x, y); await tick(); };
const said = () => el.querySelector(`#${stage().getAttribute("aria-describedby")}`)?.textContent ?? "";
const status = () => [...el.querySelectorAll('[role="status"]')].map((e) => e.textContent).join("|");
const ctx = () => ({ selection: [] as ShapeId[], readOnly: false, doc: doc(), presenting: false });
const run = async (id: string) => { const c = commands.available(ctx()).find((x) => x.id === id); if (!c) throw new Error(`no ${id}`); await act(async () => { await c.run(ctx()); }); await tick(60); };
const panel = () => document.querySelector<HTMLElement>('.timeline-pop')?.closest<HTMLElement>('[role="dialog"]') ?? null;
const type = async (v: string) => { const i = panel()?.querySelector("input") as HTMLInputElement; await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const go = () => panel()?.querySelector<HTMLButtonElement>("button.btn, .timeline-pop > button");
const click = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); await tick(60); };

beforeEach(() => {
  (globalThis as { miniHome?: { country: string } }).miniHome = { country: "US" };
  net = relay(); seq = 0; mocks.on = {}; mocks.kv.clear(); mocks.settings = { labsBoardTime: true };
  put(F, box({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 7 * 176, h: 640, fill: "neutral", stroke: "neutral", text: "Launch", timeline: days }));
  put(N, box({ text: "Write the brief\nMore" }));
  put(L, box({ kind: "text", parent: { id: F, pos: "W" }, x: 20, y: 400, w: 100, h: 30, text: "Design" }));
});
afterEach(() => { render(null, el); delete (globalThis as { miniHome?: unknown }).miniHome; });

it("gives a dropped note its day, as one step of Undo, and says it", async () => {
  await open();
  await drag([60, 160], [60 + 2 * 176 + 40, 330], LONG);
  expect([on(N), at(N).x, at(N).y]).toEqual(["2027-01-06", 360, 270]);
  await eventually(() => expect(status()).toContain("Sticky note: Write the brief is on Wed, Jan 6"));
  expect(said()).toContain("On Wed, Jan 6");
  await key("z", { ctrlKey: true });
  expect([on(N), at(N).x, at(N).y]).toEqual(["2027-01-04", 8, 100]);
  // Let go a second time where it had already been written: it settles all the same.
  await pointer("pointerdown", 60, 160);
  await pointer("pointermove", 250, 160);
  await tick(LONG);
  await pointer("pointermove", 260, 160);
  await tick(LONG);
  await pointer("pointermove", 260, 161);
  await pointer("pointerup", 260, 161);
  await tick(60);
  expect([on(N), at(N).x]).toEqual(["2027-01-05", 184]);
}, 20_000);

it("settles what comes from outside, leaves labels alone, and follows the hand while snapping is off", async () => {
  const O = "o:1" as ShapeId;
  put(O, box({ parent: { id: "root", pos: "W" }, x: 100, y: 700, w: 100, h: 60, text: "Outside" }));
  await open();
  await drag([150, 730], [600, 330]);
  expect([at(O).parent.id, on(O), at(O).x]).toEqual([F, "2027-01-07", 3 * 176 + 8]);
  await drag([60, 415], [250, 415]);
  expect([on(L), at(L).x]).toEqual([null, 208]);
  await pointer("pointerdown", 60, 160);
  await pointer("pointermove", 200, 160);
  await key("`", { code: "Backquote" });
  await pointer("pointermove", 230, 160);
  await pointer("pointerup", 230, 160);
  await up("`");
  await tick(60);
  expect([on(N), at(N).x]).toEqual(["2027-01-05", 178]);
}, 20_000);

it("fills whole days when it is made wider, and keeps its place when it is only made taller", async () => {
  put(N, box({ x: 20, text: "Write the brief" }));
  await open();
  await press(100, 160);
  await drag([100, 260], [100, 300]);
  expect([at(N).x, at(N).w, at(N).h > 190]).toEqual([20, 160, true]);
  await drag([180, 200], [470, 200], LONG);
  expect([on(N), at(N).x, at(N).w]).toEqual(["2027-01-04/2027-01-06", 8, 512]);
}, 20_000);

it("keeps every date when the timeline itself is made wider, in one step", async () => {
  put(N, box({ x: 3 * 176 + 8, w: 336, text: "Write the brief" }));
  await open();
  await press(900, 600);
  await drag([7 * 176, 320], [7 * 176 + 500, 320], LONG);
  expect(at(F).w).toBeGreaterThan(1600);
  expect(on(N)).toBe("2027-01-07/2027-01-08");
  await key("z", { ctrlKey: true });
  expect([at(F).w, at(N).x, at(N).w]).toEqual([7 * 176, 536, 336]);
}, 20_000);

it("moves a day at a time with the keys, and by a date in the menu", async () => {
  await open();
  await press(100, 160);
  await key("ArrowRight", { ctrlKey: true });
  await key("ArrowRight", { metaKey: true });
  expect(on(N)).toBe("2027-01-06");
  await key("ArrowRight");
  expect([on(N), at(N).x]).toEqual(["2027-01-06", 361]);
  for (let i = 0; i < 4; i++) await key("ArrowLeft", { ctrlKey: true });
  expect(on(N)).toBe("2027-01-04");
  await eventually(() => expect(status()).toContain("This is as early as the timeline goes."));

  await act(async () => { stage().dispatchEvent(new MouseEvent("contextmenu", { clientX: 140, clientY: 200, bubbles: true, cancelable: true })); });
  await tick();
  expect(menuRows("Selected shapes").length).toBeLessThanOrEqual(10);
  await click(menuRows("Selected shapes").find((b) => rowLabel(b) === "More…"));
  await click(menuRows("Selected shapes").find((b) => rowLabel(b) === "Set its date…"));
  expect(panel()?.getAttribute("aria-label")).toBe("Set the date of Sticky note: Write the brief");
  await type("2027-02-01");
  expect(panel()?.textContent).toContain("This timeline goes from Jan 4 to 10");
  expect(go()?.disabled).toBe(true);
  await type("2027-01-09");
  await click(go());
  expect([on(N), panel()]).toEqual(["2027-01-09", null]);
}, 20_000);

it("changes its days without changing a date, and refuses a range that leaves something out", async () => {
  put(N, box({ x: 4 * 176 + 8, text: "Write the brief" }));
  await open();
  await press(900, 600);
  expect(said()).toContain("A timeline from Jan 4 to 10");
  await run("timeline.days");
  await type("2027-01-20");
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toBe("One thing stands on days outside this range. Choose an earlier start or a longer time.");
  expect(go()?.disabled).toBe(true);
  await type("2027-01-06");
  await click(go());
  expect([timelineOf(at(F)), on(N)]).toEqual([{ v: 1, from: "2027-01-06", by: "day", count: 14, w: 7 * 176 }, "2027-01-08"]);
  await key("z", { ctrlKey: true });
  expect([timelineOf(at(F)), on(N), at(N).x]).toEqual([days, "2027-01-08", 4 * 176 + 8]);
}, 20_000);

it("adds one from the command menu, clear of what is there, and from the empty board with three notes on it", async () => {
  await open();
  await run("timeline.add");
  expect(panel()?.querySelector("input")?.value).toBe(startOf("week", todayKey(), weekStart()));
  await click([...(panel()?.querySelectorAll<HTMLElement>("[role=radio]") ?? [])].find((r) => r.textContent === "A year"));
  await click(go());
  const made = [...doc()].filter(([id, s]) => id !== F && s.kind === "frame"), f = made[0]?.[1] as BoxShape;
  expect([made.length, f.text, timelineOf(f)]).toEqual([1, "Timeline", { v: 1, from: startOf("month", startOf("week", todayKey(), weekStart())), by: "month", count: 12, w: 12 * 176 }]);
  const old = at(F);
  expect(f.x >= old.x + old.w || f.x + f.w <= old.x || f.y >= old.y + old.h || f.y + f.h <= old.y).toBe(true);
  await key("z", { ctrlKey: true });
  expect([...doc()].filter(([, s]) => s.kind === "frame")).toHaveLength(1);

  render(null, el);
  net = relay();
  await open();
  await click(el.querySelector<HTMLElement>('[data-starter="timeline"]'));
  const all = [...doc()], week = startOf("week", todayKey(), weekStart()), notes = all.filter(([, s]) => s.kind === "sticky").map(([id]) => on(id));
  expect(notes).toEqual([`${week}/${plusDays(week, 6)}`, `${plusDays(week, 7)}/${plusDays(week, 13)}`, `${plusDays(week, 14)}/${plusDays(week, 27)}`]);
  await key("z", { ctrlKey: true });
  await eventually(() => expect(doc().size).toBe(0));
}, 30_000);

it("makes a frame a timeline, and the things in it get the dates they stand at", async () => {
  put(F, { ...at(F), timeline: undefined, w: 800 });
  put(N, box({ x: 400, y: 20, text: "Write the brief" }));
  await open();
  await press(700, 600);
  await run("timeline.make");
  await type("2027-01-04");
  await click(go());
  expect([timelineOf(at(F))?.count, at(F).w, on(N)]).toEqual([14, 14 * 176, "2027-01-11"]);
}, 20_000);

it("with the switch off offers no timeline, and one that is there works all the same", async () => {
  mocks.settings = {};
  await open();
  await press(900, 600);
  expect(commands.available(ctx()).filter((c) => /^timeline\.(add|make|days)$/.test(c.id))).toEqual([]);
  expect(said()).toContain("A timeline from Jan 4 to 10");
  await drag([60, 160], [60 + 176, 160]);
  expect(on(N)).toBe("2027-01-05");
  expect(commands.available(ctx()).some((c) => c.id === "timeline.date")).toBe(true);
}, 20_000);

it("lets someone who may only look see the dates, and change none", async () => {
  await open("viewer");
  await press(100, 160);
  expect(said()).toContain("On Mon, Jan 4");
  await key("ArrowRight", { ctrlKey: true });
  await drag([60, 160], [600, 160]);
  expect(on(N)).toBe("2027-01-04");
}, 20_000);
