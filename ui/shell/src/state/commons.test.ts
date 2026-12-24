// Standing in the Commons, the pure part (state/commons.ts): where cards stand, which one you face, how a turn steps, where a card
// sits on the flat dial, and what the view says about it and about who else is here.
import { formatShortcut } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { formatShortcut } from "@mini/kit";
import {
  anglesFor, bearingWords, cardGroups, cardText, dialPlace, dragTurn, facingIndex, FIELD, KEPT_LIMIT, MAX_REACH, nearestIndex, openingYaw, parseKept, presenceOf, presenceWords,
  reachOf, sayLine, sayPair, stepTurn, withKept, withoutKept, wrap,
} from "./commons";

describe("angles", () => {
  it("wraps to [-180, 180)", () => {
    expect(wrap(0)).toBe(0);
    expect(wrap(180)).toBe(-180);
    expect(wrap(-180)).toBe(-180);
    expect(wrap(190)).toBe(-170);
    expect(wrap(-190)).toBe(170);
    expect(wrap(720 + 30)).toBe(30);
    expect(wrap(Number.NaN)).toBe(0);
  });

  it("stands cards centred on straight ahead: 40° apart on an arc, 14° on a wall, the whole turn shared on a ring", () => {
    expect(anglesFor("arc", 0)).toEqual([]);
    expect(anglesFor("arc", 1)).toEqual([0]);
    expect(anglesFor("arc", 3)).toEqual([-40, 0, 40]);
    expect(anglesFor("arc", 4)).toEqual([-60, -20, 20, 60]);
    expect(anglesFor("wall", 3)).toEqual([-14, 0, 14]);
    expect(anglesFor("ring", 4)).toEqual([-135, -45, 45, 135]);
    expect(anglesFor("ring", 2)).toEqual([-90, 90]);
  });

  it("a card is faced within half the gap to its neighbour, never more than 24°", () => {
    expect(reachOf("arc", 3)).toBe(20);
    expect(reachOf("wall", 3)).toBe(7);
    expect(reachOf("ring", 2)).toBe(MAX_REACH);
    expect(reachOf("ring", 1)).toBe(MAX_REACH);
  });
});

describe("facing", () => {
  const arc = anglesFor("arc", 3);
  it("is the card within reach, or none between cards", () => {
    expect(facingIndex(arc, 0, 20)).toBe(1);
    expect(facingIndex(arc, -35, 20)).toBe(0);
    expect(facingIndex(arc, 58, 20)).toBe(2);
    expect(facingIndex(arc, 61, 20)).toBe(-1);
    expect(facingIndex([], 0, 20)).toBe(-1);
  });
  it("measures round the back of a ring", () => {
    const ring = anglesFor("ring", 4);
    expect(facingIndex(ring, 179, 24)).toBe(-1);
    expect(facingIndex(ring, -150, 24)).toBe(0);
    expect(facingIndex(ring, 150, 24)).toBe(3);
  });
  it("the nearest card is where a drag settles, however far", () => {
    expect(nearestIndex(arc, 170)).toBe(2);
    expect(nearestIndex(arc, -100)).toBe(0);
    expect(nearestIndex([], 0)).toBe(-1);
  });
});

describe("stepping", () => {
  const arc = anglesFor("arc", 3);
  it("moves card to card and stops at the ends of an arc or a wall", () => {
    expect(stepTurn("arc", arc, 0, 1)).toBe(40);
    expect(stepTurn("arc", arc, 40, 1)).toBe(40);
    expect(stepTurn("arc", arc, -40, -1)).toBe(-40);
    expect(stepTurn("arc", arc, 0, -1)).toBe(-40);
  });
  it("from between cards goes to the first card that way", () => {
    expect(stepTurn("arc", arc, 25, 1)).toBe(40);
    expect(stepTurn("arc", arc, 25, -1)).toBe(0);
    expect(stepTurn("arc", arc, 100, -1)).toBe(40);
    expect(stepTurn("arc", arc, -100, 1)).toBe(-40);
  });
  it("goes round a ring", () => {
    const ring = anglesFor("ring", 4);
    expect(stepTurn("ring", ring, 135, 1)).toBe(-135);
    expect(stepTurn("ring", ring, -135, -1)).toBe(135);
    expect(stepTurn("ring", ring, 179, 1)).toBe(-135);
    expect(stepTurn("ring", ring, 179, -1)).toBe(135);
  });
  it("does nothing with no cards", () => {
    expect(stepTurn("arc", [], 30, 1)).toBe(30);
  });
});

