// @vitest-environment happy-dom
// Trail (Labs): what Creative or Builder puts on a board shows the whole path the work took, keeps it on this device against
// the shapes it put down, and carries it on from those shapes. Off, nothing of it is read, kept or sent. The host is faked.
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
import { validShape, type BoxShape as Shape, type Shape as CanvasShape } from "../src/model";
import type { Coords } from "../src/collab";
import { TRAIL_BOOK_KEY } from "../src/trail";
import { APPS_PATH } from "../src/handoff";
import { copyOps } from "../src/duplicate";
import { fakeCollab as fakeTeam, relay, teamScope } from "./teamNet";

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
const FROM = { app: "canvas", place: "My space" };

const sending = (o: Record<string, unknown> = {}) => ({
  handoff: {
    v: 1, id: "abc12345def", at: Date.now(), from: "creative", title: "Offsite ideas", about: "Brainstorm · 3 cards · 2 votes",
    groups: [{ title: "Ideas", items: ["Idea: Walk and talk\n\n2 votes", "Question: Lunch?"] }, { title: "Decided", items: ["Action: Book the room"] }],
    back: { session: "s1", title: "Offsite ideas", kind: "brainstorm" }, ...o,
  },
});

const EARLIER = { from: "builder", title: "Launch tracker", at: Date.now() - 60_000, back: { project: "p1" } };

