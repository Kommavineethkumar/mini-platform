// Pocket Mini (Labs: labsPocket): which commands the fan offers, where its stops sit, how the arrow keys move round it.
import { describe, expect, it } from "vitest";
import { categorizeActions } from "../src/model";
import { ARC_RADIUS, ARC_RISE, arcPoints, arcStep, matchCommands, normalizePocketPrefs, optionsPoint, pocketCommands, pocketFan, stopHint } from "../src/pocket";
import { readSettings } from "../src/ui/state";
import { AGENT, NOTES, TERMINAL, app } from "./fixtures";

describe("the commands the fan offers", () => {
  it("are the bar's own, pins first, then shown top-bar actions, one-tap, input, and hidden top-bar ones", () => {
    const cmds = pocketCommands(categorizeActions(NOTES, { [NOTES.id]: ["notes.purge.v1"] }));
    expect(cmds.map((c) => [c.kind, c.actionId, c.title])).toEqual([
      ["pin", "notes.purge.v1", "Empty trash"],
      ["topbar", "notes.create.v1", "New note"],
      ["quick", "notes.sync.v1", "Sync notes"],
      ["input", "notes.create.v1", "Create a note"],
      ["input", "notes.search.v1", "Search notes"],
    ]);
    // Widget feeds are never offered, as on the bar.
    expect(cmds.some((c) => c.actionId === "notes.widget.pinned.v1")).toBe(false);
    // The bar's own feedback keys, so the spinner and check are shared with it.
    expect(cmds.map((c) => c.key)).toEqual(["act:notes.purge.v1", "tb:new", "act:notes.sync.v1", "act:notes.create.v1", "act:notes.search.v1"]);
  });

  it("say which ask first and which need details", () => {
    const cmds = pocketCommands(categorizeActions(NOTES, { [NOTES.id]: ["notes.purge.v1"] }));
    const by = (t: string) => cmds.find((c) => c.title === t);
    expect(by("Empty trash")).toMatchObject({ asks: true, needsInput: false, icon: "star" });
    // The top bar's preset fills the required text, so New note needs nothing more.
    expect(by("New note")).toMatchObject({ asks: false, needsInput: false, preset: { text: "" } });
    expect(by("Create a note")).toMatchObject({ needsInput: true, icon: "edit" });
    expect(by("Sync notes")).toMatchObject({ asks: false, needsInput: false, icon: "zap" });
  });

  it("leave out a top-bar action that repeats a pinned one, and keep hidden top-bar actions last", () => {
    const cmds = pocketCommands(categorizeActions(TERMINAL, { [TERMINAL.id]: ["terminal.start.v1"] }));
    expect(cmds.map((c) => c.title)).toEqual(["Open a terminal session", "Clear"]);
    expect(cmds.at(-1)).toMatchObject({ kind: "topbar", key: "tb:clear" });
  });

  it("carry a top-bar action's own confirmation", () => {
    const a = app({ id: "x.app", name: "X", topbarActions: [{ id: "wipe", title: "Wipe", icon: "trash", action: "x.wipe.v1", confirm: "Wipe everything?" }], actions: [{ id: "x.wipe.v1", title: "Wipe all", sideEffect: "local", handler: "worker", input: { type: "object", properties: {} } }] });
    const [c] = pocketCommands(categorizeActions(a));
    expect(c).toMatchObject({ kind: "topbar", confirm: "Wipe everything?", asks: true, icon: "trash" });
  });

  it("is empty with no app", () => {
    expect(pocketCommands(categorizeActions(null))).toEqual([]);
  });
});

describe("the fan", () => {
  it("shows up to three commands and always ends with search, which counts the rest", () => {
    const cmds = pocketCommands(categorizeActions(NOTES));
    const fan = pocketFan(cmds);
    expect(fan).toHaveLength(4);
    expect(fan.slice(0, 3).map((s) => (s.kind === "command" ? s.command.title : s.kind))).toEqual(["New note", "Sync notes", "Empty trash"]);
    expect(fan[3]).toEqual({ kind: "search", more: cmds.length - 3 });
    expect(fan[3] && stopHint(fan[3], "Notes")).toBe(`Every command for Notes, ${cmds.length - 3} more`);
  });

  it("with fewer commands has fewer stops, search still last", () => {
    const fan = pocketFan(pocketCommands(categorizeActions(AGENT)));
    expect(fan.map((s) => s.kind)).toEqual(["command", "command", "command", "search"]);
    const one = pocketFan(pocketCommands(categorizeActions(app({ id: "y", name: "Y", topbarActions: [{ id: "a", title: "Go", icon: "play", action: "y.go.v1" }], actions: [{ id: "y.go.v1", title: "Go", sideEffect: "local", handler: "worker" }] }))));
    expect(one.map((s) => s.kind)).toEqual(["command", "search"]);
    expect(one[1]).toEqual({ kind: "search", more: 0 });
    expect(pocketFan([])).toEqual([{ kind: "search", more: 0 }]);
  });

  it("hints say what pressing does", () => {
    const cmds = pocketCommands(categorizeActions(NOTES));
    const hint = (t: string) => {
      const command = cmds.find((c) => c.title === t);
      if (!command) throw new Error(`no command ${t}`);
      return stopHint({ kind: "command", command }, "Notes");
    };
    expect(hint("Sync notes")).toBe("Runs at once");
    expect(hint("Empty trash")).toBe("Asks once before it runs");
    expect(hint("Create a note")).toBe("Asks for details first");
  });
});