describe("the flat dial", () => {
  it("puts the card you face in the middle, nearer cards larger, and behind you at the edges", () => {
    expect(dialPlace(0, 0)).toMatchObject({ x: 0.5, near: 1, behind: false, beyond: false, delta: 0 });
    expect(dialPlace(90, 0).x).toBe(0.75);
    expect(dialPlace(90, 0).near).toBe(0);
    expect(dialPlace(135, 0)).toMatchObject({ behind: true, near: 0 });
    expect(dialPlace(-90, 0).x).toBe(0.25);
  });
  it("spreads an arc and a wall over the part in front of you, and holds a card further round at the edge", () => {
    expect(dialPlace(14, 0, FIELD.wall).x).toBeCloseTo(0.6167, 3);
    expect(dialPlace(40, 0, FIELD.arc).x).toBeCloseTo(0.6667, 3);
    expect(dialPlace(100, 0, FIELD.wall)).toMatchObject({ x: 1, beyond: true });
    expect(dialPlace(-100, 0, FIELD.wall)).toMatchObject({ x: 0, beyond: true });
  });
  it("a drag pulls the world: dragging right turns you left, across the whole dial its whole field", () => {
    expect(dragTurn(0, 100, 1000)).toBe(-36);
    expect(dragTurn(0, -500, 1000, FIELD.arc)).toBe(120);
    expect(dragTurn(10, 50, 0)).toBe(10);
  });
  it("says where a card is in words", () => {
    expect(bearingWords(0)).toBe("in front of you");
    expect(bearingWords(-40)).toBe("40° to your left");
    expect(bearingWords(60)).toBe("60° to your right");
    expect(bearingWords(170)).toBe("behind you");
  });
});

describe("words", () => {
  it("names a card by its app and tab", () => {
    expect(cardText({ app: "Browser", title: "Casa do Largo" })).toBe("Browser · Casa do Largo");
    expect(cardText({ app: "Notes" })).toBe("Notes");
  });
  it("says what you face is the focused pane, and between cards which pane still is", () => {
    expect(sayLine({ app: "Browser", title: "Casa" }, null)).toBe(`Facing Browser · Casa. It is the focused pane: ${formatShortcut("Mod+K")} and anything that acts on the focused pane act on it.`);
    expect(sayLine(null, { app: "Notes" })).toBe("Between cards. The focus stays on Notes until you face another card.");
    expect(sayLine(null, null)).toBe("Between cards. Nothing on screen to face yet.");
  });
});

describe("who else is here", () => {
  const peers = [{ windowId: "w1", name: "Main window" }, { windowId: "w2", name: "Ferry window" }, { windowId: "me", name: "This one" }];
  it("is other windows in the same room and the phone's cursor, never this window", () => {
    const lines = { w1: { room: "r1" }, w2: { room: "r2" }, me: { room: "r1" } };
    const list = presenceOf({ roomId: "r1", selfId: "me", peers, lines, hand: { label: "Your phone · Pixel" } });
    expect(list.map((p) => p.name)).toEqual(["Main window", "Your phone · Pixel"]);
    expect(list.map((p) => p.kind)).toEqual(["window", "phone"]);
    expect(presenceWords(list)).toBe("Also here: Main window and Your phone · Pixel.");
  });
  it("counts no window out of a room, nor a window with no record, nor one that closed", () => {
    expect(presenceOf({ roomId: null, selfId: "me", peers, lines: { w1: { room: null } } })).toEqual([]);
    expect(presenceOf({ roomId: "r1", selfId: "me", peers, lines: {} })).toEqual([]);
    expect(presenceOf({ roomId: "r1", selfId: "me", peers: [], lines: { w1: { room: "r1" } } })).toEqual([]);
  });
  it("says nothing when no one else is known to be here", () => {
    expect(presenceWords([])).toBeNull();
    const three = presenceOf({ roomId: "r", selfId: "x", peers: [{ windowId: "a", name: "A" }, { windowId: "b", name: "B" }], lines: { a: { room: "r" }, b: { room: "r" } }, hand: { label: "" } });
    expect(presenceWords(three)).toBe("Also here: A, B and Your phone.");
  });
});

