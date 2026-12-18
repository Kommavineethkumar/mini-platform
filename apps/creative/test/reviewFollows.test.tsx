// @vitest-environment happy-dom
// The review follows the sketch into the app (Trail, Labs; docs/design/trail.md). A session started about a sketch from Canvas
// keeps the random key Canvas sent it with, and this device notes which session that key started. When Builder later says the
// sketch became an app (`made`, work.feedback.creative 1.5: exactly `{ sketchKey, project, name, screen? }`), the session keeps
// the app as a review session from Builder does, so its cards come home to that app as notes (cards about a sketch's part as
// notes about that part) and Update keeps it in step. Unknown keys, other sessions and extra fields change nothing. The peek
// shows the app's screen with the sketch one press away. Old sessions read as they did. Rooms are real (personal scope).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";

const fx = vi.hoisted(() => ({ settings: { labsTrail: true } as Record<string, unknown> }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "settings" ? fx.settings : Reflect.get(t, k)) }) };
});
import { createCollabRoom, parseWorkFeedbackReviewMade, type CollabHost, type CollabRoomOptions, type MiniCollab, type WorkReviewMade } from "@mini/sdk";
import {
  arrivalSketchKey, followSketch, keepSketchReview, keepSketchReviewIn, linkedBook, madeEntry, outlineOfScreen, readSketchReviews, SKETCH_REVIEWS_KEY,
  type SketchReview,
} from "../src/reviewFollows";
import { readSessionFeedback } from "../src/feedbackLink";
import { newestSessionFrom, updateSession } from "../src/sessionInStep";
import { keepSketch, keptSketch, sketchEntry } from "../src/sketchSession";
import { isSketchEntry, itemProblem, roomOf, SKETCH_ID, validItem, type Item, type ScreenWords, type SessionInfo } from "../src/model";
import { PEEK_SIDES, peekView, ScreenPeek } from "../src/ScreenPeek";
import { lastLooked, markLooked } from "../src/peekSince";
import { TRAIL_BOOK_KEY } from "../src/trail";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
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
  const opened: { name: string; opts: CollabRoomOptions<unknown> }[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.creative" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => { opened.push({ name, opts }); return createCollabRoom(host, name, opts); }) as MiniCollab["room"],
  };
  return { collab, opened };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const ASHA = { id: "u_asha", name: "Asha Rao" };
const KEY = "a1b2c3d4e5f6g7h8";
const SKETCH: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const APP_SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add item" }];
const LISTED: Record<string, SessionInfo> = { s1: { title: "Review: Tally idea", kind: "review", by: ASHA, at: 1 } };
const made = (o: Partial<WorkReviewMade> = {}): WorkReviewMade => ({ sketchKey: KEY, project: "p1", name: "Tally", screen: APP_SCREEN, ...o });
const card = (text: string, at: number, about?: { k: "heading" | "button" | "field"; t: string }): Item => ({ t: "card", text, lane: "change", by: ASHA, at, ...(about ? { about } : {}) });

/** A session started about the sketch: its `sketch` entry with the key, a card about a part and one not, and this device's note. */
async function started(o: { key?: string | null; noted?: boolean } = {}) {
  const f = fakeCollab(SCOPE);
  const kv = fakeKv();
  const key = o.key === undefined ? KEY : o.key;
  expect(await keepSketch(f.collab, "s1", "Tally idea", SKETCH, 5, key)).toBe(true);
  const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
  await r.batch([
    { op: "set" as const, id: "c1", value: card("Call it Add item", 10, { k: "button", t: "Add" }), ifSeq: 0 },
    { op: "set" as const, id: "c2", value: card("Feels calm", 20), ifSeq: 0 },
  ]);
  r.close();
  // The board's own session started it: Trail's book says so.
  await kv.set(TRAIL_BOOK_KEY, [{ key: "s1", trail: [{ from: "canvas", title: "Tally idea", at: 4, back: { go: "f1:2" } }] }]);
  if (key && o.noted !== false) await keepSketchReviewIn(kv as never, key, "s1", 6);
  f.opened.length = 0;
  const pane = { collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s] };
  const entries = async () => {
    const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    try { return [...room.entries()].map((e) => ({ id: e.id, value: e.value as unknown })); } finally { room.close(); }
  };
  return { f, kv, pane, entries };
}

