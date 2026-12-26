// @vitest-environment happy-dom
// Pick the talk up again (Trail, Labs; src/talkAgain.ts). "Talk it over" from a board names its talk with a random key,
// `talk: { v: 1, key, add? }`. Creative notes which session that key started on this device; a later hand-off with the same key
// opens that session again in place of the start sheet and adds only the seeded cards `add` lists, none whose words the session
// already has. A key Creative cannot find, or a session no longer listed here, is offered as a new session, as before.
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
import { readSessionArrival } from "../src/handoff";
import { LIMITS, type Card } from "../src/model";
import type { SeedCard } from "../src/talkOver";
import {
  arrivalTalk, keepTalk, keepTalkIn, readTalk, readTalks, seedsToAdd, storedTalks, talkSessionIn, TALKS_KEY, TALKS_LIMITS, unseenSeeds, type TalkStarted,
} from "../src/talkAgain";

const by = { id: "me", name: "Rico" };
const KEY = "abcdefgh12345678";
const MISSING = { text: "Not in this frame now: the field “Due date”", part: { k: "field", t: "Due date" } };
const RENAMED = { text: "Sketch said “Log in”, this frame says “Sign in”", part: { k: "button", t: "Sign in" } };
const ADDED = { text: "Only in this frame: the button “Export”", part: { k: "button", t: "Export" } };
const seed = (c: { text: string; part: { k: string; t: string } }): SeedCard => ({ text: c.text, about: c.part as SeedCard["about"] & object });
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: {
    v: 1, id: `h${Math.random().toString(36).slice(2, 12)}`, at: Date.now(), from: "canvas", title: "Tally", kind: "review", cards: [],
    seeded: { v: 1, cards: [MISSING, RENAMED, ADDED] }, talk: { v: 1, key: KEY }, back: { go: "f1:2" }, ...o,
  },
});

describe("what Creative reads of the talk", () => {
  it("reads exactly { v: 1, key } or { v: 1, key, add }, strictly; anything else is no talk, never a refusal", () => {
    expect(readTalk({ v: 1, key: KEY })).toEqual({ key: KEY });
    expect(readTalk({ v: 1, key: KEY, add: [] })).toEqual({ key: KEY, add: [] });
    expect(readTalk({ v: 1, key: KEY, add: [ADDED.text] })).toEqual({ key: KEY, add: [ADDED.text] });
    const bad: unknown[] = [
      undefined, null, "talk", [], { key: KEY }, { v: 2, key: KEY }, { v: 1 }, { v: 1, key: "short" }, { v: 1, key: "abcdefgh1234567!" }, { v: 1, key: 7 },
      { v: 1, key: KEY, by: "Asha" }, { v: 1, key: KEY, add: "Export" }, { v: 1, key: KEY, add: [""] }, { v: 1, key: KEY, add: [7] },
      { v: 1, key: KEY, add: ["x".repeat(LIMITS.text + 1)] }, { v: 1, key: KEY, add: Array.from({ length: TALKS_LIMITS.add + 1 }, (_, i) => `Card ${i}`) },
    ];
    for (const b of bad) {
      expect(readTalk(b)).toBeNull();
      expect(arrivalTalk(arrival({ talk: b }))).toBeNull();
      expect(readSessionArrival(arrival({ talk: b }), Date.now())?.ok).toBe(true);
    }
    expect(arrivalTalk(arrival())).toEqual({ key: KEY });
    expect(arrivalTalk(arrival({ from: "builder" }))).toBeNull();
    expect(arrivalTalk(arrival({ kind: "brainstorm" }))).toBeNull();
    expect(arrivalTalk({ go: "f1:2" })).toBeNull();
  });

  it("adds only the seeded cards add lists, by their words, once each, in their order", () => {
    const seeds = [seed(MISSING), seed(RENAMED), seed(ADDED)];
    expect(seedsToAdd(seeds, [ADDED.text, `  ${MISSING.text.toUpperCase()} `])).toEqual([seed(MISSING), seed(ADDED)]);
    expect(seedsToAdd(seeds, [])).toEqual([]);
    expect(seedsToAdd(seeds, undefined)).toEqual([]);
    expect(seedsToAdd(null, [ADDED.text])).toEqual([]);
    expect(seedsToAdd([seed(ADDED), seed(ADDED)], [ADDED.text])).toEqual([seed(ADDED)]);
  });

  it("never adds a card whose words the session already has, and at most 12", () => {
    const entries = [
      { value: { t: "card", text: "not in this  frame now: the field “Due date”", lane: "change", by, at: 1 } },
      { value: { t: "sketch", text: ADDED.text } }, { value: null },
    ];
    expect(unseenSeeds([seed(MISSING), seed(ADDED), seed(ADDED)], entries)).toEqual([seed(ADDED)]);
    const many = Array.from({ length: 20 }, (_, i) => ({ text: `Card ${i}` }));
    expect(unseenSeeds(many, [])).toHaveLength(12);
  });
});

