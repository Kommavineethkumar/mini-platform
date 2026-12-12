// Pocket Mini (Labs: labsPocket): which commands the fan offers, where its stops sit, how the arrow keys move round it.
import { describe, expect, it } from "vitest";
import { categorizeActions } from "../src/model";
import {
  ARC_RADIUS, ARC_RISE, arcPoints, arcRadius, arcStep, matchCommands, normalizePocketPrefs, normalizePocketUse, optionsPoint, pocketCommands, pocketFan,
  rankCommands, recordPocketUse, runStopKey, runStops, stopHint, POCKET_STOPS, POCKET_STOPS_LIVE, USE_MAX_APPS, USE_MAX_COUNT, USE_MAX_KEYS, type PocketUse,
} from "../src/pocket";
import type { RemoteAgentRun } from "../src/protocol";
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

describe("ranking by what this person used (on this device)", () => {
  const notes = () => pocketCommands(categorizeActions(NOTES));
  const titles = (cmds: { title: string }[]) => cmds.map((c) => c.title);

  it("with no counts keeps today's order exactly", () => {
    const base = notes();
    expect(rankCommands(base, undefined)).toEqual(base);
    expect(rankCommands(base, {})).toEqual(base);
    // Counts for keys this app doesn't offer change nothing either.
    expect(rankCommands(base, { "act:other.v1": 40 })).toEqual(base);
  });

  it("puts the most pressed first, ties and uncounted ones in today's order", () => {
    const ranked = rankCommands(notes(), { "act:notes.search.v1": 4, "act:notes.sync.v1": 4, "act:notes.create.v1": 1 });
    expect(titles(ranked)).toEqual(["Sync notes", "Search notes", "Create a note", "New note", "Empty trash"]);
    expect(titles(pocketFan(ranked).flatMap((s) => (s.kind === "command" ? [s.command] : [])))).toEqual(["Sync notes", "Search notes", "Create a note"]);
  });

  it("always leads with the pins, in the person's own order, whatever the counts", () => {
    const cmds = pocketCommands(categorizeActions(NOTES, { [NOTES.id]: ["notes.search.v1", "notes.sync.v1"] }));
    const ranked = rankCommands(cmds, { "tb:new": 30, "act:notes.sync.v1": 1 });
    expect(ranked.map((c) => [c.kind, c.title])).toEqual([
      ["pin", "Search notes"], ["pin", "Sync notes"], ["topbar", "New note"], ["quick", "Empty trash"], ["input", "Create a note"],
    ]);
  });

  it("never promotes a destructive or external action into the first stop, and it keeps its ask wherever it lands", () => {
    // Empty trash is the most pressed, but use alone would put a destructive action first: the most used of the rest leads.
    const ranked = rankCommands(notes(), { "act:notes.purge.v1": 9, "act:notes.search.v1": 5, "act:notes.sync.v1": 2 });
    expect(titles(ranked)).toEqual(["Search notes", "Empty trash", "Sync notes", "New note", "Create a note"]);
    expect(ranked[1]).toMatchObject({ title: "Empty trash", asks: true });
    // With only risky ones pressed, the first stop stays the one that was first anyway.
    expect(titles(rankCommands(notes(), { "act:notes.purge.v1": 9 }))).toEqual(["New note", "Empty trash", "Sync notes", "Create a note", "Search notes"]);
    // External actions (Ask the Agent) are held back the same way.
    const agent = pocketCommands(categorizeActions(AGENT));
    const ask = agent.find((c) => c.actionId === "agent.ask.v1");
    expect(ask?.action?.sideEffect).toBe("external");
    expect(rankCommands(agent, { "act:agent.ask.v1": 12 })[0]?.actionId).not.toBe("agent.ask.v1");
    // So is a top-bar action the app says to confirm.
    const x = app({
      id: "x.app", name: "X",
      topbarActions: [{ id: "go", title: "Go", icon: "play", action: "x.go.v1" }, { id: "wipe", title: "Wipe", icon: "trash", action: "x.wipe.v1", confirm: "Wipe?" }],
      actions: [{ id: "x.go.v1", title: "Go", sideEffect: "local", handler: "worker" }, { id: "x.wipe.v1", title: "Wipe", sideEffect: "local", handler: "worker" }],
    });
    expect(titles(rankCommands(pocketCommands(categorizeActions(x)), { "tb:wipe": 3 }))).toEqual(["Go", "Wipe"]);
  });

  it("leaves a risky action first when it was first anyway, and a pin first when the person pinned it", () => {
    const y = app({
      id: "y.app", name: "Y",
      actions: [{ id: "y.drop.v1", title: "Drop", sideEffect: "destructive", handler: "worker" }, { id: "y.go.v1", title: "Go", sideEffect: "local", handler: "worker" }],
    });
    expect(titles(rankCommands(pocketCommands(categorizeActions(y)), { "act:y.drop.v1": 5 }))).toEqual(["Drop", "Go"]);
    const pinned = pocketCommands(categorizeActions(NOTES, { [NOTES.id]: ["notes.purge.v1"] }));
    expect(rankCommands(pinned, { "act:notes.sync.v1": 3 })[0]).toMatchObject({ kind: "pin", title: "Empty trash" });
  });
});

