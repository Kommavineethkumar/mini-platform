// @vitest-environment happy-dom
// Circle it, the store: a pen stroke becomes a question about the block under it, and only Do it acts. A loop picks, a strike
// cuts (with Undo), an arrow plugs a patch cable and carries the block once (Undo takes both back), a scribble across a seam
// unplugs (Undo plugs back). Arrows and scribbles need Patch cables on; a pane that takes no cable, an unreadable stroke and
// the lab off change nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_APP, NOTES_APP } from "./cables";
import { cables, plugCable, resetCablesForTest, setCableDepsForTest, wireCables } from "./cablesStore";
import { closeInk, inkAtCaret, inkDo, inkFromFrame, inkNotThat, inkPoints, inkPrompt, inkTrace, inkUndo, readInk, resetCircleItForTest, setInkDepsForTest, wireCircleIt, INFO_MS } from "./circleitStore";
import type { PaneBox, Pt } from "./circleit";
import type { FrameCommandReply } from "./bridgeMsg";
import { visibleFrames } from "./frames";
import { labCables, labCircleIt, resetLabsForTest } from "./labs";
import { lockedPanes } from "./paneLocks";
import { focusedId, layout } from "./store";

const B = "dev.mini.browser";
const NOTES: PaneBox = { item: "n1", app: NOTES_APP, x: 0, y: 0, w: 500, h: 400 };
const AGENT: PaneBox = { item: "a1", app: AGENT_APP, x: 506, y: 0, w: 500, h: 400 };
const BROWSER: PaneBox = { item: "b1", app: B, x: 0, y: 406, w: 500, h: 300 };
const NAMES: Record<string, string> = { [NOTES_APP]: "Notes", [AGENT_APP]: "Agent", [B]: "Browser" };

const BLOCK = { id: "40.73.abc", label: "Line 14: review the Dusk contrast", noun: "list item" };
let calls: { item: string; name: string; args: unknown }[] = [];
let block: typeof BLOCK | null = BLOCK;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

const line = (a: Pt, b: Pt, n = 20): Pt[] => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
const loop = (c: Pt): Pt[] => Array.from({ length: 49 }, (_, i) => ({ x: c.x + 150 * Math.cos((i / 48) * 2 * Math.PI), y: c.y + 30 * Math.sin((i / 48) * 2 * Math.PI) }));
const scribble = (): Pt[] => [0, 1, 2, 3, 4].flatMap((i) => line({ x: i % 2 ? 560 : 460, y: 100 + i * 3 }, { x: i % 2 ? 460 : 560, y: 103 + i * 3 }, 8));
const draw = async (pts: Pt[]) => { await readInk(pts); await flush(); };

beforeEach(() => {
  vi.useFakeTimers();
  calls = []; block = BLOCK;
  resetLabsForTest(); resetCablesForTest(); resetCircleItForTest();
  labCircleIt.value = true; labCables.value = true;
  visibleFrames.value = new Set(["n1", "a1", "b1"]);
  lockedPanes.value = new Set();
  const answer = (name: string): FrameCommandReply => {
    if (name === "ink.at") return { output: { block } };
    if (name === "ink.pick") return { output: { ok: true, text: "Line 14: review the Dusk contrast" } };
    if (name === "ink.cut") return { output: { ok: true, token: "cut1" } };
    return { output: { ok: true } };
  };
  setInkDepsForTest({
    call: async (item, name, args) => { calls.push({ item, name, args }); return answer(name); },
    frameAt: (item) => ({ n1: { x: 0, y: 30 }, a1: { x: 506, y: 30 }, b1: { x: 0, y: 436 } } as Record<string, { x: number; y: number }>)[item] ?? null,
    panes: () => [NOTES, AGENT, BROWSER],
    nameOf: (a) => NAMES[a] ?? a,
  });
  setCableDepsForTest({
    call: async (item, name, args) => { calls.push({ item, name, args }); return { output: { ok: true } }; },
    now: () => 5_000_000,
    nameOf: (a) => NAMES[a] ?? a,
  });
  wireCables();
});
afterEach(() => { resetCircleItForTest(); resetCablesForTest(); setCableDepsForTest(null); vi.useRealTimers(); visibleFrames.value = new Set(); layout.value = { mode: 1, items: [] }; focusedId.value = null; });

const names = () => calls.map((c) => c.name);