describe("which session a talk started, on this device", () => {
  it("reads only exactly { key, session, at }, one per key, the newest 40", () => {
    const good: TalkStarted = { key: KEY, session: "c1", at: 3 };
    expect(readTalks(storedTalks([good]))).toEqual([good]);
    for (const b of [null, { ...good, by: "Asha" }, { ...good, key: "nope" }, { ...good, session: "Not a session" }, { ...good, at: -1 }, { key: KEY, session: "c1" }]) {
      expect(readTalks({ v: 1, talks: [b] })).toEqual([]);
    }
    for (const s of [undefined, [], { talks: [good] }, { v: 2, talks: [good] }]) expect(readTalks(s)).toEqual([]);
    expect(readTalks({ v: 1, talks: [good, { ...good, session: "c2" }] })).toEqual([{ ...good, session: "c2" }]);
    let list: TalkStarted[] = [];
    for (let i = 0; i < 45; i++) list = keepTalk(list, { key: `k${String(i).padStart(15, "0")}`, session: `c${i}`, at: i });
    expect(list).toHaveLength(TALKS_LIMITS.entries);
    expect(keepTalk(list, { key: "bad", session: "c1", at: 1 })).toEqual(list);
  });

  it("is kept and found by the key, quietly", async () => {
    const store = new Map<string, unknown>();
    const kv = { get: async <T,>(k: string) => store.get(k) as T | undefined, set: async (k: string, v: unknown) => { store.set(k, v); } };
    expect(await talkSessionIn(kv, KEY)).toBeNull();
    await keepTalkIn(kv, KEY, "c1", 5);
    expect(await talkSessionIn(kv, KEY)).toBe("c1");
    await keepTalkIn(kv, "bad", "c2", 5);
    expect(readTalks(store.get(TALKS_KEY))).toHaveLength(1);
    expect(await talkSessionIn(undefined, KEY)).toBeNull();
    expect(await talkSessionIn({ get: async <T,>(): Promise<T | undefined> => { throw new Error("no"); } }, KEY)).toBeNull();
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

describe("a talk picked up again", () => {
  const SESSION = "ctalk0001";
  const mount = async (o: { listed?: boolean; had?: Row[] } = {}) => {
    const sessions = fakeRoom(o.listed === false ? [] : [{ id: SESSION, value: { title: "Tally", kind: "review", by, at: 1 } }]);
    const session = fakeRoom(o.had ?? []);
    fx.rooms.set("sessions", sessions);
    fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    return { sessions, session };
  };
  const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); await flush(); };
  const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const start = async () => {
    const b = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim() === "Start session");
    await act(async () => { b?.click(); });
    await flush();
    await flush();
  };
  const added = (session: ReturnType<typeof fakeRoom>) => session.update.mock.calls.map((c) => c[1] as Card).filter((v) => v.t === "card");
  const opened = () => root.querySelector("main.creative-app.session");

  it("first time: the start sheet as before, and the new session is noted against the talk's key", async () => {
    const { sessions } = await mount({ listed: false });
    await send(arrival());
    expect(dialog()).not.toBeNull();
    await start();
    const started = sessions.update.mock.calls[0]?.[0] as string;
    expect(readTalks(fx.kv.get(TALKS_KEY))).toEqual([{ key: KEY, session: started, at: expect.any(Number) }]);
  });

  it("Open the talk: the same session opens, no sheet, nothing added", async () => {
    fx.kv.set(TALKS_KEY, storedTalks([{ key: KEY, session: SESSION, at: 1 }]));
    const { sessions, session } = await mount();
    await send(arrival({ talk: { v: 1, key: KEY, add: [] } }));
    expect(dialog()).toBeNull();
    expect(opened()).not.toBeNull();
    expect(sessions.update).not.toHaveBeenCalled();
    expect(added(session)).toHaveLength(0);
  });

  it("Add new differences: the same session opens with only those added, about their parts, none it already has", async () => {
    fx.kv.set(TALKS_KEY, storedTalks([{ key: KEY, session: SESSION, at: 1 }]));
    const had: Row[] = [{ id: "c-had", value: { t: "card", text: RENAMED.text, lane: "change", by, at: 1 } }];
    const { sessions, session } = await mount({ had });
    await send(arrival({ talk: { v: 1, key: KEY, add: [RENAMED.text, ADDED.text] } }));
    expect(dialog()).toBeNull();
    expect(opened()).not.toBeNull();
    expect(sessions.update).not.toHaveBeenCalled();
    expect(added(session).map((c) => ({ text: c.text, lane: c.lane, about: c.about }))).toEqual([
      { text: ADDED.text, lane: "change", about: { k: "button", t: "Export" } },
    ]);
    expect(root.textContent).toContain("1 card from Canvas added to To change.");
  });

  it("a session no longer listed here: offered as a new session with every card, then noted in its place", async () => {
    fx.kv.set(TALKS_KEY, storedTalks([{ key: KEY, session: SESSION, at: 1 }]));
    const { sessions, session } = await mount({ listed: false });
    await send(arrival({ talk: { v: 1, key: KEY, add: [ADDED.text] } }));
    expect(dialog()).not.toBeNull();
    expect(dialog()?.querySelectorAll(".offer-list li")).toHaveLength(3);
    await start();
    expect(added(session)).toHaveLength(3);
    const started = sessions.update.mock.calls[0]?.[0] as string;
    expect(started).not.toBe(SESSION);
    expect(readTalks(fx.kv.get(TALKS_KEY))).toEqual([{ key: KEY, session: started, at: expect.any(Number) }]);
  });

  it("with the lab off, the talk is not read: a new session as always", async () => {
    fx.settings = {};
    fx.kv.set(TALKS_KEY, storedTalks([{ key: KEY, session: SESSION, at: 1 }]));
    await mount();
    await send(arrival({ talk: { v: 1, key: KEY, add: [] } }));
    expect(dialog()).not.toBeNull();
    expect(opened()).toBeNull();
  });
});
