import { describe, expect, it } from "vitest";
import {
  AGENT_APP, BROWSER_APP, EDITOR_APP, NOTES_APP, TERMINAL_APP, alternatives, clausesOf, readIntent, screenSig, tileLayout, viewsOf,
  type PanesPlan, type TileApp, type TileInput, type TileView,
} from "./intentTile";
import type { ShellLayout } from "./layout";

const APPS: TileApp[] = [
  { id: NOTES_APP, name: "Notes", view: "main" },
  { id: BROWSER_APP, name: "Browser", view: "main" },
  { id: EDITOR_APP, name: "Editor", view: "main" },
  { id: AGENT_APP, name: "Agent", view: "main" },
  { id: TERMINAL_APP, name: "Terminal", view: "main" },
  { id: "dev.mini.schedule", name: "Schedule", view: "main" },
];
const view = (id: string, appId: string, title = "", o: Partial<TileView> = {}): TileView => ({ id, appId, viewId: "main", slot: "pane", title, focused: false, visible: true, ...o });
const input = (text: string, views: TileView[] = [], o: Partial<TileInput> = {}): TileInput => ({
  text, views, apps: APPS, rooms: [], maxCols: 3, canDock: (a) => a === TERMINAL_APP || a === AGENT_APP, ...o,
});
const panes = (text: string, views: TileView[] = [], o: Partial<TileInput> = {}): PanesPlan => {
  const r = readIntent(input(text, views, o));
  if (!r.ok || r.plan.kind !== "panes") throw new Error(`no panes plan for ${text}: ${r.ok ? r.plan.kind : r.reason}`);
  return r.plan;
};
const apps = (p: PanesPlan) => p.cols.map((c) => c.appId);

