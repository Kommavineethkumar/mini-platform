// Every device knows where the app came from (Trail, Labs; src/reviewFollows.ts, docs/design/trail.md). Once a sketch's review
// followed the sketch into a Builder app, the session's listing in the workspace's list of sessions carries `made: { project }`,
// Builder's own way back to the app and nothing else, so a third device (which neither sent the review nor made the app, and keeps
// no record of either) finds the review for that app (`notes`, Builder's "Where this app is") and shows "Made from the reviewed
// sketch" in "Where this session is". Read strictly; the newest app wins on the listing, the same on every device; older listings
// read exactly as before; a device's own record still finds what it found.
import { describe, expect, it, vi } from "vitest";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab, type WorkReviewMade } from "@mini/sdk";
import { readSessionFeedback, sessionsFrom } from "../src/feedbackLink";
import { roomOf, sessionProblem, validItem, type Item, type ScreenWords, type SessionInfo } from "../src/model";
import {
  followSketch, keepSketchReviewIn, linkedBook, listedMadeOf, listMadeOn, madeHere, readSketchReviews, SKETCH_REVIEWS_KEY, storedSketchReviews,
  type SketchReview,
} from "../src/reviewFollows";
import { MADE_APP, MADE_FROM_SKETCH, sessionFacts, sessionWhere } from "../src/sessionWhere";
import { keepSketch } from "../src/sketchSession";
import { TRAIL_BOOK_KEY } from "../src/trail";

const KEY = "abcdefgh12345678";
const ASHA = { id: "u_asha", name: "Asha Rao" };
const BEN = { id: "u_ben", name: "Ben Ito" };
const listing = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Sign-up idea", kind: "review", by: ASHA, at: 10, ...o });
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
/** The list of sessions as a room: one listing per session, a patch merged over the listing as stored. */
const listRoom = (rows: Map<string, SessionInfo>, readOnly = false) => ({
  readOnly,
  get: (id: string) => { const v = rows.get(id); return v ? { value: v } : undefined; },
  patch: vi.fn(async (id: string, fields: Partial<SessionInfo>) => { const v = rows.get(id); if (v) rows.set(id, { ...v, ...copy(fields) }); }),
});
const rowsOf = (rows: Map<string, SessionInfo>) => () => [...rows].map(([id, value]) => ({ id, value: value as unknown }));

describe("the app on a session's listing", () => {
  it("is read strictly: exactly { project }, with a project Creative would open; the listing stands either way", () => {
    expect(listedMadeOf(listing({ made: { project: "p1" } }))).toBe("p1");
    expect(listedMadeOf(listing({ made: { project: "4f9c1e2a-7b3d-4c55-9e0f-2b1a6d7c8e90" } }))).toBe("4f9c1e2a-7b3d-4c55-9e0f-2b1a6d7c8e90");
    expect(listedMadeOf(listing())).toBeNull();
    for (const made of [
      { project: "p1", name: "Tally" }, { project: "p1", by: ASHA }, { project: "" }, { project: "-p1" }, { project: "p 1" }, { project: 7 },
      { project: "x".repeat(81) }, { back: { project: "p1" } }, "p1", ["p1"], null, {},
    ]) {
      expect(listedMadeOf({ ...listing(), made }), JSON.stringify(made)).toBeNull();
      expect(sessionProblem({ ...listing(), made })).toBeNull();
    }
    expect(listedMadeOf(undefined)).toBeNull();
    expect(listedMadeOf("s1")).toBeNull();
  });

  it("is put on the listing, merged, when it names no app or another one; never the same twice, on a view-only list or a bad project", async () => {
    const rows = new Map<string, SessionInfo>([["s1", listing({ review: KEY })], ["s2", listing({ made: { project: "p1" } })]]);
    const room = listRoom(rows);
    expect(await listMadeOn(listRoom(rows, true), "s1", "p1")).toBe(false);
    expect(await listMadeOn(room, "s1", "bad project")).toBe(false);
    expect(await listMadeOn(room, "nope", "p1")).toBe(false);
    expect(await listMadeOn(room, "s2", "p1")).toBe(false);
    expect(await listMadeOn(null, "s1", "p1")).toBe(false);
    expect(room.patch).not.toHaveBeenCalled();
    expect(await listMadeOn(room, "s1", "p1")).toBe(true);
    expect(room.patch).toHaveBeenLastCalledWith("s1", { made: { project: "p1" } }, listing({ review: KEY }));
    expect(rows.get("s1")).toEqual(listing({ review: KEY, made: { project: "p1" } }));
    // A later app made from the same sketch replaces it: the newest app is the one the review follows.
    expect(await listMadeOn(room, "s2", "p2")).toBe(true);
    expect(rows.get("s2")?.made).toEqual({ project: "p2" });
    // A listing that cannot be read is left alone.
    const bad = new Map<string, SessionInfo>([["s3", { title: "", kind: "review", by: ASHA, at: 1 }]]);
    expect(await listMadeOn(listRoom(bad), "s3", "p1")).toBe(false);
  });

  it("Where this session is takes the listing's app over this device's record, so every device shows the same app", () => {
    const mine = { project: "p1", name: "Tally" };
    expect(madeHere(listing({ made: { project: "p1" } }), mine)).toEqual({ project: "p1", name: "Tally" });
    expect(madeHere(listing({ made: { project: "p2" } }), mine)).toEqual({ project: "p2", name: "" });
    expect(madeHere(listing({ made: { project: "p2" } }), null)).toEqual({ project: "p2", name: "" });
    // An older listing, or one that cannot be read: this device's record, exactly as before; else nothing.
    expect(madeHere(listing(), mine)).toEqual(mine);
    expect(madeHere({ ...listing(), made: { project: "p2", name: "x" } }, mine)).toEqual(mine);
    expect(madeHere(undefined, mine)).toEqual(mine);
    expect(madeHere(listing(), null)).toBeNull();
    expect(madeHere(undefined, undefined)).toBeNull();
  });
});

