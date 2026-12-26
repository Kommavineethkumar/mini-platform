// Knock first (door.ts): who keeps the door, who is outside, who is knocking, and what each step shares.
import { describe, expect, it } from "vitest";
import {
  closeDoor, DOOR_KEY, DOOR_MAX, doorOf, doorSide, isGuest, KNOCK_KEY, keeperOf, knockOf, knocking, letIn, letInSaid, NOT_NOW_MS, notNow,
  type Door,
} from "../src/door";

const peer = (id: string, live: Record<string, unknown> | null = null, role = "member") => ({ id, name: id.toUpperCase(), hue: 1, role, live });
const door = (d: Door) => ({ [DOOR_KEY]: d });
const knock = (at: number) => ({ [KNOCK_KEY]: { at } });

describe("reading what people share", () => {
  it("reads a closed door and drops what is not one", () => {
    expect(doorOf(door({ since: 5, in: ["a"], no: [{ id: "b", at: 6 }] }))).toEqual({ since: 5, in: ["a"], no: [{ id: "b", at: 6 }] });
    expect(doorOf(null)).toBeNull();
    expect(doorOf({ [DOOR_KEY]: { since: "5", in: [] } })).toBeNull();
    expect(doorOf({ [DOOR_KEY]: { since: 5 } })).toBeNull();
    expect(doorOf({ [DOOR_KEY]: { since: 5, in: ["a", 3, "", "x".repeat(300)], no: [{ id: "b" }, { id: "c", at: 1 }] } })).toEqual({ since: 5, in: ["a"], no: [{ id: "c", at: 1 }] });
  });
  it("keeps the lists short", () => {
    const many = Array.from({ length: DOOR_MAX + 10 }, (_, i) => `p${i}`);
    expect(doorOf(door({ since: 1, in: many, no: [] }))?.in).toHaveLength(DOOR_MAX);
  });
  it("reads a knock", () => {
    expect(knockOf(knock(9))).toEqual({ at: 9 });
    expect(knockOf({ [KNOCK_KEY]: { at: Number.NaN } })).toBeNull();
    expect(knockOf(undefined)).toBeNull();
  });
});

describe("who keeps the door", () => {
  it("is nobody while nobody shares a closed door", () => {
    expect(keeperOf([peer("a"), peer("b", knock(3))])).toBeNull();
  });
  it("is whoever closed it first, then the lower id on a tie", () => {
    expect(keeperOf([peer("b", door({ since: 5, in: [], no: [] })), peer("a", door({ since: 9, in: [], no: [] }))])?.peer.id).toBe("b");
    expect(keeperOf([peer("b", door({ since: 5, in: [], no: [] })), peer("a", door({ since: 5, in: [], no: [] }))])?.peer.id).toBe("a");
  });
});

describe("where I stand", () => {
  const host = (d: Partial<Door> = {}) => peer("h", door({ since: 1, in: ["h"], no: [], ...d }));
  it("is open with no keeper, and keeper with my own door", () => {
    expect(doorSide("me", null, null, [peer("a")], 10)).toEqual({ kind: "open" });
    expect(doorSide("me", { since: 1, in: ["me"], no: [] }, null, [host()], 10)).toEqual({ kind: "keeper" });
  });
  it("is in when the keeper let me in, or I was here when the door closed", () => {
    expect(doorSide("me", null, null, [host({ in: ["h", "me"] })], 10).kind).toBe("in");
  });
  it("ignores a door I keep in another window", () => {
    expect(doorSide("me", null, null, [peer("me", door({ since: 1, in: [], no: [] }))], 10).kind).toBe("open");
  });
  it("is outside, then knocked, then held for a moment after Not now", () => {
    const out = doorSide("me", null, null, [host()], 10);
    expect(out).toMatchObject({ kind: "outside", knocked: false, notNowUntil: null });
    expect(doorSide("me", null, { at: 20 }, [host()], 21)).toMatchObject({ kind: "outside", knocked: true });
    const held = doorSide("me", null, { at: 20 }, [host({ no: [{ id: "me", at: 30 }] })], 31);
    expect(held).toMatchObject({ kind: "outside", knocked: false, notNowUntil: 30 + NOT_NOW_MS });
    // The hold runs out, and a new knock after it counts again.
    expect(doorSide("me", null, { at: 20 }, [host({ no: [{ id: "me", at: 30 }] })], 31 + NOT_NOW_MS)).toMatchObject({ notNowUntil: null, knocked: false });
    expect(doorSide("me", null, { at: 40 + NOT_NOW_MS }, [host({ no: [{ id: "me", at: 30 }] })], 41 + NOT_NOW_MS)).toMatchObject({ knocked: true, notNowUntil: null });
  });
});

describe("the host's side", () => {
  const mine: Door = { since: 1, in: ["me", "a"], no: [{ id: "c", at: 50 }] };
  it("lists who knocks, first knock first, leaving out who is in and who heard Not now since", () => {
    const people = [peer("d", knock(70)), peer("a", knock(10)), peer("b", knock(60), "guest"), peer("c", knock(40)), peer("e"), peer("me", knock(1))];
    expect(knocking(mine, "me", people).map((p) => p.id)).toEqual(["b", "d"]);
    // A knock after the "Not now" counts again.
    expect(knocking(mine, "me", [peer("c", knock(51))]).map((p) => p.id)).toEqual(["c"]);
  });
  it("keeps everyone already here in when the door closes", () => {
    expect(closeDoor("me", ["a", "b", "me"], 7)).toEqual({ since: 7, in: ["me", "a", "b"], no: [] });
  });
  it("lets people in and forgets their Not now", () => {
    expect(letIn(mine, ["c", "a"])).toEqual({ since: 1, in: ["me", "a", "c"], no: [] });
    expect(letIn(mine, ["a"])).toBe(mine);
  });
  it("says Not now, once per person", () => {
    expect(notNow(notNow(mine, "d", 60), "d", 80).no).toEqual([{ id: "c", at: 50 }, { id: "d", at: 80 }]);
  });
  it("says who was let in in plain words, and knows a guest", () => {
    expect(letInSaid(["Asha"])).toBe("Asha is in.");
    expect(letInSaid(["Asha", "Ben"])).toBe("Asha and Ben are in.");
    expect(letInSaid(["A", "B", "C"])).toBe("3 people are in.");
    expect(isGuest({ role: "guest" })).toBe(true);
    expect(isGuest({ role: "viewer" })).toBe(true);
    expect(isGuest({ role: "member" })).toBe(false);
  });
});
