// Pointer tail's model (labs.pointertail): what it shows (the island's own list, running things only, the Agent's runs named,
// approvals as marks) and where it goes (beside the pointer and never under it, under the caret's line and never over it,
// parked at the edge of the pane the work is in, and still while the pointer reaches for it).
import { describe, expect, it } from "vitest";
import type { PresentedActivity } from "@mini/sdk/island";
import {
  AGENT_APP, BRAID_MAX, CARET_GAP, EDGE, GAP, KIND_TINT, braid, caretAt, coversCaret, followAt, isRunning, kindOf, nearestEdge, paneFor, parkAt, reaching,
  runsFrom, tailItems, tailSummary, whereOf, type Box, type TailItem,
} from "./pointerTail";
import type { SbEntry } from "./sidebarModel";
import { must } from "../testSupport";

const act = (o: Partial<PresentedActivity> & { key: string; appId: string }): PresentedActivity =>
  ({ id: o.key, kind: "progress", title: "", appName: o.appId, stale: false, ...o }) as PresentedActivity;
const run = (id: string, o: Partial<SbEntry> = {}): SbEntry => ({
  appId: AGENT_APP, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Chat ${id}`, parentId: "c1",
  state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run", destructive: true }], ...o,
});
const view = { w: 1200, h: 800 };
const size = { w: 160, h: 28 };

describe("what the tail shows", () => {
  it("finds the live runs among the sidebar's rows, with their Stop", () => {
    const rows: SbEntry[] = [
      run("r1"),
      run("r2", { state: { agent: true, loading: false } }),
      run("r3", { state: { agent: false } }),
      run("r4", { actions: [{ id: "resume", label: "Resume" }] }),
      { appId: AGENT_APP, id: "c1", kind: "chat", title: "Chat", state: { agent: true } },
      run("r5", { redacted: true, subtitle: "Private item" }),
    ];
    const runs = runsFrom(rows);
    expect(runs.map((r) => [r.runId, r.title, r.waiting])).toEqual([["r1", "Chat r1", false], ["r2", "Chat r2", true], ["r5", "", false]]);
    expect(must(runs[0]).entry).toBe(rows[0]);
  });

  it("knows each strand's kind", () => {
    expect(kindOf(act({ key: "a", appId: "core.requests", legacy: { state: "needs", requestId: "q1" } }))).toBe("approval");
    expect(kindOf(act({ key: "a", appId: "dev.mini.voice", legacy: { state: "listening" } }))).toBe("voice");
    expect(kindOf(act({ key: "a", appId: "x", kind: "recording" }))).toBe("voice");
    expect(kindOf(act({ key: "a", appId: AGENT_APP, legacy: { state: "working" } }))).toBe("agent");
    expect(kindOf(act({ key: "a", appId: "x", kind: "agent" }))).toBe("agent");
    expect(kindOf(act({ key: "a", appId: "dev.mini.browser", kind: "download" }))).toBe("download");
    expect(kindOf(act({ key: "a", appId: "dev.mini.clock", kind: "timer" }))).toBe("timer");
    expect(kindOf(act({ key: "a", appId: "x", kind: "progress" }))).toBe("work");
  });

  it("shows only what is running", () => {
    expect(isRunning(act({ key: "a", appId: "x" }))).toBe(true);
    expect(isRunning(act({ key: "a", appId: "x", endedAt: 1 }))).toBe(false);
    expect(isRunning(act({ key: "a", appId: "x", stale: true }))).toBe(false);
    expect(isRunning(act({ key: "a", appId: "x", legacy: { state: "done" } }))).toBe(false);
    expect(isRunning(act({ key: "a", appId: "x", legacy: { state: "rest" } }))).toBe(false);
  });

  it("keeps the island's order, names each Agent run in place of the Agent's one line, and keeps approvals where they rank", () => {
    const list = [
      act({ key: "core.requests/@island", appId: "core.requests", title: "Send 1 email", legacy: { state: "needs", requestId: "q1" } }),
      act({ key: "dev.mini.browser/dl", appId: "dev.mini.browser", appName: "Browser", kind: "download", title: "invoice.pdf", progress: 0.72 }),
      act({ key: `${AGENT_APP}/@island`, appId: AGENT_APP, appName: "Agent", title: "Tidying · 4 of 9", legacy: { state: "working" } }),
      act({ key: "dev.mini.clock/t", appId: "dev.mini.clock", appName: "Clock", kind: "timer", title: "Tea", endedAt: 5 }),
      act({ key: "dev.mini.sync/s", appId: "dev.mini.sync", appName: "Sync", kind: "progress", title: "Syncing", actions: [{ id: "pause", label: "Pause" }] }),
    ];
    const items = tailItems(list, runsFrom([run("r1"), run("r2", { state: { agent: true, loading: false } })]), 0);
    expect(items.map((i) => [i.kind, i.label])).toEqual([["approval", "Needs you"], ["download", "Download"], ["agent", "Agent run"], ["agent", "Agent run"], ["work", "Sync"]]);
    expect(items[0]).toMatchObject({ line: "Send 1 email", activity: "core.requests/@island" });
    expect(items[2]).toMatchObject({ key: `run:${AGENT_APP}/r1`, line: "Chat r1 · working" });
    expect(must(items[3]).line).toBe("Chat r2 · waiting for you");
    expect(must(items[2]).run?.runId).toBe("r1");
    expect(must(items[4]).actions).toEqual([{ id: "pause", label: "Pause" }]);
  });

  it("shows the Agent's line as it is when it published no runs, and runs with no Agent line after the approvals", () => {
    const agentLine = act({ key: `${AGENT_APP}/@island`, appId: AGENT_APP, title: "Tidying", legacy: { state: "working" } });
    expect(tailItems([agentLine], [], 0).map((i) => [i.kind, i.run])).toEqual([["agent", undefined]]);
    const needs = act({ key: "core.requests/@island", appId: "core.requests", title: "Allow?", legacy: { state: "needs" } });
    const timer = act({ key: "c/t", appId: "c", kind: "timer", title: "Tea" });
    expect(tailItems([needs, timer], runsFrom([run("r1")]), 0).map((i) => i.kind)).toEqual(["approval", "agent", "timer"]);
    expect(tailItems([], runsFrom([run("r1")]), 0).map((i) => i.kind)).toEqual(["agent"]);
  });

  it("braids up to three strands and counts the rest, and says it in words", () => {
    const list = ["a", "b", "c", "d"].map((k) => act({ key: k, appId: k, kind: "timer", title: k }));
    const items = tailItems(list, [], 0);
    expect(braid(items)).toEqual({ tints: Array(BRAID_MAX).fill(KIND_TINT.timer), more: 3 });
    expect(braid([])).toEqual({ tints: [], more: 0 });
    expect(tailSummary(items)).toBe("Timer: a, and 3 more");
    expect(tailSummary([])).toBe("Nothing is running");
  });
});

describe("the pane an item belongs to", () => {
  const names: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", [AGENT_APP]: "Agent" };
  const name = (id: string) => names[id] ?? id;
  const item = (o: Partial<TailItem>): TailItem => ({ key: "k", kind: "download", label: "Download", line: "x", appId: "dev.mini.browser", ...o });
  it("names the app whose pane Open lands in", () => {
    expect(whereOf(item({}), name)).toBe("Browser");
    expect(whereOf(item({ kind: "agent", label: "Agent run", appId: "dev.mini.notes" }), name)).toBe("Notes");
  });
  it("says nothing when the label already names the app, for Mini's own entries, or for an approval (its card is not a pane)", () => {
    expect(whereOf(item({ kind: "work", label: "Browser" }), name)).toBe("");
    expect(whereOf(item({ kind: "agent", label: "Agent run", appId: AGENT_APP }), name)).toBe("");
    expect(whereOf(item({ appId: "core.downloads" }), name)).toBe("");
    expect(whereOf(item({ kind: "approval", label: "Needs you" }), name)).toBe("");
    expect(whereOf(item({}), () => "  ")).toBe("");
  });
});

describe("where the tail goes", () => {
  it("sits GAP below and right of the pointer, and flips at the window's edge so it is never under the pointer", () => {
    expect(followAt({ x: 100, y: 100 }, size, view)).toEqual({ x: 100 + GAP, y: 100 + GAP });
    const corner = followAt({ x: 1190, y: 790 }, size, view);
    expect(corner).toEqual({ x: 1190 - GAP - size.w, y: 790 - GAP - size.h });
    const under = (p: { x: number; y: number }, at: { x: number; y: number }) => p.x >= at.x && p.x <= at.x + size.w && p.y >= at.y && p.y <= at.y + size.h;
    for (const p of [{ x: 5, y: 5 }, { x: 1195, y: 5 }, { x: 5, y: 795 }, { x: 600, y: 400 }]) expect(under(p, followAt(p, size, view))).toBe(false);
  });

  it("goes under the caret's line while typing, above it near the bottom, and never covers it", () => {
    const c: Box = { x: 300, y: 200, w: 1, h: 18 };
    const p = caretAt(c, size, view);
    expect(p).toEqual({ x: 300, y: 200 + 18 + CARET_GAP });
    expect(coversCaret(p, size, c)).toBe(false);
    const low: Box = { x: 1150, y: 780, w: 1, h: 18 };
    const q = caretAt(low, size, view);
    expect(q.y).toBe(780 - CARET_GAP - size.h);
    expect(q.x).toBe(view.w - size.w - EDGE);
    expect(coversCaret(q, size, low)).toBe(false);
  });

  it("parks inside the edge of the pane the work is in, nearest the work", () => {
    const left: Box = { x: 0, y: 40, w: 600, h: 760 }, right: Box = { x: 600, y: 40, w: 600, h: 760 };
    expect(paneFor({ x: 700, y: 300 }, [left, right], view)).toBe(right);
    expect(paneFor({ x: 600, y: 20 }, [left, right], view)).toBe(left);
    expect(paneFor({ x: 10, y: 10 }, [], view)).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    expect(nearestEdge({ x: 1180, y: 400 }, right)).toBe("right");
    expect(parkAt({ x: 1180, y: 400 }, right, size, view)).toEqual({ x: 1200 - size.w - EDGE, y: 400 - size.h / 2 });
    expect(parkAt({ x: 300, y: 60 }, left, size, view)).toEqual({ x: 300 - size.w / 2, y: 40 + EDGE });
    // Near the bottom-left corner: the left edge is nearer, and the tail stays inside the pane's bottom.
    expect(parkAt({ x: 5, y: 790 }, left, size, view)).toEqual({ x: EDGE, y: 40 + 760 - size.h - EDGE });
    const p = parkAt({ x: 300, y: 795 }, left, size, view);
    expect(p.y).toBe(40 + 760 - size.h - EDGE);
  });

  it("holds still while the pointer reaches for it: over it, or a careful step towards it, but not a sweep", () => {
    const tail: Box = { x: 116, y: 116, w: 160, h: 28 };
    expect(reaching(null, { x: 120, y: 120 }, tail)).toBe(true);
    expect(reaching({ x: 100, y: 100 }, { x: 108, y: 106 }, tail)).toBe(true);
    expect(reaching({ x: 100, y: 100 }, { x: 140, y: 125 }, { ...tail, x: 300, y: 300 })).toBe(false);
    expect(reaching({ x: 100, y: 100 }, { x: 94, y: 100 }, tail)).toBe(false);
    expect(reaching({ x: 100, y: 100 }, { x: 100, y: 100 }, tail)).toBe(false);
    expect(reaching({ x: 100, y: 100 }, { x: 108, y: 106 }, { ...tail, x: 700, y: 600 })).toBe(false);
  });
});
