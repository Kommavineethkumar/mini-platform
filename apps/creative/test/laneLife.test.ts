// Life on the lane tabs (Labs): the plain rules for what a hidden lane's tab says.
import { describe, expect, it } from "vitest";
import { arrivedWords, facesByLane, freshLabel, laneLifeLab, lifeWords, NO_LIFE, unseenAfter, unseenKept } from "../src/laneLife";

const person = (id: string, focus: string | null, extra: Partial<{ me: boolean; hue: number | null; name: string }> = {}) =>
  ({ id, name: extra.name ?? id.charAt(0).toUpperCase() + id.slice(1), hue: "hue" in extra ? extra.hue ?? null : 1, me: extra.me ?? false, focus });
const lanes: Record<string, string> = { a1: "ideas", a2: "ideas", b1: "shortlist" };
const laneOf = (id: string) => lanes[id];

describe("the switch", () => {
  it("is off unless the setting is exactly on", () => {
    expect(laneLifeLab(undefined)).toBe(false);
    expect(laneLifeLab({ labsLaneLife: 1 })).toBe(false);
    expect(laneLifeLab({ labsLaneLife: true })).toBe(true);
  });
});

describe("who is in each lane", () => {
  it("puts people by the lane of the card they are on, never me, and counts past two", () => {
    const by = facesByLane([person("me", "b1", { me: true }), person("ben", "b1"), person("asha", "a1"), person("cy", "b1"), person("dee", "b1"), person("eve", null), person("fay", "gone")], laneOf);
    expect(by.get("shortlist")?.faces.map((f) => f.id)).toEqual(["ben", "cy"]);
    expect(by.get("shortlist")?.more).toBe(1);
    expect(by.get("ideas")?.faces.map((f) => f.id)).toEqual(["asha"]);
    expect(by.has("gone")).toBe(false);
    expect([...by.keys()].sort()).toEqual(["ideas", "shortlist"]);
  });
  it("gives a colour to someone without one", () => {
    expect(facesByLane([person("ben", "a1", { hue: null })], laneOf).get("ideas")?.faces[0]?.hue).toBe(0);
  });
});

describe("cards new to you", () => {
  it("counts cards added out of sight, once each, and never in the lane shown", () => {
    const empty = new Map<string, Set<string>>();
    const one = unseenAfter(empty, [{ id: "b1", lane: "shortlist" }, { id: "a1", lane: "ideas" }], "ideas");
    expect([...(one.get("shortlist") ?? [])]).toEqual(["b1"]);
    expect(one.has("ideas")).toBe(false);
    expect(unseenAfter(one, [{ id: "b1", lane: "shortlist" }], "ideas")).toBe(one);
    expect(unseenAfter(one, [], "ideas")).toBe(one);
  });
  it("forgets a lane once it is open, and a card that left its lane", () => {
    const had = new Map([["shortlist", new Set(["b1", "b2"])], ["ideas", new Set(["a1"])]]);
    const opened = unseenKept(had, "ideas", (id) => ({ b1: "shortlist", b2: "shortlist", a1: "ideas" })[id]);
    expect(opened.has("ideas")).toBe(false);
    expect(opened.get("shortlist")?.size).toBe(2);
    const moved = unseenKept(opened, "ideas", (id) => (id === "b1" ? "shortlist" : undefined));
    expect([...(moved.get("shortlist") ?? [])]).toEqual(["b1"]);
    expect(unseenKept(moved, "ideas", () => "shortlist")).toBe(moved);
  });
});

describe("words", () => {
  it("shows up to nine, then 9+", () => {
    expect(freshLabel(3)).toBe("3");
    expect(freshLabel(9)).toBe("9");
    expect(freshLabel(12)).toBe("9+");
  });
  it("tells a screen reader what the tab shows", () => {
    expect(lifeWords(NO_LIFE)).toBe("");
    expect(lifeWords({ fresh: 2, faces: [], more: 0 })).toBe(", 2 new");
    const f = (name: string) => ({ id: name, name, hue: 0 });
    expect(lifeWords({ fresh: 0, faces: [f("Ben")], more: 0 })).toBe(", Ben here");
    expect(lifeWords({ fresh: 1, faces: [f("Ben"), f("Asha")], more: 0 })).toBe(", 1 new, Ben and Asha here");
    expect(lifeWords({ fresh: 0, faces: [f("Ben"), f(" ")], more: 3 })).toBe(", Ben, Someone and 3 more here");
    expect(arrivedWords(1, "Shortlist")).toBe("A new card in Shortlist.");
    expect(arrivedWords(4, "Shortlist")).toBe("4 new cards in Shortlist.");
  });
});
