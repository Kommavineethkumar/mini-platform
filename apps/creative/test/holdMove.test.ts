// Move cards by holding them (Labs): the plain rules behind carrying a card with a finger.
import { describe, expect, it } from "vitest";
import {
  edgePage, EDGE_PAGE_ZONE, HOLD_SLOP, holdMoveLab, holdWords, leanOf, NO_TARGET, overMiddle, sameTarget, scrollStep, stillResting, targetOf,
} from "../src/holdMove";

describe("the switch", () => {
  it("is off unless the setting is exactly on", () => {
    expect(holdMoveLab(undefined)).toBe(false);
    expect(holdMoveLab({})).toBe(false);
    expect(holdMoveLab({ labsHoldMove: "true" })).toBe(false);
    expect(holdMoveLab({ labsHoldMove: true })).toBe(true);
  });
});

describe("resting", () => {
  it("allows a little drift and no more", () => {
    expect(stillResting(0, 0)).toBe(true);
    expect(stillResting(HOLD_SLOP, 0)).toBe(true);
    expect(stillResting(6, 6)).toBe(false);
    expect(stillResting(0, -(HOLD_SLOP + 1))).toBe(false);
  });
});

describe("paging at the sides of the screen", () => {
  it("opens the next lane at the end side and the one before at the start side", () => {
    expect(edgePage(395, 400)).toBe(1);
    expect(edgePage(5, 400)).toBe(-1);
    expect(edgePage(200, 400)).toBe(0);
    expect(edgePage(400 - EDGE_PAGE_ZONE, 400)).toBe(1);
  });
  it("reads the other way round in a right-to-left language", () => {
    expect(edgePage(395, 400, true)).toBe(-1);
    expect(edgePage(5, 400, true)).toBe(1);
  });
  it("does nothing on a screen too small to have sides", () => {
    expect(edgePage(5, EDGE_PAGE_ZONE * 3)).toBe(0);
  });
});

describe("scrolling near an edge", () => {
  it("scrolls towards the edge, faster nearer it, and not past it", () => {
    expect(scrollStep(300, 0, 600)).toBe(0);
    const near = scrollStep(590, 0, 600), nearer = scrollStep(599, 0, 600);
    expect(near).toBeGreaterThan(0);
    expect(nearer).toBeGreaterThanOrEqual(near);
    expect(scrollStep(5, 0, 600)).toBeLessThan(0);
    expect(scrollStep(700, 0, 600)).toBe(0);
    expect(Math.abs(scrollStep(0, 0, 600))).toBeLessThanOrEqual(18);
  });
});

describe("where a card goes", () => {
  const opts = { stacks: true };
  it("goes into another lane, and back from its own", () => {
    expect(targetOf({ lane: "shortlist" }, "ideas", "a1", opts)).toEqual({ kind: "lane", lane: "shortlist" });
    expect(targetOf({ lane: "ideas" }, "ideas", "a1", opts)).toBe(NO_TARGET);
    expect(targetOf({}, "ideas", "a1", opts)).toBe(NO_TARGET);
  });
  it("goes onto another lane's name, never its own", () => {
    expect(targetOf({ tab: { lane: "shortlist", index: 1 } }, "ideas", "a1", opts)).toEqual({ kind: "tab", lane: "shortlist", index: 1 });
    expect(targetOf({ tab: { lane: "ideas", index: 0 } }, "ideas", "a1", opts)).toBe(NO_TARGET);
  });
  it("goes into a stack over another card's middle, only with stacks on and never with itself", () => {
    const under = { lane: "ideas", card: { id: "a2", middle: true } };
    expect(targetOf(under, "ideas", "a1", opts)).toEqual({ kind: "stack", card: "a2" });
    expect(targetOf(under, "ideas", "a1", { stacks: false })).toBe(NO_TARGET);
    expect(targetOf({ lane: "ideas", card: { id: "a1", middle: true } }, "ideas", "a1", opts)).toBe(NO_TARGET);
    expect(targetOf(under, "ideas", "a1", { stacks: true, sameStack: () => true })).toBe(NO_TARGET);
    expect(targetOf({ lane: "shortlist", card: { id: "b1", middle: false } }, "ideas", "a1", opts)).toEqual({ kind: "lane", lane: "shortlist" });
  });
  it("knows the same place", () => {
    expect(sameTarget({ kind: "lane", lane: "a" }, { kind: "lane", lane: "a" })).toBe(true);
    expect(sameTarget({ kind: "lane", lane: "a" }, { kind: "lane", lane: "b" })).toBe(false);
    expect(sameTarget(NO_TARGET, { kind: "none" })).toBe(true);
    expect(sameTarget({ kind: "stack", card: "a" }, { kind: "lane", lane: "a" })).toBe(false);
  });
});

describe("the card's middle and its lean", () => {
  it("takes the middle half of a card", () => {
    expect(overMiddle(50, 0, 100)).toBe(true);
    expect(overMiddle(10, 0, 100)).toBe(false);
    expect(overMiddle(90, 0, 100)).toBe(false);
    expect(overMiddle(5, 5, 5)).toBe(false);
  });
  it("leans into a sideways move, a little and never far", () => {
    expect(leanOf(0)).toBe(0);
    expect(leanOf(0.3)).toBeGreaterThan(0);
    expect(leanOf(-0.3)).toBeLessThan(0);
    expect(leanOf(50)).toBe(6);
    expect(leanOf(-50)).toBe(-6);
  });
});

describe("what a screen reader hears", () => {
  it("names the card shortly and says where it went", () => {
    expect(holdWords.lifted("Try a   shorter standup")).toBe("Picked up “Try a shorter standup”. Move it to a lane and let go, or let go here to put it back.");
    expect(holdWords.lifted("x".repeat(60))).toContain("…”");
    expect(holdWords.lifted("  ")).toContain("the card");
    expect(holdWords.moved("Shortlist")).toBe("Moved to Shortlist.");
  });
});
