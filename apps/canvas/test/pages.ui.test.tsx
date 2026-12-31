// @vitest-environment happy-dom
// Web pages on a real board (pages/useBoardPages.tsx, App.tsx) with the system's pages played by a few lines: off, a pasted address is the
// card it was and nothing is opened; on, it is a page, Enter goes into it and Escape comes back to the same view; and on a shared board
// nothing is opened until the person goes in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown>, openView: vi.fn(), cap: vi.fn(), rows: new Map<string, unknown>(), on: new Map<string, Set<(d: unknown) => void>>() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>(), handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, get settings() { return mocks.settings; }, get view() { return { params: {} }; },
      kv: { get: async (k: string) => mocks.rows.get(k), set: async (k: string, v: unknown) => void mocks.rows.set(k, v), delete: async (k: string) => void mocks.rows.delete(k), list: async () => [] },
      pages: { into: () => {}, onTake: () => () => {} }, shared: { show: () => {}, onOpen: () => () => {}, did: () => {}, openItem: () => {} },
      on: (e: string, cb: (d: unknown) => void) => { const set = mocks.on.get(e) ?? new Set(); set.add(cb); mocks.on.set(e, set); return () => { set.delete(cb); }; },
      handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: () => {}, openView: mocks.openView, rect: async () => ({ x: 200, y: 50, w: 800, h: 600 }) },
      activeInterval: () => () => {}, visible: true, onActive: (cb: (on: boolean) => void) => { cb(true); return () => {}; }, cap: mocks.cap, call: async () => ({}),
    },
  };
});
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { pageOf } from "../src/pages/page";
import type { PagesNow } from "../src/pages/pageDraw";
import { pagesLab, useBoardPages, type PagesHost } from "../src/pages/useBoardPages";
import { readPalette } from "../src/palette";
import type { Scene } from "../src/render";
import { Layout } from "../src/spatial";
import { ViewportCache } from "../src/viewportCache";
import { fakeCollab, relay, teamScope } from "./teamNet";

HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 6 }) : () => {}), set: () => true })) as never;
vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} });
vi.stubGlobal("createImageBitmap", async () => ({ width: 1280, height: 800, close() {} }));
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const MINE = personalCollabScope("ws_1", { workspace: "My space" }), URL1 = "https://site.example/plans";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

