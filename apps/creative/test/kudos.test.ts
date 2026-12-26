// Kudos (Labs): the thank-you's rules as pure functions. What a kudos may hold, where it is kept, which ones land, and who
// was thanked most.
import { describe, expect, it } from "vitest";
import type { Entry } from "../src/model";
import { itemProblem, validEntry } from "../src/model";
import {
  arrivals, creditsOf, kudosCount, kudosId, kudosIn, kudosLab, kudosOf, landedText, NOTE_MAX, onWall, thankable, thisMonth,
  tiltOf, validWall, wallOf, type Kudos, type WallKudos,
} from "../src/kudos";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const k = (by: typeof me, to: typeof me, at: number, stamp: Kudos["stamp"] = "thanks"): Kudos => ({ t: "kudos", by, to, at, stamp });
const e = <T,>(id: string, value: T): Entry<T> => ({ id, value });

describe("kudos", () => {
  it("is on only when the setting is exactly true", () => {
    expect(kudosLab({ labsKudos: true })).toBe(true);
    expect(kudosLab({ labsKudos: "true" })).toBe(false);
    expect(kudosLab(null)).toBe(false);
  });

  it("is made exact from what the sheet hands in, and never for yourself", () => {
    const made = kudosOf(me, ben, "idea", "  that   reframe\nhelped ", 5, { id: "c1", text: "What if the lobby\nwas the product?" });
    expect(made).toEqual({ t: "kudos", by: me, to: ben, at: 5, stamp: "idea", note: "that reframe helped", card: "c1", quote: "What if the lobby was the product?" });
    expect(kudosOf(me, me, "idea", "", 5)).toBeNull();
    expect(kudosOf(me, ben, "thanks", "", 5)).toEqual(k(me, ben, 5));
    expect(kudosOf(me, ben, "thanks", "x".repeat(400), 5)?.note?.length).toBe(NOTE_MAX);
  });

  it("is kept in a session only under a kudos id, with only its own keys", () => {
    const ok = k(me, ben, 5);
    expect(itemProblem(ok)).toBeNull();
    expect(validEntry("kd:me:1abc", ok)).toBeNull();
    expect(validEntry("c1", ok)).not.toBeNull();
    expect(validEntry("kd:me:1abc", { t: "card", text: "Hi", lane: "ideas", by: me, at: 1 })).not.toBeNull();
    expect(itemProblem({ ...ok, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...ok, to: me })).not.toBeNull();
    expect(itemProblem({ ...ok, stamp: "gold" })).not.toBeNull();
    expect(itemProblem({ ...ok, note: "two\nlines" })).not.toBeNull();
    expect(itemProblem({ ...ok, card: "c1" })).not.toBeNull();
  });

  it("keeps the session it was given in on the wall", () => {
    const w = onWall(k(me, ben, 5), "s1", "  ");
    expect(w).toMatchObject({ session: "s1", title: "Untitled session" });
    expect(validWall("kd:me:1", w)).toBeNull();
    expect(validWall("other", w)).not.toBeNull();
    expect(validWall("kd:me:1", k(me, ben, 5))).not.toBeNull();
  });

  it("makes ids that sort by giver and never collide in the same moment", () => {
    expect(kudosId("me", 36, 0)).toBe("kd:me:100000");
    expect(kudosId("me", 36, 0.5)).not.toBe(kudosId("me", 36, 0.51));
  });

  it("finds the kudos in a room, newest first, and lands new ones oldest first", () => {
    const entries = [e("kd:a", k(me, ben, 2)), e("c1", { t: "card" }), e("kd:b", k(ben, me, 9)), e("x", { t: "kudos" })];
    const found = kudosIn(entries as Entry<unknown>[]);
    expect(found.map((x) => x.id)).toEqual(["kd:b", "kd:a"]);
    expect(arrivals(found, new Set(["kd:b"])).map((x) => x.id)).toEqual(["kd:a"]);
  });

  it("credits whoever was thanked most first, their most given stamp first", () => {
    const list = [
      e("1", k(me, ben, 1, "idea")), e("2", k(asha, ben, 2, "brave")), e("3", k(me, ben, 3, "brave")),
      e("4", k(ben, asha, 0, "thanks")),
    ];
    expect(creditsOf(list)).toEqual([
      { person: ben, count: 3, stamps: ["brave", "idea"] },
      { person: asha, count: 1, stamps: ["thanks"] },
    ]);
  });

  it("says what landed in words, from where the reader stands", () => {
    expect(landedText({ ...k(ben, me, 1, "rescue"), note: "thank you", card: "c1", quote: "Ship Friday" }, "me"))
      .toBe("Ben gave you kudos, Saved the day for “Ship Friday”: “thank you”");
    expect(landedText(k(me, ben, 1), "me")).toBe("You gave Ben kudos, Thank you");
    expect(kudosCount(1)).toBe("1 kudos");
    expect(kudosCount(4)).toBe("4 kudos");
  });

  it("tilts each note a little, the same way everywhere", () => {
    expect(tiltOf("kd:a")).toBe(tiltOf("kd:a"));
    for (const id of ["kd:a", "kd:b", "kd:c", "kd:d"]) expect(Math.abs(tiltOf(id))).toBeLessThanOrEqual(1.8);
  });

  it("splits a wall into what you were given and what you gave, and counts the month", () => {
    const wall: Entry<WallKudos>[] = [e("1", onWall(k(ben, me, 100), "s", "A")), e("2", onWall(k(me, asha, 50), "s", "A"))];
    expect(wallOf(wall, "me", "to").map((x) => x.id)).toEqual(["1"]);
    expect(wallOf(wall, "me", "from").map((x) => x.id)).toEqual(["2"]);
    expect(thisMonth(wall, 30 * 86_400_000 + 60)).toBe(1);
  });

  it("offers the people here and the cards' writers, never you, each once", () => {
    expect(thankable([me, ben], [ben, asha, { id: "", name: "Ghost" }], "me")).toEqual([ben, asha]);
  });
});
