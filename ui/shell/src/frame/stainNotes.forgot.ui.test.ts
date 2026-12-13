// @vitest-environment happy-dom
// Stain (labs, round one hundred and one): the Agent's memory sheet forgets a value it put into Mini in its own storage
// (apps/agent/src/ui/StainWritten.tsx) and its frame posts `stain.forgot`, which carries nothing. Heard only from an Agent
// frame, it makes the Notes and Editor relays ask the Agent again, so the value's marks leave the open note and file at once.
// It can only make them read again: the switch is read as before, and with the lab off nothing is asked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke } };
});
const labOnNow = vi.hoisted(() => ({ on: true }));
vi.mock("../state/labs", async (orig) => {
  const m = await orig<typeof import("../state/labs")>();
  return { ...m, readLab: vi.fn(async () => labOnNow.on) };
});

import { markReady, registerFrame, type FrameCtx } from "./bridge";
import { NOTES_APP } from "./kinNotes";
import { FORGOT_HEARD_MS, STAIN_COMMAND, STAIN_EDITOR_APP, STAIN_NOTES_ACTION, createStainForgotHeard, resetStainNotesForTest, wireStainNotes, type NoteStain } from "./stainNotes";
import { AGENT_APP } from "../state/labs";

const SITE = "harbourferries.example";
const ADDR = { value: "pay@harbourferries.example", origin: SITE };
const LINK = { value: "https://harbourferries.example/pay", origin: SITE };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const flush = async () => { for (let i = 0; i < 6; i++) await wait(0); };
/** Past the gathering of `stain.forgot` messages, then the relays' asks. */
const settle = async () => { await wait(FORGOT_HEARD_MS + 20); await flush(); };

describe("createStainForgotHeard", () => {
  const fakeTimers = () => {
    const pending = new Map<number, () => void>();
    let n = 0;
    return {
      setTimer: (fn: () => void) => { pending.set(++n, fn); return n; },
      clearTimer: (t: unknown) => { pending.delete(t as number); },
      run: () => { const fns = [...pending.values()]; pending.clear(); for (const fn of fns) fn(); },
      size: () => pending.size,
    };
  };

  it("is heard only from an Agent frame", () => {
    const t = fakeTimers();
    const tell = vi.fn();
    const f = createStainForgotHeard({ tell, setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(f.heard({ appId: NOTES_APP })).toBe(false);
    expect(f.heard({ appId: STAIN_EDITOR_APP })).toBe(false);
    expect(f.heard({ appId: "dev.mini.browser" })).toBe(false);
    expect(t.size()).toBe(0);
    expect(f.heard({ appId: AGENT_APP })).toBe(true);
    expect(tell).not.toHaveBeenCalled();
    t.run();
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it("gathers a burst into one tell, and stop drops a pending one", () => {
    const t = fakeTimers();
    const tell = vi.fn();
    const f = createStainForgotHeard({ tell, setTimer: t.setTimer, clearTimer: t.clearTimer });
    f.heard({ appId: AGENT_APP });
    f.heard({ appId: AGENT_APP });
    f.heard({ appId: AGENT_APP });
    expect(t.size()).toBe(1);
    t.run();
    expect(tell).toHaveBeenCalledTimes(1);
    f.heard({ appId: AGENT_APP });
    f.stop();
    t.run();
    expect(tell).toHaveBeenCalledTimes(1);
  });
});

describe("wired to the bridge", () => {
  const regs: { unregister(): void }[] = [];
  let answer: Record<string, NoteStain[]>;
  beforeEach(() => {
    answer = { notes: [ADDR, LINK], editor: [ADDR] };
    invoke.mockImplementation(async (req: { input: { app?: string } }) => ({ status: "ok", output: { values: answer[req.input.app ?? "notes"] } }));
  });
  afterEach(() => {
    regs.splice(0).forEach((r) => { r.unregister(); });
    resetStainNotesForTest();
    invoke.mockReset();
    labOnNow.on = true;
  });

  const frame = (appId: string) => {
    const got: Record<string, unknown>[] = [];
    const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
    const reg = registerFrame({ itemId: `${appId}-${regs.length}`, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    regs.push(reg);
    markReady(reg.ctx);
    const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
    const heard = () => got.filter((m) => m.type === "command" && m.name === STAIN_COMMAND).map((m) => m.args);
    return { ctx: reg.ctx as FrameCtx, say, heard, got };
  };
  const asks = () => invoke.mock.calls.filter(([r]) => (r as { action: string }).action === STAIN_NOTES_ACTION).length;

  it("the Agent's word makes both relays ask again, so the forgotten value leaves the open note and file", async () => {
    wireStainNotes();
    const notes = frame(NOTES_APP);
    const editor = frame(STAIN_EDITOR_APP);
    const agent = frame(AGENT_APP);
    await flush();
    expect(notes.heard()).toEqual([{ on: true, values: [ADDR, LINK] }]);
    expect(editor.heard()).toEqual([{ on: true, values: [ADDR] }]);
    expect(asks()).toBe(2);
    // The memory sheet forgot the address in the Agent's own storage.
    answer = { notes: [LINK], editor: [] };
    agent.say({ type: "stain.forgot" });
    await settle();
    expect(asks()).toBe(4);
    expect(notes.heard().at(-1)).toEqual({ on: true, values: [LINK] });
    expect(editor.heard().at(-1)).toEqual({ on: true, values: [] });
    // The Agent's frame is told nothing back.
    expect(agent.got.filter((m) => m.type === "command" && m.name === STAIN_COMMAND)).toEqual([]);
  });

  it("a burst of words asks once per relay", async () => {
    wireStainNotes();
    frame(NOTES_APP);
    frame(STAIN_EDITOR_APP);
    const agent = frame(AGENT_APP);
    await flush();
    agent.say({ type: "stain.forgot" });
    agent.say({ type: "stain.forgot" });
    agent.say({ type: "stain.forgot" });
    await settle();
    expect(asks()).toBe(4);
  });

  it("is ignored from any other app, Notes and the Editor included", async () => {
    wireStainNotes();
    const notes = frame(NOTES_APP);
    const editor = frame(STAIN_EDITOR_APP);
    const browser = frame("dev.mini.browser");
    await flush();
    answer = { notes: [], editor: [] };
    browser.say({ type: "stain.forgot" });
    notes.say({ type: "stain.forgot" });
    editor.say({ type: "stain.forgot" });
    await settle();
    expect(asks()).toBe(2);
    expect(notes.heard()).toEqual([{ on: true, values: [ADDR, LINK] }]);
  });

  it("asks nothing with the lab off, and nothing while no note or file is open", async () => {
    labOnNow.on = false;
    wireStainNotes();
    const notes = frame(NOTES_APP);
    const agent = frame(AGENT_APP);
    await flush();
    agent.say({ type: "stain.forgot" });
    await settle();
    expect(invoke).not.toHaveBeenCalled();
    expect(notes.heard()).toEqual([]);

    // The lab on, but only the Agent open: the relays have no frame to tell, so they ask nothing.
    regs.splice(0).forEach((r) => { r.unregister(); });
    resetStainNotesForTest();
    labOnNow.on = true;
    wireStainNotes();
    const alone = frame(AGENT_APP);
    await flush();
    alone.say({ type: "stain.forgot" });
    await settle();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a word still waiting when the relay is reset asks nothing", async () => {
    wireStainNotes();
    frame(NOTES_APP);
    const agent = frame(AGENT_APP);
    await flush();
    expect(asks()).toBe(1);
    agent.say({ type: "stain.forgot" });
    resetStainNotesForTest();
    await settle();
    expect(asks()).toBe(1);
  });
});
