// Where this frame went (Trail, Labs; src/frameWhere.ts): the pure part. Which places a frame made into an app has gone to, as this
// device knows them, in their one order (the app, the review of the sketch, the talk, the saved sketch), each with its name and
// state in words and at most one action; and when the made mark opens the panel at all (only when the frame went somewhere besides
// the app). Also the review's name kept with the device's record (sketchReview.ts) and Open the talk adding nothing (talkAgain.ts).
import { describe, expect, it } from "vitest";
import {
  APP_STATE, frameWhere, KEPT_NAME, madeWords, REVIEW_NAME, REVIEW_STATE, liveOf, reviewLiveOf, TALK_NAME, talkLiveOf, talkState, WHERE_TITLE, whereLabel, whereOpens,
  type FrameWhereInput,
} from "../src/frameWhere";
import { keepSketchReview, readSketchReviews, reviewTitle, sketchReviewEntry, storedSketchReviews, type SketchReview } from "../src/sketchReview";
import { readTalks, storedTalks, talkAgainIn, TALKS_KEY } from "../src/talkAgain";
import type { TalkCard } from "../src/talkOver";

const all: FrameWhereInput = { app: "Tally", project: "p1", review: { title: "Sign-up idea" }, talked: true, kept: "Keeps 4 of 6 sketched parts" };
const brief = (rows: ReturnType<typeof frameWhere>) => rows.map((r) => [r.place, r.app, r.name, r.state, r.action?.label ?? null]);

describe("the rows", () => {
  it("lists every place this device knows, always in one order, each with its app, name, state and one action", () => {
    expect(brief(frameWhere(all))).toEqual([
      ["app", "builder", "Tally", APP_STATE, "Open"],
      ["review", "creative", "Sign-up idea", REVIEW_STATE, "Open"],
      ["talk", "creative", TALK_NAME, "Creative review not confirmed", "Open"],
      ["kept", "canvas", KEPT_NAME, "Keeps 4 of 6 sketched parts", "Compare"],
    ]);
    expect(frameWhere(all).map((r) => r.action?.act)).toEqual(["open-app", "open-review", "open-talk", "compare"]);
    // Each action is named for what it does, so four "Open"s never read alike.
    expect(frameWhere(all).map((r) => r.action?.title)).toEqual([
      "Open Tally in Builder", "Open the review in Creative", "Open the talk about the differences in Creative", "Compare the saved sketch with this frame",
    ]);
  });

  it("reads an app's default name lower-case in its action's name; a name a person gave keeps its case", () => {
    expect(frameWhere({ app: "Untitled app", project: "p1" })[0]?.action?.title).toBe("Open untitled app in Builder");
    expect(frameWhere({ app: "The Untitled", project: "p1" })[0]?.action?.title).toBe("Open The Untitled in Builder");
  });

  it("has no empty rows: only the places this device knows, the app always first", () => {
    expect(brief(frameWhere({ app: "Tally", project: "p1" }))).toEqual([["app", "builder", "Tally", APP_STATE, "Open"]]);
    expect(frameWhere({ app: "Tally", project: "p1", talked: true }).map((r) => r.place)).toEqual(["app", "talk"]);
    expect(frameWhere({ app: "Tally", review: {}, kept: "Keeps 1 of 2 sketched parts" }).map((r) => r.place)).toEqual(["app", "review", "kept"]);
    expect(frameWhere({ app: "Tally", review: null, talked: false, kept: null }).map((r) => r.place)).toEqual(["app"]);
  });

  it("where this device does not know the app's project, the app's row is words with no action, as the mark is", () => {
    const [app] = frameWhere({ ...all, project: undefined });
    expect(app).toEqual({ place: "app", app: "builder", name: "Tally", state: APP_STATE, action: null });
  });

  it("names a review kept without a name in plain words", () => {
    expect(frameWhere({ app: "Tally", review: {} })[1]?.name).toBe(REVIEW_NAME);
    expect(frameWhere({ app: "Tally", review: { title: "  " } })[1]?.name).toBe(REVIEW_NAME);
  });

  it("says how the talk is going once Creative said so, and drops a talk that was never started", () => {
    expect(frameWhere({ ...all, going: { state: "started", cards: 5, done: 3 } })[2]?.state).toBe("3 of 5 cards done");
    expect(frameWhere({ ...all, going: { state: "started", cards: 5, done: 5 } })[2]?.state).toBe("All 5 cards done");
    expect(frameWhere({ ...all, going: { state: "started", cards: 1, done: 0 } })[2]?.state).toBe("0 of 1 card done");
    expect(talkState({ state: "started" })).toBe("Review started in Creative");
    expect(talkState({ state: "started", cards: 0, done: 0 })).toBe("Review started in Creative");
    expect(talkState({ state: "absent" })).toBe("Creative review not confirmed");
    expect(talkState(null)).toBe("Creative review not confirmed");
    expect(talkState(undefined)).toBe("Creative review not confirmed");
    expect(frameWhere({ ...all, going: { state: "none" } }).map((r) => r.place)).toEqual(["app", "review", "kept"]);
  });

  it("carries words only: no ids, people or votes", () => {
    const text = JSON.stringify(frameWhere({ ...all, going: { state: "started", cards: 5, done: 3 } }).map(({ name, state, action }) => [name, state, action?.label, action?.title]));
    expect(text).not.toMatch(/p1|f:1|[a-z0-9]{16}/);
  });
});

