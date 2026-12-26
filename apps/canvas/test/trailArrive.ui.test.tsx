// @vitest-environment happy-dom
// Arrive where you were sent (Trail, Labs): what Creative or Builder puts on a board arrives with the kit's moment, a ring where
// the shapes are drawn and one line saying where they came from, once; a reload that brings the same hand-off back plays nothing,
// and with the lab off nothing plays. The host is faked.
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
import { arrivedOnScreen, boardArrived } from "../src/trailArrive";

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

const line = () => document.body.querySelector(".mini-trail-arrive .mini-trail-arrive-line");

describe("Arrive where you were sent, in Canvas (Labs, Trail)", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let appKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(60);
  };
  const mount = async (kv = fakeKv()) => {
    const f = fakeCollab(SCOPE);
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([{ op: "set", id: "abc:1", value: shape({ x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 }]);
    r.close();
    mocks.collab = f.collab; appKv = kv; mocks.kv = appKv;
    await act(async () => { render(<App />, host); });
    await tick(60);
  };

  beforeEach(() => {
    mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.requests.mockClear(); mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.link = undefined;
    mocks.apps = [{ id: "dev.mini.builder", enabled: true }, { id: "dev.mini.creative", enabled: true }];
  });
  afterEach(() => { render(null, host); });

  it("plays the moment once around what arrived, with the sender and the place in words; a reload does not replay it", async () => {
    await mount();
    await viewParams(sending());
    const o = must(document.body.querySelector<HTMLElement>(".mini-trail-arrive"), "moment");
    expect(o.dataset.from).toBe("creative");
    expect(line()?.getAttribute("title")).toBe("From Creative · Offsite ideas");
    // The ring is where the shapes are drawn on the stage; Canvas's own notice already says the words aloud, so the moment does not.
    expect(o.querySelector<HTMLElement>(".mini-trail-arrive-at")?.style.transform).toMatch(/^translate\(-?\d+px, -?\d+px\)$/);
    expect(host.querySelector(".mini-trail-arrive-said")).toBeNull();
    expect(o.getAttribute("aria-hidden")).toBe("true");

    // A reload: a new Canvas on this device, the same view params. The hand-off was put on the board once, so nothing plays.
    render(null, host);
    expect(line()).toBeNull();
    await mount(appKv);
    await viewParams(sending());
    expect(line()).toBeNull();
  });

  it("plays nothing with the lab off", async () => {
    mocks.settings = {};
    await mount();
    await viewParams(sending({ id: "off12345def" }));
    expect(host.querySelector(".handoff-notice")?.textContent).toContain("From Creative: Offsite ideas");
    expect(line()).toBeNull();
  });

  it("places the ring where the shapes are painted, through the view", () => {
    const b = new Map([["a", { x: 100, y: 50, w: 200, h: 100 }], ["b", { x: 350, y: 80, w: 50, h: 200 }]]);
    expect(arrivedOnScreen(["a", "b", "gone"], (id) => b.get(id), { x: 50, y: 0, zoom: 2 }, { left: 10, top: 20 })).toEqual({ x: 110, y: 120, w: 600, h: 460 });
    expect(arrivedOnScreen(["gone"], (id) => b.get(id), { x: 0, y: 0, zoom: 1 }, { left: 0, top: 0 })).toBeNull();
    expect(boardArrived("h1", "builder", "Tally", [])).toBeNull();
    expect(boardArrived("h1", "builder", "Tally", ["a"])).toEqual({ arrival: { key: "board:h1", from: "builder", place: "Tally" }, ids: ["a"] });
  });
});
