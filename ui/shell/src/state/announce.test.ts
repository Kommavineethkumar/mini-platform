import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_ANNOUNCE_MAX, APP_ANNOUNCE_MS, announce, announceFromFrame, assertiveText, forgetFrameAnnouncer, pendingAnnouncement, politeText, resetAnnouncements } from "./announce";

const tick = () => Promise.resolve();
beforeEach(() => { vi.useFakeTimers(); resetAnnouncements(); });
afterEach(() => { resetAnnouncements(); vi.useRealTimers(); });

describe("the shell announcer", () => {
  it("clears, then sets in a microtask, so a repeated sentence is read again", async () => {
    announce("Moved A below B.");
    expect(politeText.value).toBe("");
    await tick();
    expect(politeText.value).toBe("Moved A below B.");
    const seen: string[] = [];
    const stop = politeText.subscribe((v) => seen.push(v));
    announce("Moved A below B.");
    await tick();
    stop();
    expect(seen).toEqual(["Moved A below B.", "", "Moved A below B."]);
  });

  it("keeps polite and assertive apart, and ignores empty text", async () => {
    announce("Saving failed.", { priority: "assertive" });
    announce("");
    await tick();
    expect(assertiveText.value).toBe("Saving failed.");
    expect(politeText.value).toBe("");
  });

  it("coalesces messages with one key: the newest sentence is spoken once, when the window closes", async () => {
    announce("Compact, 212 pixels", { key: "snap", coalesceMs: 400 });
    vi.advanceTimersByTime(200);
    announce("Default, 252 pixels", { key: "snap", coalesceMs: 400 });
    expect(pendingAnnouncement("snap")).toBe("Default, 252 pixels");
    await tick();
    expect(politeText.value).toBe("");
    vi.advanceTimersByTime(199);
    expect(politeText.value).toBe("");
    vi.advanceTimersByTime(1);
    await tick();
    expect(politeText.value).toBe("Default, 252 pixels");
    expect(pendingAnnouncement("snap")).toBeUndefined();
  });

  it("keeps different keys apart", async () => {
    announce("Asha joined.", { key: "presence", coalesceMs: 3000 });
    announce("Back online.", { key: "sync", coalesceMs: 2000 });
    vi.advanceTimersByTime(2000);
    await tick();
    expect(politeText.value).toBe("Back online.");
    vi.advanceTimersByTime(1000);
    await tick();
    expect(politeText.value).toBe("Asha joined.");
  });

  it("speaks a keyed message with no window at once and drops what was waiting under that key", async () => {
    announce("Team workspace: Design review.", { key: "mode", coalesceMs: 500 });
    announce("Personal space.", { key: "mode" });
    await tick();
    expect(politeText.value).toBe("Personal space.");
    vi.advanceTimersByTime(1000);
    await tick();
    expect(politeText.value).toBe("Personal space.");
  });
});

describe("sentences from app frames", () => {
  it("lets a frame speak once per window, each frame on its own clock", async () => {
    expect(announceFromFrame("v1", "Saved.", "polite", 1000)).toBe(true);
    await tick();
    expect(politeText.value).toBe("Saved.");
    expect(announceFromFrame("v1", "Saved again.", "polite", 1000 + APP_ANNOUNCE_MS - 1)).toBe(false);
    expect(announceFromFrame("v2", "Other view.", "assertive", 1001)).toBe(true);
    await tick();
    expect(politeText.value).toBe("Saved.");
    expect(assertiveText.value).toBe("Other view.");
    expect(announceFromFrame("v1", "Later.", "polite", 1000 + APP_ANNOUNCE_MS)).toBe(true);
    await tick();
    expect(politeText.value).toBe("Later.");
  });

  it("cleans the text, cuts it at the cap, and ignores empty sentences", async () => {
    expect(announceFromFrame("v1", "  \n ", "polite", 0)).toBe(false);
    expect(announceFromFrame("v1", `a\n\tb   c${"x".repeat(400)}`, "polite", 0)).toBe(true);
    await tick();
    expect(politeText.value.startsWith("a b c")).toBe(true);
    expect(politeText.value.length).toBe(APP_ANNOUNCE_MAX);
  });

  it("forgets a frame that is gone", () => {
    expect(announceFromFrame("v1", "One.", "polite", 0)).toBe(true);
    forgetFrameAnnouncer("v1");
    expect(announceFromFrame("v1", "Two.", "polite", 1)).toBe(true);
  });
});
