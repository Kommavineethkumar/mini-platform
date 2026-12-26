// @vitest-environment happy-dom
// Leave as one motion (Trail, Labs): a way back that opens a session and says where it came from (`from`) arrives with the kit's
// moment, "From Builder · Tally"; an older way back with no `from`, or one that is not read, opens the session as before with no
// moment; the offer's way back gives the kit's send-off on the button pressed; with the lab off nothing plays.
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
import { backArrived } from "../src/trailArrive";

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

const moment = () => document.body.querySelector<HTMLElement>(".mini-trail-arrive");
const line = () => document.body.querySelector(".mini-trail-arrive .mini-trail-arrive-line");
const said = () => root.querySelector(".mini-trail-arrive-said")?.textContent ?? "";
const wayBack = (o: Record<string, unknown> = {}) => ({ session: "s9", title: "Spring launch", kind: "brainstorm", ...o });

describe("Leave as one motion, in Creative (Labs, Trail)", () => {
  it("a way back that says where it came from arrives with the session, in words", async () => {
    await mount();
    await send(wayBack({ from: { app: "builder", place: "Tally" } }));
    expect(root.querySelector("main.creative-app.session")).toBeTruthy();
    expect(moment()?.dataset.from).toBe("builder");
    expect(moment()?.hasAttribute("data-edge")).toBe(true);
    expect(line()?.getAttribute("title")).toBe("From Builder · Tally");
    expect(said()).toBe("From Builder: Tally");
  });

  it("an older way back, or a from that is not read, opens the session as before with no moment", async () => {
    await mount();
    await send(wayBack());
    expect(root.querySelector("main.creative-app.session")).toBeTruthy();
    expect(moment()).toBeNull();
    await send(wayBack({ session: "s10", from: { app: "builder", place: "Tally", userId: "u_1" } }));
    expect(root.querySelector("main.creative-app.session")).toBeTruthy();
    expect(moment()).toBeNull();
    expect(backArrived(wayBack({ from: { app: "creative", place: "Tally" } }), true)).toBeNull();
  });

  it("plays nothing with the lab off", async () => {
    fx.settings = {};
    await mount();
    await send(wayBack({ from: { app: "canvas", place: "Launch board" } }));
    expect(root.querySelector("main.creative-app.session")).toBeTruthy();
    expect(moment()).toBeNull();
    expect(backArrived(wayBack({ from: { app: "canvas", place: "Launch board" } }), false)).toBeNull();
  });

  it("the offer's way back gives the send-off on the button pressed, in Canvas's tint", async () => {
    await mount();
    await send(arrival({ trail: undefined }));
    const back = button("Open in Canvas", dialog());
    expect(back).toBeTruthy();
    if (back) back.getBoundingClientRect = () => ({ left: 300, top: 420, width: 120, height: 28, right: 420, bottom: 448, x: 300, y: 420, toJSON: () => ({}) }) as DOMRect;
    await act(async () => { back?.click(); });
    const off = document.body.querySelector<HTMLElement>(".mini-trail-leave");
    expect(off?.dataset.to).toBe("canvas");
    expect(off?.querySelector<HTMLElement>(".mini-trail-leave-at")?.style.transform).toBe("translate(300px, 420px)");
    await flush();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } });
    off?.remove();
  });
});
