// Say only what was confirmed (Trail; trailSaid.ts): the shared words Canvas, Creative and Builder use for another app's state.
import { describe, expect, it } from "vitest";
import {
  TRAIL_BOARD_NOT_CONFIRMED, TRAIL_REVIEW_NOT_CONFIRMED, TRAIL_REVIEW_STARTED, trailCardsDone, trailNotConfirmed, trailReviewGoing,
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
