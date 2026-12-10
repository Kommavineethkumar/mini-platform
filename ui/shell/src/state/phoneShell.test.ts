// The shell at phone widths (labs.phoneshell), the pure part: when the mode is on, the room's panes in order, stepping
// through them, the strip's words, and the fan's stops, arc and keys.
import { describe, expect, it } from "vitest";
import {
  FAN_RADIUS, FAN_STOPS, PHONE_BREAKPOINT, arcPoints, arcStep, edgeWords, fanButtonLabel, fanStops, normalizeHand, optionsPoint, phoneModeFor,
  phoneSteps, positionLine, positionWords, shownStep, stepFrom, stopHint, stripKey, type FanCommand,
} from "./phoneShell";

const s = (id: string) => ({ id });

describe("the mode", () => {
  it("is on only with the lab on and below the phone breakpoint", () => {
    expect(PHONE_BREAKPOINT).toBe(520);
    expect(phoneModeFor({ on: true, width: 390 })).toBe(true);
    expect(phoneModeFor({ on: true, width: 519 })).toBe(true);
    expect(phoneModeFor({ on: true, width: 520 })).toBe(false);
    expect(phoneModeFor({ on: true, width: 1024 })).toBe(false);
    expect(phoneModeFor({ on: false, width: 390 })).toBe(false);
    expect(phoneModeFor({ on: true, width: 0 })).toBe(false);
  });
});

describe("one pane at a time", () => {
  it("the room's panes are its columns left to right, then its dock; empty slots are skipped", () => {
    expect(phoneSteps([s("a"), null, s("c")], s("d")).map((x) => x.id)).toEqual(["a", "c", "d"]);
    expect(phoneSteps([s("a")], null).map((x) => x.id)).toEqual(["a"]);
    expect(phoneSteps([], s("d")).map((x) => x.id)).toEqual(["d"]);
  });
  it("the pane on screen is the focused one, else the first", () => {
    const steps = [s("a"), s("b")];
    expect(shownStep(steps, "b")?.id).toBe("b");
    expect(shownStep(steps, "zz")?.id).toBe("a");
    expect(shownStep([], "a")).toBeNull();
  });
  it("steps to a neighbour, and stops at either end (the film does not wrap)", () => {
    const steps = [s("a"), s("b"), s("c")];
    expect(stepFrom(steps, "a", 1)).toEqual({ kind: "to", item: steps[1], index: 1 });
    expect(stepFrom(steps, "c", -1)).toEqual({ kind: "to", item: steps[1], index: 1 });
    expect(stepFrom(steps, "c", 1)).toEqual({ kind: "edge", edge: "last" });
    expect(stepFrom(steps, "a", -1)).toEqual({ kind: "edge", edge: "first" });
    expect(stepFrom(steps, "unknown", 1)).toEqual({ kind: "to", item: steps[1], index: 1 });
    expect(stepFrom([], "a", 1)).toEqual({ kind: "none" });
  });
  it("says where you are", () => {
    expect(positionLine("Notes", 0, 2)).toBe("Notes · 1 of 2");
    expect(positionWords("Notes", 1, 3)).toBe("Notes, pane 2 of 3");
    expect(edgeWords("first")).toBe("First pane of the room.");
    expect(edgeWords("last")).toMatch(/^Last pane of the room/);
    expect(stripKey("ArrowRight")).toBe(1);
    expect(stripKey("ArrowLeft")).toBe(-1);
    expect(stripKey("ArrowUp")).toBeNull();
  });
});

describe("the fan", () => {
  const cmd = (id: string, o: Partial<FanCommand> = {}): FanCommand => ({ id, title: id, needsInput: false, asks: false, ...o });
  it("holds up to three commands, then the bar, always last", () => {
    expect(FAN_STOPS).toBe(4);
    const five = ["a", "b", "c", "d", "e"].map((x) => cmd(x));
    const st = fanStops(five);
    expect(st.map((x) => (x.kind === "bar" ? "bar" : x.command.id))).toEqual(["a", "b", "c", "bar"]);
    expect(st[3]).toEqual({ kind: "bar", more: 2 });
    expect(fanStops([])).toEqual([{ kind: "bar", more: 0 }]);
  });
  it("lays the stops on an arc that climbs from the thumb's side to the top, mirrored for a left hand", () => {
    const right = arcPoints(4, "right");
    const left = arcPoints(4, "left");
    // Every stop is up and to the inside of the screen, within the radius.
    for (const p of right) { expect(p.dx).toBeLessThan(0); expect(p.dy).toBeLessThan(0); expect(Math.hypot(p.dx, p.dy)).toBeLessThanOrEqual(FAN_RADIUS + 1); }
    // Each stop rises at least a 44 px pill above the one before it.
    for (const [i, p] of right.slice(1).entries()) { expect((right[i]?.dy ?? 0) - p.dy).toBeGreaterThanOrEqual(44); }
    expect(left.map((p) => p.dx)).toEqual(right.map((p) => -p.dx));
    expect(left.map((p) => p.dy)).toEqual(right.map((p) => p.dy));
    expect(optionsPoint("left").dx).toBe(-optionsPoint("right").dx);
  });
  it("arrow keys go round the arc the way it bends, wrapping; Home and End jump", () => {
    expect(arcStep("ArrowUp", 0, 4, "right")).toBe(1);
    expect(arcStep("ArrowRight", 3, 4, "right")).toBe(0);
    expect(arcStep("ArrowLeft", 0, 4, "right")).toBe(3);
    expect(arcStep("ArrowDown", 2, 4, "right")).toBe(1);
    expect(arcStep("ArrowLeft", 0, 4, "left")).toBe(1);
    expect(arcStep("ArrowRight", 1, 4, "left")).toBe(0);
    expect(arcStep("Home", 2, 4, "right")).toBe(0);
    expect(arcStep("End", 0, 4, "right")).toBe(3);
    expect(arcStep("Enter", 0, 4, "right")).toBeNull();
    expect(arcStep("ArrowUp", 0, 0, "right")).toBeNull();
  });
  it("each stop says what pressing it does", () => {
    expect(stopHint({ kind: "command", command: cmd("a") }, "Notes")).toBe("Runs at once");
    expect(stopHint({ kind: "command", command: cmd("a", { asks: true, description: "Shares the note" }) }, "Notes")).toBe("Shares the note. Asks once before it runs");
    expect(stopHint({ kind: "command", command: cmd("a", { needsInput: true, asks: true }) }, "Notes")).toBe("Asks for details first");
    expect(stopHint({ kind: "bar", more: 2 }, "Notes")).toBe("Opens the bar for Notes, with 2 more of its commands");
    expect(stopHint({ kind: "bar", more: 0 }, "Notes")).toBe("Opens the bar for Notes");
    expect(fanButtonLabel("Notes")).toBe("Commands for Notes");
    expect(fanButtonLabel(null)).toBe("Commands and the bar");
  });
  it("the hand reads as right unless it says left", () => {
    expect(normalizeHand("left")).toBe("left");
    expect(normalizeHand("LEFT")).toBe("right");
    expect(normalizeHand(null)).toBe("right");
  });
});
