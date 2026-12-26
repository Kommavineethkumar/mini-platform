// Say only what was confirmed (Trail; trailSaid.ts): the shared words Canvas, Creative and Builder use for another app's state.
import { describe, expect, it } from "vitest";
import {
  TRAIL_BOARD_NOT_CONFIRMED, TRAIL_PLACE_DEFAULTS, TRAIL_REVIEW_NOT_CONFIRMED, TRAIL_REVIEW_STARTED, trailCardsDone, trailLiveHere, trailLiveShort, trailNotConfirmed, trailPlaceInSentence, trailReviewGoing,
} from "./index";

describe("the shared words", () => {
  it("say plainly what the other app did not confirm, the app's name first", () => {
    expect(TRAIL_REVIEW_NOT_CONFIRMED).toBe("Creative review not confirmed");
    expect(TRAIL_BOARD_NOT_CONFIRMED).toBe("Canvas board not confirmed");
    expect(trailNotConfirmed("builder", "app")).toBe("Builder app not confirmed");
  });

  it("count a review's cards as Creative counted them", () => {
    expect(trailCardsDone(5, 3)).toBe("3 of 5 cards done");
    expect(trailCardsDone(5, 0)).toBe("0 of 5 cards done");
    expect(trailCardsDone(5, 5)).toBe("All 5 cards done");
    expect(trailCardsDone(5, 9)).toBe("All 5 cards done");
    expect(trailCardsDone(5, 5, true)).toBe("all 5 cards done");
    expect(trailCardsDone(1, 1)).toBe("1 of 1 card done");
    expect(trailCardsDone(1, 0)).toBe("0 of 1 card done");
    expect(trailCardsDone(0, 0)).toBe("");
    expect(trailCardsDone(Number.NaN, 0)).toBe("");
  });

  it("name a confirmed review, with its counts only when Creative gave some", () => {
    expect(TRAIL_REVIEW_STARTED).toBe("Review started in Creative");
    expect(trailReviewGoing(5, 3)).toBe("Review started in Creative · 3 of 5 cards done");
    expect(trailReviewGoing(2, 2)).toBe("Review started in Creative · all 2 cards done");
    expect(trailReviewGoing(0, 0)).toBe(TRAIL_REVIEW_STARTED);
    expect(trailReviewGoing()).toBe(TRAIL_REVIEW_STARTED);
    expect(trailReviewGoing(3)).toBe(TRAIL_REVIEW_STARTED);
  });

  it("never claim a talk was talked over", () => {
    for (const w of [TRAIL_REVIEW_NOT_CONFIRMED, TRAIL_REVIEW_STARTED, trailReviewGoing(4, 4)]) expect(w).not.toMatch(/talked over/i);
  });
});

describe("live across apps", () => {
  it("say how many are there now, as a small whole number, and the app's name", () => {
    expect(trailLiveHere(3)).toBe("Live in Creative · 3 here");
    expect(trailLiveHere(1)).toBe("Live in Creative · 1 here");
    expect(trailLiveHere(999)).toBe("Live in Creative · 999 here");
    expect(trailLiveHere(2, "canvas")).toBe("Live in Canvas · 2 here");
    expect(trailLiveShort(3)).toBe("3 here");
    expect(trailLiveShort(1)).toBe("1 here");
  });

  it("say nothing for no one, no count or anything but a whole number: never that nobody is there", () => {
    for (const n of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, "3", null, undefined, true, [3]]) {
      expect(trailLiveHere(n)).toBe("");
      expect(trailLiveShort(n)).toBe("");
    }
  });
});

describe("a place's name in a sentence", () => {
  it("reads a name an app gave lower-case mid-sentence, and keeps a name a person gave as it is", () => {
    expect(`Open ${trailPlaceInSentence("The board")} in Canvas`).toBe("Open the board in Canvas");
    expect(`3 notes from ${trailPlaceInSentence("The review session")}`).toBe("3 notes from the review session");
    expect(trailPlaceInSentence("Review of the sketch")).toBe("review of the sketch");
    expect(trailPlaceInSentence("Copy of the board")).toBe("copy of the board");
    expect(trailPlaceInSentence("The app")).toBe("the app");
    expect(trailPlaceInSentence("Untitled app")).toBe("untitled app");
    expect(trailPlaceInSentence("Session")).toBe("session");
    // Canvas's own words before a copied board's name; the board's name keeps its case.
    expect(trailPlaceInSentence("Copy of Launch board")).toBe("copy of Launch board");
    for (const d of TRAIL_PLACE_DEFAULTS) expect(trailPlaceInSentence(d).charAt(0)).toBe(d.charAt(0).toLowerCase());
  });

  it("leaves every other name alone, also one that starts like a default", () => {
    for (const n of ["Launch board", "Tally", "The Board Room", "The board of directors", "THE BOARD", "the board", "Copy of ", "Session notes", "Design team", ""]) {
      expect(trailPlaceInSentence(n), n).toBe(n);
    }
  });
});