describe("the counts this device keeps", () => {
  it("keep only counts: bar keys with whole positive numbers, per app", () => {
    expect(normalizePocketUse(undefined)).toEqual({});
    expect(normalizePocketUse("x")).toEqual({});
    expect(normalizePocketUse({
      "dev.mini.notes": { "act:notes.sync.v1": 3.7, "tb:new": 2, "input:secret text": 5, "act:x": -1, "act:y": "4", "act:z": Number.NaN },
      "dev.mini.agent": "nope",
      "dev.mini.empty": {},
    })).toEqual({ "dev.mini.notes": { "act:notes.sync.v1": 3, "tb:new": 2 } });
  });

  it("count a press, and nothing but the key and the number", () => {
    let use: PocketUse = {};
    use = recordPocketUse(use, "dev.mini.notes", "act:notes.sync.v1");
    use = recordPocketUse(use, "dev.mini.notes", "act:notes.sync.v1");
    use = recordPocketUse(use, "dev.mini.notes", "tb:new");
    expect(use).toEqual({ "dev.mini.notes": { "act:notes.sync.v1": 2, "tb:new": 1 } });
    // Anything that isn't one of the bar's keys is not kept.
    expect(recordPocketUse(use, "dev.mini.notes", "my search words")).toBe(use);
    expect(recordPocketUse(use, "", "tb:new")).toBe(use);
  });

  it("stay capped: counts halve at the top, the least pressed key and the least used app go", () => {
    let use: PocketUse = { a: { "act:x": USE_MAX_COUNT - 1, "act:y": 10, "act:z": 1 } };
    use = recordPocketUse(use, "a", "act:x");
    expect(use.a).toEqual({ "act:x": USE_MAX_COUNT / 2, "act:y": 5 });
    const many: Record<string, number> = {};
    for (let i = 0; i < USE_MAX_KEYS; i++) many[`act:k${i}`] = i + 2;
    use = recordPocketUse({ a: many }, "a", "act:new");
    expect(Object.keys(use.a ?? {})).toHaveLength(USE_MAX_KEYS);
    expect(use.a?.["act:new"]).toBe(1);
    expect(use.a?.["act:k0"]).toBeUndefined();
    const apps: PocketUse = {};
    for (let i = 0; i < USE_MAX_APPS; i++) apps[`app${i}`] = { "act:x": i + 2 };
    use = recordPocketUse(apps, "fresh", "act:x");
    expect(Object.keys(use)).toHaveLength(USE_MAX_APPS);
    expect(use.fresh).toEqual({ "act:x": 1 });
    expect(use.app0).toBeUndefined();
    expect(Object.keys(normalizePocketUse({ ...apps, more: { "act:x": 1 } }))).toHaveLength(USE_MAX_APPS);
  });
});

describe("a live run's stops on the fan", () => {
  const run = (over: Partial<RemoteAgentRun> = {}): RemoteAgentRun => ({ id: "run1", title: "Fix the tests", status: "running", ...over });

  it("are Pause then Stop while it runs, and Stop alone once it is paused: nothing on the fan resumes it", () => {
    expect(runStops(null)).toEqual([]);
    expect(runStops(run()).map((s) => (s.kind === "run" ? s.op : s.kind))).toEqual(["pause", "stop"]);
    expect(runStops(run({ status: "waiting" })).map((s) => (s.kind === "run" ? s.op : s.kind))).toEqual(["pause", "stop"]);
    expect(runStops(run({ status: "paused" })).map((s) => (s.kind === "run" ? s.op : s.kind))).toEqual(["stop"]);
    expect(runStops(run({ paused: true })).map((s) => (s.kind === "run" ? s.op : s.kind))).toEqual(["stop"]);
    expect(runStopKey({ op: "pause", run: run() })).toBe("run:run1:pause");
    expect(runStopKey({ op: "stop", run: run() })).toBe("run:run1:stop");
  });

  it("lead the fan, which keeps two commands and search", () => {
    const cmds = pocketCommands(categorizeActions(NOTES));
    const fan = pocketFan(cmds, POCKET_STOPS, runStops(run()));
    expect(fan).toHaveLength(POCKET_STOPS_LIVE);
    expect(fan.map((s) => (s.kind === "run" ? s.op : s.kind === "command" ? s.command.title : "search"))).toEqual(["pause", "stop", "New note", "Sync notes", "search"]);
    expect(fan.at(-1)).toEqual({ kind: "search", more: cmds.length - 2 });
    const paused = pocketFan(cmds, POCKET_STOPS, runStops(run({ status: "paused" })));
    expect(paused.map((s) => s.kind)).toEqual(["run", "command", "command", "command", "search"]);
  });

  it("say what they do", () => {
    const [pause, stop] = runStops(run());
    expect(pause && stopHint(pause, "Agent")).toBe("Pauses the agent's run. Runs at once; Resume stays on the bar");
    expect(stop && stopHint(stop, "Agent")).toBe("Stops the agent's run. Runs at once, as on the bar");
  });

  it("widen the arc so five stops still clear each other and stay on a 390 px screen", () => {
    expect(arcRadius(4)).toBe(ARC_RADIUS);
    expect(arcRadius(1)).toBe(ARC_RADIUS);
    const r = arcRadius(POCKET_STOPS_LIVE);
    expect(r).toBeGreaterThan(ARC_RADIUS);
    const pts = arcPoints(POCKET_STOPS_LIVE, "right");
    for (const p of pts) expect(Math.abs(Math.hypot(p.dx, p.dy) - r)).toBeLessThan(1.5);
    for (let i = 1; i < pts.length; i++) expect((pts[i - 1]?.dy ?? 0) - (pts[i]?.dy ?? 0)).toBeGreaterThanOrEqual(ARC_RISE - 1);
    // The first stop is a run stop (a short pill, under 100 px): from a button 38 px in from the right edge, it stays on screen.
    expect(390 - 38 + (pts[0]?.dx ?? 0)).toBeGreaterThanOrEqual(50);
    // The search stop's widest pill still clears the right edge.
    expect(pts.at(-1)?.dx).toBeLessThanOrEqual(-(84 - 38));
    expect(optionsPoint("right", r).dy).toBeLessThan(-r);
  });
});
