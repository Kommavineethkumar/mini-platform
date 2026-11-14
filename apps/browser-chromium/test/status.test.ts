import { describe, expect, it } from "vitest";
import { formatBytes, problemOf, statusLine, type Status } from "../src/status";

const base: Status = { downloaded: true, available: true, selected: true, downloadBytes: 196562867 };
const refusal = "macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in.";

describe("the pack's status line", () => {
  it("says a downloaded engine that cannot start cannot start, with the host's reason", () => {
    expect(statusLine({ ...base, startError: { message: ` ${refusal} `, cause: "blocked_by_os" } })).toBe(`Cannot start. ${refusal}`);
    expect(problemOf({ ...base, startError: { message: refusal } })).toBe(refusal);
  });
  it("reports the ordinary states", () => {
    expect(statusLine(base)).toBe("Downloaded");
    expect(statusLine({ ...base, local: true })).toBe("Using an engine already on this computer");
    expect(statusLine({ ...base, downloaded: false })).toBe("Not downloaded (187 MB)");
    expect(statusLine({ ...base, downloaded: false, available: false, reason: "No build for this computer." })).toBe("No build for this computer.");
    expect(statusLine({ ...base, available: false, reason: "This engine is turned off." })).toBe("This engine is turned off.");
    expect(statusLine({ ...base, download: { phase: "downloading", received: 50 << 20, total: 200 << 20 } })).toBe("Downloading 50 MB of 200 MB");
  });
  it("shows no problem once the engine starts again, or when there is nothing downloaded to blame", () => {
    expect(problemOf({ ...base, startError: null })).toBeUndefined();
    expect(problemOf({ ...base, startError: { message: "  " } })).toBeUndefined();
    expect(problemOf({ ...base, downloaded: false, startError: { message: "old" } })).toBeUndefined();
    expect(problemOf({ ...base, available: false, startError: { message: "old" } })).toBeUndefined();
  });
  it("formats sizes", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(3 * 2 ** 30)).toBe("3.0 GB");
  });
});

it("names warming and failed downloads in the live title summary", () => {
  expect(statusLine({ ...base, download: { phase: "warming", received: 0, total: 0 } })).toContain("Warming");
  expect(statusLine({ ...base, download: { phase: "error", received: 0, total: 0, error: "Disk full" } })).toBe("Download failed: Disk full");
});
