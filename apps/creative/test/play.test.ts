// Playful sessions (Labs, play.ts): the words and the rules behind combos, the chorus and waves.
import { describe, expect, it } from "vitest";
import {
  cleanSay, fiveText, momentsOf, SAY_KEY, SAY_MAX, sayOf, BACK_MS, CHORUS_MS, chorusNeed, chorusOf, chorusText, comboText, driftOf, hereText, PLAY_KEY, playLab, waveOf, waveSaid,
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
    expect(waveSaid("Ben", { to: "me", at: 1 }, "me", 1000, 500)).toEqual({ text: "You and Ben high-fived", back: true });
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

describe("saying something at a card", () => {
  it("keeps a note to one plain line of at most 80 characters", () => {
    expect(cleanSay("  hello\n\tthere  ")).toBe("hello there");
    expect(cleanSay("a\u202eb\u0007c")).toBe("a b c");
    expect([...cleanSay("x".repeat(200))]).toHaveLength(SAY_MAX);
    expect(cleanSay("   ")).toBe("");
  });
  it("reads a peer's note or writing dots, and nothing malformed", () => {
    expect(sayOf({ [SAY_KEY]: { text: "Love this", card: "c1", at: 3 } })).toEqual({ text: "Love this", card: "c1", at: 3 });
    expect(sayOf({ [SAY_KEY]: { text: null, card: null, at: 3 } })).toEqual({ text: null, card: null, at: 3 });
    expect(sayOf({ [SAY_KEY]: { text: "   ", card: null, at: 3 } })).toBeNull();
    expect(sayOf({ [SAY_KEY]: { text: 4, card: null, at: 3 } })).toBeNull();
    expect(sayOf({ [SAY_KEY]: { text: "hi", card: 5, at: 3 } })).toBeNull();
    expect(sayOf({ [SAY_KEY]: { text: "hi", card: null } })).toBeNull();
    expect(sayOf(undefined)).toBeNull();
  });
  it("calls a wave that answers mine a high five", () => {
    expect(fiveText("Ben")).toBe("You and Ben high-fived");
  });
});

describe("group moments", () => {
  const base = { cards: 3, wrote: new Set<string>(), voted: new Set<string>(), here: ["me", "ben", "asha"], veiled: false };
  it("celebrates everyone adding a card and everyone voting, only with two or more here", () => {
    expect(momentsOf({ ...base, wrote: new Set(["me", "ben", "asha"]) }).map((m) => m.text)).toEqual(["Everyone's in: all 3 of you have added a card"]);
    expect(momentsOf({ ...base, voted: new Set(["me", "ben", "asha"]) }).map((m) => m.id)).toEqual(["everyone-voted"]);
    expect(momentsOf({ ...base, here: ["me", "ben"], wrote: new Set(["me", "ben"]) })[0]?.text).toBe("You've both added a card");
    expect(momentsOf({ ...base, here: ["me"], wrote: new Set(["me"]) })).toEqual([]);
    expect(momentsOf({ ...base, wrote: new Set(["me", "ben"]) })).toEqual([]);
  });
  it("does not say everyone voted while the votes are hidden", () => {
    expect(momentsOf({ ...base, voted: new Set(["me", "ben", "asha"]), veiled: true })).toEqual([]);
  });
  it("marks the biggest card count reached", () => {
    expect(momentsOf({ ...base, cards: 9 })).toEqual([]);
    expect(momentsOf({ ...base, cards: 10 })).toEqual([{ id: "cards-10", text: "10 cards on the board" }]);
    expect(momentsOf({ ...base, cards: 57 })[0]?.id).toBe("cards-50");
  });
});

describe("sounds", async () => {
  const s = await import("../src/playSound");
  it("gives each colour its own note and me mine", () => {
    const notes = new Set(Array.from({ length: 8 }, (_, h) => s.noteOf(h)));
    expect(notes.size).toBe(8);
    expect(s.noteOf(9)).toBe(s.noteOf(1));
    expect(s.noteOf(-1)).toBe(s.noteOf(7));
    expect(s.noteOf(null)).toBe(659.25);
  });
  it("plays each kind its own way, quietly and briefly, and climbs with a combo", () => {
    const kinds = ["agree", "applause", "love", "laugh", "unsure"] as const;
    const shapes = kinds.map((k) => s.reactionCue(k, 2).map((t) => `${t.wave}:${t.at}:${t.len}:${t.to ? "bend" : ""}`).join(","));
    expect(new Set(shapes).size).toBe(5);
    for (const k of kinds) for (const t of s.reactionCue(k, 2)) { expect(t.peak).toBeLessThanOrEqual(0.05); expect(t.at + t.len).toBeLessThan(0.5); }
    expect(s.reactionCue("agree", 2, 3)[0]?.hz).toBeGreaterThan(s.reactionCue("agree", 2, 1)[0]?.hz ?? 0);
    expect(s.reactionCue("agree", 2, 40)[0]?.hz).toBe(s.reactionCue("agree", 2, 7)[0]?.hz);
  });
  it("sings everyone's notes together for a chorus and rising for a moment", () => {
    expect(s.chorusCue([0, 2, 2, null]).map((t) => t.hz)).toEqual([523.25, 659.25]);
    const rise = s.momentCue([4, 0, 2]).map((t) => t.hz);
    expect(rise.slice(0, 3)).toEqual([523.25, 659.25, 880]);
    expect(s.momentCue([null]).length).toBeGreaterThan(1);
  });
  it("is off until turned on, and is Creative's one sound switch", async () => {
    const engine = await import("../src/sound");
    expect(s.soundOn()).toBe(false);
    const seen: boolean[] = [];
    const off = s.onSoundChange(() => seen.push(s.soundOn()));
    s.setSoundOn(true);
    expect(engine.soundState().on).toBe(true);
    s.setSoundOn(false);
    off();
    expect(seen).toEqual([true, false]);
    expect(s.soundOn()).toBe(false);
  });
});