describe("the arc", () => {
  it("sits up and to the left of a right thumb, on one radius, from near the horizontal to near the vertical", () => {
    const pts = arcPoints(4, "right");
    for (const p of pts) {
      expect(p.dy).toBeLessThan(0);
      expect(p.dx).toBeLessThan(0);
      expect(Math.abs(Math.hypot(p.dx, p.dy) - ARC_RADIUS)).toBeLessThan(1.5);
    }
    // The first stop is the lowest and furthest out, the last (search) the highest and nearest the button's side.
    expect(pts.map((p) => p.dy)).toEqual([...pts.map((p) => p.dy)].sort((a, b) => b - a));
    expect(pts.map((p) => p.dx)).toEqual([...pts.map((p) => p.dx)].sort((a, b) => a - b));
  });

  it("lifts each stop of a full fan clear of the one before, and keeps the search stop's widest pill on a 390 px screen", () => {
    const pts = arcPoints(4, "right");
    for (let i = 1; i < pts.length; i++) expect((pts[i - 1]?.dy ?? 0) - (pts[i]?.dy ?? 0)).toBeGreaterThanOrEqual(ARC_RISE - 1);
    // The floating button's centre is 38 px from the edge; the widest pill is 168 px, half of it past the stop's centre.
    expect(pts.at(-1)?.dx).toBeLessThanOrEqual(-(84 - 38));
  });

  it("mirrors for a left thumb", () => {
    const r = arcPoints(4, "right"), l = arcPoints(4, "left");
    expect(l.map((p) => p.dy)).toEqual(r.map((p) => p.dy));
    expect(l.map((p) => p.dx)).toEqual(r.map((p) => -p.dx));
    expect(optionsPoint("left").dx).toBe(-optionsPoint("right").dx);
    expect(optionsPoint("right").dy).toBeLessThan(-ARC_RADIUS);
  });

  it("puts a lone stop near the top", () => {
    const [p] = arcPoints(1, "right");
    expect(p?.dy).toBeLessThan(-ARC_RADIUS * 0.9);
    expect(arcPoints(0, "right")).toEqual([]);
  });
});

describe("arrow keys move round the arc", () => {
  it("towards search with Up and Right for a right thumb, back with Down and Left, wrapping", () => {
    expect(arcStep("ArrowUp", 0, 4, "right")).toBe(1);
    expect(arcStep("ArrowRight", 1, 4, "right")).toBe(2);
    expect(arcStep("ArrowUp", 3, 4, "right")).toBe(0);
    expect(arcStep("ArrowDown", 0, 4, "right")).toBe(3);
    expect(arcStep("ArrowLeft", 2, 4, "right")).toBe(1);
  });

  it("mirrors for a left thumb", () => {
    expect(arcStep("ArrowLeft", 0, 4, "left")).toBe(1);
    expect(arcStep("ArrowRight", 0, 4, "left")).toBe(3);
    expect(arcStep("ArrowUp", 2, 4, "left")).toBe(3);
  });

  it("Home and End jump to the ends; other keys do nothing", () => {
    expect(arcStep("Home", 2, 4, "right")).toBe(0);
    expect(arcStep("End", 0, 4, "right")).toBe(3);
    expect(arcStep("Enter", 1, 4, "right")).toBeNull();
    expect(arcStep("ArrowUp", 0, 0, "right")).toBeNull();
  });
});

describe("the search sheet", () => {
  it("matches every word in the title, description or action id", () => {
    const cmds = pocketCommands(categorizeActions(NOTES));
    expect(matchCommands(cmds, "").length).toBe(cmds.length);
    expect(matchCommands(cmds, "sync").map((c) => c.title)).toEqual(["Sync notes"]);
    expect(matchCommands(cmds, "NOTE create").map((c) => c.title)).toEqual(["New note", "Create a note"]);
    expect(matchCommands(cmds, "purge").map((c) => c.title)).toEqual(["Empty trash"]);
    expect(matchCommands(cmds, "nothing here")).toEqual([]);
  });
});

describe("the switch and this device's choices", () => {
  it("is off unless set to true", () => {
    expect(readSettings(undefined).labsPocket).toBe(false);
    expect(readSettings({ labsPocket: "yes" }).labsPocket).toBe(false);
    expect(readSettings({ labsPocket: true }).labsPocket).toBe(true);
  });

  it("defaults to a right thumb, floating", () => {
    expect(normalizePocketPrefs(undefined)).toEqual({ hand: "right", docked: false });
    expect(normalizePocketPrefs({ hand: "left", docked: true })).toEqual({ hand: "left", docked: true });
    expect(normalizePocketPrefs({ hand: "middle", docked: "yes" })).toEqual({ hand: "right", docked: false });
  });
});
