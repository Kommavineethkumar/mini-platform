// Keep the room calm (Labs): the host's quiet tools as pure functions. What they may store, what a board leaves out, who
// may come in, and the words.
import { describe, expect, it } from "vitest";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";
import { type CalmPerson,
  askedOut, CALM_ID, calmAny, calmCardId, calmLab, calmOf, calmPersonId, effectCount, hiddenCard, hiddenText, inEffect, laneLocked, lockOf,
  mayJoin, NO_CALM, personWith, quietIds, roomEmpty, roomWith, withoutCalm, type CalmRoom,
} from "../src/calm";

const host = { id: "host", name: "Priya" };
const sam = { id: "sam", name: "Sam" };
const ana = { id: "ana", name: "Ana" };
const card = (id: string, by: typeof sam, at: number, lane = "ideas"): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by, at } });
const react = (cardId: string, by: typeof sam, at: number): Entry<Item> =>
  ({ id: `r:${cardId}:${by.id}:love`, value: { t: "react", card: cardId, kind: "love", by, at } });
const vote = (cardId: string, by: typeof sam, at: number): Entry<Item> => ({ id: `v:${cardId}:${by.id}`, value: { t: "vote", card: cardId, by, at } });
const room = (over: Partial<CalmRoom> = {}): CalmRoom => ({ t: "calm", paused: false, lanes: [], join: "anyone", allowed: [], by: host, at: 10, ...over });

