import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labMolt } from "./labSignals";
import {
  beginMolt, closeWindow, distTo, entryPoint, firstLine, frameAt, moltHeld, moltNotes, molts, moltTimes, noteFor, noteShown,
  openWindowAfterRestart, reach, readMiniPending, resetMolt, revealPane, stagger, MINI_PENDING_MS, READY_MS, type Box, type MoltDeps, type MoltPhase,
} from "./molt";

const A: Box = { x: 0, y: 0, w: 400, h: 300 };
const B: Box = { x: 600, y: 0, w: 400, h: 300 };

function deps(over: Partial<MoltDeps> = {}) {
  const phases: MoltPhase[] = [];
  const log: string[] = [];
  let clock = 0;
  const d: MoltDeps = {
    now: () => clock,
    wait: async (ms) => { clock += ms; const m = molts.peek()[0]; if (m) phases.push(m.phase); },
    panesOf: () => [{ itemId: "a", box: A }, { itemId: "b", box: B }],
    press: () => ({ x: 100, y: 100 }),
    reduced: () => false,
    discard: (id) => { log.push(`discard ${id}`); },
    whenReady: async (id) => { log.push(`ready ${id}`); return true; },
    refreshApps: async () => { log.push("refresh"); },
    announce: (t) => { log.push(`say ${t}`); },
    ...over,
  };
  return { d, phases, log };
}

beforeEach(() => { vi.useFakeTimers(); resetMolt(); labMolt.value = true; });
afterEach(() => { vi.useRealTimers(); labMolt.value = false; resetMolt(); });

describe("molt geometry", () => {
  it("measures the distance to a box, zero inside it", () => {
    expect(distTo({ x: 10, y: 10 }, A)).toBe(0);
    expect(distTo({ x: 500, y: 100 }, B)).toBe(100);
    expect(distTo({ x: 403, y: 304 }, A)).toBe(5);
  });
  it("enters a pane on the side that faces the press", () => {
    expect(entryPoint({ x: 100, y: 100 }, B)).toEqual({ x: 0, y: 100 });
    expect(entryPoint({ x: 100, y: 100 }, A)).toEqual({ x: 100, y: 100 });
  });
  it("reaches the farthest corner plus the uneven edge", () => {
    expect(reach({ x: 0, y: 0 }, 300, 400, 0)).toBe(500);
    expect(reach({ x: 150, y: 200 }, 300, 400, 10)).toBe(260);
  });
  it("staggers panes by distance, capped, and not at all in reduced motion", () => {
    const boxes = [{ itemId: "a", box: A }, { itemId: "b", box: B }, { itemId: "c", box: { x: 9000, y: 0, w: 10, h: 10 } }];
    const full = stagger({ x: 100, y: 100 }, boxes, moltTimes(false));
    expect(full.map((p) => p.delay)).toEqual([0, Math.round(500 / 2.6), 640]);
    expect(stagger({ x: 100, y: 100 }, boxes, moltTimes(true)).every((p) => p.delay === 0)).toBe(true);
  });
  it("grows the ring while closing and opens it with the veil outside", () => {
    const t = moltTimes(false);
    expect(frameAt("closing", 0, 0, 100, t).r).toBe(0);
    expect(frameAt("closing", t.close, 0, 100, t).r).toBe(100);
    expect(frameAt("closing", 100, 200, 100, t).k).toBe(0);
    const o = frameAt("opening", t.open, 0, 100, t);
    expect(o.open).toBe(true);
    expect(o.fade).toBeCloseTo(0);
    expect(frameAt("shut", 5, 0, 100, t)).toMatchObject({ r: 100, veil: 1, fade: 1 });
  });
});