describe("the key the sketch came with", () => {
  const arrival = (o: Record<string, unknown> = {}) => ({ handoff: { v: 1, id: "abc12345def", at: 1, from: "canvas", title: "Tally idea", kind: "review", cards: [], screen: SKETCH, sketchKey: KEY, ...o } });
  it("is read only from Canvas, only for a review, and only when it is 16 letters and digits", () => {
    expect(arrivalSketchKey(arrival())).toBe(KEY);
    expect(arrivalSketchKey(arrival({ from: "builder" }))).toBeNull();
    expect(arrivalSketchKey(arrival({ kind: "brainstorm" }))).toBeNull();
    for (const bad of ["short", `${KEY}x`, "a1b2c3d4e5f6g7h!", 42, null]) expect(arrivalSketchKey(arrival({ sketchKey: bad }))).toBeNull();
    expect(arrivalSketchKey(arrival({ sketchKey: undefined }))).toBeNull();
  });

  it("is kept with the session's sketch, strictly; a sketch from before has none and reads as it did", () => {
    const withKey = sketchEntry("Tally idea", SKETCH, 5, KEY);
    expect(withKey).toEqual({ t: "sketch", from: "canvas", title: "Tally idea", screen: SKETCH, at: 5, sketchKey: KEY });
    expect(validItem(SKETCH_ID, withKey)).toBeNull();
    expect(sketchEntry("Tally idea", SKETCH, 5)).toEqual({ t: "sketch", from: "canvas", title: "Tally idea", screen: SKETCH, at: 5 });
    expect(isSketchEntry({ t: "sketch", from: "canvas", title: "Tally idea", screen: SKETCH, at: 5 })).toBe(true);
    for (const bad of ["short", "a1b2c3d4e5f6g7h!", 7]) expect(itemProblem({ ...withKey, sketchKey: bad })).toBe("The sketch from the board cannot be read.");
    expect(isSketchEntry({ ...withKey, by: ASHA })).toBe(false);
  });

  it("the device's note is read strictly, one per key, the newest 40", () => {
    const r = (o: Partial<SketchReview> = {}): SketchReview => ({ sketchKey: KEY, session: "s1", at: 1, ...o });
    expect(readSketchReviews({ v: 1, reviews: [r(), r({ session: "s2" })] })).toEqual([r({ session: "s2" })]);
    expect(readSketchReviews({ v: 2, reviews: [r()] })).toEqual([]);
    const bad = [
      { ...r(), by: "Asha" }, r({ sketchKey: "nope" }), r({ session: "Not a session" }), r({ at: -1 }),
      r({ made: { project: "p1", name: "Tally", at: 1, by: "Asha" } as never }), r({ made: { project: "p 1", name: "Tally", at: 1 } }),
      r({ made: { project: "p1", name: "Two\nlines", at: 1 } }),
    ];
    expect(readSketchReviews({ v: 1, reviews: [...bad, r({ sketchKey: "bbbbbbbbbbbbbbbb" })] })).toEqual([r({ sketchKey: "bbbbbbbbbbbbbbbb" })]);
    let list: SketchReview[] = [];
    for (let i = 0; i < 45; i++) list = keepSketchReview(list, r({ sketchKey: `k${String(i).padStart(15, "0")}`, at: i }));
    expect(list).toHaveLength(40);
  });
});

