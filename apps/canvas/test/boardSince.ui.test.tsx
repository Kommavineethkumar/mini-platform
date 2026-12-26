// @vitest-environment happy-dom
// Since you last looked, on the screen (useBoardSince.tsx, SinceLine.tsx): a first visit says nothing, a return says it once, the
// last look moves on only when the line was seen, Show me walks through the places with the outline and the keyboard, Escape ends it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { visitKey, type Row } from "../src/boardSince";
import { newThread, type Note } from "../src/feedback";
import type { Rect, Shape, ShapeId } from "../src/model";
import { LINE_SEEN_MS } from "../src/SinceLine";
import { Layout } from "../src/spatial";
import { AWAY_MS, namesHere, PARTS_MS, useBoardSince } from "../src/useBoardSince";
import { fakeKv } from "./teamNet";

const ME = { id: "u_me", name: "Me" }, KEY = visitKey("board", ME.id), BEN = { id: "u_ben", name: "Ben" };
const box = (x: number, y = 0, text = "Note"): Shape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x, y, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text }) as Shape;
const row = <T,>(id: string, value: T, seq: number, by = "u_ben"): Row<T> => ({ id, value, seq, by });
const OLD = [row("a:1", box(0), 1), row("a:2", box(3000), 2)];

beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 11, 24, 10, 0) }); });
afterEach(() => { for (const f of cleanups.splice(0)) f(); vi.useRealTimers(); });
const cleanups: (() => void)[] = [];
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

type Props = { board: string | null; shapes: Row<Shape>[]; notes: Row<Note>[]; blocked: boolean; whole: boolean };
async function open(kv: ReturnType<typeof fakeKv>, start: Partial<Props> = {}, names: Record<string, string> = { u_ben: "Ben" }, request?: () => Promise<unknown>) {
  const host = document.createElement("div"), shown: Rect[] = [], halo: string[][] = [], read: string[] = [];
  document.body.append(host);
  let set: (p: Partial<Props>) => void = () => {};
  const back = vi.fn();
  function Board() {
    const [p, put] = useState<Props>({ board: "board", shapes: OLD, notes: [], blocked: false, whole: true, ...start });
    set = (x) => put((was) => ({ ...was, ...x }));
    const layout = new Layout(new Map(p.shapes.map((r) => [r.id as ShapeId, r.value])));
    const since = useBoardSince({
      board: p.board, me: ME, kv: kv as never, stand: { shapes: p.shapes, notes: p.notes, timeline: null }, whole: p.whole, blocked: p.blocked,
      ...namesHere({ names: Object.fromEntries(Object.entries(names).map(([k, v]) => [`user:${k}`, v])), peers: [], notes: [], scope: { kind: "workspace", workspaceId: "ws" } as never, request: request as never }),
      layout: () => ({ doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), frameName: () => "Pricing" }),
      show: (r) => { shown.push(r); }, halo: (ids) => { halo.push(ids); }, say: () => {}, read: (t) => { read.push(t); }, back,
    });
    return <div>{since?.node}</div>;
  }
  await act(async () => { render(<Board />, host); });
  await pass(100);
  const b = {
    shown, halo, read, back, text: () => host.textContent ?? "",
    set: async (p: Partial<Props>) => { await act(async () => set(p)); await pass(100); },
    press: async (name: string) => { const x = [...host.querySelectorAll<HTMLButtonElement>("button")].find((e) => e.textContent === name || e.getAttribute("aria-label") === name); if (!x) throw new Error(`no ${name}: ${host.textContent}`); await act(async () => { x.click(); }); },
    leave: async () => { await act(async () => render(null, host)); host.remove(); await pass(1); },
  };
  cleanups.push(() => { render(null, host); host.remove(); });
  return b;
}
/** Someone was here and left; then the board moved on. */
async function visited(kv: ReturnType<typeof fakeKv>) { const b = await open(kv); await b.leave(); await pass(3_600_000); }
const NEWER = [OLD[0] as Row<Shape>, row("a:2", box(3000, 40), 5), row("a:3", box(0, 2000, "Ask finance"), 6)];

