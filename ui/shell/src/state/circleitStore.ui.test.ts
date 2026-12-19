// @vitest-environment happy-dom
// Circle it, the store: a pen stroke becomes a question about the block under it, and only Do it acts. A loop picks, a strike
// cuts (with Undo), an arrow plugs a patch cable and carries the block once (Undo takes both back), a scribble across a seam
// unplugs (Undo plugs back). Arrows and scribbles need Patch cables on; a pane that takes no cable, an unreadable stroke and
// the lab off change nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allFrames } from "../frame/bridge";
import { AGENT_APP, NOTES_APP } from "./cables";
import { BLOCK_POLL_MS } from "./cables";
import { cables, crossings, plugCable, pollBlocks, resetCablesForTest, setCableDepsForTest, wireCables } from "./cablesStore";
import { askDraft, closeInk, EDITOR_APP, inkAlt, inkAtCaret, inkDo, inkFromFrame, inkNotThat, inkPoints, inkPrompt, inkTrace, inkUndo, inkUndoKept, inkUndoKey, readInk, resetCircleItForTest, setInkDepsForTest, wireCircleIt, INFO_MS, UNDO_KEEP_MS } from "./circleitStore";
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
/** What Notes says the followed paragraph holds now (`ink.follow.read`). */
let followed: unknown = { ok: true, text: "Line 14: review the Dusk contrast" };
let asked: string[] = [];
let clock = 5_000_000;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

const line = (a: Pt, b: Pt, n = 20): Pt[] => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
const loop = (c: Pt): Pt[] => Array.from({ length: 49 }, (_, i) => ({ x: c.x + 150 * Math.cos((i / 48) * 2 * Math.PI), y: c.y + 30 * Math.sin((i / 48) * 2 * Math.PI) }));
const scribble = (): Pt[] => [0, 1, 2, 3, 4].flatMap((i) => line({ x: i % 2 ? 560 : 460, y: 100 + i * 3 }, { x: i % 2 ? 460 : 560, y: 103 + i * 3 }, 8));
const draw = async (pts: Pt[]) => { await readInk(pts); await flush(); };

