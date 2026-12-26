// The story so far in Where this app is (Trail, Labs; core/whereItIs.ts `appStory`, docs/design/trail.md "The story so far"): how the
// app got here, from what Builder already reads (the trail it came with, its sketch, the rows of Where this app is and the live
// counts), newest first, each step tinted by its app, a time only where a stop or a record holds one, Creative's words only while it
// confirms them, and each step's way back re-checked as the rows' are.
import { describe, expect, it } from "vitest";
import type { TrailStop } from "@mini/kit";
import type { WorkFeedback } from "@mini/sdk";
import type { SketchRecord } from "../src/core/arrivedSketch";
import { appStory, STORY_REVIEW, STORY_TALK, storyUpdated, TALK_NOT_CONFIRMED, wherePlaces, type WhereInput } from "../src/core/whereItIs";

const BOARD: WorkFeedback = { notes: [], place: { title: "Launch board", back: { go: "f1:3" } } };
const SESSION: WorkFeedback = { notes: [], place: { title: "Spring launch review", back: { session: "s1", title: "Spring launch review", kind: "review" } } };
const SKETCH: SketchRecord = { project: "p1", at: 500, title: "Tally sketch", screen: [{ k: "button", t: "Add" }], back: { go: "f9:1" } };
const FROM_CANVAS: TrailStop = { from: "canvas", title: "Launch board", at: 400, back: { go: "f9:1" } };
const FROM_CREATIVE: TrailStop = { from: "creative", title: "Kickoff", at: 300, back: { session: "s0", title: "Kickoff", kind: "review" } };
const none = { sent: false, behind: false, answer: null };
const places = (o: Partial<WhereInput> = {}) => wherePlaces({ board: none, session: none, sketch: null, notes: [], questions: [], ...o });

