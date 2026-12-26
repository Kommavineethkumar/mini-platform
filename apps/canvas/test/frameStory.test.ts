// The story so far in Where this frame went (Trail, Labs; src/frameWhere.ts `frameStory`, docs/design/trail.md "The story so far"):
// how the frame got here, built only from what the panel already reads, newest first, each step tinted by its app, with a time only
// where a record holds one, the same action as its row, and Creative's word only where Creative gave it.
import { describe, expect, it } from "vitest";
import { TRAIL_REVIEW_NOT_CONFIRMED } from "@mini/kit";
import { frameStory, STORY_REVIEW, STORY_SENT, STORY_TALK, storyMade, type FrameStoryInput } from "../src/frameWhere";

const base: FrameStoryInput = { app: "Tally", project: "p1" };
const words = (i: FrameStoryInput) => frameStory(i).map((s) => s.text);

describe("frameStory", () => {
  it("is the app alone for a frame that went nowhere else (the panel then shows no story)", () => {
    expect(frameStory({ ...base, madeAt: 50 })).toEqual([
      { key: "made", app: "builder", text: storyMade("Tally"), rank: 1, at: 50, action: { act: "open-app", label: "Open", title: "Open Tally in Builder" } },
    ]);
  });

  it("tells review, app and talk newest first, by the times recorded, tinted by the app each happened in", () => {
    const s = frameStory({ ...base, review: { title: "Sign-up idea", key: "k" }, reviewAt: 10, madeAt: 20, talked: true, talkAt: 30, going: { state: "started" } });
    expect(s.map((x) => [x.key, x.app, x.at])).toEqual([["talk", "creative", 30], ["made", "builder", 20], ["review", "creative", 10]]);
    expect(s.map((x) => x.text)).toEqual([STORY_TALK, "App made in Builder · Tally", STORY_REVIEW]);
    // Each step opens its place as its row does.
    expect(s.map((x) => x.action?.act)).toEqual(["open-talk", "open-app", "open-review"]);
  });

  it("never invents a time: a step no record dates has none, and keeps its place in the story", () => {
    // Another device's review (known from the board's key) and talk: only the made mark has a time.
    const s = frameStory({ ...base, review: { key: "k" }, madeAt: 20, talked: true, going: { state: "started" } });
    expect(s.map((x) => [x.key, "at" in x])).toEqual([["talk", false], ["made", true], ["review", false]]);
    // A review sent again after the app was made, from this device, comes after it.
    expect(frameStory({ ...base, review: { key: "k" }, reviewAt: 40, madeAt: 20 }).map((x) => x.key)).toEqual(["review", "made"]);
  });

  it("says only what was confirmed: no step for a talk Creative never started, and the kit's words while it has not answered", () => {
    expect(words({ ...base, madeAt: 1, talked: true, going: { state: "none" } })).toEqual([storyMade("Tally")]);
    const waiting = frameStory({ ...base, madeAt: 1, talked: true, talkAt: 2 });
    expect(waiting[0]).toMatchObject({ key: "talk", note: TRAIL_REVIEW_NOT_CONFIRMED });
    expect(frameStory({ ...base, talked: true, going: { state: "started", cards: 2, done: 1 } })[0]).not.toHaveProperty("note");
  });

  it("puts who is in the talk now on top, only when Creative counted 1 or more; else the review's count", () => {
    const talk = frameStory({ ...base, talked: true, going: { state: "started" }, live: 3, review: { key: "k" }, reviewLive: 2 });
    expect(talk[0]).toMatchObject({ key: "live", live: true, app: "creative", text: "Live in Creative · 3 here", note: "Talk about the differences", action: { act: "open-talk" } });
    expect(talk.filter((x) => x.live)).toHaveLength(1);
    const review = frameStory({ ...base, review: { key: "k", title: "Sign-up idea" }, reviewLive: 2, live: 0 });
    expect(review[0]).toMatchObject({ key: "live", text: "Live in Creative · 2 here", note: "Sign-up idea", action: { act: "open-review" } });
    expect(frameStory({ ...base, talked: true, live: 0, review: { key: "k" }, reviewLive: null }).some((x) => x.live)).toBe(false);
  });

  it("carries no people, ids, keys or votes: only the app's name and the kit's words", () => {
    const s = frameStory({ ...base, review: { key: "abcdefgh12345678", title: "Sign-up idea" }, talked: true, going: { state: "started" }, live: 2 });
    const text = JSON.stringify(s);
    expect(text).not.toContain("abcdefgh12345678");
    expect(text).not.toContain("p1");
  });

  it("tells when this device sent the sketch to Builder, between the review and the app, only where it kept that time", () => {
    const s = frameStory({ ...base, review: { key: "k" }, reviewAt: 10, sentAt: 15, madeAt: 20 });
    expect(s.map((x) => [x.key, x.app, x.text, x.at])).toEqual([["made", "builder", storyMade("Tally"), 20], ["sent", "builder", STORY_SENT, 15], ["review", "creative", STORY_REVIEW, 10]]);
    // Its place is the app the next step opens, so it has no action of its own.
    expect(s[1]?.action).toBeNull();
    // Nothing kept, or a time off the rules: no step, never a guess.
    expect(frameStory({ ...base, review: { key: "k" }, madeAt: 20 }).some((x) => x.key === "sent")).toBe(false);
    expect(frameStory({ ...base, review: { key: "k" }, sentAt: -1, madeAt: 20 }).some((x) => x.key === "sent")).toBe(false);
    // A review sent after the sketch went to Builder comes after it in the story.
    expect(frameStory({ ...base, review: { key: "k" }, sentAt: 5, reviewAt: 8, madeAt: 20 }).map((x) => x.key)).toEqual(["made", "review", "sent"]);
  });

  it("opens the app only where this device knows it, as the row does", () => {
    expect(frameStory({ app: "Tally", review: { key: "k" } }).find((x) => x.key === "made")?.action).toBeNull();
  });
});