describe("live across apps: who is in the talk now, as a count only", () => {
  it("the talk's row carries the count Creative gave, only a whole number of one or more", () => {
    expect(frameWhere({ ...all, live: 3 })[2]).toMatchObject({ place: "talk", live: 3 });
    for (const live of [0, -1, 1.5, Number.NaN, null, undefined]) expect(frameWhere({ ...all, live })[2]).not.toHaveProperty("live");
    // Only the talk: the other rows never carry it.
    expect(frameWhere({ ...all, live: 3 }).filter((r) => r.live !== undefined).map((r) => r.place)).toEqual(["talk"]);
    // A talk Creative said was never started is not a place, so it has no count to show either.
    expect(frameWhere({ ...all, live: 3, going: { state: "none" } }).some((r) => r.live !== undefined)).toBe(false);
  });

  it("the mark's count is shown only for a talk known here, and never for 0 or no answer", () => {
    expect(liveOf({ talked: true, live: 1 })).toBe(1);
    expect(liveOf({ talked: true, live: 3, going: { state: "started", cards: 2, done: 1 } })).toBe(3);
    expect(liveOf({ talked: false, live: 3 })).toBeNull();
    expect(liveOf({ talked: true, live: 3, going: { state: "none" } })).toBeNull();
    expect(liveOf({ talked: true, live: 0 })).toBeNull();
    expect(liveOf({ talked: true, live: null })).toBeNull();
  });

  it("the mark's name says it too, and says nothing about anyone when there is no count", () => {
    expect(whereLabel("Tally", 3)).toBe("Made in Builder · Tally, Live in Creative · 3 here, see where this frame went");
    expect(whereLabel("Tally", 1)).toBe("Made in Builder · Tally, Live in Creative · 1 here, see where this frame went");
    for (const n of [0, null, undefined]) expect(whereLabel("Tally", n)).toBe("Made in Builder · Tally, see where this frame went");
    expect(whereLabel("Tally", 0)).not.toMatch(/no one|nobody/i);
  });
});

describe("live in the review too: who is in the review of the sketch now, as a count only", () => {
  it("the review's row carries its own count, only a whole number of one or more, and the talk's row its own", () => {
    expect(frameWhere({ ...all, reviewLive: 2 })[1]).toMatchObject({ place: "review", live: 2 });
    for (const reviewLive of [0, -1, 1.5, Number.NaN, null, undefined]) expect(frameWhere({ ...all, reviewLive })[1]).not.toHaveProperty("live");
    // Both live: each row says its own, nothing else does.
    const both = frameWhere({ ...all, live: 3, reviewLive: 2 });
    expect(both.filter((r) => r.live !== undefined).map((r) => [r.place, r.live])).toEqual([["review", 2], ["talk", 3]]);
    // No review sent from here: nothing to carry a count.
    expect(frameWhere({ ...all, review: null, reviewLive: 2 }).some((r) => r.live !== undefined)).toBe(false);
  });

  it("the mark shows one count: the talk's when people are in it, else the review's; never 0 or no answer", () => {
    expect(liveOf({ talked: true, live: 3, review: {}, reviewLive: 2 })).toBe(3);
    expect(liveOf({ talked: true, live: 0, review: {}, reviewLive: 2 })).toBe(2);
    expect(liveOf({ talked: true, live: null, review: {}, reviewLive: 2 })).toBe(2);
    // The talk Creative said was never started is no place; the review still is.
    expect(liveOf({ talked: true, live: 3, going: { state: "none" }, review: {}, reviewLive: 2 })).toBe(2);
    expect(liveOf({ review: { title: "Sign-up idea" }, reviewLive: 1 })).toBe(1);
    expect(liveOf({ review: null, reviewLive: 4 })).toBeNull();
    for (const reviewLive of [0, null, undefined, 1.5]) expect(liveOf({ review: {}, reviewLive })).toBeNull();
    expect(talkLiveOf({ talked: true, live: 3 })).toBe(3);
    expect(reviewLiveOf({ review: {}, reviewLive: 3 })).toBe(3);
    expect(reviewLiveOf({ review: undefined, reviewLive: 3 })).toBeNull();
  });

  it("the sketch's key travels with the review only to ask: it is never a row's words", () => {
    const text = JSON.stringify(frameWhere({ ...all, review: { title: "Sign-up idea", key: "abcdefgh12345678" }, reviewLive: 2 }).map(({ name, state, action }) => [name, state, action?.label, action?.title]));
    expect(text).not.toContain("abcdefgh12345678");
  });
});

