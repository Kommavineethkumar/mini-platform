// @vitest-environment happy-dom
// The review travels with the board (Trail, Labs; src/reviewFollows.ts, docs/design/trail.md "The review travels with the board"). A
// session started about a sketch from a board carries the sketch's key on its listing in the workspace's list of sessions, so any
// device that lists the session finds the review by the key: Open from Where this frame went on another device opens the same
// session, `review-live` counts it there, and an app made on another device than the one that sent the review still takes it over.
// Two sessions with one key: the earliest. Older listings without the key read exactly as before. Pure first, then two devices, then
// the app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personalCollabScope, type CollabScope } from "@mini/types";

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
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab, type WorkReviewMade } from "@mini/sdk";
import { App } from "../src/App";
import { readReviewLive } from "../src/feedbackLink";
import { roomOf, sessionProblem, SKETCH_ID, validItem, type Item, type ScreenWords, type SessionInfo } from "../src/model";
import {
  followSketch, keepSketchReviewIn, listReviewOn, readSketchReviews, reviewSessionFor, reviewSessionHere, reviewSessionOf, reviewSketchOf, SKETCH_REVIEWS_KEY,
  storedSketchReviews,
} from "../src/reviewFollows";
import { keepSketch } from "../src/sketchSession";
import { talkKeyOf, talkSessionOf } from "../src/talkAgain";

const by = { id: "me", name: "Rico" };
const KEY = "abcdefgh12345678", OTHER = "zzzzzzzz99999999";
const SKETCH: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const listing = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Sign-up idea", kind: "review", by, at: 10, ...o });
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const memKv = () => {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async <T,>(k: string) => (store.has(k) ? copy(store.get(k)) : undefined) as T | undefined,
    set: async (k: string, v: unknown) => { store.set(k, copy(v)); },
    delete: async (k: string) => { store.delete(k); },
    list: async (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)),
  };
};

describe("the sketch's key on a session's listing", () => {
  it("is read strictly: 16 letters and digits, else none; the listing stands either way", () => {
    expect(reviewSketchOf(listing({ review: KEY }))).toBe(KEY);
    expect(reviewSketchOf(listing())).toBeNull();
    for (const review of ["short", `${KEY}x`, "abcdefgh1234567!", 7, { sketch: KEY }, [KEY], `${KEY} `, null]) {
      expect(reviewSketchOf({ ...listing(), review }), JSON.stringify(review)).toBeNull();
      expect(sessionProblem({ ...listing(), review })).toBeNull();
    }
    expect(reviewSketchOf(undefined)).toBeNull();
    // A talk's key and a sketch's key name different things: neither is read as the other.
    expect(talkKeyOf(listing({ review: KEY }))).toBeNull();
    expect(reviewSketchOf(listing({ talk: KEY }))).toBeNull();
  });

  it("finds the session listed with the key; of two, the earliest (then by id); only valid listings count", () => {
    const rows: Row[] = [
      { id: "c-late", value: listing({ review: KEY, at: 30 }) },
      { id: "c-early", value: listing({ review: KEY, at: 20 }) },
      { id: "c-other", value: listing({ review: OTHER, at: 1 }) },
      { id: "c-talk", value: listing({ talk: KEY, at: 2 }) },
      { id: "c-bad", value: { review: KEY, at: 0 } },
      { id: "NOT AN ID", value: listing({ review: KEY, at: 0 }) },
    ];
    expect(reviewSessionOf(KEY, null, rows)).toBe("c-early");
    expect(reviewSessionOf(OTHER, null, rows)).toBe("c-other");
    expect(reviewSessionOf(KEY, null, [{ id: "c-b", value: listing({ review: KEY }) }, { id: "c-a", value: listing({ review: KEY }) }])).toBe("c-a");
    expect(reviewSessionOf("0000000000000000", null, rows)).toBeNull();
    expect(reviewSessionOf("bad", "c-early", rows)).toBeNull();
    // The talk's finder is unchanged by the shared rule: it reads only `talk`.
    expect(talkSessionOf(KEY, null, rows)).toBe("c-talk");
  });

  it("falls back to this device's record, only for a session still listed, and the earliest still wins", async () => {
    const rows: Row[] = [{ id: "c-mine", value: listing({ at: 5 }) }, { id: "c-theirs", value: listing({ review: KEY, at: 9 }) }];
    expect(reviewSessionOf(KEY, "c-mine", rows)).toBe("c-mine");
    expect(reviewSessionOf(KEY, "c-mine", [rows[1] as Row])).toBe("c-theirs");
    expect(reviewSessionOf(KEY, "c-gone", [])).toBeNull();
    expect(reviewSessionOf(KEY, "c-mine", [{ id: "c-mine", value: listing({ at: 50 }) }, rows[1] as Row])).toBe("c-theirs");
    // Read from this device's kv; an older listing with no key and this device's record: exactly as before.
    const kv = memKv();
    await keepSketchReviewIn(kv as never, KEY, "c-mine", 1);
    expect(await reviewSessionHere(kv as never, KEY, [rows[0] as Row])).toBe("c-mine");
    expect(await reviewSessionHere(memKv() as never, KEY, [rows[0] as Row])).toBeNull();
    // Without the list (an older pane), the record alone.
    expect(await reviewSessionFor({ kv: kv as never }, KEY)).toBe("c-mine");
    expect(await reviewSessionFor({ kv: memKv() as never, sessions: () => rows }, KEY)).toBe("c-theirs");
    expect(await reviewSessionFor({ kv: undefined, sessions: () => rows }, KEY)).toBe("c-theirs");
  });

  it("is put on a listing that carries none, merged, and never over another or on a list this person can only view", async () => {
    const rows = new Map<string, SessionInfo>([["c-old", listing()], ["c-has", listing({ review: OTHER })]]);
    const patch = vi.fn(async () => undefined);
    const room = (readOnly = false) => ({ readOnly, get: (id: string) => { const v = rows.get(id); return v ? { value: v } : undefined; }, patch });
    expect(await listReviewOn(room(true), "c-old", KEY)).toBe(false);
    expect(await listReviewOn(room(), "c-has", KEY)).toBe(false);
    expect(await listReviewOn(room(), "c-none", KEY)).toBe(false);
    expect(await listReviewOn(room(), "c-old", "bad")).toBe(false);
    expect(patch).not.toHaveBeenCalled();
    expect(await listReviewOn(room(), "c-old", KEY)).toBe(true);
    expect(patch).toHaveBeenCalledWith("c-old", { review: KEY }, listing());
    expect(await listReviewOn(null, "c-old", KEY)).toBe(false);
  });
});