describe("a loop and a strike in Notes", () => {
  it("a loop asks to pick the block under its middle, in that frame's own coordinates, and picks only on Do it", async () => {
    await draw(loop({ x: 200, y: 130 }));
    expect(calls).toEqual([{ item: "n1", name: "ink.at", args: { x: 200, y: 100 } }]);
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Pick this list item?", act: "Do it" });
    expect(inkPrompt.value?.detail).toContain("“Line 14: review the Dusk contrast”");
    expect(inkPrompt.value?.twin).toMatch(/Pick the paragraph at the cursor/);
    await inkDo(); await flush();
    expect(calls[1]).toEqual({ item: "n1", name: "ink.pick", args: { id: BLOCK.id } });
    expect(inkPrompt.value).toMatchObject({ state: "done", title: "Picked “Line 14: review the Dusk contrast”" });
  });

  it("a strike asks to cut; Not that changes nothing", async () => {
    await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 }));
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Cut this list item?" });
    inkNotThat();
    expect(inkPrompt.value).toBeNull();
    expect(names()).toEqual(["ink.at"]);
    await inkDo();
    expect(names()).toEqual(["ink.at"]);
  });

  it("a strike cuts on Do it, and Undo puts it back", async () => {
    await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 }));
    await inkDo(); await flush();
    expect(calls[1]).toEqual({ item: "n1", name: "ink.cut", args: { id: BLOCK.id } });
    expect(inkPrompt.value).toMatchObject({ state: "done", undo: true, title: "Cut “Line 14: review the Dusk contrast” from Notes" });
    await inkUndo(); await flush();
    expect(calls[2]).toEqual({ item: "n1", name: "ink.uncut", args: { token: "cut1" } });
    expect(inkPrompt.value).toMatchObject({ state: "done", title: "Put “Line 14: review the Dusk contrast” back" });
    expect(inkPrompt.value?.undo).toBeFalsy();
  });

  it("says why when Notes refuses, and asks nothing when there is no block or the pane is not Notes", async () => {
    setInkDepsForTest({
      call: async (item, name, args) => { calls.push({ item, name, args }); return name === "ink.at" ? { output: { block: BLOCK } } : { output: { ok: false, reason: "This note is view only." } }; },
      frameAt: () => ({ x: 0, y: 0 }), panes: () => [NOTES, AGENT, BROWSER], nameOf: (a) => NAMES[a] ?? a,
    });
    await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 }));
    await inkDo(); await flush();
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Could not cut it", detail: "This note is view only." });
    block = null; calls = [];
    setInkDepsForTest({ call: async (item, name, args) => { calls.push({ item, name, args }); return { output: { block: null } }; }, frameAt: () => ({ x: 0, y: 0 }), panes: () => [NOTES, AGENT, BROWSER], nameOf: (a) => NAMES[a] ?? a });
    await draw(loop({ x: 200, y: 130 }));
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "No paragraph there" });
    calls = [];
    await draw(line({ x: 40, y: 500 }, { x: 300, y: 503 }));
    expect(calls).toEqual([]);
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Nothing to pick there" });
    expect(inkPrompt.value?.detail).toMatch(/Nothing changed\.$/);
  });
});

describe("an arrow into another pane", () => {
  it("asks to plug the block it starts on into that pane, and on Do it plugs the cable and carries the block once", async () => {
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    expect(calls).toEqual([{ item: "n1", name: "ink.at", args: { x: 300, y: 120 } }]);
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Plug “Line 14: review the Dusk contrast” into Agent?" });
    expect(inkPrompt.value?.detail).toMatch(/Notes \(Selected text\) into Agent \(a draft in the message box, never sent\)/);
    expect(cables.value).toEqual([]);
    await inkDo(); await flush();
    expect(cables.value).toHaveLength(1);
    expect(cables.value[0]).toMatchObject({ from: { app: NOTES_APP, item: "n1", port: "selection" }, to: { app: AGENT_APP, item: "a1", port: "agent-draft" } });
    expect(calls.find((c) => c.name === "ink.pick")?.args).toEqual({ id: BLOCK.id, select: false });
    expect(calls.find((c) => c.name === "cable.in")).toMatchObject({ item: "a1", args: { text: "Line 14: review the Dusk contrast", from: "Notes", port: "agent-draft" } });
    expect(inkPrompt.value).toMatchObject({ state: "done", undo: true, title: "Plugged into Agent" });
    await inkUndo(); await flush();
    expect(calls.some((c) => c.name === "cable.undo")).toBe(true);
    expect(cables.value).toEqual([]);
  });

  it("is still an arrow however flat or short, but a pane that takes no cable is told so and nothing is plugged", async () => {
    await draw(line({ x: 100, y: 380 }, { x: 110, y: 430 }));
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Browser takes no cable" });
    await inkDo();
    expect(cables.value).toEqual([]);
  });

  it("with Patch cables off, says arrows need it and asks nothing", async () => {
    labCables.value = false;
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Arrows need Patch cables" });
    expect(cables.value).toEqual([]);
  });

  it("refuses in the cable's own words, and never starts from a pane that is not Notes", async () => {
    expect(plugCable({ app: NOTES_APP, item: "n1", port: "selection" }, { app: AGENT_APP, item: "a1", port: "agent-draft" })).toBeNull();
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Cannot plug into Agent", detail: "That cable is already plugged in. Nothing changed." });
    calls = [];
    await draw(line({ x: 700, y: 150 }, { x: 300, y: 152 }));
    expect(calls).toEqual([]);
    expect(inkPrompt.value).toMatchObject({ title: "An arrow starts on a paragraph in Notes" });
  });
});