describe("finding the sessions from a Builder app", () => {
  const reviews: SketchReview[] = [{ sketchKey: KEY, session: "s1", at: 1, made: { project: "pA", name: "Tally", at: 5 } }];
  const book = [{ key: "s0", trail: [{ from: "builder" as const, title: "Tally", at: 1, back: { project: "pA" } }] }, { key: "s1", trail: [{ from: "canvas" as const, title: "Board", at: 2, back: { go: "f:1" } }] }];

  it("without the list, or with listings that name no app: exactly as before", () => {
    const before = linkedBook(book, reviews);
    expect(linkedBook(book, reviews, [])).toEqual(before);
    expect(linkedBook(book, reviews, [{ id: "s1", value: listing({ review: KEY }) }, { id: "s0", value: listing() }])).toEqual(before);
    expect(sessionsFrom(before, "pA")).toEqual(["s0", "s1"]);
  });

  it("a third device, with no record: the listing's app finds the review, in its place in the book", () => {
    const third = linkedBook(book, [], [{ id: "s1", value: listing({ made: { project: "pA" } }) }]);
    expect(sessionsFrom(third, "pA")).toEqual(["s0", "s1"]);
    expect(third[1]).toEqual({ key: "s1", trail: [{ from: "builder", title: "", at: 10, back: { project: "pA" } }] });
    // Not in the book at all: after it.
    expect(sessionsFrom(linkedBook([], [], [{ id: "s1", value: listing({ made: { project: "pA" } }) }]), "pA")).toEqual(["s1"]);
    // Only well-formed listings count.
    expect(sessionsFrom(linkedBook([], [], [{ id: "NOT AN ID", value: listing({ made: { project: "pA" } }) }, { id: "s2", value: { made: { project: "pA" } } }]), "pA")).toEqual([]);
  });

  it("adds the listing's app and never takes this device's away: a device that followed the sketch into its own app still finds it", () => {
    const both = linkedBook(book, reviews, [{ id: "s1", value: listing({ made: { project: "pB" } }) }]);
    expect(sessionsFrom(both, "pA")).toEqual(["s0", "s1"]);
    expect(sessionsFrom(both, "pB")).toEqual(["s1"]);
    // The same app on both: once.
    expect(linkedBook(book, reviews, [{ id: "s1", value: listing({ made: { project: "pA" } }) }])).toEqual(linkedBook(book, reviews));
  });
});

// ------------------------------------------------------------------ three devices, one list of sessions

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
const SKETCH: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const APP_SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add item" }];
const made = (o: Partial<WorkReviewMade> = {}): WorkReviewMade => ({ sketchKey: KEY, project: "pA", name: "Tally", screen: APP_SCREEN, ...o });