describe("molt notes", () => {
  it("cuts what's new to its first sentence", () => {
    expect(firstLine("## Faster search. Also fixes a crash.")).toBe("Faster search.");
    expect(firstLine("  ")).toBeUndefined();
    expect(firstLine("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
  it("says what changed, or what kept running", () => {
    expect(noteFor({ kind: "update", name: "Notes", to: "2.1.0", panes: [{ itemId: "a", delay: 0 }] }))
      .toEqual({ title: "Notes is now 2.1.0", line: "Your other panes kept running." });
    expect(noteFor({ kind: "update", name: "Notes", to: "2.1.0", whatsNew: "Tables. More.", panes: [{ itemId: "a", delay: 0 }, { itemId: "b", delay: 9 }] })?.line).toBe("Tables.");
    expect(noteFor({ kind: "update", name: "Notes", panes: [{ itemId: "a", delay: 0 }, { itemId: "b", delay: 0 }] }))
      .toEqual({ title: "Notes is updated", line: "All 2 of its panes changed in place." });
    expect(noteFor({ kind: "relink", name: "Notes", panes: [] })).toBeNull();
    expect(noteFor({ kind: "mini", name: "Mini", to: "0.9.2", panes: [] })?.title).toBe("Mini 0.9.2 is in place");
  });
});

describe("beginMolt", () => {
  it("does nothing with the lab off, with nothing open, or while one runs", () => {
    labMolt.value = false;
    expect(beginMolt("notes", { name: "Notes", kind: "update" }, deps().d)).toBeNull();
    labMolt.value = true;
    expect(beginMolt("notes", { name: "Notes", kind: "update" }, deps({ panesOf: () => [] }).d)).toBeNull();
    expect(beginMolt("notes", { name: "Notes", kind: "update" }, deps().d)).not.toBeNull();
    expect(beginMolt("notes", { name: "Notes", kind: "update" }, deps().d)).toBeNull();
  });

  it("holds the app, closes, swaps under the shut veil, opens, and leaves a note", async () => {
    const { d, phases, log } = deps();
    const h = beginMolt("notes", { name: "Notes", kind: "update", to: "2.0.0" }, d);
    if (!h) throw new Error("no molt");
    expect(moltHeld.peek().has("notes")).toBe(true);
    expect(molts.peek()[0]).toMatchObject({ phase: "still", origin: { x: 100, y: 100 } });
    let releasedWhileShut = false;
    await h.swap(() => { releasedWhileShut = molts.peek()[0]?.phase === "shut" && !moltHeld.peek().has("notes"); });
    expect(phases).toEqual(["closing", "opening"]);
    expect(releasedWhileShut).toBe(true);
    expect(log.slice(0, 2)).toEqual(["discard notes", "refresh"]);
    expect(log).toContain("ready a");
    expect(log).toContain("ready b");
    expect(molts.peek()).toEqual([]);
    expect(moltHeld.peek().size).toBe(0);
    expect(moltNotes.peek()).toEqual([{ id: h.id, appId: "notes", itemId: "a", title: "Notes is now 2.0.0", line: "All 2 of its panes changed in place." }]);
    vi.advanceTimersByTime(8000);
    expect(moltNotes.peek()).toEqual([]);
  });

  it("does not wait for a pane that was put away meanwhile", async () => {
    let on = [{ itemId: "a", box: A }, { itemId: "b", box: B }];
    const { d, log } = deps({ panesOf: () => on });
    const h = beginMolt("notes", { name: "Notes", kind: "update" }, d);
    on = [on[1]];
    await h?.swap();
    expect(log).toContain("ready b");
    expect(log).not.toContain("ready a");
  });

  it("lets go of the panes when the update does not go through", () => {
    const h = beginMolt("notes", { name: "Notes", kind: "update" }, deps().d);
    h?.cancel();
    expect(molts.peek()).toEqual([]);
    expect(moltHeld.peek().size).toBe(0);
    expect(moltNotes.peek()).toEqual([]);
  });

  it("does not hold a relinked app and leaves no note", async () => {
    const { d } = deps();
    const h = beginMolt("notes", { name: "Notes", kind: "relink" }, d);
    expect(moltHeld.peek().size).toBe(0);
    const reload = vi.fn();
    await h?.swap(reload);
    expect(reload).toHaveBeenCalledOnce();
    expect(moltNotes.peek()).toEqual([]);
  });
});

describe("revealPane", () => {
  it("opens a pane whose version changed elsewhere, once it is ready", async () => {
    const { d, phases } = deps();
    await revealPane("notes", "b", { name: "Notes", to: "3.0.0" }, d);
    expect(phases).toEqual(["opening"]);
    expect(moltNotes.peek()[0]).toMatchObject({ itemId: "b", title: "Notes is now 3.0.0" });
  });
  it("is quiet for a pane that is not on screen", () => {
    expect(revealPane("notes", "zzz", { name: "Notes" }, deps().d)).toBeNull();
  });
});

describe("noteShown", () => {
  it("returns the earlier version only when the same app changed version in the same pane", () => {
    expect(noteShown("p", "notes", "1~x")).toBeUndefined();
    expect(noteShown("p", "notes", "1~x")).toBeUndefined();
    expect(noteShown("p", "notes", "2~y")).toBe("1~x");
    expect(noteShown("p", "files", "1~z")).toBeUndefined();
  });
});

describe("Mini's own update", () => {
  it("keeps a pending restart only for a while", () => {
    expect(readMiniPending(JSON.stringify({ from: "0.9.0", at: 1000 }), 2000)).toEqual({ from: "0.9.0", at: 1000 });
    expect(readMiniPending(JSON.stringify({ from: "0.9.0", at: 0 }), MINI_PENDING_MS + 1)).toBeNull();
    expect(readMiniPending("{not json", 0)).toBeNull();
    expect(readMiniPending(null, 0)).toBeNull();
  });
  it("closes the window and opens it again if the install fails", async () => {
    const { d } = deps();
    const v = await closeWindow("Mini", d, { w: 800, h: 600 });
    expect(molts.peek()[0]).toMatchObject({ kind: "mini", phase: "shut" });
    await v?.reopen();
    expect(molts.peek()).toEqual([]);
  });
  it("opens out of the veil on the next start and says when the version moved", async () => {
    const { d } = deps();
    await openWindowAfterRestart({ from: "0.9.0", at: 0 }, async () => "0.9.1", d, { w: 800, h: 600 });
    expect(moltNotes.peek()[0]?.title).toBe("Mini 0.9.1 is in place");
    resetMolt();
    await openWindowAfterRestart({ from: "0.9.0", at: 0 }, async () => "0.9.0", d, { w: 800, h: 600 });
    expect(moltNotes.peek()).toEqual([]);
  });
  it("waits at most READY_MS for the version", async () => {
    const { d } = deps();
    let waited = 0;
    await openWindowAfterRestart({ from: "0.9.0", at: 0 }, () => new Promise(() => {}), { ...d, wait: async (ms) => { waited += ms; } }, { w: 1, h: 1 });
    expect(waited).toBeGreaterThanOrEqual(READY_MS);
  });
});