describe("a scribble across the seam", () => {
  it("asks to unplug the cable there, unplugs on Do it, and Undo plugs it back", async () => {
    plugCable({ app: NOTES_APP, item: "n1", port: "selection" }, { app: AGENT_APP, item: "a1", port: "agent-draft" });
    await draw(scribble());
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Unplug this cable?" });
    expect(cables.value).toHaveLength(1);
    await inkDo(); await flush();
    expect(cables.value).toEqual([]);
    expect(inkPrompt.value).toMatchObject({ state: "done", undo: true });
    await inkUndo(); await flush();
    expect(cables.value).toHaveLength(1);
    expect(inkPrompt.value).toMatchObject({ title: "Plugged back in" });
  });

  it("says no cable runs there when none does, and needs Patch cables on", async () => {
    await draw(scribble());
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "No cable runs across this seam" });
    labCables.value = false;
    await draw(scribble());
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Scribbles need Patch cables" });
  });
});

describe("strokes", () => {
  it("a stroke Mini cannot read changes nothing and says so for a moment", async () => {
    await draw(line({ x: 100, y: 50 }, { x: 160, y: 350 }));
    expect(calls).toEqual([]);
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Not read as a command" });
    vi.advanceTimersByTime(INFO_MS + 10);
    expect(inkPrompt.value).toBeNull();
  });

  it("a frame's stroke is moved into the window, traced while drawn, and read when it ends", async () => {
    inkFromFrame("n1", "start", [[300, 120]]);
    expect(inkTrace.value).toEqual([{ x: 300, y: 150 }]);
    inkFromFrame("n1", "move", line({ x: 300, y: 120 }, { x: 700, y: 122 }).map((p) => [p.x, p.y] as [number, number]));
    // Another frame's points are not this stroke's.
    inkFromFrame("a1", "move", [[1, 1]]);
    inkFromFrame("n1", "end", [[700, 122]]);
    await flush();
    expect(calls[0]).toEqual({ item: "n1", name: "ink.at", args: { x: 300, y: 120 } });
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Plug “Line 14: review the Dusk contrast” into Agent?" });
    vi.advanceTimersByTime(500);
    expect(inkTrace.value).toBeNull();
  });

  it("a cancelled stroke is dropped, and with the lab off nothing is read, traced or asked", async () => {
    inkPoints("shell", "start", [{ x: 1, y: 1 }]);
    inkPoints("shell", "cancel", []);
    expect(inkTrace.value).toBeNull();
    labCircleIt.value = false;
    inkPoints("shell", "start", [{ x: 300, y: 150 }]);
    inkPoints("shell", "end", line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    await readInk(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    await flush();
    expect(inkTrace.value).toBeNull();
    expect(inkPrompt.value).toBeNull();
    expect(calls).toEqual([]);
  });

  it("turning the lab off drops the question, and tells frames to stop only after it was on", async () => {
    wireCircleIt();
    await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 }));
    expect(inkPrompt.value?.state).toBe("ask");
    labCircleIt.value = false;
    expect(inkPrompt.value).toBeNull();
    await inkDo();
    expect(names()).toEqual(["ink.at"]);
  });
});

describe("the typed twins", () => {
  it("ask about the block at the cursor in the focused Notes pane, and say where to put the cursor otherwise", async () => {
    await inkAtCaret("strike");
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Put the cursor in Notes or the Editor first" });
    expect(calls).toEqual([]);
    layout.value = { mode: 1, items: [{ id: "n1", appId: NOTES_APP, viewId: "main", slot: "pane" }] };
    focusedId.value = "n1";
    await inkAtCaret("strike"); await flush();
    expect(calls).toEqual([{ item: "n1", name: "ink.at", args: { caret: true } }]);
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Cut this list item?" });
    closeInk();
    expect(inkPrompt.value).toBeNull();
  });
});
