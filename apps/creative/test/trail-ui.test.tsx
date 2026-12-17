// @vitest-environment happy-dom
// Trail (Labs): a session started from what Canvas or Builder sent shows the whole path the work took, on the start sheet and
// under its title, keeps it with the session on this device, and carries it on. Off, nothing of it is read, kept or sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown) => unknown), settings: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, on: () => () => {},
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
import { TRAIL_BOOK_KEY } from "../src/trail";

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
  fx.rooms.clear(); fx.openView.mockReset(); fx.kv.clear(); fx.settings = { labsTrail: true };
  fx.apps = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.builder", enabled: true }];
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const sent = () => fx.openView.mock.calls.at(-1)?.[0] as { app: string; view: string; params: { handoff: Record<string, unknown> } } | undefined;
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
const chips = (within: ParentNode | null) => [...(within?.querySelectorAll("nav.mini-trail li") ?? [])].map((li) => li.textContent);
const putOnBoard = async () => {
  const more = [...root.querySelectorAll<HTMLElement>("header.bar button")].find((b) => b.getAttribute("aria-label") === "More");
  await act(() => { more?.click(); });
  await act(async () => { [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Put on a board")?.click(); });
  await flush();
  return sent();
};

describe("Trail in Creative (Labs)", () => {
  it("shows the path on the start sheet and under the session's title, keeps it with the session and carries it on", async () => {
    await mount();
    await send(arrival());
    expect(chips(dialog())).toEqual(["BuilderLaunch tracker", "CanvasTrip planner", "Creative"]);
    expect(dialog()?.textContent).not.toContain("From Canvas: Trip planner");
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    const header = root.querySelector("header.bar");
    expect(chips(header)).toEqual(["BuilderLaunch tracker", "CanvasTrip planner", "Creative"]);
    expect(header?.textContent).not.toContain("From Canvas");
    const book = fx.kv.get(TRAIL_BOOK_KEY) as { key: string; trail: { from: string }[] }[];
    expect(book).toHaveLength(1);
    expect(book[0]?.key).toMatch(/^c/);
    expect(book[0]?.trail.map((s) => s.from)).toEqual(["builder", "canvas"]);
    // Each earlier stop opens the work there again.
    await act(async () => { button("Open in Builder: Launch tracker", header)?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
    const o = await putOnBoard();
    expect(o?.app).toBe("dev.mini.canvas");
    expect(Object.keys(o?.params.handoff ?? {})).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back", "trail"]);
    expect(o?.params.handoff.trail).toEqual([EARLIER, { from: "canvas", title: "Trip planner", at: expect.any(Number), back: { go: "f1:2" } }]);
  });

  it("shows a kept path when the session is opened again later", async () => {
    fx.kv.set(TRAIL_BOOK_KEY, [{ key: "s-kept", trail: [EARLIER, { from: "canvas", title: "Board", at: 5 }] }]);
    await mount();
    await send({ session: "s-kept", title: "Kept session", kind: "review" });
    expect(chips(root.querySelector("header.bar"))).toEqual(["BuilderLaunch tracker", "CanvasBoard", "CreativeKept session"]);
    // A stop with no way back is named but is not a button.
    expect(button("Open in Canvas: Board", root)).toBeUndefined();
  });

  it("with the lab off, reads no trail, keeps none and sends none", async () => {
    fx.settings = {};
    await mount();
    await send(arrival());
    expect(dialog()?.querySelector("nav.mini-trail")).toBeNull();
    expect(dialog()?.textContent).toContain("From Canvas: Trip planner");
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    expect(root.querySelector("header.bar nav.mini-trail")).toBeNull();
    expect(root.querySelector("header.bar")?.textContent).toContain("From Canvas: Trip planner");
    expect(fx.kv.has(TRAIL_BOOK_KEY)).toBe(false);
    const o = await putOnBoard();
    expect(Object.keys(o?.params.handoff ?? {})).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back"]);
  });
});
