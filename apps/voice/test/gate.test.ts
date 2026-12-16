import { describe, expect, it } from "vitest";
import { CHUNK_MS, NoiseGate } from "../src/core/gate";
import { acknowledgement, echoesSpoken, isNonSpeech } from "../src/core/narration";

/** Feed `ms` of a constant level at 25 readings a second. */
function feed(g: NoiseGate, from: number, ms: number, level: number, playing = false) {
  let t = from;
  const end = from + ms;
  for (; t < end; t += 40) g.feed(level, t, playing);
  return t;
}

describe("NoiseGate", () => {
  it("learns the room first: nothing is speech while calibrating", () => {
    const g = new NoiseGate();
    feed(g, 0, 400, 0.2);
    expect(g.state.calibrating).toBe(true);
    expect(g.speaking).toBe(false);
  });

  it("hears a voice over a quiet room, and lets go after silence", () => {
    const g = new NoiseGate();
    let t = feed(g, 0, 1500, 0.004); // the room
    expect(g.state.calibrating).toBe(false);
    expect(g.speaking).toBe(false);
    let onsets = 0;
    for (const end = t + 1000; t < end; t += 40) { g.feed(0.08, t); if (g.onset) onsets++; }
    expect(g.speaking).toBe(true);
    expect(onsets).toBe(1);
    t = feed(g, t, 1500, 0.004);
    expect(g.speaking).toBe(false);
  });

  it("does not take a steady fan for speech, and takes it as the room", () => {
    const g = new NoiseGate();
    const t = feed(g, 0, 1500, 0.004);
    feed(g, t, 6000, 0.03); // a machine switches on and stays
    expect(g.state.floor).toBeGreaterThan(0.02);
    expect(g.speaking).toBe(false);
  });

  it("raises the gate while Mini speaks, so its own voice does not pass but a loud barge-in does", () => {
    const g = new NoiseGate();
    const t = feed(g, 0, 1500, 0.004);
    const quiet = g.threshold(false), playing = g.threshold(true);
    expect(playing).toBeGreaterThan(quiet * 3);
    const t2 = feed(g, t, 800, quiet * 2, true); // echo-level sound during playback
    expect(g.speaking).toBe(false);
    feed(g, t2, 800, 0.3, true); // someone talking over it
    expect(g.speaking).toBe(true);
  });

  it("is inert when switched off", () => {
    const g = new NoiseGate(false);
    feed(g, 0, 3000, 0.3);
    expect(g.speaking).toBe(false);
    expect(CHUNK_MS).toBeGreaterThan(0);
  });
});

describe("narration and echo filters", () => {
  it("acknowledges requests with one short line, and says nothing for pleasantries", () => {
    expect(acknowledgement("open the inventory page")).toBe("Opening that now.");
    expect(acknowledgement("what is on my calendar today")).toBe("Let me check.");
    expect(acknowledgement("rename these three files for me")).toBe("On it.");
    expect(acknowledgement("thanks")).toBeNull();
    expect(acknowledgement("never mind")).toBeNull();
  });

  it("drops sounds that are not words", () => {
    expect(isNonSpeech("Hmm.")).toBe(true);
    expect(isNonSpeech("[coughs]")).toBe(true);
    expect(isNonSpeech("")).toBe(true);
    expect(isNonSpeech("open the file")).toBe(false);
  });

  it("recognises Mini's own words heard back, by whole words and within 15 seconds", () => {
    const said = [{ text: "Okay, asking the agent to open the inventory page for you now.", at: 1000 }];
    expect(echoesSpoken("Okay asking the agent", said, 3000)).toBe(true); // its first words
    expect(echoesSpoken("okay", said, 3000)).toBe(true);
    expect(echoesSpoken("Okay, asking the agent to open the inventory page for you now.", said, 3000)).toBe(true);
    expect(echoesSpoken("open the inventory page", said, 3000)).toBe(true); // a run lifted out of a long reply
    expect(echoesSpoken("inventory", said, 3000)).toBe(false); // one word of it is the person
    expect(echoesSpoken("okay asking the agent", said, 17_000)).toBe(false); // long ago
    expect(echoesSpoken("show me my calendar", said, 3000)).toBe(false);
  });
});

describe("numbers are words", () => {
  it("a transcript of only digits is speech, and a different number is not an echo", () => {
    expect(isNonSpeech("42")).toBe(false);
    expect(isNonSpeech("9 1 1.")).toBe(false);
    expect(echoesSpoken("the answer is 17", [{ text: "The answer is 42.", at: 0 }], 1000)).toBe(false);
    expect(echoesSpoken("the answer is 42", [{ text: "The answer is 42.", at: 0 }], 1000)).toBe(true);
  });
});