describe("a split pair stands as one card", () => {
  const a = { id: "a" }, b = { id: "b" }, c = { id: "c" }, d = { id: "dock" };
  it("each pane is its own card without a pair", () => {
    expect(cardGroups([a, b, d], null)).toEqual([[a], [b], [d]]);
    expect(cardGroups([], { left: "a", right: "b" })).toEqual([]);
  });
  it("the pair's two panes stand together, left then right, and the rest stay their own cards", () => {
    expect(cardGroups([a, b, d], { left: "a", right: "b" })).toEqual([[a, b], [d]]);
    expect(cardGroups([c, a, b], { left: "a", right: "b" })).toEqual([[c], [a, b]]);
  });
  it("only when the two halves stand next to each other in that order", () => {
    expect(cardGroups([b, a, d], { left: "a", right: "b" })).toEqual([[b], [a], [d]]);
    expect(cardGroups([a, c, b], { left: "a", right: "b" })).toEqual([[a], [c], [b]]);
    expect(cardGroups([a], { left: "a", right: "b" })).toEqual([[a]]);
  });
  it("says both halves and which one has the focus", () => {
    expect(sayPair([{ app: "Notes" }, { app: "Browser", title: "Docs" }], { app: "Browser", title: "Docs" }))
      .toBe(`Facing Notes and Browser · Docs, a split pair that turns together. Browser · Docs is the focused pane: ${formatShortcut("Mod+K")} and anything that acts on the focused pane act on it.`);
  });
});

describe("kept per Room", () => {
  it("reads what was kept defensively", () => {
    expect(parseKept(null)).toEqual({});
    expect(parseKept([1, 2])).toEqual({});
    expect(parseKept({
      rm_a: { arr: "ring", yaw: 40, at: 5 },
      screen: { arr: "wall", yaw: 190, at: 6 },
      rm_bad: { arr: "spiral", yaw: 0, at: 1 },
      rm_nan: { arr: "arc", yaw: "x", at: 1 },
      "no spaces": { arr: "arc", yaw: 0, at: 1 },
      rm_null: null,
    })).toEqual({ rm_a: { arr: "ring", yaw: 40, at: 5 }, screen: { arr: "wall", yaw: -170, at: 6 } });
  });

  it("keeps one entry per place, to a tenth of a degree, and the same map when nothing changed", () => {
    const one = withKept({}, "rm_a", { arr: "arc", yaw: 12.345, at: 1 });
    expect(one).toEqual({ rm_a: { arr: "arc", yaw: 12.3, at: 1 } });
    expect(withKept(one, "rm_a", { arr: "arc", yaw: 12.34, at: 9 })).toBe(one);
    expect(withKept(one, "rm_a", { arr: "ring", yaw: 12.3, at: 9 })).toEqual({ rm_a: { arr: "ring", yaw: 12.3, at: 9 } });
    expect(withKept(one, "rm_b", { arr: "wall", yaw: 370, at: 2 })).toEqual({ rm_a: { arr: "arc", yaw: 12.3, at: 1 }, rm_b: { arr: "wall", yaw: 10, at: 2 } });
  });

  it("keeps at most the limit, dropping the place stood in longest ago", () => {
    let map = {};
    for (let i = 0; i < KEPT_LIMIT + 3; i++) map = withKept(map, `rm_${i}`, { arr: "arc", yaw: i, at: 1000 + i });
    expect(Object.keys(map)).toHaveLength(KEPT_LIMIT);
    expect("rm_0" in map).toBe(false);
    expect("rm_2" in map).toBe(false);
    expect(`rm_${KEPT_LIMIT + 2}` in map).toBe(true);
    expect(Object.keys(parseKept({ ...map, rm_old: { arr: "arc", yaw: 0, at: 1 } }))).toHaveLength(KEPT_LIMIT);
  });

  it("Reset forgets one place", () => {
    const map = { rm_a: { arr: "ring" as const, yaw: 0, at: 1 }, screen: { arr: "arc" as const, yaw: 0, at: 1 } };
    expect(withoutKept(map, "rm_a")).toEqual({ screen: { arr: "arc", yaw: 0, at: 1 } });
    expect(withoutKept(map, "rm_z")).toBe(map);
  });

  it("coming in never moves the focus: the kept turn comes back only when it agrees with it", () => {
    const arc = anglesFor("arc", 3); // -40, 0, 40
    const reach = reachOf("arc", 3);
    expect(openingYaw(arc, reach, 1)).toBe(0); // nothing kept: face the focused pane
    expect(openingYaw(arc, reach, 1, 6)).toBe(6); // kept a few degrees off the focused card: still that card
    expect(openingYaw(arc, reach, 1, 40)).toBe(0); // kept facing another card: the focused pane wins
    expect(openingYaw(arc, reach, 1, 70)).toBe(70); // kept between cards: the focus stays where it is
    expect(openingYaw(arc, reach, -1, 40)).toBe(40); // the focused pane has no card: the kept turn
    expect(openingYaw(arc, reach, -1)).toBe(0);
    expect(openingYaw(arc, reach, 2, Number.NaN)).toBe(40);
  });
});
