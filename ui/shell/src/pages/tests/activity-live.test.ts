// HF1: the Activity page reloads on the live tick; the timer is only a slow fallback.
import { describe, expect, it } from "vitest";
import { FALLBACK_POLL_MS } from "../activity/logic";

describe("activity refresh", () => {
  it("polls slowly (the live tick is the main path)", () => {
    expect(FALLBACK_POLL_MS).toBeGreaterThanOrEqual(30_000);
  });
});
