// @vitest-environment happy-dom
// The talk travels with the board (Trail, Labs; src/talkAgain.ts, docs/design/trail.md "The talk travels with the board"). A talk's
// session carries the talk's key on its listing in the workspace's list of sessions, so any device that lists the session finds it
// by the key: "Open the talk" from another device opens the same session, and how the talk is going is answered there too. Two
// sessions with one key (started before the list synced): the earliest. Pure first, then two devices, then the app.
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
import { readTalkStatus } from "../src/feedbackLink";
import type { SessionInfo } from "../src/model";
import { keepTalkIn, listTalkOn, readTalks, storedTalks, talkKeyOf, talkSessionHere, talkSessionOf, TALKS_KEY } from "../src/talkAgain";

const by = { id: "me", name: "Rico" };
const KEY = "abcdefgh12345678", OTHER = "zzzzzzzz99999999";
const listing = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Talk: Tally", kind: "review", by, at: 10, ...o });
const memKv = () => {
  const store = new Map<string, unknown>();
  return { store, get: async <T,>(k: string) => store.get(k) as T | undefined, set: async (k: string, v: unknown) => { store.set(k, v); } };
};

describe("the key on a session's listing", () => {
  it("is read strictly: 16 letters and digits, else none", () => {
    expect(talkKeyOf(listing({ talk: KEY }))).toBe(KEY);
    expect(talkKeyOf(listing())).toBeNull();
    for (const talk of ["short", 7, { key: KEY }, `${KEY} `, null]) expect(talkKeyOf({ ...listing(), talk })).toBeNull();
    expect(talkKeyOf(undefined)).toBeNull();
  });

  it("finds the session listed with the key; of two, the earliest (then by id); only valid listings count", () => {
    const rows: Row[] = [
      { id: "c-late", value: listing({ talk: KEY, at: 30 }) },
      { id: "c-early", value: listing({ talk: KEY, at: 20 }) },
      { id: "c-other", value: listing({ talk: OTHER, at: 1 }) },
      { id: "c-bad", value: { talk: KEY, at: 0 } },
      { id: "NOT AN ID", value: listing({ talk: KEY, at: 0 }) },
    ];
    expect(talkSessionOf(KEY, null, rows)).toBe("c-early");
    expect(talkSessionOf(OTHER, null, rows)).toBe("c-other");
    expect(talkSessionOf(KEY, null, [{ id: "c-b", value: listing({ talk: KEY }) }, { id: "c-a", value: listing({ talk: KEY }) }])).toBe("c-a");
    expect(talkSessionOf("0000000000000000", null, rows)).toBeNull();
    expect(talkSessionOf("bad", "c-early", rows)).toBeNull();
  });

  it("falls back to this device's record, only for a session still listed, and the earliest still wins", () => {
    const rows: Row[] = [{ id: "c-mine", value: listing({ at: 5 }) }, { id: "c-theirs", value: listing({ talk: KEY, at: 9 }) }];
    expect(talkSessionOf(KEY, "c-mine", rows)).toBe("c-mine");
    expect(talkSessionOf(KEY, "c-mine", [rows[1] as Row])).toBe("c-theirs");
    expect(talkSessionOf(KEY, "c-gone", [])).toBeNull();
    expect(talkSessionOf(KEY, "c-mine", [{ id: "c-mine", value: listing({ at: 50 }) }, rows[1] as Row])).toBe("c-theirs");
  });

  it("is put on a listing that carries none, merged, and never over another or on a list this person can only view", async () => {
    const rows = new Map<string, SessionInfo>([["c-old", listing()], ["c-has", listing({ talk: OTHER })]]);
    const patch = vi.fn(async () => undefined);
    const room = (readOnly = false) => ({ readOnly, get: (id: string) => { const v = rows.get(id); return v ? { value: v } : undefined; }, patch });
    expect(await listTalkOn(room(true), "c-old", KEY)).toBe(false);
    expect(await listTalkOn(room(), "c-has", KEY)).toBe(false);
    expect(await listTalkOn(room(), "c-none", KEY)).toBe(false);
    expect(await listTalkOn(room(), "c-old", "bad")).toBe(false);
    expect(patch).not.toHaveBeenCalled();
    expect(await listTalkOn(room(), "c-old", KEY)).toBe(true);
    expect(patch).toHaveBeenCalledWith("c-old", { talk: KEY }, listing());
    expect(await listTalkOn(null, "c-old", KEY)).toBe(false);
  });
});

