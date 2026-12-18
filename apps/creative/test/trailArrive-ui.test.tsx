// @vitest-environment happy-dom
// Arrive where you were sent (Trail, Labs): a session started from what Canvas or Builder sent arrives with the kit's moment,
// which says where it came from once; a reload that brings the same hand-off back plays nothing, and with the lab off nothing plays.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown) => unknown), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, get link() { return fx.link; }, on: () => () => {},
    request: async () => fx.apps,
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { HANDOFF_SEEN_KEY } from "../src/handoff";
import { sessionArrived } from "../src/trailArrive";

const by = { id: "me", name: "Rico" };
function fakeRoom(initial: { id: string; value: unknown }[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  const changed = () => { for (const fn of listeners) fn(); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; changed(); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.openView.mockReset(); fx.kv.clear(); fx.settings = { labsTrail: true }; fx.link = undefined;
  fx.apps = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.builder", enabled: true }];
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const EARLIER = { from: "builder", title: "Launch tracker", at: Date.now() - 60_000, back: { project: "p1" } };
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Trip planner", kind: "brainstorm", cards: ["Pick dates"], back: { go: "f1:2" }, trail: [EARLIER], ...o },
});
const mount = async () => {
  const sessions = fakeRoom([]);
  fx.rooms.set("sessions", sessions);
  fx.rooms.set("*", fakeRoom([]));
  await act(async () => { render(<App />, root); });
  await flush();
  return { sessions };
};
const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); };
const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
const button = (name: string, within: ParentNode | null = document.body) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);

const line = () => document.body.querySelector(".mini-trail-arrive .mini-trail-arrive-line");
const said = () => root.querySelector(".mini-trail-arrive-said")?.textContent ?? "";

describe("Arrive where you were sent, in Creative (Labs, Trail)", () => {
  it("plays the moment once over the new session, with the sender and the place in words; a reload does not replay it", async () => {
    await mount();
    await send(arrival());
    // The sheet that offers the session is not the arrival yet: the session is.
    expect(line()).toBeNull();
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    expect(root.querySelector("main.creative-app.session")).toBeTruthy();
    const o = document.body.querySelector(".mini-trail-arrive");
    expect(o?.getAttribute("data-from")).toBe("canvas");
    expect(o?.hasAttribute("data-edge")).toBe(true);
    expect(line()?.getAttribute("title")).toBe("From Canvas · Trip planner");
    expect(said()).toBe("From Canvas: Trip planner");
    expect(fx.kv.get(HANDOFF_SEEN_KEY)).toEqual(["abc12345def"]);

    // A reload: a new Creative, the same view params. The hand-off was taken already, so nothing is offered or played.
    await act(() => render(null, root));
    expect(line()).toBeNull();
    await mount();
    await send(arrival());
    expect(dialog()).toBeNull();
    expect(line()).toBeNull();
    expect(said()).toBe("");
  });

  it("plays nothing with the lab off", async () => {
    fx.settings = {};
    await mount();
    await send(arrival({ id: "off12345def" }));
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    expect(root.querySelector("main.creative-app.session")).toBeTruthy();
    expect(line()).toBeNull();
    expect(sessionArrived({ id: "x", from: "builder", title: "Tally" }, false)).toBeNull();
    expect(sessionArrived({ id: "x", from: "builder", title: "Tally" }, true)).toEqual({ key: "session:x", from: "builder", place: "Tally" });
  });
});
