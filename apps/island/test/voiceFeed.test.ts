import { describe, expect, it, vi } from "vitest";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { LEVELS, VoiceFeed } from "../src/model/voiceFeed";

describe("VoiceFeed", () => {
  it("keeps the newest levels last and clamps junk", () => {
    const f = new VoiceFeed();
    [0.2, 0.5, 7, -1, NaN].forEach((v) => f.push(v));
    expect([...f.levels.slice(-5)]).toEqual([0.2, 0.5, 1, 0, 0].map((x) => Math.fround(x)));
    expect(f.levels).toHaveLength(LEVELS);
    expect(f.samples).toBe(5);
  });
  it("feeds the scene only while listening and drops the level when the session leaves it", () => {
    const f = new VoiceFeed();
    f.set({ ...emptyVoiceSession(), phase: "listening", face: "listening" });
    f.push(0.6);
    expect(f.inputs()).toMatchObject({ face: "listening", level: 0.6 });
    f.set({ ...emptyVoiceSession(), phase: "thinking", face: "thinking" });
    expect(f.inputs().level).toBe(0);
    expect(f.open).toBe(true);
  });
  it("tells subscribers about state, not about every sample", () => {
    const f = new VoiceFeed();
    const fn = vi.fn();
    f.subscribe(fn);
    f.push(0.1); f.push(0.2);
    expect(fn).not.toHaveBeenCalled();
    f.set(emptyVoiceSession());
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("reset empties it (Voice went away)", () => {
    const f = new VoiceFeed();
    f.set({ ...emptyVoiceSession(), phase: "listening", face: "listening" }); f.push(0.9);
    f.reset();
    expect(f.open).toBe(false);
    expect(Math.max(...f.levels)).toBe(0);
  });
});
