// @vitest-environment happy-dom
// "Lay out pages" on a real board (pages/useLayPages.tsx, LayPages.tsx, App.tsx): the Agent's ask is shown and puts nothing down, its answer
// says nothing of what was found, a press lays the ticked rows out as one step of Undo, and on a shared board they go on a board of one's own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown>, openView: vi.fn(), cap: vi.fn(), rows: new Map<string, unknown>(), on: new Map<string, Set<(d: unknown) => void>>(), handlers: new Map<string, (i: unknown, c?: unknown) => Promise<unknown>>(), tabs: [] as object[], calls: [] as string[] }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>(), handle = (id: string, fn: (i: unknown, c?: unknown) => Promise<unknown>) => { mocks.handlers.set(id, fn); return () => { mocks.handlers.delete(id); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, get settings() { return mocks.settings; }, get view() { return { params: {} }; },
      kv: { get: async (k: string) => mocks.rows.get(k), set: async (k: string, v: unknown) => void mocks.rows.set(k, v), delete: async (k: string) => void mocks.rows.delete(k), list: async () => [] },
      pages: { into: () => {}, onTake: () => () => {} }, shared: { show: () => {}, onOpen: () => () => {}, did: () => {}, openItem: () => {} },
      on: (e: string, cb: (d: unknown) => void) => { const set = mocks.on.get(e) ?? new Set(); set.add(cb); mocks.on.set(e, set); return () => { set.delete(cb); }; },
      handle, duplicate: real.makeDuplicate(handle as never), ui: { setTitle: () => {}, toast: () => {}, openView: mocks.openView, rect: async () => ({ x: 200, y: 50, w: 800, h: 600 }) },
      activeInterval: () => () => {}, visible: true, onActive: (cb: (on: boolean) => void) => { cb(true); return () => {}; }, cap: mocks.cap, call: async (id: string) => { mocks.calls.push(id); return id === "browser.tabs.list.v1" ? { tabs: mocks.tabs } : {}; },
    },
  };
});
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape } from "../src/model";
import { pageOf } from "../src/pages/page";
import { LAY_ACTION, LAY_KEY } from "../src/pages/layAsk";
import { fakeCollab, relay, teamScope } from "./teamNet";

HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 6 }) : () => {}), set: () => true })) as never;
vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} });
vi.stubGlobal("createImageBitmap", async () => ({ width: 1280, height: 800, close() {} }));
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const MINE = personalCollabScope("ws_1", { workspace: "My space" });
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