describe("web pages on a board", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let room: CanvasRoom | undefined, net: ReturnType<typeof relay>, state: Record<string, unknown>;
  const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 160) throw e; } await tick(25); } };
  const canvas = () => must(host.querySelector("canvas"), "canvas"), shapes = () => must(room, "room").entries().map((e) => e.value as BoxShape);
  const ops = (op: string) => mocks.cap.mock.calls.filter(([c, o]) => c === "host.webview" && o === op).map(([, , a]) => a as Record<string, unknown>);
  const key = async (k: string) => { await act(async () => { canvas().focus(); canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };
  const paste = async (text: string) => { await act(async () => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { types: ["text/plain"], getData: (t: string) => (t === "text/plain" ? text : ""), files: [], items: [] } }); canvas().focus(); canvas().dispatchEvent(e); }); await tick(60); };
  const over = () => ops("setBounds").filter((a) => (a.bounds as { x: number }).x > 0);
  const open = async (scope: CollabScope, start: Record<string, BoxShape> = {}) => {
    const f = fakeCollab(scope.kind === "personal" ? scope : teamScope("member"), net), real = f.collab.room;
    const seed = scope.kind === "personal" ? f.collab : fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab;
    const r = await seed.room<BoxShape, never>("canvas", { validate: validShape });
    await r.batch(Object.entries(start).map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();
    mocks.collab = { ...f.collab, room: async (name: string, o: never) => { const got = await real(name, o); if (name === "canvas") room = got as unknown as CanvasRoom; return got; } };
    await act(async () => { render(<App />, host); });
    await tick(80);
  };
  const PAGE: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 640, h: 400, rot: 0, fill: "neutral", stroke: "none", text: "Plans", source: { kind: "page", url: URL1, title: "Plans" }, page: { v: 1 } };

  beforeEach(() => {
    net = relay(); room = undefined; mocks.settings = { labsPages: true }; mocks.rows.clear(); mocks.on.clear(); mocks.openView.mockReset();
    state = { title: "Our plans", url: URL1, y: 0, typed: false, secret: false };
    let n = 0;
    mocks.cap.mockReset().mockImplementation(async (c: string, op: string, a: Record<string, unknown>) => {
      if (c !== "host.webview") return { actions: [] };
      if (op === "create") { const id = `wv_${++n}`; setTimeout(() => { for (const f of mocks.on.get("webview.event") ?? []) f({ id, event: "loaded" }); }, 5); return { id }; }
      if (op === "eval") return { result: String(a.script).includes("__miniBoardPage") ? { ...state } : true };
      if (op === "capture") return { data: "AAAA", mime: "image/jpeg" };
      return {};
    });
  });
  afterEach(async () => { await act(async () => { render(null, host); }); });

  it("is off unless it was turned on, and then an address is the card it always was", async () => {
    expect([{ labsPages: true }, { labsPages: 1 }, {}, null].map(pagesLab)).toEqual([true, false, false, false]);
    mocks.settings = {};
    await open(MINE);
    await paste(URL1);
    await eventually(() => expect(shapes()).toHaveLength(1));
    expect(pageOf(shapes()[0])).toBeNull();
    expect(ops("create")).toHaveLength(0);
  });

  it("on, an address is a page: its picture is taken by nobody, Enter goes in, Escape comes back", async () => {
    await open(MINE);
    await paste(URL1);
    await eventually(() => expect(pageOf(shapes()[0])?.url).toBe(URL1));
    await eventually(() => expect(ops("create").some((a) => a.private === true && a.url === URL1)).toBe(true));
    await key("Enter");
    await eventually(() => expect(over().length).toBeGreaterThan(0));
    const at = over()[0]?.bounds as { x: number; y: number };
    // In the window, not in Canvas's own frame.
    expect(at.x).toBeGreaterThanOrEqual(200); expect(at.y).toBeGreaterThanOrEqual(50);
    await eventually(() => expect(host.querySelector(".page-bar")?.textContent).toContain("Our plans"));
    expect(host.querySelector(".canvas-app")?.hasAttribute("data-in-page")).toBe(true);
    const live = must(ops("create").find((a) => !a.private), "the page itself");
    expect(live).toMatchObject({ url: URL1, engine: "system" });
    state.leave = { why: "escape" };
    await eventually(() => expect(host.querySelector(".canvas-app")?.hasAttribute("data-in-page")).toBe(false));
    expect(ops("hide").length).toBeGreaterThan(0);
    expect(JSON.stringify(shapes())).not.toMatch(/data:image|Our plans/);
  });

  it("on a shared board, a teammate's page is not opened, for a picture or at all, until the person goes in", async () => {
    await open(teamScope("member"), { "a:1": PAGE });
    await tick(900);
    expect(ops("create")).toHaveLength(0);
    await act(async () => { for (const type of ["pointerdown", "pointerup"]) canvas().dispatchEvent(new PointerEvent(type, { clientX: 300, clientY: 200, bubbles: true, button: 0, pointerId: 1 })); });
    await key("Enter");
    await eventually(() => expect(ops("create").length).toBeGreaterThan(0));
    expect(ops("create")[0]).toMatchObject({ url: URL1 });
  });

  it("moving the board uses its kept picture, and a page's picture that comes in is painted at once", async () => {
    const doc = new Map([["a:1" as ShapeId, PAGE as Shape]]), layout = new Layout(doc), vp = { x: -50, y: -50, zoom: 1 }, now: { current: (() => PagesNow) | null } = { current: null };
    const kv = { get: async (k: string) => mocks.rows.get(k), set: async (k: string, v: unknown) => void mocks.rows.set(k, v), delete: async () => {} };
    const stage = Object.assign(document.createElement("div"), { className: "stage" }), none = () => {};
    let painted = none, mine = (_: string[]) => {};
    const at: PagesHost = {
      kv: kv as never, board: "b", shared: false, readOnly: false, hidden: false, layout: () => layout, doc, vpRef: { current: vp }, shownRef: { current: vp }, stageRef: { current: stage }, canvasRef: { current: document.createElement("canvas") }, now,
      idle: () => true, invalidate: none, easeTo: none, setViewport: none, zoomAt: none, setSelection: none, commit: () => true, nextId: () => "a:2" as ShapeId, arrive: none, openBrowser: none, say: none,
    };
    function Probe() { const p = useBoardPages(at); painted = p.painted; mine = (u) => p.mine(u); return null; }
    await act(async () => { render(<Probe />, host); });
    await tick(100);
    const g = { ...Object.fromEntries("resetTransform setTransform transform translate scale rotate clearRect save restore fillRect strokeRect beginPath closePath moveTo lineTo rect roundRect ellipse arc clip stroke fill setLineDash fillText drawImage".split(" ").map((k) => [k, none])), measureText: (t: string) => ({ width: t.length * 7 }), canvas: { width: 800, height: 600 } } as unknown as CanvasRenderingContext2D;
    vi.stubGlobal("OffscreenCanvas", class { constructor(public width: number, public height: number) {} getContext() { return { ...g, canvas: this }; } });
    const cache = new ViewportCache(), pal = readPalette(document.documentElement);
    const paint = (x: number) => { at.vpRef.current = at.shownRef.current = { x, y: -50, zoom: 1 }; const pages = must(now.current, "pages")(); cache.render(g, { layout, moved: new Map(), selection: [], peers: [], guides: [], editing: null, draft: null, marquee: null, handles: false, grid: false, crisp: true, pages } as Scene, at.vpRef.current, { w: 800, h: 600, dpr: 1 }, pal); painted(); };
    paint(-50); paint(-48);
    const before = { ...cache.stats };
    for (const x of [-46, -44, -42, -40]) paint(x);
    expect(cache.stats.hits - before.hits).toBe(4);
    expect(cache.stats.fullPaints).toBe(before.fullPaints);
    // Its picture is there now: the kept one does not show it.
    await act(async () => { mine([URL1]); });
    await eventually(() => expect(must(now.current, "pages")().picture(URL1, "tiny")).not.toBeNull());
    const full = cache.stats.fullPaints;
    paint(-38);
    expect(cache.stats.fullPaints).toBe(full + 1);
    cache.dispose();
  });
});
