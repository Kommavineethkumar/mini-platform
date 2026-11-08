// Install reviews that started elsewhere (the CLI) are offered once; this window's own are not (PL-19, install.review).
import { describe, expect, it } from "vitest";
import { CLAIM_GRACE_MS, ReviewTracker, parseReviewEvent } from "./installReviews";

const ev = (id: string, extra: Record<string, unknown> = {}) => ({ type: "install.review", review: { id, appId: `app.${id}`, name: `App ${id}`, version: "1.0.0", capabilities: [], ...extra } });

describe("parseReviewEvent", () => {
  it("reads the host's flat review and refuses anything else", () => {
    expect(parseReviewEvent(ev("r1"), 5)).toMatchObject({ id: "r1", appId: "app.r1", name: "App r1", version: "1.0.0", at: 5 });
    expect(parseReviewEvent({ review: { reviewId: "r2", app: { id: "a", name: "A", version: "2" } } }, 0)).toMatchObject({ id: "r2", appId: "a", name: "A" });
    expect(parseReviewEvent({}, 0)).toBeNull();
    expect(parseReviewEvent({ review: [] }, 0)).toBeNull();
    expect(parseReviewEvent({ review: { name: "x" } }, 0)).toBeNull();
    expect(parseReviewEvent({ review: { id: "r", expiresAt: 1_700_000_000 } }, 0)?.expiresAt).toBe(1_700_000_000_000);
  });
});

describe("ReviewTracker", () => {
  it("offers a review nobody claimed within the grace period, once", () => {
    const t = new ReviewTracker();
    expect(t.add(ev("r1"), 1000)).not.toBeNull();
    expect(t.due(1000 + CLAIM_GRACE_MS - 1)).toEqual([]);
    const due = t.due(1000 + CLAIM_GRACE_MS);
    expect(due.map((p) => p.id)).toEqual(["r1"]);
    expect(t.due(1000 + CLAIM_GRACE_MS + 1)).toEqual([]);
    expect(t.list().map((p) => p.id)).toEqual(["r1"]);
    expect(t.add(ev("r1"), 9000)).toBeNull(); // a repeat of the same event
  });
  it("never offers a review this window's own flow claimed, even when the claim comes late or early", () => {
    const t = new ReviewTracker();
    t.add(ev("r1"), 0);
    t.claim("r1");
    expect(t.due(10_000)).toEqual([]);
    t.claim("r2"); // the answer of api.install can beat the event
    expect(t.add(ev("r2"), 1)).toBeNull();
    expect(t.list()).toEqual([]);
  });
  it("drops a review when its app gets installed, and when it expires", () => {
    const t = new ReviewTracker();
    t.add(ev("r1"), 0);
    t.due(CLAIM_GRACE_MS);
    expect(t.settled("app.r1")).toEqual(["r1"]);
    expect(t.list()).toEqual([]);
    t.add(ev("r3", { expiresAt: 5_000_000_000_000 }), 0);
    t.add(ev("r4", { expiresAt: 1 }), 0); // 1 s after the epoch: already past
    expect(t.due(CLAIM_GRACE_MS).map((p) => p.id)).toEqual(["r3"]);
  });
  it("keeps at most a handful and forgets reviews older than an hour", () => {
    const t = new ReviewTracker();
    for (let i = 0; i < 12; i++) t.add(ev(`r${i}`), 0);
    t.due(CLAIM_GRACE_MS);
    expect(t.list().length).toBeLessThanOrEqual(8);
    expect(t.list().at(-1)!.id).toBe("r11");
    t.due(61 * 60_000);
    expect(t.list()).toEqual([]);
  });
});