describe("intent tiling: reading the words", () => {
  it("cuts a sentence into clauses at connectors and punctuation", () => {
    expect(clausesOf("write the reply while reading the thread")).toEqual([["write", "the", "reply"], ["reading", "the", "thread"]]);
    expect(clausesOf("notes and browser, even")).toEqual([["notes"], ["browser"], ["even"]]);
    expect(clausesOf("debug with agent below")).toEqual([["debug"], ["agent", "below"]]);
  });

  it("compare these two flights: the two flight tabs side by side at the same size", () => {
    const views = [view("a", BROWSER_APP, "Flights to Lisbon · TAP"), view("b", NOTES_APP, "Trip"), view("c", BROWSER_APP, "BA flight 117", { visible: false })];
    const p = panes("compare these two flights", views);
    expect(p.cols.map((c) => c.ref)).toEqual([{ id: "a" }, { id: "c" }]);
    expect(p.weights).toEqual([1, 1]);
    expect(p.compare).toBe(true);
    expect(p.because).toBe("Because “compare” sets Browser “Flights to Lisbon · TAP” and Browser “BA flight 117” side by side at the same size.");
    expect(p.lines[0]).toContain("you said “flights”; compared side by side at the same size");
    expect(p.lines.at(-1)).toBe("Nothing was closed: Notes stays open out of sight, and Undo arrangement brings the old desk back.");
  });

  it("compare these two with one pane: the view in front and the app that was there just before, which is opened again", () => {
    const away = { slot: "pane" as const, visible: false, away: true };
    const views = [view("n", NOTES_APP, "Budget", { focused: true }), view("open:b", BROWSER_APP, "Venues", away), view("open:s", "dev.mini.schedule", "", away)];
    const p = panes("compare these two", views);
    expect(p.cols.map((c) => c.ref)).toEqual([{ id: "n" }, { open: BROWSER_APP, view: "main" }]);
    expect(p.because).toBe("Because “compare” sets Notes and Browser side by side at the same size.");
    expect(p.lines.at(-1)).toBe("Nothing was closed, and Undo arrangement brings the old desk back.");
    // Its title finds it too, and two clauses never place it twice.
    expect(panes("write while reading venues", views).cols.map((c) => c.ref)).toEqual([{ id: "n" }, { open: BROWSER_APP, view: "main" }]);
    expect(panes("just this", views).cols.map((c) => c.ref)).toEqual([{ id: "n" }]);
  });

  it("write the reply while reading the thread: the writer leads, the thread stays beside it", () => {
    const views = [view("t", BROWSER_APP, "Re: launch thread"), view("n", NOTES_APP, "Draft", { focused: true })];
    const p = panes("write the reply while reading the thread", views);
    expect(p.cols.map((c) => c.ref)).toEqual([{ id: "n" }, { id: "t" }]);
    expect(p.weights).toEqual([2, 1]);
    expect(p.lead).toBe(0);
    expect(p.cols[1].word).toBe("thread");
    expect(p.because).toBe("Because “write” gives Notes the most space and “thread” keeps Browser “Re: launch thread” beside it.");
    expect(p.lines[0]).toBe("Notes · 67%: you said “write”; you type here, so it gets the most space.");
  });

  it("opens an app's view when nothing of it is open, and reads the verb's usual app", () => {
    const p = panes("write the reply while reading the thread");
    expect(p.cols.map((c) => c.ref)).toEqual([{ open: NOTES_APP, view: "main" }, { open: BROWSER_APP, view: "main" }]);
    expect(p.cols[1].word).toBe("reading");
  });

  it("“below” docks its clause, “just” leaves one view, “even” evens the split", () => {
    const d = panes("debug with agent below");
    expect(apps(d)).toEqual([EDITOR_APP]);
    expect(d.dock?.appId).toBe(AGENT_APP);
    expect(d.because).toBe("Because “debug” puts Editor on the whole stage and “below” puts Agent in the dock.");
    const j = panes("just the browser", [view("n", NOTES_APP), view("b", BROWSER_APP)]);
    expect(j.cols.map((c) => c.ref)).toEqual([{ id: "b" }]);
    expect(j.single).toBe(true);
    expect(j.because).toBe("Because “just” leaves Browser alone on stage.");
    const e = panes("notes and browser, even");
    expect(e.weights).toEqual([1, 1]);
    expect(e.because).toContain("“even” sets Notes and Browser side by side");
  });

  it("a view that cannot dock gets a column and says so", () => {
    const p = panes("notes with browser below");
    expect(apps(p)).toEqual([NOTES_APP, BROWSER_APP]);
    expect(p.dock).toBeNull();
    expect(p.lines[0]).toBe("Browser cannot sit in the dock, so it got a column.");
  });

  it("the lead is the view you write or code in, wherever you said it", () => {
    const p = panes("research beside notes");
    expect(apps(p)).toEqual([BROWSER_APP, NOTES_APP]);
    expect(p.lead).toBe(1);
    expect(p.weights).toEqual([1, 2]);
  });

  it("honours three columns and a narrow window, and keeps the rest open", () => {
    const p = panes("notes, browser, editor and terminal");
    expect(p.cols).toHaveLength(3);
    expect(p.lines.some((l) => l.startsWith("Terminal left out: three columns is the most"))).toBe(true);
    const n = panes("notes and browser", [], { maxCols: 1 });
    expect(n.cols).toHaveLength(1);
    expect(n.lines.some((l) => l.includes("the window fits 1 column now"))).toBe(true);
  });

  it("“this” is the focused view and “these” the columns on screen", () => {
    const views = [view("a", BROWSER_APP, "Docs"), view("b", EDITOR_APP, "main.ts", { focused: true }), view("c", NOTES_APP, "", { visible: false })];
    expect(panes("agent beside this", views).cols.map((c) => c.ref)).toEqual([{ open: AGENT_APP, view: "main" }, { id: "b" }]);
    expect(panes("these, even", views).cols.map((c) => c.ref)).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("a named app keeps title matches to its own views", () => {
    const views = [view("b", BROWSER_APP, "Pricing · Stripe"), view("n", NOTES_APP, "Pricing notes", { visible: false })];
    expect(panes("notes about pricing", views).cols.map((c) => c.ref)).toEqual([{ id: "n" }]);
  });

  it("never quotes a private pane's title, and does not match it by title", () => {
    const views = [view("p", BROWSER_APP, "Secret flights", { private: true }), view("n", NOTES_APP)];
    const p = panes("flights beside browser", views);
    expect(p.lines.join(" ")).not.toContain("Secret");
    expect(p.missed).toEqual(["flights"]);
  });

  it("says what it could not match instead of guessing", () => {
    const r = readIntent(input("zorblax the quux"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("“zorblax”, “quux”");
    expect(readIntent(input("   ")).ok).toBe(false);
    const p = panes("notes beside zorblax");
    expect(p.lines).toContain("“zorblax” did not match an open view or an installed app, so nothing was placed for it.");
  });

  it("is deterministic and only strong sentences are offered unasked", () => {
    const views = [view("a", BROWSER_APP, "Flights")];
    expect(readIntent(input("compare these two flights", views))).toEqual(readIntent(input("compare these two flights", views)));
    expect(panes("notes").strong).toBe(false);
    expect(panes("just notes").strong).toBe(true);
    expect(panes("notes and browser").strong).toBe(true);
  });

  it("a sentence that is a room's name enters the room", () => {
    const r = readIntent(input("the launch brief room", [], { rooms: [{ id: "r1", name: "Launch brief" }] }));
    expect(r.ok && r.plan.kind === "room" && r.plan.roomId).toBe("r1");
    if (r.ok) expect(r.plan.because).toBe("Because you named the room Launch brief: its panes come back as you left them.");
    // A room's name inside a longer request does not take over.
    const p = readIntent(input("research beside notes", [], { rooms: [{ id: "r2", name: "Research" }] }));
    expect(p.ok && p.plan.kind).toBe("panes");
  });

  it("offers an even split and the other view leading", () => {
    const p = panes("write the reply while reading the thread");
    const alts = alternatives(p, { views: [], apps: APPS, maxCols: 3 });
    expect(alts.map((a) => a.label)).toEqual(["Even split", "Browser leads"]);
    expect(alts[0].plan.weights).toEqual([1, 1]);
    expect(alts[1].plan.cols.map((c) => c.appId)).toEqual([BROWSER_APP, NOTES_APP]);
    expect(alts[1].plan.lines[0]).toBe("You picked “Browser leads”. The lines below say what still holds.");
    expect(alternatives(panes("just notes"), { views: [], apps: APPS, maxCols: 3 })).toEqual([]);
  });
});

describe("intent tiling: the layout", () => {
  const l: ShellLayout = {
    mode: 2,
    items: [
      { id: "n", appId: NOTES_APP, viewId: "main", slot: "pane", size: 3 },
      { id: "t", appId: TERMINAL_APP, viewId: "main", slot: "pane", col: 1 },
      { id: "x", appId: "dev.mini.files", viewId: "main", slot: "dock", size: 180 },
      { id: "s", appId: AGENT_APP, viewId: "main", slot: "sidebar-panel" },
    ],
  };
  const env = { maxCols: 3 as const, makeId: () => "new1", reuse: () => undefined };
  const title = () => "";

  it("moves open views (ids kept), opens the rest, and keeps everything else open as hidden columns", () => {
    const views = viewsOf(l, 3, "n", title);
    const r = readIntent({ text: "browser beside notes", views, apps: APPS, rooms: [], maxCols: 3, canDock: () => true });
    if (!r.ok || r.plan.kind !== "panes") throw new Error("plan");
    const out = tileLayout(l, r.plan, env);
    expect(out.layout.mode).toBe(2);
    expect(out.layout.items.map((i) => [i.id, i.slot])).toEqual([["new1", "pane"], ["n", "pane"], ["t", "pane"], ["x", "pane"], ["s", "sidebar-panel"]]);
    expect(out.layout.items[1].size).toBe(2);
    expect(out.layout.items[2].col).toBeUndefined();
    expect(out.focus).toBe("n");
    expect(out.layout.items.map((i) => i.id).sort()).toEqual(["n", "new1", "s", "t", "x"]); // nothing closed
  });

  it("docks across every column, reuses a parked frame, and drops the sizes of an even split", () => {
    const views = viewsOf(l, 3, null, title);
    const r = readIntent({ text: "notes and editor, even, terminal below", views, apps: APPS, rooms: [], maxCols: 3, canDock: (a) => a === TERMINAL_APP });
    if (!r.ok || r.plan.kind !== "panes") throw new Error("plan");
    const out = tileLayout(l, r.plan, { ...env, reuse: (a) => (a === EDITOR_APP ? "parked" : undefined) });
    expect(out.layout.dockSpan).toBe("all");
    const vis = out.layout.items.filter((i) => i.slot === "pane").slice(0, 2);
    expect(vis.map((i) => [i.id, i.size])).toEqual([["n", undefined], ["parked", undefined]]);
    const dock = out.layout.items.find((i) => i.slot === "dock")!;
    expect([dock.id, dock.size]).toEqual(["t", 180]);
  });

  it("a screen signature tells an arrangement that is already on screen", () => {
    expect(screenSig(l, 3)).toBe(screenSig({ ...l, items: [...l.items] }, 3));
    expect(screenSig(l, 3)).not.toBe(screenSig({ ...l, mode: 1 }, 3));
  });

  it("lists views with the focused one, visibility and privacy", () => {
    const v = viewsOf(l, 3, "t", (i) => i.id.toUpperCase(), (i) => i.id === "n");
    expect(v.map((x) => [x.id, x.visible, x.focused, x.private ?? false, x.title])).toEqual([
      ["n", true, false, true, "N"], ["t", true, true, false, "T"], ["x", false, false, false, "X"], ["s", false, false, false, "S"],
    ]);
  });
});
