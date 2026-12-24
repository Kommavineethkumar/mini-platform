import { describe, expect, it } from "vitest";
import { newFrom, readTo } from "../src/core/team/since";
import type { SharedTurn } from "../src/core/team/shared";

const say = (...words: string[]): SharedTurn[] => words.map((text, i) => ({ who: i % 2 ? "agent" : "person", text }));

describe("what is new in an updated chat", () => {
  const was = readTo(say("Is it Tuesday?", "Yes"));
  it("starts after the last message that was read", () => {
    expect(newFrom(say("Is it Tuesday?", "Yes", "And the hall?", "Booked"), was)).toBe(2);
    expect(newFrom(say("Is it Tuesday?", "Yes"), was)).toBeUndefined();
  });
  it("finds its place when an earlier message was left out, and among messages that say the same", () => {
    expect(newFrom([{ who: "agent", text: "Yes" }, { who: "person", text: "And the hall?" }], was)).toBe(1);
    expect(newFrom(say("Go on", "Done", "Go on", "Done", "Go on", "Done"), readTo(say("Go on", "Done", "Go on", "Done")))).toBe(4);
  });
  it("says nothing when it can't be told, and keeps no words", () => {
    expect(newFrom(say("Something else"), was)).toBeUndefined();
    expect(newFrom(say("Is it Tuesday?"), undefined)).toBeUndefined();
    expect(newFrom(say("Is it Tuesday?"), readTo([]))).toBeUndefined();
    expect(JSON.stringify(was)).not.toMatch(/Tuesday|Yes/);
  });
});