describe("Trail in Canvas (Labs)", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  let appKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(60);
  };
  const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  const notice = () => must(host.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice"), "notice");
  const mount = async () => {
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([{ op: "set", id: "abc:1", value: shape({ x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 }]);
    r.close();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    await act(async () => { render(<App />, host); });
    await tick(60);
  };
  const pick = async (label: string) => {
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes(label)), label);
    await act(async () => { row.click(); });
    await tick(60);
    return mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
  };

  const pauseBook = () => {
    let release!: () => void;
    const paused = new Promise<void>((done) => { release = done; });
    const read = appKv.get.bind(appKv);
    const get = vi.spyOn(appKv, "get").mockImplementation(async (key) => {
      if (key === TRAIL_BOOK_KEY) await paused;
      return read(key);
    });
    return { release, get };
  };
  const turnOff = async () => {
    mocks.settings = { labsTrail: false };
    await act(async () => { for (const cb of mocks.listeners.get("settings") ?? []) cb(mocks.settings); });
  };

  beforeEach(() => {
    mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.requests.mockClear(); mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.link = undefined;
    mocks.apps = [{ id: "dev.mini.builder", enabled: true }, { id: "dev.mini.creative", enabled: true }];
  });
  afterEach(() => { render(null, host); void roomKv; });

  it("shows the whole path in the notice, each earlier stop opening it there again, and keeps it on this device", async () => {
    await mount();
    await viewParams(sending({ trail: [EARLIER, { from: "mail", title: "x", at: 1 }] }));
    const trail = must(notice().querySelector("nav.mini-trail"), "trail");
    expect([...trail.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["BuilderLaunch tracker", "CreativeOffsite ideas", "Canvas"]);
    expect(trail.querySelector("li:last-child")?.getAttribute("aria-current")).toBe("location");
    // The sender's own chip is the way back, so the notice has no second button for it.
    expect(button("Open in Creative", notice())).toBeUndefined();
    await act(async () => { must(button("Open in Builder: Launch tracker", trail), "chip").click(); });
    await tick(20);
    // Leave as one motion: the way back also names the board it came from, as its title shows it.
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p1", from: FROM } });
    await act(async () => { must(button("Open in Creative: Offsite ideas", trail), "chip").click(); });
    await tick(20);
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.creative", view: "main", params: { session: "s1", title: "Offsite ideas", kind: "brainstorm", from: FROM } });
    const book = appKv.store.get(TRAIL_BOOK_KEY) as { key: string; trail: { from: string }[]; ids: string[] }[];
    expect(book).toHaveLength(1);
    expect(book[0]?.trail.map((s) => s.from)).toEqual(["builder", "creative"]);
    // The top-level shapes the arrival added: the title, the one origin block under it, and a frame per lane.
    expect(book[0]?.ids.length).toBe(1 + 1 + 2);
  });

  it("carries the path on from the shapes that arrived, with the trail as the hand-off's last key", async () => {
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    const sent = await pick("Make an app from this");
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back", "trail"]);
    expect(sent.params.handoff.trail).toEqual([EARLIER, { from: "creative", title: "Offsite ideas", at: expect.any(Number), back: { session: "s1", title: "Offsite ideas", kind: "brainstorm" } }]);
  });

  it("keeps the plain note for a first hop, and still remembers the sender", async () => {
    await mount();
    await viewParams(sending());
    expect(notice().querySelector("nav.mini-trail")).toBeNull();
    expect(notice().textContent).toContain("From Creative: Offsite ideas");
    const sent = await pick("Start a session about this");
    expect((sent.params.handoff.trail as { from: string }[]).map((s) => s.from)).toEqual(["creative"]);
  });

  it("does not save an arrival's path if Trail is turned off while reading the book", async () => {
    await mount();
    const { release, get } = pauseBook();
    await viewParams(sending({ trail: [EARLIER] }));
    expect(get).toHaveBeenCalledWith(TRAIL_BOOK_KEY);
    expect(notice().querySelector("nav.mini-trail")).toBeTruthy();
    await turnOff();
    release();
    await tick();
    expect(appKv.store.has(TRAIL_BOOK_KEY)).toBe(false);
    expect(notice().querySelector("nav.mini-trail")).toBeNull();
    expect(button("Open in Creative", notice())).toBeTruthy();
  });

  it.each(["book", "apps"])("still sends the selection but not its path if Trail turns off while waiting for %s", async (pending) => {
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    const { release, get } = pauseBook();
    let resume = release;
    const apps = mocks.apps;
    if (pending === "apps") {
      release();
      mocks.apps = new Promise((done) => { resume = () => done(apps); });
    }
    await pick("Make an app from this");
    expect(get).toHaveBeenCalledWith(TRAIL_BOOK_KEY);
    expect(mocks.openView).not.toHaveBeenCalled();
    await turnOff();
    resume();
    await tick();
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    const sent = mocks.openView.mock.calls[0]?.[0];
    expect(sent.app).toBe("dev.mini.builder");
    expect(sent.params.handoff.prefill).toContain("Walk and talk");
    expect(sent.params.handoff).not.toHaveProperty("trail");
  });

  it("with the lab off, reads no trail, keeps none and sends none", async () => {
    mocks.settings = {};
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    expect(notice().querySelector("nav.mini-trail")).toBeNull();
    expect(button("Open in Creative", notice())).toBeTruthy();
    expect(appKv.store.has(TRAIL_BOOK_KEY)).toBe(false);
    const sent = await pick("Make an app from this");
    expect(Object.keys(sent.params.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
  });

  // Who is there now (work.here): Canvas answers for the board it has open, and the notice asks about its earlier stops.
  function fakeLink(answers: Record<string, unknown> = {}) {
    const served = new Map<string, { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    const asked: [string, unknown][] = [];
    const closed: string[] = [];
    const link = {
      provide: (id: string, opts: { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => {
        const up = id in answers;
        const status = { link: id, state: up ? "up" : "down", ...(up ? {} : { reason: "no_provider" }) };
        return {
          status, on: (ev: string, fn: (s: unknown) => void) => { if (ev === "status") setTimeout(() => fn(status), 0); return () => {}; },
          call: async (_name: string, args: unknown) => { asked.push([id, args]); return answers[id]; }, close: () => { closed.push(id); },
        };
      },
    };
    return { link, served, asked, closed };
  }

  it("answers who else is on the board it has open, and nothing for a way back it would not open", async () => {
    const f = fakeLink();
    mocks.link = f.link;
    await mount();
    const canvas = must(f.served.get("work.here.canvas"), "provider");
    expect(canvas.onCall?.("here", { back: { go: "abc:1" } }, { appId: "dev.mini.builder" })).toEqual({ count: 0, hues: [], at: expect.any(Number) });
    expect(canvas.onCall?.("here", { back: { go: "not a link" } }, { appId: "dev.mini.builder" })).toBeNull();
    expect(canvas.onCall?.("here", { back: { go: "abc:1", board: "copy-1" } }, { appId: "dev.mini.builder" })).toBeNull();
  });

  it("does not advertise cached teammates as there now when the open shared board is offline", async () => {
    const f = fakeLink(), net = relay();
    mocks.link = f.link;
    const canvasUser = fakeTeam(teamScope("member"), net);
    const asha = fakeTeam(teamScope("viewer", { id: "usr_asha", name: "Asha" }), net);
    // Seed one existing anchor. The subsequent presence reads cannot add or change board entries.
    const seed = await canvasUser.collab.room<Shape, never>("canvas", { validate: validShape });
    await seed.batch([{ op: "set", id: "abc:1", value: shape({ text: "Planning" }), ifSeq: 0 }]);
    seed.close();

    // Open the real Canvas provider and an ordinary distinct teammate on the same SDK room.
    mocks.collab = canvasUser.collab;
    await act(async () => { render(<App />, host); });
    await tick(60);
    const peer = await asha.collab.room<Shape, never>("canvas", { validate: validShape });
    try {
      peer.setPresence({});
      await tick(150);
      const provider = must(f.served.get("work.here.canvas"), "shared-board provider");
      const ask = () => provider.onCall?.("here", { back: { go: "abc:1" } }, { appId: "dev.mini.creative" });
      const before = copy(net.log);
      expect(ask()).toMatchObject({ count: 1 });
      await act(() => net.status("offline"));
      expect(peer.status).toBe("offline");
      expect(host.querySelector(".board-offline")?.textContent).toContain("You are offline.");
      expect(ask()).toBeNull();
      expect(net.log).toEqual(before);
      expect(mocks.openView).not.toHaveBeenCalled();
    } finally { peer.close(); }
  });

  it("with the lab off, answers nothing and asks nothing", async () => {
    mocks.settings = {};
    const f = fakeLink({ "work.here.creative": { count: 2, hues: [1, 3] } });
    mocks.link = f.link;
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    expect(f.served.size).toBe(0);
    expect(f.asked).toEqual([]);
  });

  it("shows who is in the session the work came from now, and its chip reads as joining them", async () => {
    const f = fakeLink({ "work.here.creative": { count: 2, hues: [1, 3], at: 1, names: ["leak"] } });
    mocks.link = f.link;
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    await tick(40);
    const trail = must(notice().querySelector("nav.mini-trail"), "trail");
    const chip = must(button("Join them in Creative: Offsite ideas. 2 people are in this session now", trail), "chip with people");
    expect([...chip.querySelectorAll<HTMLElement>(".mini-trail-dot")].map((d) => d.dataset.peerHue)).toEqual(["1", "3"]);
    expect(trail.textContent).not.toContain("leak");
    expect(f.asked).toEqual([["work.here.creative", { back: { session: "s1", title: "Offsite ideas", kind: "brainstorm" } }]]);
    // Builder keeps no room, so its stop is never asked about, and reads as before.
    expect(button("Open in Builder: Launch tracker", trail)).toBeTruthy();
    await act(async () => { chip.click(); });
    await tick(20);
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.creative", view: "main", params: { session: "s1", title: "Offsite ideas", kind: "brainstorm", from: FROM } });
  });

  it("reads a missing provider as nobody, quietly", async () => {
    const f = fakeLink();
    mocks.link = f.link;
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    await tick(40);
    const trail = must(notice().querySelector("nav.mini-trail"), "trail");
    expect(button("Open in Creative: Offsite ideas", trail)).toBeTruthy();
    expect(trail.querySelector(".mini-trail-people")).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
  const handoffCommand = (target: "creative" | "builder") => target === "builder" ? "Make an app from this" : "Start a session about this";
  it.each([
    ["creative", "Trail book"], ["creative", "catalogue"], ["builder", "Trail book"], ["builder", "catalogue"],
  ] as const)("retires a Canvas-to-%s handoff when a copy opens during the %s read", async (target, waitingOn) => {
    await mount();
    const collab = mocks.collab as MiniCollab;
    const board = "canvas.copy.fixture";
    const copyRoom = await collab.room<CanvasShape, Coords>(board, { validate: validShape, scope: "personal" });
    await copyRoom.batch(copyOps(new Map([["next:1", shape({ kind: "sticky", text: "Second board fixture card" })]])));
    copyRoom.close();
    await viewParams(sending({ trail: [EARLIER] }));
    const book = appKv.store.get(TRAIL_BOOK_KEY);
    expect(book).toBeTruthy();
    const storedBoards = [...roomKv.store.entries()];
    const installed = mocks.apps;
    let resolveHeld!: (data: unknown) => void;
    let queuedRead = false;
    const held = new Promise<unknown>(resolve => { resolveHeld = resolve; });
    if (waitingOn === "Trail book") {
      const normalGet = appKv.get.bind(appKv);
      vi.spyOn(appKv, "get").mockImplementation(async (key: string) => {
        if (key === TRAIL_BOOK_KEY && !queuedRead) { queuedRead = true; return held; }
        return normalGet(key);
      });
    } else mocks.apps = held;

    const lookups = () => mocks.requests.mock.calls.filter(([method, path]) => method === "GET" && path === APPS_PATH).length;
    const before = lookups();
    await pick(handoffCommand(target));
    const alreadyRead = before + (waitingOn === "catalogue" ? 1 : 0);
    expect(lookups()).toBe(alreadyRead);
    expect(mocks.openView).not.toHaveBeenCalled();
    if (waitingOn === "Trail book") expect(queuedRead).toBe(true);
    await viewParams({ board, go: "next:1" });
    await vi.waitFor(() => expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
    mocks.apps = installed;
    await act(() => resolveHeld(waitingOn === "Trail book" ? book : installed));
    await tick(30);
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(lookups()).toBe(alreadyRead);

    const deliberate = await pick(handoffCommand(target));
    expect(lookups()).toBe(alreadyRead + 1);
    expect(mocks.openView).toHaveBeenCalledOnce();
    expect(deliberate.app).toBe(`dev.mini.${target}`);
    const draft = target === "builder" ? { prefill: expect.stringContaining("Second board fixture card") } : { cards: ["Second board fixture card"] };
    expect(deliberate.params.handoff).toMatchObject({ from: "canvas", ...draft, back: { go: "next:1", board } });
    expect(deliberate.params.handoff).not.toHaveProperty("trail");
    expect([...roomKv.store.entries()]).toEqual(storedBoards);
    expect(appKv.store.get(TRAIL_BOOK_KEY)).toEqual(book);
  });

  it.each(["creative", "builder"] as const)("preserves the same-board %s click snapshot if the Canvas selection changes while the catalogue is read", async target => {
    await mount();
    await viewParams(sending({ trail: [EARLIER] }));
    const installed = mocks.apps;
    let release!: (apps: unknown) => void;
    mocks.apps = new Promise(resolve => { release = resolve; });
    await pick(handoffCommand(target));
    expect(mocks.openView).not.toHaveBeenCalled();
    await viewParams({ go: "abc:1" });
    await vi.waitFor(() => expect(host.querySelector("canvas")?.getAttribute("aria-label")).toMatch(/1 selected$/));
    await act(() => release(installed));
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledOnce());
    const sent = mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
    expect(sent.app).toBe(`dev.mini.${target}`);
    const draft = target === "builder" ? { prefill: expect.stringContaining("Idea: Walk and talk") } : { cards: expect.arrayContaining(["Idea: Walk and talk"]) };
    expect(sent.params.handoff).toMatchObject({ title: "Offsite ideas", ...draft, trail: expect.arrayContaining([EARLIER]) });
  });

});