describe("appStory", () => {
  it("tells the trail the app came with as hand-offs, newest first, dated by each stop, the sketch's own as a sketch", () => {
    const s = appStory({ trail: [FROM_CREATIVE, FROM_CANVAS], sketch: SKETCH, places: [] });
    expect(s.map((x) => [x.app, x.text, x.at ?? null])).toEqual([
      ["canvas", "Sketch sent from Launch board to Builder", 400],
      ["creative", "Sent from Kickoff to Canvas", 300],
    ]);
    expect(s.map((x) => x.open)).toEqual([
      { label: "Open Launch board in Canvas", back: { app: "canvas", params: { go: "f9:1" } } },
      { label: "Open Kickoff in Creative", back: { app: "creative", params: { session: "s0", title: "Kickoff", kind: "review" } } },
    ]);
  });

  it("puts the sketch's review just before the sketch came here, with no time (Builder was only told)", () => {
    const s = appStory({ trail: [FROM_CREATIVE, FROM_CANVAS], sketch: { ...SKETCH, review: { sketchKey: "abcdefgh12345678" } }, places: [] });
    expect(s.map((x) => x.key)).toEqual(["stop:1", "review", "stop:0"]);
    expect(s[1]).toMatchObject({ app: "creative", text: STORY_REVIEW, open: null });
    expect(s[1]).not.toHaveProperty("at");
    // With no trail kept: the sketch's own hand-off, dated as Builder kept it, the review before it.
    expect(appStory({ sketch: { ...SKETCH, review: { sketchKey: "abcdefgh12345678" } }, places: [] }).map((x) => [x.key, x.at ?? null])).toEqual([["sketch", 500], ["review", null]]);
  });

  it("follows with the board, the review session and the talk, untimed, in that order", () => {
    const p = places({ board: { sent: true, behind: false, answer: BOARD }, session: { sent: true, behind: false, answer: SESSION }, talk: { cards: 4, done: 1, back: { app: "creative", params: { session: "t1", title: "Talk", kind: "review" } } } });
    const s = appStory({ trail: [FROM_CANVAS], places: p });
    expect(s.map((x) => [x.app, x.text])).toEqual([
      ["creative", STORY_TALK], ["creative", "Sent to Spring launch review in Creative"], ["canvas", "Put on Launch board"], ["canvas", "Sent from Launch board to Builder"],
    ]);
    expect(s.slice(0, 3).every((x) => !("at" in x))).toBe(true);
    expect(s[0]?.open?.label).toBe("Open the talk about the differences in Creative");
  });

  it("says Creative has not confirmed the talk when its latest ask got no answer; a board Builder named for itself reads lower-case", () => {
    const p = places({ board: { sent: true, behind: true, answer: null }, talk: { cards: 4, done: 1, unconfirmed: true } });
    const s = appStory({ places: p });
    expect(s.find((x) => x.key === "talk")).toMatchObject({ note: TALK_NOT_CONFIRMED, open: null });
    expect(s.find((x) => x.key === "board")?.text).toBe("Put on the board");
  });

  it("puts who is in the talk now on top, only for 1 or more; else the review's count", () => {
    const talkBack = { app: "creative" as const, params: { session: "t1", title: "Talk", kind: "review" } };
    const p = places({ session: { sent: true, behind: false, answer: SESSION }, talk: { back: talkBack } });
    expect(appStory({ places: p, live: { talk: 3, review: 2 } })[0]).toMatchObject({ key: "live", live: true, text: "Live in Creative · 3 here", note: "Talk about the differences" });
    expect(appStory({ places: p, live: { talk: 0, review: 2 } })[0]).toMatchObject({ key: "live", text: "Live in Creative · 2 here", note: "Spring launch review" });
    expect(appStory({ places: p, live: { talk: 0, review: null } }).some((x) => x.live)).toBe(false);
  });

  it("never invents a time, and carries no people or ids in its words", () => {
    const s = appStory({ trail: [FROM_CANVAS], sketch: SKETCH, places: places({ session: { sent: false, behind: false, answer: SESSION } }) });
    expect(s.filter((x) => x.at !== undefined).map((x) => x.key)).toEqual(["stop:0"]);
    expect(JSON.stringify(s.map(({ open: _o, ...rest }) => rest))).not.toMatch(/s1|f9:1|p1/);
  });

  it("dates the board and the session by when this device sent the app, and tells each confirmed Update as a step; the talk stays untimed", () => {
    const talkBack = { app: "creative" as const, params: { session: "t1", title: "Talk", kind: "review" } };
    const p = places({ board: { sent: true, behind: false, answer: BOARD }, session: { sent: true, behind: false, answer: SESSION }, talk: { cards: 4, done: 1, back: talkBack } });
    const s = appStory({ trail: [FROM_CANVAS], places: p, sent: { canvas: { sentAt: 1000, updatedAt: [3000] }, creative: { sentAt: 2000, updatedAt: [] } } });
    expect(s.map((x) => [x.key, x.app, x.text, x.at ?? null])).toEqual([
      // Canvas started the talk and Builder only heard of it: no time of its own, placed after what it follows.
      ["talk", "creative", STORY_TALK, null],
      ["board:updated:0", "canvas", "Updated Launch board in Canvas", 3000],
      ["session", "creative", "Sent to Spring launch review in Creative", 2000],
      ["board", "canvas", "Put on Launch board", 1000],
      ["stop:0", "canvas", "Sent from Launch board to Builder", 400],
    ]);
    // An Update step opens its place, as the place's own step does.
    expect(s[1]?.open).toEqual(s[3]?.open);
    expect(storyUpdated("The review session", "creative")).toBe("Updated the review session in Creative");
  });

  it("keeps up to the Updates the book holds, ignores times off the rules, and gives none to a place this device never sent to", () => {
    const p = places({ board: { sent: true, behind: true, answer: null }, session: { sent: false, behind: false, answer: SESSION } });
    const s = appStory({ places: p, sent: { canvas: { sentAt: -1, updatedAt: [5000, Number.NaN, 6000] } } });
    expect(s.map((x) => [x.key, x.text, x.at ?? null])).toEqual([
      // Sent from another device: no time here; placed after the latest step before it.
      ["session", "Sent to Spring launch review in Creative", null],
      ["board:updated:2", "Updated the board in Canvas", 6000],
      ["board:updated:0", "Updated the board in Canvas", 5000],
      ["board", "Put on the board", null],
    ]);
    // Times for a place with no row are no step.
    expect(appStory({ places: [], sent: { canvas: { sentAt: 1000 } } })).toEqual([]);
  });

  it("is empty for an app Builder knows nothing about", () => {
    expect(appStory({ places: [] })).toEqual([]);
  });
});