beforeEach(() => {
  vi.useFakeTimers();
  calls = []; block = BLOCK; asked = []; clock = 5_000_000;
  followed = { ok: true, text: "Line 14: review the Dusk contrast" };
  resetLabsForTest(); resetCablesForTest(); resetCircleItForTest();
  labCircleIt.value = true; labCables.value = true;
  visibleFrames.value = new Set(["n1", "a1", "b1"]);
  lockedPanes.value = new Set();
  const answer = (name: string): FrameCommandReply => {
    if (name === "ink.at") return { output: { block } };
    if (name === "ink.pick") return { output: { ok: true, text: "Line 14: review the Dusk contrast" } };
    if (name === "ink.cut") return { output: { ok: true, token: "cut1" } };
    if (name === "ink.follow") return { output: { ok: true, token: "follow1", text: "Line 14: review the Dusk contrast" } };
    return { output: { ok: true } };
  };
  setInkDepsForTest({
    call: async (item, name, args) => { calls.push({ item, name, args }); return answer(name); },
    frameAt: (item) => ({ n1: { x: 0, y: 30 }, a1: { x: 506, y: 30 }, b1: { x: 0, y: 436 } } as Record<string, { x: number; y: number }>)[item] ?? null,
    panes: () => [NOTES, AGENT, BROWSER],
    nameOf: (a) => NAMES[a] ?? a,
    openAgent: (prefill) => { asked.push(prefill); },
  });
  setCableDepsForTest({
    call: async (item, name, args) => { calls.push({ item, name, args }); return name === "ink.follow.read" ? { output: followed } : { output: { ok: true } }; },
    now: () => clock,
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
  it("asks to plug the block it starts on into that pane, and on Do it plugs a cable that follows it and carries it once", async () => {
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    expect(calls).toEqual([{ item: "n1", name: "ink.at", args: { x: 300, y: 120 } }]);
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Plug “Line 14: review the Dusk contrast” into Agent?" });
    expect(inkPrompt.value?.detail).toMatch(/from this list item in Notes into Agent \(a draft in the message box, never sent\)/);
    expect(inkPrompt.value?.detail).toMatch(/again each time you change it, in place of what crossed before/);
    expect(cables.value).toEqual([]);
    expect(names()).toEqual(["ink.at"]);
    await inkDo(); await flush();
    expect(cables.value).toHaveLength(1);
    expect(cables.value[0]).toMatchObject({ from: { app: NOTES_APP, item: "n1", port: "block", block: "follow1" }, to: { app: AGENT_APP, item: "a1", port: "agent-draft" } });
    expect(calls.find((c) => c.name === "ink.follow")?.args).toEqual({ id: BLOCK.id });
    expect(calls.find((c) => c.name === "cable.in")).toMatchObject({ item: "a1", args: { text: "Line 14: review the Dusk contrast", from: "Notes", port: "agent-draft" } });
    expect(inkPrompt.value).toMatchObject({ state: "done", undo: true, title: "Plugged into Agent" });
    await inkUndo(); await flush();
    expect(calls.some((c) => c.name === "cable.undo")).toBe(true);
    expect(cables.value).toEqual([]);
  });

  it("the cable follows the paragraph: a change crosses once two looks agree, in place of what crossed before", async () => {
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    await inkDo(); await flush();
    calls = [];
    // Unchanged: nothing crosses.
    await pollBlocks(); await flush();
    expect(names()).toEqual(["ink.follow.read"]);
    followed = { ok: true, text: "Line 14: review the Dusk contrast twice" };
    calls = [];
    await pollBlocks(); await flush();
    expect(names()).toEqual(["ink.follow.read"]);
    // The next look agrees: what crossed before is taken back, the new words cross.
    clock += 5000;
    calls = [];
    await pollBlocks(); await flush();
    expect(names()).toEqual(["ink.follow.read", "cable.undo", "cable.in"]);
    expect(calls[1]?.args).toMatchObject({ text: "Line 14: review the Dusk contrast" });
    expect(calls[2]?.args).toMatchObject({ text: "Line 14: review the Dusk contrast twice" });
    expect(crossings.value.map((x) => x.state)).toEqual(["undone", "landed"]);
  });

  it("asks Notes on a timer only while a cable follows a paragraph, and unplugs the cable when the paragraph is gone", async () => {
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    await inkDo(); await flush();
    calls = [];
    followed = { ok: false, gone: true, reason: "The paragraph it followed was deleted." };
    await vi.advanceTimersByTimeAsync(BLOCK_POLL_MS + 10); await flush();
    expect(names()).toContain("ink.follow.read");
    expect(cables.value).toEqual([]);
    calls = [];
    await vi.advanceTimersByTimeAsync(BLOCK_POLL_MS * 3);
    expect(names()).toEqual([]);
  });

  it("waits while the note it follows is not open, and crosses nothing", async () => {
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    await inkDo(); await flush();
    followed = { ok: false, reason: "The note it follows is not open in this pane." };
    calls = [];
    await pollBlocks(); await pollBlocks(); await flush();
    expect(names()).toEqual(["ink.follow.read", "ink.follow.read"]);
    expect(cables.value).toHaveLength(1);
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
    lockedPanes.value = new Set(["a1"]);
    await draw(line({ x: 300, y: 150 }, { x: 700, y: 152 }));
    expect(inkPrompt.value).toMatchObject({ state: "info", title: "Cannot plug into Agent", detail: "That pane is lent to you view only, so nothing can be plugged into it. Nothing changed." });
    expect(names()).toEqual(["ink.at"]);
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

describe("Ask the Agent about this", () => {
  it("a loop offers it; it quotes the block into the Agent's message box as a draft and sends nothing", async () => {
    await draw(loop({ x: 200, y: 130 }));
    expect(inkPrompt.value).toMatchObject({ state: "ask", alt: "Ask the Agent about this" });
    expect(inkPrompt.value?.detail).toMatch(/sends nothing until you press Send there/);
    await inkAlt(); await flush();
    expect(calls[1]).toEqual({ item: "n1", name: "ink.pick", args: { id: BLOCK.id, select: false } });
    expect(asked).toEqual(["About this, from my note:\n\n> Line 14: review the Dusk contrast\n\n"]);
    expect(inkPrompt.value).toMatchObject({ state: "done", title: "In the Agent's message box" });
    expect(inkPrompt.value?.detail).toMatch(/Nothing was sent/);
    // Asking is not a pick: nothing was selected, and Do it does nothing now.
    await inkDo();
    expect(names()).toEqual(["ink.at", "ink.pick"]);
  });

  it("a strike does not offer it, and it does nothing unless asked or with the lab off", async () => {
    await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 }));
    expect(inkPrompt.value?.alt).toBeUndefined();
    await inkAlt();
    expect(asked).toEqual([]);
    await draw(loop({ x: 200, y: 130 }));
    labCircleIt.value = false;
    await inkAlt();
    expect(asked).toEqual([]);
  });

  it("the draft quotes every line, cut to a bound, and names where it came from", () => {
    expect(askDraft("one\n\ntwo", "Editor")).toBe("About this, from Editor:\n\n> one\n>\n> two\n\n");
    expect(askDraft("x".repeat(9000), "my note").length).toBeLessThan(4100);
  });
});

describe("Undo after the prompt closes", () => {
  const cut = async () => { await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 })); await inkDo(); await flush(); };

  it("stays offered for a short while once the result is closed, then goes", async () => {
    await cut();
    expect(inkUndoKept.value).toMatchObject({ what: "Cut “Line 14: review the Dusk contrast” from Notes", closed: false });
    closeInk();
    expect(inkPrompt.value).toBeNull();
    expect(inkUndoKept.value?.closed).toBe(true);
    vi.advanceTimersByTime(UNDO_KEEP_MS - 10);
    expect(await inkUndo()).toBe(true);
    await flush();
    expect(calls.at(-1)).toEqual({ item: "n1", name: "ink.uncut", args: { token: "cut1" } });
    expect(inkPrompt.value).toMatchObject({ title: "Put “Line 14: review the Dusk contrast” back" });
    expect(inkUndoKept.value).toBeNull();
  });

  it("is gone after UNDO_KEEP_MS, and waits while Mini asks something else", async () => {
    await cut();
    await draw(loop({ x: 200, y: 130 }));
    expect(inkPrompt.value?.state).toBe("ask");
    expect(inkUndoKept.value?.closed).toBe(true);
    expect(await inkUndo()).toBe(false);
    inkNotThat();
    vi.advanceTimersByTime(UNDO_KEEP_MS + 10);
    expect(inkUndoKept.value).toBeNull();
    expect(await inkUndo()).toBe(false);
    expect(names().filter((n) => n === "ink.uncut")).toEqual([]);
  });

  it("⌘Z takes it outside a field, and leaves a field's own ⌘Z alone", async () => {
    await cut();
    closeInk();
    const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { key: "z", code: "KeyZ", cancelable: true, ...init });
    const field = document.createElement("input");
    expect(inkUndoKey(key({ metaKey: true }), true, field)).toBe(false);
    expect(inkUndoKey(key({ metaKey: true, shiftKey: true }), true, document.body)).toBe(false);
    expect(inkUndoKey(key({ key: "y", code: "KeyY", metaKey: true }), true, document.body)).toBe(false);
    expect(inkUndoKey(key({}), false, document.body)).toBe(false);
    const frame = document.createElement("iframe");
    expect(inkUndoKey(key({ metaKey: true }), true, frame)).toBe(false);
    const e = key({ metaKey: true });
    expect(inkUndoKey(e, true, document.body)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    await flush();
    expect(calls.at(-1)?.name).toBe("ink.uncut");
    // Nothing kept: ⌘Z is left to whoever else takes it.
    expect(inkUndoKey(key({ metaKey: true }), true, document.body)).toBe(false);
  });

  it("a scribble's unplug and an arrow's plug are kept the same way", async () => {
    plugCable({ app: NOTES_APP, item: "n1", port: "selection" }, { app: AGENT_APP, item: "a1", port: "agent-draft" });
    await draw(scribble());
    await inkDo(); await flush();
    closeInk();
    expect(cables.value).toEqual([]);
    expect(await inkUndo()).toBe(true); await flush();
    expect(cables.value).toHaveLength(1);
  });

  it("turning the lab off forgets it", async () => {
    wireCircleIt();
    await cut();
    closeInk();
    labCircleIt.value = false;
    expect(inkUndoKept.value).toBeNull();
  });

  it("turning the lab off while Mini is working leaves no prompt or Undo when the work lands", async () => {
    wireCircleIt();
    let land: () => void = () => {};
    setInkDepsForTest({
      frameAt: (item) => ({ n1: { x: 0, y: 30 } } as Record<string, { x: number; y: number }>)[item] ?? null,
      panes: () => [NOTES, AGENT, BROWSER],
      nameOf: (a) => NAMES[a] ?? a,
      call: async (item, name, args) => {
        calls.push({ item, name, args });
        if (name === "ink.cut") await new Promise<void>((r) => { land = r; });
        return name === "ink.at" ? { output: { block } } : { output: { ok: true, token: "cut1" } };
      },
    });
    await draw(line({ x: 40, y: 200 }, { x: 300, y: 203 }));
    const done = inkDo();
    expect(inkPrompt.value).toMatchObject({ state: "working" });
    labCircleIt.value = false;
    expect(inkPrompt.value).toBeNull();
    land(); await done; await flush();
    expect(inkPrompt.value).toBeNull();
    expect(inkUndoKept.value).toBeNull();
  });
});

