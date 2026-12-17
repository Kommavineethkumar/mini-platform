import { describe, expect, it } from "vitest";
import { timeLeft } from "../src/status";

describe("timeLeft", () => {
  it("waits for a few seconds of progress before guessing", () => {
    expect(timeLeft(10, 100, 1000)).toBeUndefined();
    expect(timeLeft(0, 100, 10_000)).toBeUndefined();
    expect(timeLeft(100, 100, 10_000)).toBeUndefined();
  });
  it("says minutes from the rate so far", () => {
    expect(timeLeft(50, 100, 120_000)).toBe("About 2 min left");
    expect(timeLeft(90, 100, 9_000)).toBe("Less than a minute left");
  });
});