describe("the line", () => {
  it("says nothing on a first visit, keeps the look as they leave, and says what changed on the next", async () => {
    const kv = fakeKv(), first = await open(kv);
    expect(first.text()).toBe("");
    expect(kv.store.size).toBe(0);
    await first.leave();
    expect(kv.store.get(KEY)).toMatchObject({ v: 1, seq: 2 });
    await pass(3_600_000);
    const second = await open(kv, { shapes: NEWER });
    expect(second.text()).toMatch(/^Since 10:00.AM: Ben changed 2 things · Show me$/);
  });
  it("comes back until it was on screen long enough to be seen, and then not again", async () => {
    const kv = fakeKv();
    await visited(kv);
    const hasty = await open(kv, { shapes: NEWER });
    await hasty.leave();
    expect(kv.store.get(KEY)).toMatchObject({ seq: 2 });
    const reader = await open(kv, { shapes: NEWER });
    expect(reader.text()).toContain("2 things");
    await pass(LINE_SEEN_MS);
    await reader.leave();
    expect(kv.store.get(KEY)).toMatchObject({ seq: 6 });
    expect((await open(kv, { shapes: NEWER })).text()).toBe("");
  });
  it("is not there on an empty board, while presenting or looking at the history, or on a board of one's own", async () => {
    const kv = fakeKv();
    await visited(kv);
    const b = await open(kv, { shapes: NEWER, blocked: true });
    expect(b.text()).toBe("");
    await b.set({ blocked: false });
    expect(b.text()).toContain("2 things");
    await b.set({ shapes: [] });
    expect(b.text()).toBe("");
    expect((await open(kv, { board: null, shapes: NEWER })).text()).toBe("");
  });
  it("waits for the comments and the history, but not for ever", async () => {
    const kv = fakeKv();
    await visited(kv);
    const b = await open(kv, { shapes: NEWER, whole: false });
    expect(b.text()).toBe("");
    await b.set({ whole: true, notes: [row<Note>("t:aaaaaaaaaaaa", newThread("a:1" as ShapeId, BEN, "Hi", Date.now()), 3)] });
    expect(b.text()).toContain("Ben changed 2 things, 1 new comment");
    const slow = await open(kv, { shapes: NEWER, whole: false });
    await pass(PARTS_MS);
    expect(slow.text()).toContain("Ben changed 2 things");
  });
  it("asks for the names it does not have, and counts without them when that fails", async () => {
    const kv = fakeKv(), request = vi.fn(async () => ({ members: [{ userId: "u_ben", name: "Ben Okafor" }] }));
    await visited(kv);
    expect((await open(kv, { shapes: NEWER }, {}, request)).text()).toContain("Ben Okafor changed 2 things");
    expect(request).toHaveBeenCalledTimes(1);
    expect((await open(kv, { shapes: NEWER }, {}, async () => { throw new Error("offline"); })).text()).toContain("2 things changed");
  });
  it("someone who left the board open on an empty chair is told when they come back to it", async () => {
    const kv = fakeKv(), b = await open(kv);
    await act(async () => { window.dispatchEvent(new Event("pointermove")); });
    await pass(AWAY_MS / 2);
    await b.set({ shapes: NEWER });
    expect(b.text()).toBe("");
    await pass(AWAY_MS);
    await act(async () => { window.dispatchEvent(new Event("pointermove")); });
    await pass(100);
    expect(b.text()).toContain("Ben changed 2 things");
  });
  it("a second board is looked at by itself, and the first is kept as it stood", async () => {
    const kv = fakeKv(), b = await open(kv);
    await b.set({ board: "other", shapes: NEWER });
    expect(kv.store.get(KEY)).toMatchObject({ seq: 2 });
    expect(b.text()).toBe("");
  });
});

describe("Show me", () => {
  it("walks from place to place with the outline on what is new, says what is there, and ends with Done", async () => {
    const kv = fakeKv();
    await visited(kv);
    const b = await open(kv, { shapes: NEWER });
    await b.press("Show me");
    expect(b.text()).toContain("Sticky note: Note1 changed");
    expect(b.text()).toContain("1 of 2");
    expect(b.halo.at(-1)).toEqual(["a:2"]);
    expect(b.shown.at(-1)).toMatchObject({ x: 3000, y: 40 });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Next place");
    await b.press("Next place");
    expect(b.halo.at(-1)).toEqual(["a:3"]);
    expect(b.text()).toContain("2 of 2");
    // Next has nowhere to go now: the keyboard is on Done, not on nothing.
    expect(document.activeElement?.textContent).toBe("Done");
    await b.press("Previous place");
    expect(b.halo.at(-1)).toEqual(["a:2"]);
    await b.press("Done");
    expect(b.text()).toBe("");
    expect(b.halo.at(-1)).toEqual([]);
    expect(b.back).toHaveBeenCalled();
    expect(kv.store.get(KEY)).toMatchObject({ seq: 6 });
  });
  it("Escape ends it, but not while something is being typed; presenting ends it too", async () => {
    const kv = fakeKv();
    await visited(kv);
    const b = await open(kv, { shapes: NEWER }), field = document.createElement("textarea");
    document.body.append(field); cleanups.push(() => field.remove());
    await b.press("Show me");
    const esc = () => new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(esc()); });
    expect(b.text()).toContain("1 of 2");
    await act(async () => { document.body.dispatchEvent(esc()); });
    expect(b.text()).toBe("");
    const again = await open(fakeKvFrom(kv, 2), { shapes: NEWER });
    await again.press("Show me");
    await again.set({ blocked: true });
    expect(again.halo.at(-1)).toEqual([]);
    await again.set({ blocked: false });
    expect(again.text()).toBe("");
  });
  it("a teammate takes a shape away under the walk: its place says so and nothing breaks", async () => {
    const kv = fakeKv();
    await visited(kv);
    const b = await open(kv, { shapes: NEWER });
    await b.press("Show me");
    await b.set({ shapes: NEWER.slice(0, 2) });
    const moved = b.shown.length;
    await b.press("Next place");
    expect(b.halo.at(-1)).toEqual([]);
    expect(b.shown).toHaveLength(moved);
    expect(b.text()).toContain("No longer on the board");
  });
  it("opens the first new comment of a place", async () => {
    const kv = fakeKv();
    await visited(kv);
    const frame = row("a:1", { ...box(0), kind: "frame" } as Shape, 1), notes = [row<Note>("t:aaaaaaaaaaaa", newThread("a:1" as ShapeId, BEN, "Hi", Date.now()), 3)];
    const b = await open(kv, { shapes: [frame, OLD[1] as Row<Shape>], notes });
    expect(b.text()).toContain("1 new comment from Ben");
    await b.press("Show me");
    expect(b.halo.at(-1)).toEqual(["a:1"]);
    await b.press("Read");
    expect(b.read).toEqual(["t:aaaaaaaaaaaa"]);
    expect(b.text()).toBe("");
  });
});
/** The same storage with the last look put back. */
function fakeKvFrom(kv: ReturnType<typeof fakeKv>, seq: number) { const v = kv.store.get(KEY) as object; kv.store.set(KEY, { ...v, seq }); return kv; }