describe("the Editor", () => {
  const ED: PaneBox = { item: "e1", app: EDITOR_APP, x: 0, y: 406, w: 500, h: 300 };
  beforeEach(() => {
    NAMES[EDITOR_APP] = "Editor";
    setInkDepsForTest({
      call: async (item, name, args) => { calls.push({ item, name, args }); return name === "ink.at" ? { output: { block: { id: "0.20.x", label: "const b = 2;", noun: "line" } } } : name === "ink.cut" ? { output: { ok: true, token: "cut1" } } : { output: { ok: true, text: "const b = 2;" } }; },
      frameAt: () => ({ x: 0, y: 436 }), panes: () => [NOTES, AGENT, ED], nameOf: (a) => NAMES[a] ?? a,
      openAgent: (prefill) => { asked.push(prefill); },
    });
  });

  it("a strike over a line in the Editor asks to cut it from the file, with Undo", async () => {
    await draw(line({ x: 40, y: 500 }, { x: 300, y: 503 }));
    expect(calls[0]).toMatchObject({ item: "e1", name: "ink.at" });
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Cut this line?" });
    expect(inkPrompt.value?.detail).toMatch(/comes out of the file in Editor/);
    await inkDo(); await flush();
    expect(inkPrompt.value).toMatchObject({ state: "done", undo: true, title: "Cut “const b = 2;” from Editor" });
  });

  it("a loop in the Editor can ask the Agent about it, and an arrow from it is not read", async () => {
    await draw(loop({ x: 200, y: 560 }));
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Pick this line?", alt: "Ask the Agent about this" });
    await inkAlt(); await flush();
    expect(asked[0]).toBe("About this, from Editor:\n\n> const b = 2;\n\n");
    calls = [];
    await draw(line({ x: 300, y: 500 }, { x: 700, y: 150 }));
    expect(calls).toEqual([]);
    expect(inkPrompt.value).toMatchObject({ title: "An arrow starts on a paragraph in Notes" });
  });

  it("the typed twin works with the cursor in the Editor", async () => {
    layout.value = { mode: 1, items: [{ id: "e1", appId: EDITOR_APP, viewId: "main", slot: "pane" }] };
    focusedId.value = "e1";
    await inkAtCaret("loop"); await flush();
    expect(calls).toEqual([{ item: "e1", name: "ink.at", args: { caret: true } }]);
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Pick this line?" });
  });

  it("keeps a fresh Editor Pick prompt when a caret reply outlives its earlier Circle it visit", async () => {
    const first = { item: "e1", name: "ink.at", args: { caret: true } };
    const second = { item: "e2", name: "ink.at", args: { caret: true } };
    const expected = [first, second];
    let release: (reply: FrameCommandReply) => void = () => {};
    const held = new Promise<FrameCommandReply>((resolve) => { release = resolve; });
    setInkDepsForTest({
      call: async (item, name, args) => {
        const next = { item, name, args };
        calls.push(next);
        expect(next).toEqual(expected[calls.length - 1]);
        return item === first.item ? held : { output: { block: { id: "fresh-line", label: "Fresh fixture line", noun: "line" } } };
      },
      frameAt: () => null,
      panes: () => [],
      nameOf: () => "Editor",
      openAgent: (prefill) => { asked.push(prefill); throw new Error("No Agent action expected"); },
    });
    setCableDepsForTest({
      call: async (item, name, args) => { calls.push({ item, name, args }); throw new Error("No cable action expected"); },
      now: () => clock,
      nameOf: (app) => app,
    });
    // Pane signals only: no registered frame can receive an ink.watch broadcast.
    expect(allFrames()).toEqual([]);
    wireCircleIt();
    layout.value = { mode: 2, items: [
      { id: first.item, appId: EDITOR_APP, viewId: "main", slot: "pane" },
      { id: second.item, appId: EDITOR_APP, viewId: "main", slot: "pane" },
    ] };
    focusedId.value = first.item;
    const retired = inkAtCaret("loop");
    expect(calls).toEqual([first]);
    expect(inkPrompt.value).toBeNull();

    labCircleIt.value = false;
    expect(inkPrompt.value).toBeNull();
    labCircleIt.value = true;
    focusedId.value = second.item;
    await inkAtCaret("loop");
    const current = inkPrompt.value;
    expect(current).toMatchObject({ state: "ask", title: "Pick this line?" });
    expect(current?.detail).toContain("Fresh fixture line");

    release({ output: { block: { id: "retired-line", label: "Retired fixture line", noun: "line" } } });
    await retired;
    expect(allFrames()).toEqual([]);
    expect(calls).toEqual(expected);
    expect(asked).toEqual([]);
    expect(inkUndoKept.value).toBeNull();
    expect(inkPrompt.value).toEqual(current);
  });

  it("does not revive a held caret prompt after Circle it restarts in the same Editor pane", async () => {
    const read = { item: "e1", name: "ink.at", args: { caret: true } };
    let release: (reply: FrameCommandReply) => void = () => {};
    const held = new Promise<FrameCommandReply>((resolve) => { release = resolve; });
    setInkDepsForTest({
      call: async (item, name, args) => {
        const next = { item, name, args };
        calls.push(next);
        expect(next).toEqual(read);
        expect(calls.length).toBeLessThanOrEqual(2);
        return calls.length === 1 ? held : { output: { block: { id: "fresh-line", label: "New fixture caret", noun: "line" } } };
      },
      frameAt: () => null,
      panes: () => [],
      nameOf: () => "Editor",
      openAgent: (prefill) => { asked.push(prefill); throw new Error("No Agent action expected"); },
    });
    setCableDepsForTest({
      call: async (item, name, args) => { calls.push({ item, name, args }); throw new Error("No cable action expected"); },
      now: () => clock,
      nameOf: (app) => app,
    });
    expect(allFrames()).toEqual([]);
    wireCircleIt();
    layout.value = { mode: 1, items: [{ id: read.item, appId: EDITOR_APP, viewId: "main", slot: "pane" }] };
    focusedId.value = read.item;
    const sameLayout = layout.value;
    const retired = inkAtCaret("loop");
    expect(calls).toEqual([read]);
    expect(inkPrompt.value).toBeNull();

    labCircleIt.value = false;
    expect(inkPrompt.value).toBeNull();
    labCircleIt.value = true;
    expect(focusedId.value).toBe(read.item);
    expect(layout.value).toBe(sameLayout);
    expect(calls).toEqual([read]);

    release({ output: { block: { id: "retired-line", label: "Old fixture caret", noun: "line" } } });
    await retired;
    expect(calls).toEqual([read]);
    expect(inkPrompt.value).toBeNull();

    await inkAtCaret("loop");
    expect(inkPrompt.value).toMatchObject({ state: "ask", title: "Pick this line?" });
    expect(inkPrompt.value?.detail).toContain("New fixture caret");
    expect(calls).toEqual([read, read]);
    expect(asked).toEqual([]);
    expect(allFrames()).toEqual([]);
    expect(inkUndoKept.value).toBeNull();
  });

  it("keeps a fresh typed Pick prompt when a loop read outlives its earlier Circle it visit", async () => {
    const point = { item: ED.item, name: "ink.at", args: { x: 200, y: 124 } };
    const caret = { item: ED.item, name: "ink.at", args: { caret: true } };
    const expected = [point, caret];
    let release: (reply: FrameCommandReply) => void = () => {};
    const held = new Promise<FrameCommandReply>((resolve) => { release = resolve; });
    setInkDepsForTest({
      call: async (item, name, args) => {
        const next = { item, name, args };
        calls.push(next);
        expect(next).toEqual(expected[calls.length - 1]);
        return calls.length === 1 ? held : { output: { block: { id: "typed-line", label: "Fresh typed fixture line", noun: "line" } } };
      },
      frameAt: (item) => item === ED.item ? { x: 0, y: 436 } : null,
      panes: () => [ED],
      nameOf: () => "Editor",
      openAgent: (prefill) => { asked.push(prefill); throw new Error("No Agent action expected"); },
    });
    setCableDepsForTest({
      call: async (item, name, args) => { calls.push({ item, name, args }); throw new Error("No cable action expected"); },
      now: () => clock,
      nameOf: (app) => app,
    });
    expect(allFrames()).toEqual([]);
    wireCircleIt();
    layout.value = { mode: 1, items: [{ id: ED.item, appId: EDITOR_APP, viewId: "main", slot: "pane" }] };
    focusedId.value = ED.item;
    const sameLayout = layout.value;

    // Read synthetic coordinates only; no pointer, bridge event or editor document is created.
    const retired = readInk(loop({ x: 200, y: 560 }));
    expect(calls).toEqual([point]);
    expect(inkPrompt.value).toBeNull();
    labCircleIt.value = false;
    expect(inkPrompt.value).toBeNull();
    labCircleIt.value = true;
    expect(layout.value).toBe(sameLayout);
    expect(focusedId.value).toBe(ED.item);

    await inkAtCaret("loop");
    expect(calls).toEqual(expected);
    const current = inkPrompt.value;
    expect(current).toMatchObject({ state: "ask", title: "Pick this line?" });
    expect(current?.detail).toContain("Fresh typed fixture line");

    release({ output: { block: { id: "old-loop-line", label: "Retired loop fixture line", noun: "line" } } });
    await retired;
    expect(calls).toEqual(expected);
    expect(asked).toEqual([]);
    expect(allFrames()).toEqual([]);
    expect(inkUndoKept.value).toBeNull();
    expect(inkPrompt.value).toEqual(current);
  });
});
