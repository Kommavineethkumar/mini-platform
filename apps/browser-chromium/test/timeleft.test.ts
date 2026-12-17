import { describe, expect, it } from "vitest";
import { rate, timeLeft } from "../src/status";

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

describe("rate", () => {
  it("waits a second, then gives KB/s or MB/s", () => {
    expect(rate(1 << 20, 500)).toBeUndefined();
    expect(rate(512 * 1024, 1000)).toBe("512 KB/s");
    expect(rate(3 << 20, 2000)).toBe("1.5 MB/s");
    expect(rate(40 << 20, 2000)).toBe("20 MB/s");
  });
});
