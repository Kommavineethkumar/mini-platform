// Give the floor (Labs): the rules, apart from the screen.
import { describe, expect, it } from "vitest";
import { FLOOR_ID, floorHolder, floorLab, floorOf, floorProblem, floorSaid, floorText, giving, handedBack, heldFor, savedKinds, savedText } from "../src/floor";
import { itemProblem, validEntry } from "../src/model";

const host = { id: "h", name: "Hana Ito" };
const ben = { id: "ben", name: "Ben Ade" };

describe("give the floor", () => {
  it("is on only when the setting is exactly true", () => {
    expect(floorLab({ labsGiveFloor: true })).toBe(true);
    expect(floorLab({ labsGiveFloor: "true" })).toBe(false);
    expect(floorLab(null)).toBe(false);
  });

  it("gives the floor to one person and hands it back, keeping the quiet choice", () => {
    const given = giving({ ...ben, extra: 1 } as typeof ben, true, host, 100);
    expect(given).toEqual({ t: "floor", who: ben, quiet: true, since: 100, by: host, at: 100 });
    const back = handedBack(given, ben, 200);
    expect(back.who).toBeNull();
    expect(back.quiet).toBe(true);
    expect(back.since).toBe(200);
  });

  it("can be given to a person with a long name, in a way every Mini reads", () => {
    const long = { id: "ln", name: `${"Anna-Maria ".repeat(7)}\u{1F98A}\u{1F98A}\u{1F98A} of the Studio` };
    const given = giving(long, true, host, 1);
    expect(validEntry(FLOOR_ID, given)).toBeNull();
    expect(floorHolder(given, "h")?.name).toBe(`${"Anna-Maria ".repeat(7)}\u{1F98A}`);
    expect(JSON.stringify(given)).not.toMatch(/\\ud8/);
  });

  it("only counts a floor given by whoever hosts now", () => {
    const given = giving(ben, false, host, 1);
    expect(floorHolder(given, "h")).toEqual(ben);
    expect(floorHolder(given, "someone-else")).toBeNull();
    expect(floorHolder(given, null)).toBeNull();
    expect(floorHolder(handedBack(given, host, 2), "h")).toBeNull();
  });

  it("reads and checks the floor as one entry of the room under its own id", () => {
    const f = giving(ben, true, host, 1);
    expect(floorProblem(f as unknown as Record<string, unknown>)).toBeNull();
    expect(itemProblem(f)).toBeNull();
    expect(floorProblem({ ...f, who: { id: "x" } })).not.toBeNull();
    expect(floorProblem({ ...f, quiet: "yes" })).not.toBeNull();
    expect(floorProblem({ ...f, extra: 1 })).not.toBeNull();
    expect(validEntry(FLOOR_ID, f)).toBeNull();
    expect(validEntry("other", f)).not.toBeNull();
    expect(floorOf([{ id: FLOOR_ID, value: f }] as never)).toEqual(f);
  });

  it("speaks plainly", () => {
    expect(floorText(ben, false)).toBe("Ben has the floor");
    expect(floorText(ben, true)).toBe("You have the floor");
    expect(floorSaid(null, false, ben)).toBe("Ben handed the floor back.");
    expect(heldFor(45_000)).toBe("0:45");
    expect(heldFor(185_000)).toBe("3:05");
    expect(heldFor(3_730_000)).toBe("1:02:10");
    expect(savedText(1, ben, false)).toBe("1 reaction for Ben");
    expect(savedText(9, ben, true)).toBe("9 reactions for you");
    expect(savedKinds(new Map([["agree", 2], ["applause", 5], ["laugh", 1]]), 2)).toEqual([["applause", 5], ["agree", 2]]);
  });
});