// ------------------------------------------------------------------ two devices, one list of sessions

function sharedCollab(scope: CollabScope) {
  const kv = memKv();
  const opened: { name: string; opts: CollabRoomOptions<unknown> }[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.creative" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => { opened.push({ name, opts }); return createCollabRoom(host, name, opts); }) as MiniCollab["room"],
  };
  return { collab, opened };
}
const ASHA = { id: "u_asha", name: "Asha Rao" };
const BEN = { id: "u_ben", name: "Ben Ito" };
const APP_SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add item" }];
const made = (o: Partial<WorkReviewMade> = {}): WorkReviewMade => ({ sketchKey: KEY, project: "p1", name: "Tally", screen: APP_SCREEN, ...o });

describe("two devices, one list of sessions", () => {
  /** Device A started the review: the session keeps the sketch with its key and is listed with the key; A keeps its own record. */
  const startedOnA = async () => {
    const f = sharedCollab(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(await keepSketch(f.collab, "s1", "Sign-up idea", SKETCH, 5, KEY)).toBe(true);
    const kvA = memKv(), kvB = memKv();
    await keepSketchReviewIn(kvA as never, KEY, "s1", 6);
    const shared = new Map<string, SessionInfo>([["s1", listing({ review: KEY, by: ASHA, at: 5 })], ["s0", listing({ title: "Earlier, another sketch", at: 1 })]]);
    const rows = () => [...shared].map(([id, value]) => ({ id, value }));
    f.opened.length = 0;
    return { f, kvA, kvB, shared, rows };
  };

  it("device B, with no record of its own, counts who is in the review when it has it open, as device A does", async () => {
    const { kvA, kvB, shared, rows } = await startedOnA();
    const room = { status: "live", presence: () => [{ id: BEN.id, name: BEN.name, session: "b1", hue: 3 }], scope: { self: ASHA }, entries: () => [{ id: SKETCH_ID, value: { t: "sketch", from: "canvas", title: "Sign-up idea", screen: SKETCH, at: 5, sketchKey: KEY } }] };
    const look = { room: (s: string) => (s === "s1" ? room as never : undefined), hidden: () => false };
    const paneB = { kv: kvB as never, listed: (s: string) => shared.get(s), sessions: rows };
    expect(await readReviewLive({ sketch: KEY }, paneB, look)).toEqual({ here: 2 });
    expect(await readReviewLive({ sketch: KEY }, { kv: kvA as never, listed: (s: string) => shared.get(s), sessions: rows }, look)).toEqual({ here: 2 });
    // Builder's row on B names that session: counted; another session: nothing.
    expect(await readReviewLive({ sketch: KEY, session: "s1" }, paneB, look)).toEqual({ here: 2 });
    expect(await readReviewLive({ sketch: KEY, session: "s0" }, paneB, look)).toEqual({});
    // Without the list (an older pane), device B cannot tell, as before.
    expect(await readReviewLive({ sketch: KEY }, { kv: kvB as never, listed: (s: string) => shared.get(s) }, look)).toEqual({});
    // A listing that copied the key onto another session whose sketch has another key, listed earlier: nothing is counted there.
    shared.set("s00", listing({ review: KEY, at: 0 }));
    const elsewhere = { ...look, room: () => ({ ...room, entries: () => [{ id: SKETCH_ID, value: { t: "sketch", from: "canvas", title: "x", screen: SKETCH, at: 1, sketchKey: OTHER } }] }) as never };
    expect(await readReviewLive({ sketch: KEY }, paneB, elsewhere)).toEqual({});
    expect(JSON.stringify(await readReviewLive({ sketch: KEY }, paneB, look))).not.toMatch(/Asha|Ben|u_/);
  });

  it("an app made on device B takes over the review device A started, and B notes it as that app's", async () => {
    const { f, kvB, shared, rows } = await startedOnA();
    const paneB = { collab: f.collab, kv: kvB as never, listed: (s: string) => shared.get(s), sessions: rows };
    // Before: B has no record, so without the list it cannot find the session.
    expect(await followSketch(made(), Date.now() + 5000, { ...paneB, sessions: undefined }, () => 100)).toBe(false);
    expect(await followSketch(made(), Date.now() + 5000, paneB, () => 100)).toBe(true);
    // With presence off, so nobody is shown in the session.
    expect(f.opened.filter((o) => o.name === roomOf("s1")).every((o) => o.opts.presenceMs === 0)).toBe(true);
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    expect(r.get("o:builder")?.value).toMatchObject({ t: "outline", app: "builder", screen: APP_SCREEN });
    r.close();
    expect(readSketchReviews(await kvB.get(SKETCH_REVIEWS_KEY))).toEqual([{ sketchKey: KEY, session: "s1", at: 100, made: { project: "p1", name: "Tally", at: 100 } }]);
    // A key no listing carries and no record names: refused, nothing written.
    expect(await followSketch(made({ sketchKey: OTHER }), Date.now() + 5000, paneB)).toBe(false);
    // A key copied onto a listing whose session's sketch has another key reaches nothing.
    shared.set("s00", listing({ review: OTHER, at: 0 }));
    expect(await followSketch(made({ sketchKey: OTHER }), Date.now() + 5000, paneB)).toBe(false);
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
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: {
    v: 1, id: `h${Math.random().toString(36).slice(2, 12)}`, at: Date.now(), from: "canvas", title: "Sign-up idea", kind: "review", cards: [],
    screen: SKETCH, sketchKey: KEY, back: { go: "f1:2" }, ...o,
  },
});

describe("a review opened from another device", () => {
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
  const start = async () => {
    const b = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim() === "Start session");
    await act(async () => { b?.click(); });
    await flush(); await flush();
  };

  it("a review of a sketch is listed with the sketch's key, beside what a listing always had", async () => {
    const { sessions } = await mount([]);
    await send(arrival());
    expect(dialog()).not.toBeNull();
    await start();
    const [id, value] = sessions.update.mock.calls[0] ?? [];
    expect(reviewSketchOf(value)).toBe(KEY);
    // The key alone: no sketch words, no title of the frame beyond the session's own, no person but the listing's own.
    expect(Object.keys(value as object).sort()).toEqual(["at", "by", "kind", "review", "title"]);
    expect(readSketchReviews(fx.kv.get(SKETCH_REVIEWS_KEY))).toEqual([{ sketchKey: KEY, session: id, at: expect.any(Number) }]);
  });

  it("with no record on this device, Open opens the session listed with the key: no sheet, no second session", async () => {
    const { sessions, session } = await mount([{ id: "creview01", value: listing({ review: KEY }) }]);
    await send(arrival());
    expect(dialog()).toBeNull();
    expect(opened()).not.toBeNull();
    expect(sessions.update).not.toHaveBeenCalled();
    expect(sessions.patch).not.toHaveBeenCalled();
    expect(session.update).not.toHaveBeenCalled();
  });

  it("two sessions with one key: the earliest opens, on every device", async () => {
    await mount([{ id: "creview02", value: listing({ review: KEY, at: 20, title: "Later" }) }, { id: "creview01", value: listing({ review: KEY, at: 10, title: "Earlier" }) }]);
    await send(arrival());
    expect(dialog()).toBeNull();
    expect(root.textContent).toContain("Earlier");
  });

  it("a session found only by this device's record gets the key on its listing, so other devices find it", async () => {
    fx.kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ sketchKey: KEY, session: "creview01", at: 1 }]));
    const { sessions } = await mount([{ id: "creview01", value: listing() }]);
    await send(arrival());
    expect(opened()).not.toBeNull();
    expect(sessions.patch).toHaveBeenCalledWith("creview01", { review: KEY }, listing());
  });

  it("a key no listing carries and no record names: the start sheet, as before", async () => {
    const { sessions } = await mount([{ id: "creview01", value: listing({ review: OTHER }) }]);
    await send(arrival());
    expect(dialog()).not.toBeNull();
    expect(sessions.patch).not.toHaveBeenCalled();
  });

  it("with the lab off, the key is neither read nor listed", async () => {
    fx.settings = {};
    const { sessions } = await mount([{ id: "creview01", value: listing({ review: KEY }) }]);
    await send(arrival());
    expect(dialog()).not.toBeNull();
    await start();
    const [, value] = sessions.update.mock.calls[0] ?? [];
    expect("review" in (value as object)).toBe(false);
  });
});
