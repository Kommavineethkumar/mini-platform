import { parsePhonePad } from "@mini/types/phonePad";
import { describe, expect, it } from "vitest";
import type { Question, Round } from "../src/round";
import { roundPad, roundPress, type RoundSeen } from "../src/roundPhone";

const round: Round = { tag: "tag000001", name: "Spanish", from: "u1", who: "Asha", cards: 5, n: 1, shown: false, over: false };
const card: Question = { tag: round.tag, front: "dos", choices: ["one", "two", "three", "four"], right: 1 };
const seen = (more: Partial<RoundSeen> = {}): RoundSeen => ({ round, card, pick: undefined, leads: false, looks: false, starter: "Asha", had: "", chosen: "1 of 3 have chosen.", ...more });
const labels = (s: RoundSeen) => roundPad(s)?.buttons?.map((b) => b.label);

describe("a live round on the phone", () => {
  it("has the card, its answers and the one chosen", () => {
    expect(roundPad(seen({ pick: 2 }))).toEqual({
      title: "Live round: Spanish", step: { at: 2, of: 5 }, line: "dos", notes: "1 of 3 have chosen.",
      buttons: [{ id: "pick.1.0", label: "one", on: false }, { id: "pick.1.1", label: "two", on: false }, { id: "pick.1.2", label: "three", on: true }, { id: "pick.1.3", label: "four", on: false }],
    });
  });
  it("numbers answers too long for a button, and says a long card in full", () => {
    const long = { ...card, front: `What ${"very ".repeat(20)}long?`, choices: ["one", "two", "a long answer that no button holds", "four"] };
    const pad = roundPad(seen({ card: long }));
    expect([pad?.line, pad?.buttons?.map((b) => b.label)]).toEqual(["Card 2", ["1", "2", "3", "4"]]);
    expect(pad?.notes).toBe(`${long.front}\n\n1. one\n2. two\n3. a long answer that no button holds\n4. four\n\n1 of 3 have chosen.`);
  });
  it("tells the right answer only once everyone sees it", () => {
    expect(JSON.stringify(roundPad(seen({ pick: 0 })))).not.toMatch(/right|You had|Not this/);
    expect(roundPad(seen({ round: { ...round, shown: true }, pick: 0, had: "2 of 3 had it." }))).toEqual({ title: "Live round: Spanish", step: { at: 2, of: 5 }, line: "dos", notes: "two\n\nNot this time. 2 of 3 had it." });
  });
  it("lets only whoever leads go on", () => {
    const lobby = { ...round, n: -1 }, shown = { ...round, shown: true };
    expect([labels(seen({ round: lobby, card: undefined, leads: true })), labels(seen({ round: shown, leads: true })), labels(seen({ round: { ...shown, n: 4 }, leads: true }))]).toEqual([["Start"], ["Next card"], ["Finish"]]);
    expect(labels(seen({ leads: true }))?.at(-1)).toBe("Show the answer");
    expect(roundPad(seen({ round: lobby, card: undefined }))).toEqual({ title: "Live round: Spanish", line: "Asha starts the round" });
    expect(labels(seen({ round: shown }))).toBeUndefined();
  });
  it("gives someone who may only look the answers to read and nothing to press", () => {
    const pad = roundPad(seen({ looks: true }));
    expect([pad?.buttons, pad?.notes]).toEqual([undefined, "1. one\n2. two\n3. three\n4. four\n\n1 of 3 have chosen."]);
  });
  it("is gone when the round is over", () => expect(roundPad(seen({ round: { ...round, over: true } }))).toBeNull());
  it("goes to the phone as it is made here", () => {
    for (const s of [seen({ leads: true, pick: 1 }), seen({ round: { ...round, shown: true }, leads: true }), seen({ round: { ...round, n: -1 }, card: undefined, leads: true })]) expect(parsePhonePad(roundPad(s))).toEqual(roundPad(s));
  });
  it("reads a press for the card on screen, and none for one that has gone", () => {
    expect(["pick.1.3", "show.1", "next.2", "next.0"].map((id) => roundPress(id, 1))).toEqual([{ choose: 3 }, "show", "next", null]);
    expect(["pick.0.3", "show.0", "next.1", "back", "x.1"].map((id) => roundPress(id, 1))).toEqual([null, null, null, null, null]);
    expect(roundPress("next.0", -1)).toBe("next");
  });
});
