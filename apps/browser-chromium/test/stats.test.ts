import { describe, expect, it } from "vitest";
import { FrameMeter, cpuPercent, formatBytes } from "../src/stats";

describe("stats", () => {
  it("counts frames per second in a sliding window", () => {
    const m = new FrameMeter(1000);
    for (let i = 0; i < 30; i++) m.frame(i * 33);
    expect(m.fps(990)).toBe(30);
    expect(m.fps(3000)).toBe(0);
  });
  it("measures input to next frame", () => {
    const m = new FrameMeter();
    expect(m.latency()).toBeNull();
    m.input(100); m.input(105); m.frame(140);
    m.input(200); m.frame(260);
    expect(m.latency()).toEqual({ p50: 60, p95: 60, n: 2 });
  });
  it("computes CPU percent and formats bytes", () => {
    expect(cpuPercent(1000, 1500, 1000)).toBe(50);
    expect(cpuPercent(0, 10, 0)).toBe(0);
    expect(formatBytes(300 * 1024 * 1024)).toBe("300 MB");
    expect(formatBytes(undefined)).toBe("–");
  });
});