describe("three devices, one list of sessions", () => {
  /** Device A sent the review and made the app: the session is the app's review, and A keeps its own record of both. */
  const madeOnA = async () => {
    const f = sharedCollab(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(await keepSketch(f.collab, "s1", "Sign-up idea", SKETCH, 5, KEY)).toBe(true);
    const card = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await card.update("c1", { t: "card", text: "Make Add bigger", lane: "change", by: BEN, at: 7 } as Item);
    card.close();
    const kvA = memKv(), kvC = memKv();
    await keepSketchReviewIn(kvA as never, KEY, "s1", 6);
    const rows = new Map<string, SessionInfo>([["s1", listing({ review: KEY, at: 5 })]]);
    const list = listRoom(rows);
    const pane = (kv: ReturnType<typeof memKv>) => ({ collab: f.collab, kv: kv as never, listed: (s: string) => rows.get(s), sessions: rowsOf(rows), list: () => list });
    expect(await followSketch(made(), Date.now() + 5000, pane(kvA), () => 100)).toBe(true);
    return { f, kvA, kvC, rows, list, pane };
  };

  it("the app Builder said it made goes on the listing, the way back alone", async () => {
    const { rows, list } = await madeOnA();
    expect(rows.get("s1")?.made).toEqual({ project: "pA" });
    expect(list.patch).toHaveBeenCalledTimes(1);
    expect(Object.keys(rows.get("s1") ?? {}).sort()).toEqual(["at", "by", "kind", "made", "review", "title"]);
    expect(JSON.stringify(rows.get("s1")?.made)).not.toMatch(/Tally|Asha|Ben|u_/);
  });

  it("a third device, with no record of the review or the app, answers Builder's notes for that app from the listing", async () => {
    const { f, kvC, pane } = await madeOnA();
    expect(readSketchReviews(await kvC.get(SKETCH_REVIEWS_KEY))).toEqual([]);
    f.opened.length = 0;
    const out = await readSessionFeedback("pA", pane(kvC));
    expect(out?.notes.map((n) => n.text)).toEqual(["Make Add bigger"]);
    expect(out?.place).toEqual({ title: "Sign-up idea", back: { session: "s1", title: "Sign-up idea", kind: "review" } });
    // Read without being seen.
    expect(f.opened.every((o) => o.opts.presenceMs === 0)).toBe(true);
    // Without the list (an older pane), as before: nothing.
    expect(await readSessionFeedback("pA", { ...pane(kvC), sessions: undefined })).toBeNull();
    // Another app: nothing.
    expect(await readSessionFeedback("pZ", pane(kvC))).toBeNull();
    // Names only from the session itself: nobody's name.
    expect(JSON.stringify(out)).not.toMatch(/Asha|Ben|u_/);
  });

  it("a third device's Where this session is shows the app the review followed into, named by the session's room", async () => {
    const { f, rows } = await madeOnA();
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    const facts = sessionFacts("review", [...r.entries()]);
    r.close();
    const places = sessionWhere({ session: "s1", trail: null, ...facts, made: madeHere(rows.get("s1"), null) });
    expect(places).toEqual([{ kind: "app", app: "builder", name: "Tally", state: MADE_FROM_SKETCH, open: { label: "Open", title: "Open Tally in Builder", to: "builder", params: { project: "pA" } } }]);
    // With no app named in the room: the kit's default name, lower-case mid-sentence.
    const bare = sessionWhere({ session: "s1", made: madeHere(rows.get("s1"), null) });
    expect(bare).toEqual([{ kind: "app", app: "builder", name: MADE_APP, state: MADE_FROM_SKETCH, open: { label: "Open", title: "Open the app in Builder", to: "builder", params: { project: "pA" } } }]);
    // Without the listing's app or a record: no row, as before.
    expect(sessionWhere({ session: "s1", made: madeHere(listing({ review: KEY }), null) })).toEqual([]);
  });

  it("a later app made on device B takes the listing over, the same on every device; A still finds its own", async () => {
    const { kvA, kvC, rows, pane } = await madeOnA();
    const kvB = memKv();
    expect(await followSketch(made({ project: "pB", name: "Tally 2" }), Date.now() + 5000, pane(kvB), () => 200)).toBe(true);
    expect(rows.get("s1")?.made).toEqual({ project: "pB" });
    // Device C (no record) follows the listing: the review is pB's.
    expect((await readSessionFeedback("pB", pane(kvC)))?.place.back).toMatchObject({ session: "s1" });
    expect(await readSessionFeedback("pA", pane(kvC))).toBeNull();
    // Device A's own record still finds it for pA, exactly as before; its panel names the listing's app, like every other device.
    expect((await readSessionFeedback("pA", pane(kvA)))?.place.back).toMatchObject({ session: "s1" });
    const mineA = readSketchReviews(await kvA.get(SKETCH_REVIEWS_KEY))[0]?.made;
    expect(madeHere(rows.get("s1"), mineA ? { project: mineA.project, name: mineA.name } : null)).toEqual({ project: "pB", name: "" });
    expect(madeHere(rows.get("s1"), null)).toEqual({ project: "pB", name: "" });
  });

  it("told again for the same app, a listing with no app (a review followed before this) is filled in once", async () => {
    const f = sharedCollab(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(await keepSketch(f.collab, "s1", "Sign-up idea", SKETCH, 5, KEY)).toBe(true);
    const kvA = memKv();
    await kvA.set(SKETCH_REVIEWS_KEY, storedSketchReviews([{ sketchKey: KEY, session: "s1", at: 6, made: { project: "pA", name: "Tally", at: 50 } }]));
    await kvA.set(TRAIL_BOOK_KEY, []);
    const rows = new Map<string, SessionInfo>([["s1", listing({ review: KEY })]]);
    const list = listRoom(rows);
    const pane = { collab: f.collab, kv: kvA as never, listed: (s: string) => rows.get(s), sessions: rowsOf(rows), list: () => list };
    expect(await followSketch(made(), Date.now() + 5000, pane)).toBe(true);
    expect(rows.get("s1")?.made).toEqual({ project: "pA" });
    expect(await followSketch(made(), Date.now() + 5000, pane)).toBe(true);
    expect(list.patch).toHaveBeenCalledTimes(1);
    // A list this person can only view: the session still follows on this device; the listing is left as it is.
    rows.set("s1", listing({ review: KEY }));
    expect(await followSketch(made(), Date.now() + 5000, { ...pane, list: () => listRoom(rows, true) })).toBe(true);
    expect(rows.get("s1")?.made).toBeUndefined();
  });
});
