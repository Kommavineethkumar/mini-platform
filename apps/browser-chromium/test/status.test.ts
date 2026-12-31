import { describe, expect, it } from "vitest";
import { formatBytes, phaseLabel, problemOf, statusLine, statusShort, statusTone, type Status } from "../src/status";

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
    expect(statusLine({ ...base, downloaded: false })).toBe("Not downloaded");
    expect(statusLine({ ...base, downloaded: false, available: false, reason: "No build for this computer." })).toBe("No build for this computer.");
    expect(statusLine({ ...base, available: false, reason: "This engine is turned off." })).toBe("This engine is turned off.");
    expect(statusLine({ ...base, download: { phase: "downloading", received: 50 << 20, total: 200 << 20 } })).toBe("Downloading 50 MB of 200 MB");
    expect(statusLine({ ...base, download: { phase: "verifying", received: 50 << 20, total: 200 << 20 } })).toBe("Checking 50 MB of 200 MB");
    expect(phaseLabel("verifying")).toBe("Checking");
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
  it("gives the status pill a tone and a short word", () => {
    expect(statusTone(base)).toEqual({ tone: "ok", label: "Ready" });
    expect(statusTone({ ...base, running: [{}] })).toEqual({ tone: "ok", label: "Running" });
    expect(statusTone({ ...base, download: { phase: "verifying", received: 1, total: 2 } })).toEqual({ tone: "progress", label: "Checking" });
    expect(statusTone({ ...base, startError: { message: refusal } })).toEqual({ tone: "danger", label: "Can't start" });
    expect(statusTone({ ...base, downloaded: false })).toEqual({ tone: "idle", label: "Not downloaded" });
    expect(statusTone({ ...base, available: false })).toEqual({ tone: "idle", label: "Unavailable" });
  });
});

it("names warming and failed downloads in the live title summary", () => {
  expect(statusLine({ ...base, download: { phase: "warming", received: 0, total: 0 } })).toBe("Warming");
  expect(statusLine({ ...base, download: { phase: "downloading", received: 0, total: 0 } })).toBe("Downloading");
  expect(statusLine({ ...base, download: { phase: "error", received: 0, total: 0, error: "Disk full" } })).toBe("Download failed: Disk full");
});

it("keeps the tab's words short: the page has the whole reason", () => {
  const e = { downloaded: false, available: false, selected: false, reason: "This engine is 51 days behind Chrome's security updates, so Mini will not start it." };
  expect(statusLine(e)).toBe(e.reason);
  expect(statusShort(e)).toBe("Not available");
  expect(statusShort({ ...e, available: true, downloaded: true, startError: { message: "It closed at once." } })).toBe("Can't start");
  expect(statusShort({ ...e, available: true, downloaded: true })).toBe("Downloaded");
});