describe("laying pages out", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let room: CanvasRoom | undefined, net: ReturnType<typeof relay>, state: Record<string, unknown>;
  const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 160) throw e; } await tick(25); } };
  const canvas = () => must(host.querySelector("canvas"), "canvas"), shapes = () => must(room, "room").entries().map((e) => e.value as BoxShape);
  const ops = (op: string) => mocks.cap.mock.calls.filter(([c, o]) => c === "host.webview" && o === op).map(([, , a]) => a as Record<string, unknown>);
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
  const ask = (input: unknown, actor: object = { kind: "app", appId: "dev.mini.agent" }) => must(mocks.handlers.get(LAY_ACTION), "the action")(input, { actor });
  const dialog = () => document.querySelector(".lay-pages"), press = async (name: string) => { const b = must([...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === name), name); await act(async () => { b.click(); }); await tick(); };
  const frames = () => shapes().filter((s) => s.kind === "frame").map((s) => s.text), pages = () => shapes().filter((s) => pageOf(s));

  beforeEach(() => {
    net = relay(); room = undefined; state = {}; mocks.settings = { labsPages: true }; mocks.rows.clear(); mocks.on.clear(); mocks.handlers.clear(); mocks.calls = []; mocks.openView.mockReset();
    mocks.tabs = [{ id: "t1", url: "https://a.example/one", title: "Secret plan" }, { id: "t2", url: "https://a.example/two", title: "Two" }, { id: "t3", url: "https://b.example/", title: "Bee" }];
    let n = 0;
    mocks.cap.mockReset().mockImplementation(async (c: string, op: string, a: Record<string, unknown>) => {
      if (c !== "host.webview") return { actions: [] };
      if (op === "create") return { id: `wv_${++n}` };
      if (op === "eval") return { result: String(a.script).includes("__miniSiteMap") ? { done: true, title: "Docs", links: [["https://docs.example/guide/a", "A"], ["https://docs.example/guide/b", "B"]], map: [] } : { ...state } };
      return op === "capture" ? { data: "AAAA", mime: "image/jpeg" } : {};
    });
  });
  afterEach(async () => { await act(async () => { render(null, host); }); document.querySelectorAll(".lay-pages").forEach((e) => { e.remove(); }); });

  it("the Agent asks: the person sees the rows, nothing is on the board, and the answer names no tab and no number", async () => {
    await open(MINE);
    expect(mocks.calls).not.toContain("browser.tabs.list.v1");
    let answer: unknown;
    await act(async () => { answer = await ask({ what: "tabs" }); });
    expect(answer).toMatchObject({ asked: true });
    expect(JSON.stringify(answer)).not.toMatch(/Secret|example|\d/);
    await eventually(() => expect(dialog()?.textContent).toContain("3 pages in 2 rows"));
    expect(dialog()?.textContent).toContain("The Agent asks to put these on a board.");
    expect(shapes()).toHaveLength(0);
    expect(mocks.rows.has(LAY_KEY)).toBe(false);
    await press("Not now");
    expect(dialog()).toBeNull(); expect(shapes()).toHaveLength(0);
  });

  it("a press puts the ticked rows down, and one Undo takes them off", async () => {
    await open(MINE);
    await act(async () => { await ask({ what: "tabs" }); });
    await eventually(() => expect(dialog()?.textContent).toContain("Lay out 3 pages"));
    await act(async () => { must(dialog()?.querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1], "the second tick").click(); });
    await press("Lay out 2 pages");
    await eventually(() => expect(frames()).toEqual(["a.example"]));
    expect(pages()).toHaveLength(2);
    expect(dialog()).toBeNull();
    await act(async () => { canvas().focus(); canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })); });
    await eventually(() => expect(shapes()).toHaveLength(0));
  });

  it("a site is opened once, signed in to nothing, on the press alone", async () => {
    await open(MINE);
    await act(async () => { await ask({ what: "site", site: "docs.example" }); });
    await tick(200);
    expect(ops("create")).toHaveLength(0);
    await press("Find its pages");
    await eventually(() => expect(dialog()?.textContent).toContain("Guide"));
    expect(ops("create")).toHaveLength(1);
    expect(ops("create")[0]).toMatchObject({ url: "https://docs.example/", private: true, stayOut: { ownNetwork: true } });
    expect(ops("close")).toHaveLength(1);
  });

  it("on a shared board they go on a new board of the person's own", async () => {
    await open(teamScope("member"));
    await act(async () => { await ask({ what: "pages", rows: [{ name: "Read", pages: ["https://a.example/one"] }] }, { kind: "external", name: "Helper" }); });
    await eventually(() => expect(dialog()?.textContent).toContain("They go on a new board of your own"));
    expect(dialog()?.textContent).toContain("“Helper” asks");
    const team = must(room, "room");
    await press("Lay out 1 page");
    await tick(200);
    expect(team.entries()).toHaveLength(0);
  });

  it("with the switch off there is no row and the action says so; an ask that is none is told why", async () => {
    mocks.settings = {};
    await open(MINE);
    expect(await ask({ what: "tabs" })).toMatchObject({ asked: false, note: expect.stringContaining("Labs") });
    mocks.settings = { labsPages: true };
    await act(async () => { render(null, host); });
    await open(MINE);
    expect(await ask({ what: "site" })).toMatchObject({ asked: false, note: expect.stringContaining("site") });
    expect(dialog()).toBeNull();
  });
});
