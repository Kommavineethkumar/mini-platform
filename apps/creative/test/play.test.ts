// Playful sessions (Labs, play.ts): the words and the rules behind combos, the chorus and waves.
import { describe, expect, it } from "vitest";
import {
  BACK_MS, CHORUS_MS, chorusNeed, chorusOf, chorusText, comboText, driftOf, hereText, PLAY_KEY, playLab, waveOf, waveSaid,
  wavedText, type Heard,
} from "../src/play";

describe("the lab switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(playLab(undefined)).toBe(false);
    expect(playLab({})).toBe(false);
    expect(playLab({ labsPlay: "yes" })).toBe(false);
    expect(playLab({ labsPlay: true })).toBe(true);
  });
});

describe("combos", () => {
  it("says nothing for one, counts the rest and stops at nine", () => {
    expect(comboText(1)).toBe("");
    expect(comboText(2)).toBe("×2");
    expect(comboText(40)).toBe("×9");
  });
  it("gives each person the same small drift every time", () => {
    expect(driftOf("asha")).toBe(driftOf("asha"));
    for (const id of ["a", "ben", "nova", "x-123"]) expect(Math.abs(driftOf(id))).toBeLessThanOrEqual(20);
  });
});

describe("the chorus", () => {
  const h = (id: string, kind: Heard["kind"], at: number): Heard => ({ id, kind, at });
  it("needs three people, or everyone when fewer are here, never one alone", () => {
    expect(chorusNeed(1)).toBeNull();
    expect(chorusNeed(2)).toBe(2);
    expect(chorusNeed(8)).toBe(3);
  });
  it("sings when enough different people send the same reaction together", () => {
    const heard = [h("a", "applause", 0), h("b", "applause", 400), h("a", "applause", 600), h("c", "applause", 900)];
    expect(chorusOf(heard, 1000, 5)).toEqual({ kind: "applause", ids: ["a", "b", "c"] });
    expect(chorusText({ kind: "applause", ids: ["a", "b", "c"] }, "Applause")).toBe("Chorus: 3 people, Applause");
  });
  it("does not count one person three times, mixed kinds, or reactions too far apart", () => {
    expect(chorusOf([h("a", "love", 0), h("a", "love", 100), h("a", "love", 200)], 300, 5)).toBeNull();
    expect(chorusOf([h("a", "love", 0), h("b", "laugh", 100), h("c", "love", 200)], 300, 5)).toBeNull();
    expect(chorusOf([h("a", "love", 0), h("b", "love", 100), h("c", "love", CHORUS_MS + 500)], CHORUS_MS + 500, 5)).toBeNull();
  });
  it("lets two people sing when only two are here, and rests a kind that just sang", () => {
    const two = [h("a", "agree", 0), h("b", "agree", 100)];
    expect(chorusOf(two, 200, 2)?.ids).toEqual(["a", "b"]);
    expect(chorusOf(two, 200, 2, new Set(["agree"]))).toBeNull();
  });
});

describe("waves", () => {
  it("reads only a well-formed wave from a peer's live record", () => {
    expect(waveOf(null)).toBeNull();
    expect(waveOf({ [PLAY_KEY]: { wave: { to: null, at: 5 } } })).toEqual({ to: null, at: 5 });
    expect(waveOf({ [PLAY_KEY]: { wave: { to: "ben", at: 5 } } })).toEqual({ to: "ben", at: 5 });
    expect(waveOf({ [PLAY_KEY]: { wave: { to: 3, at: 5 } } })).toBeNull();
    expect(waveOf({ [PLAY_KEY]: { wave: { to: "", at: 5 } } })).toBeNull();
    expect(waveOf({ [PLAY_KEY]: { wave: { to: null, at: Number.NaN } } })).toBeNull();
    expect(waveOf({ [PLAY_KEY]: "wave" })).toBeNull();
  });
  it("says who waved, at whom, and whether it answers mine", () => {
    expect(waveSaid("Ben", { to: null, at: 1 }, "me", 1000, null)).toEqual({ text: "Ben waved at everyone", back: false });
    expect(waveSaid("Ben", { to: "me", at: 1 }, "me", 1000, null)).toEqual({ text: "Ben waved at you", back: false });
    expect(waveSaid("Ben", { to: "asha", at: 1 }, "me", 1000, null)).toBeNull();
    expect(waveSaid("Ben", { to: "me", at: 1 }, "me", 1000, 500)).toEqual({ text: "Ben waved back", back: true });
    expect(waveSaid("Ben", { to: "me", at: 1 }, "me", 500 + BACK_MS + 1, 500)?.back).toBe(false);
    expect(waveSaid("  ", { to: null, at: 1 }, "me", 1000, null)?.text).toBe("Someone waved at everyone");
  });
  it("words what I did and who came in", () => {
    expect(wavedText(null)).toBe("You waved at everyone");
    expect(wavedText("Ben")).toBe("You waved at Ben");
    expect(hereText("Asha")).toBe("Asha is here");
    expect(hereText("")).toBe("Someone is here");
  });
});
