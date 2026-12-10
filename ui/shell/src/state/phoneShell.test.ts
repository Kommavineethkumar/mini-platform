// The shell at phone widths (labs.phoneshell), the pure part: when the mode is on, the room's panes in order, stepping
// through them, the strip's words, the fan's stops, arc and keys, and the home screen's cards (panes, stones, words).
import { describe, expect, it } from "vitest";
import {
  FAN_RADIUS, FAN_STOPS, MAX_CARD_STONES, PHONE_BREAKPOINT, arcPoints, arcStep, edgeWords, fanButtonLabel, fanStops, homeCardLabel, homeLine, homePaneLine, normalizeHand, optionsPoint, phoneModeFor,
  awayLine, awayName, phoneSteps, phoneStepsFor, positionLine, positionWords, shownStep, stepFrom, stonesInRoom, stopHint, stripKey, type FanCommand, type HomePane,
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
  it("panes whose app needs a computer are left out of the steps, in order; with none, the steps are phoneSteps' own", () => {
    const big = new Set(["b", "d"]);
    const r = phoneStepsFor([s("a"), s("b"), null, s("c")], s("d"), (x) => big.has(x.id));
    expect(r.steps.map((x) => x.id)).toEqual(["a", "c"]);
    expect(r.away.map((x) => x.id)).toEqual(["b", "d"]);
    const none = phoneStepsFor([s("a"), s("b")], null);
    expect(none.steps.map((x) => x.id)).toEqual(["a", "b"]);
    expect(none.away).toEqual([]);
    expect(phoneStepsFor([s("a")], null, () => true)).toEqual({ steps: [], away: [s("a")] });
  });
  it("the line says which were left out, why, and how to see them; nothing when none were", () => {
    expect(awayLine([])).toBe("");
    expect(awayLine(["", ""])).toBe("");
    expect(awayLine(["Moldable"])).toBe("Moldable needs a computer (a large screen and a keyboard), so it is left out here. Make the window wider, or open this room on a computer, to see it.");
    expect(awayLine(["Moldable", "Canvas"])).toBe("Moldable and Canvas need a computer (a large screen and a keyboard), so they are left out here. Make the window wider, or open this room on a computer, to see them.");
    expect(awayLine(["Moldable", "Canvas", "Builder"])).toMatch(/^Moldable, Canvas and Builder need a computer/);
    // Two panes of one app: named once, but both are "them".
    expect(awayLine(["Moldable", "Moldable"])).toBe("Moldable needs a computer (a large screen and a keyboard), so they are left out here. Make the window wider, or open this room on a computer, to see them.");
    expect(awayName("Moldable")).toBe("Moldable (on a computer)");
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

describe("the home screen's cards", () => {
  const pane = (appId: string, name: string, urls: string[] = [], viewId = "main"): HomePane => ({ appId, viewId, name, urls });
  const stone = (id: string, appId: string, url?: string, state = "draft", viewId = "main") => ({ id, appId, viewId, state, where: url ? { url } : {} });

  it("a stone belongs to a room with a pane of the same app and view", () => {
    const panes = [pane("notes", "Notes"), pane("browser", "Browser")];
    const list = [stone("a", "notes"), stone("b", "term"), stone("c", "browser"), stone("d", "notes", undefined, "kept", "other")];
    expect(stonesInRoom(panes, list).map((x) => x.id)).toEqual(["a", "c"]);
    expect(stonesInRoom([], list)).toEqual([]);
  });

  it("an address narrows it to the room that remembers that address in that pane", () => {
    const fares = "https://example.com/fares";
    const here = [pane("browser", "Browser", [fares, "https://example.com/hotels"])];
    const elsewhere = [pane("browser", "Browser", ["https://news.example/today"])];
    const forgets = [pane("browser", "Browser")];
    const s1 = stone("s", "browser", fares);
    expect(stonesInRoom(here, [s1])).toHaveLength(1);
    expect(stonesInRoom(elsewhere, [s1])).toHaveLength(0);
    // A pane with no remembered address cannot tell, so the app and view decide.
    expect(stonesInRoom(forgets, [s1])).toHaveLength(1);
    // A stone with no address goes with any pane of its app and view.
    expect(stonesInRoom(elsewhere, [stone("t", "browser")])).toHaveLength(1);
  });

  it("names the panes in order, or says the room is empty", () => {
    expect(homePaneLine(["Notes", "Browser", "Terminal"])).toBe("Notes · Browser · Terminal");
    expect(homePaneLine([])).toBe("Empty");
  });

  it("says the room, its panes, its stones and whether you are in it", () => {
    expect(homeCardLabel({ name: "Trip", panes: ["Browser", "Notes"], current: false, stones: 0, drafts: 0 })).toBe("Trip: 2 panes, Browser, Notes");
    expect(homeCardLabel({ name: "Trip", panes: ["Browser"], current: true, stones: 1, drafts: 1 })).toBe("Trip: 1 pane, Browser, 1 stone (1 draft), you are here");
    expect(homeCardLabel({ name: "Trip", panes: ["Browser"], current: false, stones: 3, drafts: 0 })).toBe("Trip: 1 pane, Browser, 3 stones");
    expect(homeCardLabel({ name: "Empty", panes: [], current: false, stones: 0, drafts: 0 })).toBe("Empty: empty");
  });

  it("draws at most two stones on a card", () => expect(MAX_CARD_STONES).toBe(2));

  it("its line says what to do from where you are", () => {
    expect(homeLine({ rooms: 2, panes: 1 })).toMatch(/one at a time, starting with the first/);
    expect(homeLine({ rooms: 0, panes: 2 })).toMatch(/^No rooms yet\. Save the panes/);
    expect(homeLine({ rooms: 0, panes: 0 })).toMatch(/Open an app from the sidebar/);
  });
});