describe("two devices, one list of sessions", () => {
  it("device B, with no record of its own, finds the session device A started and says how it is going", async () => {
    const kvA = memKv(), kvB = memKv();
    // Device A started the talk: the session is listed with the key, and A keeps its own record too.
    const shared = new Map<string, SessionInfo>([["c-talk", listing({ talk: KEY })]]);
    await keepTalkIn(kvA, KEY, "c-talk", 10);
    const rows = () => [...shared].map(([id, value]) => ({ id, value }));
    expect(await talkSessionHere(kvA, KEY, rows())).toBe("c-talk");
    expect(await talkSessionHere(kvB, KEY, rows())).toBe("c-talk");
    expect(await kvB.get(TALKS_KEY)).toBeUndefined();
    const pane = { collab: undefined, kv: kvB as never, listed: (s: string) => shared.get(s), sessions: rows };
    expect(await readTalkStatus(KEY, pane)).toEqual({ started: true });
    expect(await readTalkStatus(KEY, pane, { back: true })).toEqual({ started: true, back: { session: "c-talk", title: "Talk: Tally", kind: "review" } });
    // Without the list (an older pane), device B cannot tell, as before.
    expect(await readTalkStatus(KEY, { ...pane, sessions: undefined })).toEqual({ started: false });
    // Only the key went in; nothing about who is there comes back.
    expect(JSON.stringify(await readTalkStatus(KEY, pane, { back: true }))).not.toContain("Rico");
  });
});

// ------------------------------------------------------------------ in the app

function fakeRoom(initial: Row[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async (id: string, fields: object) => { entries = entries.map((e) => (e.id === id ? { id, value: { ...(e.value as object), ...fields } } : e)); for (const fn of listeners) fn(); }),
    batch: vi.fn(async () => {}),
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
const arrival = (talk: Record<string, unknown>) => ({
  handoff: {
    v: 1, id: `h${Math.random().toString(36).slice(2, 12)}`, at: Date.now(), from: "canvas", title: "Tally", kind: "review", cards: [],
    seeded: { v: 1, cards: [{ text: "Only in this frame: the button “Export”", part: { k: "button", t: "Export" } }] }, talk, back: { go: "f1:2" },
  },
});

describe("a talk opened from another device", () => {
  const mount = async (listed: Row[]) => {
    const sessions = fakeRoom(listed);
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

  it("the first talk is listed with its key", async () => {
    const { sessions } = await mount([]);
    await send(arrival({ v: 1, key: KEY }));
    const b = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim() === "Start session");
    await act(async () => { b?.click(); });
    await flush(); await flush();
    const [id, value] = sessions.update.mock.calls[0] ?? [];
    expect(talkKeyOf(value)).toBe(KEY);
    // The listing carries the key alone beside what it always had: no card words.
    expect(Object.keys(value as object).sort()).toEqual(["at", "by", "kind", "talk", "title"]);
    expect(readTalks(fx.kv.get(TALKS_KEY))).toEqual([{ key: KEY, session: id, at: expect.any(Number) }]);
  });

  it("with no record on this device, Open the talk opens the session listed with the key: no sheet, no second session", async () => {
    const { sessions } = await mount([{ id: "ctalk0001", value: listing({ talk: KEY }) }]);
    await send(arrival({ v: 1, key: KEY, add: [] }));
    expect(dialog()).toBeNull();
    expect(opened()).not.toBeNull();
    expect(sessions.update).not.toHaveBeenCalled();
    expect(sessions.patch).not.toHaveBeenCalled();
  });

  it("two sessions with one key: the earliest opens, on every device", async () => {
    await mount([{ id: "ctalk0002", value: listing({ talk: KEY, at: 20, title: "Later" }) }, { id: "ctalk0001", value: listing({ talk: KEY, at: 10, title: "Earlier" }) }]);
    await send(arrival({ v: 1, key: KEY, add: [] }));
    expect(dialog()).toBeNull();
    expect(root.textContent).toContain("Earlier");
  });

  it("a session found only by this device's record gets the key on its listing, so other devices find it", async () => {
    fx.kv.set(TALKS_KEY, storedTalks([{ key: KEY, session: "ctalk0001", at: 1 }]));
    const { sessions } = await mount([{ id: "ctalk0001", value: listing() }]);
    await send(arrival({ v: 1, key: KEY, add: [] }));
    expect(opened()).not.toBeNull();
    expect(sessions.patch).toHaveBeenCalledWith("ctalk0001", { talk: KEY }, listing());
  });
});
