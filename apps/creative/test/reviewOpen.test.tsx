// @vitest-environment happy-dom
// Where this frame went (Trail, Labs; Canvas src/FrameWhereMark.tsx, src/reviewFollows.ts `reviewSessionIn`). A board's "Open" on the
// review of a frame's sketch sends the sketch again with the key it first went with. Creative noted which session that key started
// on this device: when that session is still listed here, it opens in place of the start sheet and nothing is added. A key it does
// not know, or a session no longer listed here, is offered as a new review, as before, and the new session is noted in its place.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; value: unknown };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>,
  params: null as null | ((p: unknown) => unknown), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
      onScope: () => () => {},
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, on: () => () => {},
    request: async () => [{ id: "dev.mini.canvas", enabled: true }],
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { readSketchReviews, reviewSessionIn, SKETCH_REVIEWS_KEY, storedSketchReviews } from "../src/reviewFollows";

const by = { id: "me", name: "Rico" };
const KEY = "abcdefgh12345678";
const SKETCH = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: {
    v: 1, id: `h${Math.random().toString(36).slice(2, 12)}`, at: Date.now(), from: "canvas", title: "Sign-up idea", kind: "review", cards: [],
    screen: SKETCH, sketchKey: KEY, back: { go: "f1:2" }, ...o,
  },
});

describe("the review a key started, on this device", () => {
  it("is found by the key, quietly", async () => {
    const kv = { get: async <T,>(k: string): Promise<T | undefined> => (k === SKETCH_REVIEWS_KEY ? storedSketchReviews([{ sketchKey: KEY, session: "c1", at: 1 }]) as T : undefined) };
    expect(await reviewSessionIn(kv, KEY)).toBe("c1");
    expect(await reviewSessionIn(kv, "zzzzzzzzzzzzzzzz")).toBeNull();
    expect(await reviewSessionIn(kv, "not a key")).toBeNull();
    expect(await reviewSessionIn(undefined, KEY)).toBeNull();
    expect(await reviewSessionIn({ get: async <T,>(): Promise<T | undefined> => { throw new Error("no"); } }, KEY)).toBeNull();
  });
});

function fakeRoom(initial: Row[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; for (const fn of listeners) fn(); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.kv.clear(); fx.openView.mockReset(); fx.settings = { labsTrail: true };
  localStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };

describe("a review opened again from the board", () => {
  const SESSION = "creview01";
  const mount = async (o: { listed?: boolean } = {}) => {
    const sessions = fakeRoom(o.listed === false ? [] : [{ id: SESSION, value: { title: "Sign-up idea", kind: "review", by, at: 1 } }]);
    const session = fakeRoom([]);
    fx.rooms.set("sessions", sessions);
    fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    return { sessions, session };
  };
  const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); await flush(); };
  const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const opened = () => root.querySelector("main.creative-app.session");
  const start = async () => {
    const b = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim() === "Start session");
    await act(async () => { b?.click(); });
    await flush();
    await flush();
  };

  it("a key this device noted, its session still listed: that review opens, no sheet, nothing written", async () => {
    fx.kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ sketchKey: KEY, session: SESSION, at: 1 }]));
    const { sessions, session } = await mount();
    await send(arrival());
    expect(dialog()).toBeNull();
    expect(opened()).not.toBeNull();
    expect(sessions.update).not.toHaveBeenCalled();
    expect(session.update).not.toHaveBeenCalled();
  });

  it("a fresh key (Start a session about this): the start sheet, as before", async () => {
    await mount();
    await send(arrival());
    expect(dialog()).not.toBeNull();
    expect(opened()).toBeNull();
  });

  it("a session no longer listed here: offered as a new review, then noted against the same key", async () => {
    fx.kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ sketchKey: KEY, session: SESSION, at: 1 }]));
    const { sessions } = await mount({ listed: false });
    await send(arrival());
    expect(dialog()).not.toBeNull();
    await start();
    const started = sessions.update.mock.calls[0]?.[0] as string;
    expect(started).not.toBe(SESSION);
    expect(readSketchReviews(fx.kv.get(SKETCH_REVIEWS_KEY))).toEqual([{ sketchKey: KEY, session: started, at: expect.any(Number) }]);
  });

  it("with the lab off, the key is not read: a new session as always", async () => {
    fx.settings = {};
    fx.kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ sketchKey: KEY, session: SESSION, at: 1 }]));
    await mount();
    await send(arrival());
    expect(dialog()).not.toBeNull();
    expect(opened()).toBeNull();
  });
});
