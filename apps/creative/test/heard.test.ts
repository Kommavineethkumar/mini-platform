// Everyone heard (Labs, heard.ts): who is taking part, from the board alone, and the host's words for it.
import { describe, expect, it } from "vitest";
import { chipLabel, chipText, EARLY_MS, heardHint, heardLab, heardLines, heardOf, namesText, SETTLE_MS, shareText, voiceText, worthALook, type HerePerson } from "../src/heard";

const T0 = 1_000_000;
const LATER = T0 + 20 * 60_000;
const P = (id: string, name: string, hue: number | null = 1): HerePerson => ({ id, name, hue });
const here = [P("me", "Asha", null), P("ben", "Ben", 2), P("ravi", "Ravi", 3), P("mei", "Mei", 4)];
const seenAll = (at: number) => new Map(here.map((p) => [p.id, at]));
const card = (who: string, at = T0 + 60_000, extra: Record<string, unknown> = {}) => ({ t: "card", text: "x", lane: "a", by: { id: who, name: who }, at, ...extra });
const vote = (who: string, at = T0 + 60_000) => ({ t: "vote", card: "c", by: { id: who, name: who }, at });

describe("heardOf", () => {
  it("sorts people into added, joining and quiet, counting only what came after the start", () => {
    const h = heardOf({ entries: [card("me"), card("ben"), vote("mei"), card("ravi", T0 - 1)], since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(h.people.map((p) => [p.id, p.voice])).toEqual([["me", "added"], ["ben", "added"], ["mei", "joining"], ["ravi", "quiet"]]);
    expect(h.cards).toBe(2);
    expect(h.added).toBe(2);
    expect(h.quiet.map((p) => p.id)).toEqual(["ravi"]);
    expect(h.joining.map((p) => p.id)).toEqual(["mei"]);
    expect(h.heavy).toBeNull();
  });

  it("keeps people in the order they arrived, never by how much they wrote", () => {
    const seen = new Map([["me", T0], ["ravi", T0 + 1], ["ben", T0 + 2], ["mei", T0 + 3]]);
    const h = heardOf({ entries: [card("mei"), card("mei"), card("mei")], since: T0, here, me: "me", seen, now: LATER });
    expect(h.people.map((p) => p.id)).toEqual(["me", "ravi", "ben", "mei"]);
  });

  it("never calls someone who just came in quiet", () => {
    const seen = new Map([...seenAll(T0), ["ravi", LATER - SETTLE_MS + 1]]);
    const h = heardOf({ entries: [], since: T0, here, me: "me", seen, now: LATER });
    expect(h.people.find((p) => p.id === "ravi")?.voice).toBe("new");
    expect(h.quiet.map((p) => p.id)).toEqual(["ben", "mei"]);
  });

  it("leaves the host out of the quiet list", () => {
    const h = heardOf({ entries: [], since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(h.quiet.some((p) => p.me)).toBe(false);
  });

  it("notices one person writing most of the cards, only once the board and room are big enough", () => {
    const many = [card("ben"), card("ben"), card("ben"), card("ben"), card("me"), card("ravi")];
    const h = heardOf({ entries: many, since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(h.heavy?.id).toBe("ben");
    expect(h.share).toBeCloseTo(4 / 6);
    const few = heardOf({ entries: many.slice(0, 4), since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(few.heavy).toBeNull();
    const two = heardOf({ entries: many, since: T0, here: here.slice(0, 2), me: "me", seen: seenAll(T0), now: LATER });
    expect(two.heavy).toBeNull();
  });

  it("does not call an even room heavy", () => {
    const even = ["me", "ben", "ravi", "mei", "me", "ben", "ravi", "mei"].map((w) => card(w));
    expect(heardOf({ entries: even, since: T0, here, me: "me", seen: seenAll(T0), now: LATER }).heavy).toBeNull();
  });

  it("goes silent while names are off on the board", () => {
    const h = heardOf({ entries: [card("ben", T0 - 5, { anon: true })], since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(h.namesOff).toBe(true);
    expect(heardLines(h)).toEqual(["Names are off on this board, so nothing is said about who has written."]);
    expect(worthALook(h)).toBe(false);
    expect(heardHint(h)).toBeNull();
  });

  it("says nothing in the session's first minutes", () => {
    const h = heardOf({ entries: [], since: T0, here, me: "me", seen: seenAll(T0), now: T0 + EARLY_MS - 1 });
    expect(h.early).toBe(true);
    expect(heardLines(h)).toEqual(["It is early. The dots fill in as people add cards."]);
    expect(worthALook(h)).toBe(false);
  });
});

describe("words", () => {
  it("names people plainly", () => {
    expect(namesText(["Ravi"])).toBe("Ravi");
    expect(namesText(["Ravi", "Ben"])).toBe("Ravi and Ben");
    expect(namesText(["Ravi", "Ben", "Kai"])).toBe("Ravi, Ben and Kai");
    expect(namesText(["Ravi", "Ben", "Kai", "Lu", "Jo"])).toBe("Ravi, Ben and 3 others");
  });

  it("says a share in words, never as a number", () => {
    expect(shareText(0.42)).toBe("almost half");
    expect(shareText(0.5)).toBe("about half");
    expect(shareText(0.7)).toBe("most");
  });

  it("tells the host who is quiet, who is joining in and who carries a lot, with one gentle hint", () => {
    const entries = [card("me"), card("me"), card("me"), card("me"), card("me"), card("ben"), vote("mei")];
    const h = heardOf({ entries, since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(heardLines(h)).toEqual([
      "Ravi has not added anything yet.",
      "Mei is joining in with votes and reactions, with no card yet.",
      "You have written most of the cards so far.",
    ]);
    expect(heardHint(h)).toBe("Asking the room before you add more can make space for others.");
    expect(worthALook(h)).toBe(true);
  });

  it("says when everyone has added a card", () => {
    const h = heardOf({ entries: here.map((p) => card(p.id)), since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(heardLines(h)).toEqual(["Everyone here has added a card."]);
    expect(heardHint(h)).toBeNull();
    expect(chipText(h)).toBe("4 of 4");
    expect(chipLabel(h)).toBe("Everyone heard: 4 of 4 people have added a card. Only you see this.");
  });

  it("reads each dot in words", () => {
    const h = heardOf({ entries: [card("ben"), vote("mei")], since: T0, here, me: "me", seen: seenAll(T0), now: LATER });
    expect(h.people.map(voiceText)).toEqual(["You: running the room", "Ben: has added a card", "Mei: joining in, no card yet", "Ravi: quiet so far"]);
  });

  it("follows its own setting only", () => {
    expect(heardLab({ labsHeard: true })).toBe(true);
    expect(heardLab({ labsHeard: "yes" })).toBe(false);
    expect(heardLab(null)).toBe(false);
  });
});
