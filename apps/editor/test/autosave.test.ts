// Autosave's rules without the app: when it may write, and that it waits for a pause.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_PAUSE_MS, Autosaver, autosaveHold } from "../src/autosave";
import { autosaveOn } from "../src/settings";

const file = { kind: "text" as const, dirty: true };

describe("autosave rules", () => {
  it("is off by default", () => {
    expect(autosaveOn(undefined)).toBe(false);
    expect(autosaveOn({})).toBe(false);
    expect(autosaveOn({ autosave: "true" })).toBe(false);
    expect(autosaveOn({ autosave: true })).toBe(true);
    expect(autosaveHold(false, file, false)).toBe("off");
  });
  it("saves a changed file when the setting is on", () => {
    expect(autosaveHold(true, file, false)).toBeNull();
  });
  it("does not autosave an untitled buffer", () => {
    expect(autosaveHold(true, { ...file, draft: true }, false)).toBe("untitled");
  });
  it("does not autosave over a file that changed on disk since it was opened", () => {
    expect(autosaveHold(true, { ...file, external: true }, false)).toBe("changed-on-disk");
  });
  it("does not autosave a file that was moved or deleted", () => {
    expect(autosaveHold(true, { ...file, missing: true }, false)).toBe("missing");
  });
  it("leaves alone what has nothing to save or cannot be saved in place", () => {
    expect(autosaveHold(true, { ...file, dirty: false }, false)).toBe("clean");
    expect(autosaveHold(true, { ...file, unavailable: true }, false)).toBe("no-file");
    expect(autosaveHold(true, { kind: "binary", dirty: true }, false)).toBe("no-file");
    expect(autosaveHold(true, undefined, false)).toBe("no-file");
  });
  it("stops after a failed autosave until a save works again", () => {
    expect(autosaveHold(true, file, true)).toBe("failed");
  });
});

describe("autosave timing", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("waits for a pause in typing, then saves once", () => {
    const run = vi.fn();
    const a = new Autosaver(run);
    a.touch("a.txt");
    vi.advanceTimersByTime(AUTOSAVE_PAUSE_MS - 1);
    a.touch("a.txt"); // still typing: the wait starts again
    vi.advanceTimersByTime(AUTOSAVE_PAUSE_MS - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledExactlyOnceWith("a.txt");
    vi.advanceTimersByTime(AUTOSAVE_PAUSE_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("keeps a wait per file, so switching tabs does not drop one", () => {
    const run = vi.fn();
    const a = new Autosaver(run, 100);
    a.touch("a.txt"); vi.advanceTimersByTime(50); a.touch("b.txt");
    vi.advanceTimersByTime(50);
    expect(run.mock.calls).toEqual([["a.txt"]]);
    vi.advanceTimersByTime(50);
    expect(run.mock.calls).toEqual([["a.txt"], ["b.txt"]]);
  });
  it("forgets a closed file and everything when told to stop", () => {
    const run = vi.fn();
    const a = new Autosaver(run, 100);
    a.touch("a.txt"); a.touch("b.txt"); a.cancel("a.txt");
    vi.advanceTimersByTime(100);
    expect(run.mock.calls).toEqual([["b.txt"]]);
    a.touch("a.txt"); a.touch("b.txt"); a.clear();
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
