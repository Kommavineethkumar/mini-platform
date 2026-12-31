import { describe, expect, it } from "vitest";
import { ago, appName, bytes, cpu, duration, plural, readAt, share, clock } from "../src/core/format";

describe("formatting", () => {
  it("writes a time on the reader's clock", () => {
    const t = new Date(2026, 11, 24, 14, 2, 9).getTime();
    expect(clock(t)).toBe("2:02:09 PM");
    expect(clock(t, false)).toBe("2:02 PM");
  });

  it("a reading that is not from today says its day", () => {
    const t = new Date(2026, 11, 31, 23, 50, 0).getTime();
    expect(readAt(t, new Date(2026, 11, 31, 23, 59).getTime())).toBe("11:50:00 PM");
    expect(readAt(t, new Date(2027, 0, 1, 9).getTime())).toBe("Dec 31, 11:50:00 PM");
  });

  it("writes sizes with three significant figures", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(-5)).toBe("0 B");
    expect(bytes(NaN)).toBe("0 B");
    expect(bytes(900)).toBe("900 B");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(12 * 1024 * 1024)).toBe("12 MB");
    expect(bytes(412.3 * 1024 * 1024)).toBe("412 MB");
    expect(bytes(2.31 * 1024 ** 3)).toBe("2.31 GB");
    expect(bytes(5 * 1024 ** 4)).toBe("5 TB");
  });
  it("moves up a unit when rounding would reach 1024", () => {
    expect(bytes(1023.6)).toBe("1 KB");
    expect(bytes(1024 * 1024 - 1)).toBe("1 MB");
    expect(bytes(1024 ** 3 - 1)).toBe("1 GB");
    expect(bytes(1023 * 1024)).toBe("1023 KB");
    expect(bytes(1024 ** 5 - 1)).toBe("1024 TB");
  });
  it("writes processor use as a percent of one core", () => {
    expect(cpu(0)).toBe("0%");
    expect(cpu(0.44)).toBe("0.4%");
    expect(cpu(12.4)).toBe("12%");
    expect(cpu(240)).toBe("240%");
  });
  it("writes durations and ages in plain words", () => {
    expect(duration(45_000)).toBe("45 s");
    expect(duration(3 * 60_000)).toBe("3 min");
    expect(duration(2 * 3_600_000 + 5 * 60_000)).toBe("2 h 5 min");
    expect(duration(2 * 3_600_000)).toBe("2 h");
    expect(duration(3 * 86_400_000 + 4 * 3_600_000)).toBe("3 d 4 h");
    expect(ago(1000, 2000)).toBe("just now");
    expect(ago(0, 300_000)).toBe("5 min ago");
  });
  it("counts and names things", () => {
    expect(plural(1, "core")).toBe("1 core");
    expect(plural(8, "core")).toBe("8 cores");
    expect(plural(2, "process", "processes")).toBe("2 processes");
    expect(appName("dev.mini.terminal")).toBe("Terminal");
    expect(appName("dev.acme.maps")).toBe("Maps");
    expect(appName(null)).toBe("");
  });
  it("says a small part of something as under 1%, never as nothing", () => {
    expect([share(0, 800), share(3, 800), share(12.4, 800), share(5, 0)]).toEqual(["0%", "under 1%", "2%", "0%"]);
  });
});
