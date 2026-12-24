// Session looks (Labs): what a stored look may hold, where it lives in a session, what is said when it changes, and the
// Aurora look's field of glyphs.
import { describe, expect, it } from "vitest";
import { asciiField, FIELD_GLYPHS, LOOK_ID, LOOK_NAME, LOOKS, lookByline, lookOf, lookProblem, looksLab, lookSaid, newLook } from "../src/looks";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";

const rico = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };

describe("session looks", () => {
  it("is on only when the setting is exactly true", () => {
    expect(looksLab({ labsLooks: true })).toBe(true);
    expect(looksLab({ labsLooks: "true" })).toBe(false);
    expect(looksLab({})).toBe(false);
    expect(looksLab(null)).toBe(false);
  });

  it("gives every look a name, plain first", () => {
    expect(LOOKS[0]).toBe("plain");
    for (const l of LOOKS) expect(LOOK_NAME[l].length).toBeGreaterThan(0);
  });

  it("stores a look with only its own keys, and refuses one it does not know", () => {
    const ok = newLook("paper", rico, 5);
    expect(itemProblem(ok)).toBeNull();
    expect(lookProblem({ ...ok, look: "neon" })).toBe("Choose one of the session looks.");
    expect(lookProblem({ ...ok, at: -1 })).not.toBeNull();
    expect(lookProblem({ ...ok, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...ok, by: { id: "", name: "" } })).not.toBeNull();
  });

  it("keeps the look in its own place, and nothing else there", () => {
    const look = newLook("studio", rico, 5) as unknown as Item;
    expect(validEntry(LOOK_ID, look)).toBeNull();
    expect(validEntry("c1", look)).toBe("The session's look has its own place in a session.");
    expect(validEntry(LOOK_ID, { t: "card", text: "x", lane: "ideas", by: rico, at: 1 } as unknown as Item)).toBe("This place holds the session's look.");
  });

  it("reads the session's look, and none from an entry it cannot read", () => {
    const entry = (value: unknown): Entry<Item> => ({ id: LOOK_ID, value: value as Item }) as Entry<Item>;
    expect(lookOf([entry(newLook("aurora", ben, 9))])?.look).toBe("aurora");
    expect(lookOf([entry({ t: "look", look: "neon", by: ben, at: 9 })])).toBeNull();
    expect(lookOf([])).toBeNull();
  });

  it("says who changed the look, in words", () => {
    expect(lookSaid("stickers", ben, "me")).toBe("Ben gave the session the Sticker board look.");
    expect(lookSaid("paper", rico, "me")).toBe("You gave the session the Newspaper look.");
    expect(lookSaid("plain", ben, "me")).toBe("Ben put the session back to its plain look.");
    expect(lookByline(rico, "me")).toBe("You picked this look");
    expect(lookByline(ben, "me")).toBe("Ben picked this look");
  });
});

describe("the Aurora field", () => {
  it("is the same for the same session on every screen, and different for another", () => {
    const a = asciiField("s1", 40, 12);
    expect(asciiField("s1", 40, 12)).toBe(a);
    expect(asciiField("s2", 40, 12)).not.toBe(a);
    const lines = a.split("\n");
    expect(lines).toHaveLength(12);
    for (const l of lines) {
      expect(l).toHaveLength(40);
      for (const ch of l) expect(FIELD_GLYPHS).toContain(ch);
    }
  });

  it("gets brighter as the board fills", () => {
    const weight = (s: string) => [...s].reduce((n, ch) => n + Math.max(0, FIELD_GLYPHS.indexOf(ch)), 0);
    expect(weight(asciiField("s1", 60, 20, 1))).toBeGreaterThan(weight(asciiField("s1", 60, 20, 0)));
  });
});
