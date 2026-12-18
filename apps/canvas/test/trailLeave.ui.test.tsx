// @vitest-environment happy-dom
// Leave as one motion (Trail, Labs): the way back from a board gives the kit's send-off on the button pressed and carries the
// board's name (`from`); a way back that opens this board and says where it came from arrives around what it opens, said aloud;
// an older way back with no `from`, or one that is not read, opens the board as before with no moment; with the lab off nothing
// plays and nothing more is sent. The host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), openView: vi.fn(), apps: [] as unknown, settings: {} as Record<string, unknown>,
  link: undefined as unknown, requests: vi.fn(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: mocks.params }; }, get settings() { return mocks.settings; }, get link() { return mocks.link; },
    on: (event: string, cb: (data: unknown) => void) => {
      const set = mocks.listeners.get(event) ?? new Set();
      set.add(cb); mocks.listeners.set(event, set);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    request: async (method: string, path: string) => { mocks.requests(method, path); return mocks.apps; },
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape as Shape } from "../src/model";
import { backArrived, boardPlace } from "../src/trailArrive";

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

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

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
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv, host };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });

const sending = (o: Record<string, unknown> = {}) => ({
  handoff: {
    v: 1, id: "abc12345def", at: Date.now(), from: "creative", title: "Offsite ideas", about: "Brainstorm · 3 cards · 2 votes",
    groups: [{ title: "Ideas", items: ["Idea: Walk and talk\n\n2 votes", "Question: Lunch?"] }, { title: "Decided", items: ["Action: Book the room"] }],
    back: { session: "s1", title: "Offsite ideas", kind: "brainstorm" }, ...o,
  },
});

const moment = () => document.body.querySelector<HTMLElement>(".mini-trail-arrive");
const button = (name: string, within: ParentNode) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);

describe("Leave as one motion, in Canvas (Labs, Trail)", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(60);
  };
  const mount = async () => {
    const f = fakeCollab(SCOPE);
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([{ op: "set", id: "abc:1", value: shape({ x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 }]);
    r.close();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(60);
  };
  /** Open in Creative on the notice after a hand-off landed, pressed where a browser would have laid it out. */
  const openBack = async () => {
    await viewParams(sending({ id: `b${Math.random().toString(36).slice(2, 12)}` }));
    const back = must(button("Open in Creative", must(host.querySelector(".handoff-notice"), "notice")), "way back");
    back.getBoundingClientRect = () => ({ left: 500, top: 540, width: 130, height: 28, right: 630, bottom: 568, x: 500, y: 540, toJSON: () => ({}) }) as DOMRect;
    await act(async () => { back.click(); });
    const off = document.body.querySelector<HTMLElement>(".mini-trail-leave");
    await tick(20);
    return off;
  };

  beforeEach(() => {
    mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.requests.mockClear(); mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.link = undefined;
    mocks.apps = [{ id: "dev.mini.builder", enabled: true }, { id: "dev.mini.creative", enabled: true }];
  });
  afterEach(() => { render(null, host); for (const n of document.body.querySelectorAll(".mini-trail-leave")) n.remove(); });

  it("the way back gives the send-off on the button pressed, in Creative's tint, and says the board's name", async () => {
    await mount();
    const off = await openBack();
    expect(off?.dataset.to).toBe("creative");
    expect(off?.querySelector<HTMLElement>(".mini-trail-leave-at")?.style.transform).toBe("translate(500px, 540px)");
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.creative", view: "main",
      params: { session: "s1", title: "Offsite ideas", kind: "brainstorm", from: { app: "canvas", place: "My space" } } });
  });

  it("with the lab off, no send-off and the way back as before", async () => {
    mocks.settings = {};
    await mount();
    const off = await openBack();
    expect(off).toBeNull();
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.creative", view: "main", params: { session: "s1", title: "Offsite ideas", kind: "brainstorm" } });
  });

  it("a way back that says where it came from arrives around what it opens, said aloud", async () => {
    await mount();
    await viewParams({ go: "abc:1", from: { app: "builder", place: "Tally" } });
    const o = must(moment(), "moment");
    expect(o.dataset.from).toBe("builder");
    expect(o.querySelector(".mini-trail-arrive-line")?.getAttribute("title")).toBe("From Builder · Tally");
    expect(host.querySelector(".mini-trail-arrive-said")?.textContent).toBe("From Builder: Tally");
  });

  it("an older way back, or a from that is not read, opens the board as before with no moment", async () => {
    await mount();
    await viewParams({ go: "abc:1" });
    expect(moment()).toBeNull();
    await viewParams({ go: "abc:1", from: { app: "builder", place: "Tally", who: "Asha Verma" } });
    expect(moment()).toBeNull();
    expect(backArrived({ go: "abc:1", from: { app: "canvas", place: "Launch board" } }, true)).toBeNull();
    expect(backArrived({ from: { app: "builder", place: "Tally" } }, true)).toBeNull();
    expect(backArrived({ go: "abc:1", from: { app: "builder", place: "Tally" } }, false)).toBeNull();
    expect(boardPlace(SCOPE, null)).toBe("My space");
    expect(boardPlace(SCOPE, "canvas.copy.abc")).not.toBe("My space");
    expect(boardPlace(null, null)).toBe("");
  });
});