describe("keep the room calm", () => {
  it("is on only when the setting is exactly true", () => {
    expect(calmLab({ labsCalmRoom: true })).toBe(true);
    expect(calmLab({ labsCalmRoom: "true" })).toBe(false);
    expect(calmLab(null)).toBe(false);
  });

  it("stores each kind only under its own id, with its own keys", () => {
    const r = room({ lanes: ["ideas"] });
    expect(itemProblem(r)).toBeNull();
    expect(validEntry(CALM_ID, r)).toBeNull();
    expect(validEntry("c1", r)).not.toBeNull();
    expect(validEntry(CALM_ID, card("c1", sam, 1).value)).not.toBeNull();
    expect(itemProblem({ ...r, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...r, join: "nobody" })).not.toBeNull();
    expect(itemProblem({ ...r, lanes: ["a", 2] })).not.toBeNull();

    const p = personWith(NO_CALM, sam, { quiet: true }, host, 20) as CalmPerson;
    expect(validEntry(calmPersonId("sam"), p)).toBeNull();
    expect(validEntry(calmPersonId("ana"), p)).not.toBeNull();
    expect(validEntry(calmPersonId("sam"), card("c1", sam, 1).value)).not.toBeNull();
    expect(itemProblem({ ...p, quiet: false, out: false })).not.toBeNull();
    expect(itemProblem({ ...p, person: { ...sam, email: "x" } })).not.toBeNull();

    const h = hiddenCard("c1", { by: sam }, host, 30);
    expect(validEntry(calmCardId("c1"), h)).toBeNull();
    expect(validEntry(calmCardId("c2"), h)).not.toBeNull();
    expect(itemProblem({ ...h, by: undefined })).not.toBeNull();
    // A card an app wrote has no writer to tell.
    expect(hiddenCard("c9", {}, host, 30)).toEqual({ t: "calmc", card: "c9", by: host, at: 30 });
  });

  it("reads what is in effect, and nothing when nothing is", () => {
    expect(calmOf([card("c1", sam, 1)])).toBe(NO_CALM);
    expect(calmAny(NO_CALM)).toBe(false);
    const c = calmOf([
      { id: CALM_ID, value: room({ paused: true }) },
      { id: calmPersonId("sam"), value: personWith(NO_CALM, sam, { out: true }, host, 50) as CalmPerson },
      { id: calmCardId("c1"), value: hiddenCard("c1", { by: ana }, host, 60) },
      // In the wrong place: not read.
      { id: "cp:else", value: personWith(NO_CALM, ana, { quiet: true }, host, 5) as CalmPerson },
    ]);
    expect(calmAny(c)).toBe(true);
    expect([...c.people.keys()]).toEqual(["sam"]);
    expect(askedOut(c, "sam")?.at).toBe(50);
    expect(askedOut(c, "ana")).toBeNull();
    expect(quietIds(c).has("sam")).toBe(true);
  });

  it("locks a lane, or every lane while the board is paused", () => {
    const one = calmOf([{ id: CALM_ID, value: laneLocked(NO_CALM, "ideas", true, host, 5) }]);
    expect(lockOf(one, "ideas")).toEqual({ by: "Priya", board: false });
    expect(lockOf(one, "shortlist")).toBeNull();
    const opened = laneLocked(one, "ideas", false, host, 6);
    expect(roomEmpty(opened)).toBe(true);
    const paused = calmOf([{ id: CALM_ID, value: room({ paused: true }) }]);
    expect(lockOf(paused, "shortlist")).toEqual({ by: "Priya", board: true });
    expect(lockOf(NO_CALM, "ideas")).toBeNull();
  });

  it("leaves hidden cards, later cards from someone asked out and paused reactions off the board", () => {
    const entries = [card("c1", sam, 10), card("c2", sam, 70), card("c3", ana, 80), react("c3", sam, 40), react("c3", ana, 41), vote("c3", sam, 42)];
    expect(withoutCalm(entries, NO_CALM)).toBe(entries);
    const c = calmOf([
      { id: calmPersonId("sam"), value: personWith(NO_CALM, sam, { out: true }, host, 50) as CalmPerson },
      { id: calmCardId("c3"), value: hiddenCard("c3", { by: ana }, host, 90) },
    ]);
    const kept = withoutCalm(entries, c).map((e) => e.id);
    // c1 was written before the ask and stays; c2 after it goes; c3 is hidden. Sam's reaction goes; votes stay.
    expect(kept).toEqual(["c1", "r:c3:ana:love", "v:c3:sam"]);
  });

  it("keeps the first time someone was asked out when their reactions are also paused later", () => {
    const out = personWith(NO_CALM, sam, { out: true }, host, 50) as CalmPerson;
    const c = calmOf([{ id: calmPersonId("sam"), value: out }]);
    expect(personWith(c, sam, { quiet: true }, host, 90)).toMatchObject({ quiet: true, out: true, at: 50 });
    // Let back in with nothing else asked: the entry goes.
    expect(personWith(c, sam, { out: false }, host, 90)).toBeNull();
  });

  it("lets in the host, whoever closed it and the people who were here", () => {
    expect(mayJoin(NO_CALM, "x", null)).toBe(true);
    const closed = calmOf([{ id: CALM_ID, value: roomWith(NO_CALM, { join: "here", allowed: ["sam", "sam"] }, host, 5) }]);
    expect(closed.room?.allowed).toEqual(["sam"]);
    expect(mayJoin(closed, "sam", "host")).toBe(true);
    expect(mayJoin(closed, "host", "someone")).toBe(true);
    expect(mayJoin(closed, "late", "host")).toBe(false);
    expect(mayJoin(closed, "late", "late")).toBe(true);
    // Opening it again forgets who was here.
    expect(roomWith(closed, { join: "anyone" }, host, 6).allowed).toEqual([]);
  });

  it("says what is in effect in a few words", () => {
    const c = calmOf([
      { id: CALM_ID, value: room({ lanes: ["ideas"], join: "here", allowed: ["sam"] }) },
      { id: calmPersonId("sam"), value: personWith(NO_CALM, sam, { quiet: true }, host, 50) as CalmPerson },
      { id: calmPersonId("ana"), value: personWith(NO_CALM, ana, { out: true }, host, 50) as CalmPerson },
      { id: calmCardId("c3"), value: hiddenCard("c3", { by: ana }, host, 90) },
    ]);
    expect(inEffect(c, (id) => (id === "ideas" ? "Ideas" : id))).toEqual([
      "Ideas locked", "Closed to new people", "1 person's reactions paused", "1 person asked to leave", "1 card hidden",
    ]);
    expect(effectCount(c)).toBe(5);
    expect(hiddenText(1)).toBe("The host hid one of your cards from the board.");
    expect(hiddenText(2)).toBe("The host hid 2 of your cards from the board.");
  });
});
