// Fan out from Creative: a build session's To build cards go to Builder as one line each, with who wrote them and the
// session's name. Other kinds of session, and other lanes, send nothing.
import { describe, expect, it } from "vitest";
import { FAN_OUT_INTENT, FAN_OUT_MAX, fanOutLab, fanOutLabel, handOffOf, sentText, toBuildOf } from "../src/fanOut";
import { boardOf, type Entry, type Item } from "../src/model";

const ana = { id: "a", name: "Ana" };
const ben = { id: "b", name: "Ben" };
const card = (id: string, text: string, lane: string, by = ana, at = 1): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } });

describe("the Fan out switch", () => {
  it("is on only when Creative's setting is exactly true", () => {
    expect(fanOutLab({ labsFanOut: true })).toBe(true);
    expect(fanOutLab({ labsFanOut: 1 })).toBe(false);
    expect(fanOutLab(null)).toBe(false);
    expect(FAN_OUT_INTENT).toBe("builder.fanout");
  });
});

describe("what a session sends", () => {
  const entries = [card("1", "Track lent books", "todo", ana, 1), card("2", "Offsite countdown", "todo", ben, 2), card("3", "Run log", "doing", ana, 3)];

  it("sends a build session's To build cards, with who wrote each", () => {
    const lines = toBuildOf(boardOf(entries, "build", "a"), "build");
    expect(lines.map((l) => l.text).sort()).toEqual(["Offsite countdown", "Track lent books"]);
    expect(handOffOf(lines, "Sprint ideas")).toEqual({ lines: lines.map(({ text, by }) => ({ text, by })), from: "Sprint ideas" });
  });

  it("sends nothing from another kind of session", () => {
    expect(toBuildOf(boardOf(entries, "brainstorm", "a"), "brainstorm")).toEqual([]);
  });

  it("sends at most as many as Builder makes at once", () => {
    const many = Array.from({ length: FAN_OUT_MAX + 3 }, (_, i) => card(`c${i}`, `Idea ${i}`, "todo", ana, i));
    expect(toBuildOf(boardOf(many, "build", "a"), "build")).toHaveLength(FAN_OUT_MAX);
  });

  it("says plainly what it sends and what happened", () => {
    expect(fanOutLabel(1)).toBe("Fan out 1 card in Builder");
    expect(fanOutLabel(3)).toBe("Fan out 3 cards in Builder");
    expect(sentText(2, true)).toBe("2 cards sent to Builder, now in Building.");
    expect(sentText(1, false)).toBe("1 card sent to Builder.");
  });
});
