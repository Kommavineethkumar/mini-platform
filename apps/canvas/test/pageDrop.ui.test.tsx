// @vitest-environment happy-dom
// A Browser tab dropped on the board (src/usePageDrop.ts): the shell hands over the page and the point, and it becomes the same link
// card a dropped address does, one step of the board's Undo. A personal canvas (its room in the collab host's own kv) is real; the
// host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  take: null as null | ((t: unknown) => unknown), into: [] as unknown[],
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(),
  listeners: new Map<string, (data: unknown) => void>(), handlers: new Map<string, (input: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: {} }; }, settings: {},
    on: (event: string, cb: (data: unknown) => void) => { mocks.listeners.set(event, cb); return () => { mocks.listeners.delete(event); }; },
    handle: (name: string, fn: (input: unknown) => unknown) => { mocks.handlers.set(name, fn); return () => { mocks.handlers.delete(name); }; },
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    activeInterval: () => () => {},
    pages: { into: (w: unknown) => { mocks.into.push(w); }, onTake: (fn: (t: unknown) => unknown) => { mocks.take = fn; return () => { mocks.take = null; }; } },
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape as Shape } from "../src/model";
import { pageRefusal } from "../src/usePageDrop";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return { collab, kv };
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });


it("says why a board cannot take a page now, in words", () => {
  const ok = { readOnly: false, past: false, presenting: false, busy: false };
  expect(pageRefusal(ok)).toBeNull();
  expect(pageRefusal({ ...ok, readOnly: true })).toBe("This board is view only, so the page was not added.");
  expect(pageRefusal({ ...ok, past: true })).toBe("This is an earlier version of the board. Go back to today's board, then add the page.");
  expect(pageRefusal({ ...ok, presenting: true })).toBe("The board is being presented. End the show, then add the page.");
  expect(pageRefusal({ ...ok, busy: true })).toBe("Finish what you are writing or drawing on the board, then add the page.");
});

describe("in the app", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const label = () => must(host.querySelector("canvas"), "canvas").getAttribute("aria-label");
  const cards = (): Shape[] => {
    const out: Shape[] = [];
    const walk = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      if (o.kind === "sticky") { out.push(o as unknown as Shape); return; }
      for (const x of Object.values(o)) walk(x);
    };
    for (const v of roomKv.store.values()) walk(v);
    return out;
  };
  const drop = async (taken: unknown) => { let out: unknown; await act(async () => { out = await must(mocks.take, "onTake")(taken); }); await tick(); return out; };

  beforeEach(async () => {
    mocks.into = []; mocks.listeners.clear();
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(60);
  });
  afterEach(() => { render(null, host); });

  it("takes pages while a board is open, and nothing once the view is gone", async () => {
    expect(mocks.into.at(-1)).toBe("board");
    await act(async () => { render(null, host); });
    expect(mocks.into.at(-1)).toBeNull();
  });
  it("puts a card with its source where the page was let go, and Undo takes it off", async () => {
    const stage = must(host.querySelector<HTMLElement>(".stage"), "stage");
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({ left: 0, top: 50, width: 800, height: 600, right: 800, bottom: 650, x: 0, y: 50, toJSON: () => ({}) } as DOMRect);
    expect(await drop({ pages: [{ url: "https://tides.example/a", title: "Tides", tabId: "t1" }], at: { x: 100, y: 150 } })).toEqual({ ok: true });
    const [one] = cards();
    expect(one?.text).toBe("Tides\ntides.example");
    expect(one?.source).toEqual({ kind: "page", url: "https://tides.example/a", title: "Tides" });
    await drop({ pages: [{ url: "https://b.example/" }], at: { x: 500, y: 350 } });
    const two = cards().find((c) => c !== one && c.text === "b.example");
    // The same board, so the two cards are as far apart as the two points were.
    expect([must(two).x + must(two).w / 2 - (must(one).x + must(one).w / 2), must(two).y + must(two).h / 2 - (must(one).y + must(one).h / 2)]).toEqual([400, 200]);
    await act(async () => { must([...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Undo"), "Undo").click(); });
    await tick();
    expect(label()).toBe("Canvas with 1 shape");
  });
});