describe("when the mark opens the panel", () => {
  it("only when the frame went somewhere besides the app: a review or a talk known here", () => {
    expect(whereOpens({ review: {} })).toBe(true);
    expect(whereOpens({ talked: true })).toBe(true);
    // One place (the app), and the saved sketch already said beside the mark: the mark stays as it was.
    expect(whereOpens({})).toBe(false);
    expect(whereOpens({ review: null, talked: false })).toBe(false);
  });

  it("says so in its name; the panel has one plain name", () => {
    expect(madeWords("Tally")).toBe("Made in Builder · Tally");
    expect(whereLabel("Tally")).toBe("Made in Builder · Tally, see where this frame went");
    expect(WHERE_TITLE).toBe("Where this frame went");
  });
});

describe("the review's name on this device", () => {
  const r = (o: Partial<SketchReview> = {}): SketchReview => ({ board: "b1", frame: "f:1", sketchKey: "a1b2c3d4e5f6g7h8", at: 1, ...o });

  it("is kept as one line of at most 120 characters, and read strictly", () => {
    expect(reviewTitle("  Sign-up\n idea ")).toBe("Sign-up idea");
    expect(reviewTitle("   ")).toBeUndefined();
    expect(reviewTitle(undefined)).toBeUndefined();
    expect(reviewTitle("x".repeat(200))).toHaveLength(120);
    const list = keepSketchReview([], r({ title: "  Sign-up\nidea" }));
    expect(list).toEqual([r({ title: "Sign-up idea" })]);
    expect(readSketchReviews(storedSketchReviews(list))).toEqual(list);
    // Entries kept before names were kept read as before; a bad name drops the entry, as any field off the rules does.
    expect(readSketchReviews({ v: 1, reviews: [r()] })).toEqual([r()]);
    expect(readSketchReviews({ v: 1, reviews: [{ ...r(), title: "" }, { ...r({ frame: "f:2" }), title: 7 }, { ...r({ frame: "f:3" }), title: "a\nb" }] })).toEqual([]);
    expect(readSketchReviews({ v: 1, reviews: [{ ...r(), by: "Asha" }] })).toEqual([]);
    // A name with no words is simply not kept.
    expect(keepSketchReview([], r({ title: " " }))).toEqual([r()]);
  });

  it("is found by board and frame", () => {
    const list = [r({ title: "One" }), r({ frame: "f:2", title: "Two" })];
    expect(sketchReviewEntry(list, "b1", "f:2")?.title).toBe("Two");
    expect(sketchReviewEntry(list, "b2", "f:2")).toBeNull();
    expect(sketchReviewEntry(list, null, "f:1")).toBeNull();
  });
});

describe("Open the talk adds nothing", () => {
  const card = (text: string): TalkCard => ({ text, part: { k: "field", t: "Name" } });
  const kv = () => {
    const store = new Map<string, unknown>();
    return { store, get: async <T,>(k: string) => store.get(k) as T | undefined, set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); } };
  };

  it("sends the kept key with `add: []` and keeps what was sent as it was, even with new differences", async () => {
    const k = kv();
    k.store.set(TALKS_KEY, storedTalks([{ board: "b1", frame: "f:1", key: "abcdefgh12345678", sent: ["One"], at: 1 }]));
    const opened = await talkAgainIn(k, "b1", "f:1", [card("One"), card("Two")], undefined, true);
    expect(opened?.mark).toEqual({ v: 1, key: "abcdefgh12345678", add: [] });
    await opened?.keep();
    expect(readTalks(k.store.get(TALKS_KEY))[0]?.sent).toEqual(["One"]);
    // Without `open`, the new difference is added, as Pick the talk up again does.
    expect((await talkAgainIn(k, "b1", "f:1", [card("One"), card("Two")]))?.mark.add).toEqual(["Two"]);
  });
});