describe("Builder's `made`: the sketch's session becomes the app's review session", () => {
  it("reads exactly the key, the project, the app's name and its screen", () => {
    expect(parseWorkFeedbackReviewMade(made())).toEqual(made());
    expect(parseWorkFeedbackReviewMade({ ...made(), by: "Asha" })).toBeNull();
    expect(parseWorkFeedbackReviewMade({ ...made(), sketchKey: "nope" })).toBeNull();
  });

  it("finds the session by its key, keeps the app in it with presence off, and notes it on this device", async () => {
    const s = await started();
    expect(await followSketch(made(), Date.now() + 5000, s.pane, () => 100)).toBe(true);
    expect(s.f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    const kept = (await s.entries()).find((e) => e.id === "o:builder")?.value;
    expect(kept).toEqual({
      t: "outline", app: "builder", at: 100, screen: APP_SCREEN,
      outline: { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add item"] }, { title: "Fields", items: ["Name"] }] },
    });
    // The sketch is still there, as drawn.
    expect(keptSketch(await s.entries())?.screen).toEqual(SKETCH);
    expect(readSketchReviews(s.kv.store.get(SKETCH_REVIEWS_KEY))).toEqual([{ sketchKey: KEY, session: "s1", at: 6, made: { project: "p1", name: "Tally", at: 100 } }]);
    // Only words: nothing of who wrote a card.
    expect(JSON.stringify(kept)).not.toContain("Asha");
  });

  it("its cards then come home to that app as notes, a card about a sketch's part as a note about that part", async () => {
    const s = await started();
    expect(await readSessionFeedback("p1", s.pane)).toBeNull();
    await followSketch(made(), Date.now() + 5000, s.pane);
    const out = await readSessionFeedback("p1", s.pane);
    expect(out?.notes.map((n) => [n.text, n.part])).toEqual([["Feels calm", undefined], ["Call it Add item", "Add"]]);
    expect(out?.place.back).toEqual({ session: "s1", title: "Review: Tally idea", kind: "review" });
    expect(await readSessionFeedback("p2", s.pane)).toBeNull();
    // The session's own trail is left as it was: it came from the board.
    expect(s.kv.store.get(TRAIL_BOOK_KEY)).toEqual([{ key: "s1", trail: [{ from: "canvas", title: "Tally idea", at: 4, back: { go: "f1:2" } }] }]);
  });

  it("Update keeps it in step from there, as for any review session from Builder", async () => {
    const s = await started();
    await followSketch(made(), Date.now() + 5000, s.pane, () => 100);
    const outline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add item", "Clear"] }, { title: "Fields", items: ["Name"] }] };
    expect(await updateSession({ project: "p1", outline }, Date.now() + 5000, s.pane)).toEqual({ added: 1, gone: 0 });
    // Told again for the same app, nothing is written again: the update stands.
    expect(await followSketch(made(), Date.now() + 5000, s.pane, () => 200)).toBe(true);
    const kept = (await s.entries()).find((e) => e.id === "o:builder")?.value as { outline: { groups: { items: string[] }[] } };
    expect(kept.outline.groups[1]?.items).toEqual(["Add item", "Clear"]);
  });

  it("refuses an unknown key, a session not listed here, a sketch with another key, a view-only session, or time run out", async () => {
    const s = await started();
    expect(await followSketch(made({ sketchKey: "zzzzzzzzzzzzzzzz" }), Date.now() + 5000, s.pane)).toBe(false);
    expect(await followSketch(made(), Date.now() + 5000, { ...s.pane, listed: () => undefined })).toBe(false);
    expect(await followSketch(made(), 0, s.pane, () => 100)).toBe(false);
    expect(await followSketch(made(), Date.now() + 5000, { ...s.pane, openRoom: () => ({ get: () => undefined, entries: () => [], update: vi.fn(), readOnly: true }) })).toBe(false);
    expect((await s.entries()).some((e) => e.id === "o:builder")).toBe(false);
    // A note on this device for a session whose sketch carries another key reaches nothing.
    const other = await started({ key: "bbbbbbbbbbbbbbbb", noted: false });
    await keepSketchReviewIn(other.kv as never, KEY, "s1", 6);
    expect(await followSketch(made(), Date.now() + 5000, other.pane)).toBe(false);
    expect(await followSketch(made(), Date.now() + 5000, { ...s.pane, collab: undefined })).toBe(false);
  });

  it("a session started before keys, or with the lab off, has no note and is never found", async () => {
    const s = await started({ key: null });
    expect(s.kv.store.has(SKETCH_REVIEWS_KEY)).toBe(false);
    expect(await followSketch(made(), Date.now() + 5000, s.pane)).toBe(false);
  });
});

describe("finding the sessions from a Builder app", () => {
  const fromBuilder = (key: string, project: string, at: number): TrailEntry => ({ key, trail: [{ from: "builder", title: "Other", at, back: { project } }] });
  it("a sketch's session the app was made from counts as from that app, in its own place; the rest are as they were", () => {
    const book: TrailEntry[] = [{ key: "s1", trail: [{ from: "canvas", title: "Tally idea", at: 4 }] }, fromBuilder("s2", "p1", 5)];
    const reviews: SketchReview[] = [{ sketchKey: KEY, session: "s1", at: 6, made: { project: "p1", name: "Tally", at: 9 } }];
    const linked = linkedBook(book, reviews);
    expect(linked.map((e) => e.key)).toEqual(["s1", "s2"]);
    expect(linked[0]?.trail).toEqual([{ from: "builder", title: "Tally", at: 9, back: { project: "p1" } }]);
    expect(newestSessionFrom(linked, "p1", () => LISTED.s1)).toBe("s2");
    expect(linkedBook(book, [{ sketchKey: KEY, session: "s1", at: 6 }])).toEqual(book);
    expect(linkedBook([], reviews).map((e) => e.key)).toEqual(["s1"]);
  });

  it("the outline is the app's parts by kind, as Builder describes a sketched app", () => {
    expect(outlineOfScreen("Tally", [{ k: "button", t: "Go" }])).toEqual({ title: "Tally", groups: [{ title: "Buttons", items: ["Go"] }] });
    expect(outlineOfScreen("Tally", undefined)).toEqual({ title: "Tally", groups: [] });
    expect(madeEntry({ name: "Tally" }, 1, null)).toEqual({ t: "outline", app: "builder", outline: { title: "Tally", groups: [] }, at: 1 });
  });
});

describe("the peek: the app's screen, the sketch one press away", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); fx.settings = { labsTrail: true }; });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); });
  const sketchRow = { id: SKETCH_ID, value: { t: "sketch", from: "canvas", title: "Tally idea", screen: SKETCH, at: 1, sketchKey: KEY } };
  const appRow = { id: "o:builder", value: { t: "outline", app: "builder", outline: { title: "Tally", groups: [] }, at: 2, screen: APP_SCREEN } };
  const parts = () => [...root.querySelectorAll<HTMLElement>(".screen-peek-part")].map((p) => p.querySelector(".screen-peek-words")?.textContent);
  const side = (label: string) => [...root.querySelectorAll<HTMLElement>(".screen-peek-side [role=radio], .screen-peek-side button")].find((b) => b.textContent?.trim() === label);

  it("shows the app first, open as the sketch was, and one control shows the sketch as drawn", async () => {
    // In any kind: the sketch made it the app's.
    expect(peekView([sketchRow, appRow], "brainstorm")).toEqual({ from: "builder", name: "Tally", screen: APP_SCREEN, sketch: { name: "Tally idea", screen: SKETCH } });
    await act(() => { render(<ScreenPeek session="s1" kind="review" entries={[sketchRow, appRow]} />, root); });
    expect(root.querySelector(".screen-peek-toggle")?.getAttribute("aria-expanded")).toBe("true");
    expect(parts()).toEqual(["Tally", "Name", "Add item"]);
    expect(root.querySelectorAll(".screen-peek-side")).toHaveLength(1);
    const sketch = side(PEEK_SIDES.sketch);
    expect(sketch).toBeDefined();
    await act(() => { sketch?.click(); });
    expect(parts()).toEqual(["Tally", "Name", "Add"]);
    expect(root.querySelector(".screen-peek-app")?.textContent).toBe("Tally idea");
    await act(() => { side(PEEK_SIDES.app)?.click(); });
    expect(parts()).toEqual(["Tally", "Name", "Add item"]);
  });

  it("does not mark app changes as seen while the original sketch is showing", async () => {
    const before = APP_SCREEN;
    const after: ScreenWords = [...before, { k: "button", t: "Share" }];
    markLooked("s1", before);
    const show = async (screen: ScreenWords) => {
      await act(() => { render(<ScreenPeek session="s1" kind="review" entries={[sketchRow, { ...appRow, value: { ...appRow.value, screen } }]} />, root); });
    };
    const seen = () => root.querySelector<HTMLButtonElement>(".screen-peek-seen");
    await show(before);
    await act(() => { side(PEEK_SIDES.sketch)?.click(); });
    await show(after);
    expect(parts()).toEqual(["Tally", "Name", "Add"]);
    expect(seen()).toBeNull();
    expect(lastLooked("s1")).toEqual(before);

    await act(() => { side(PEEK_SIDES.app)?.click(); });
    expect(parts()).toEqual(["Tally", "Name", "Add item", "Share"]);
    expect(root.querySelector(".screen-peek-new")?.textContent).toBe("New");
    expect(seen()?.getAttribute("aria-label")).toBe("Seen: clear 1 change since you looked");
    await act(() => { seen()?.click(); });
    expect(lastLooked("s1")).toEqual(after);
    expect(seen()).toBeNull();
  });

  it("a session with only one of them shows no control, as before", async () => {
    await act(() => { render(<ScreenPeek session="s2" kind="review" entries={[sketchRow]} />, root); });
    expect(root.querySelector(".screen-peek-side")).toBeNull();
    await act(() => { render(<ScreenPeek session="s3" kind="review" entries={[appRow]} />, root); });
    expect(root.querySelector(".screen-peek-side")).toBeNull();
    expect(root.querySelector(".screen-peek-toggle")?.getAttribute("aria-expanded")).toBe("false");
    // A brainstorm with the app alone still shows nothing, as before.
    expect(peekView([appRow], "brainstorm")).toBeNull();
  });
});
