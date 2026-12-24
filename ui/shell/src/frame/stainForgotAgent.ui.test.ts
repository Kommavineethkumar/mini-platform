// @vitest-environment happy-dom
// Stain (labs, round one hundred and ninety-four): a Forget, Forget all, Forget this value or an Undo of one that went through in
// What Stain kept tells the Agent's ready frames in this window `command labs.stain.forgot {}`, which carries nothing, so the
// Agent's own memory sheet reads its list again at once. Gathered so a burst tells once, only with the Stain switch read again
// and on, never for the Agent's own memory sheet's word (`stain.forgot`), and to no other app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke } };
});
const labOnNow = vi.hoisted(() => ({ on: true }));
const readLab = vi.hoisted(() => vi.fn(async () => labOnNow.on));
vi.mock("../state/labs", async (orig) => {
  const m = await orig<typeof import("../state/labs")>();
  return { ...m, readLab };
});

import { markReady, registerFrame, type FrameCtx } from "./bridge";
import { NOTES_APP } from "./kinNotes";
import { FORGOT_HEARD_MS, resetStainNotesForTest, wireStainNotes } from "./stainNotes";
import { STAIN_FORGOT_COMMAND, createStainForgotAgent, resetStainForgotAgentForTest, stainForgotCommand, wireStainForgotAgent } from "./stainForgotAgent";
import { AGENT_APP } from "../state/labs";
import { forgetAllMarksThenTell, forgetMarkThenTell, forgetValueMarks, restoreValueMarks, stainForgot } from "../state/stainKeptAsk";

const SITE = "harbourferries.example";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const flush = async () => { for (let i = 0; i < 6; i++) await wait(0); };
const settle = async () => { await wait(FORGOT_HEARD_MS + 20); await flush(); };

describe("createStainForgotAgent", () => {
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
  const ctx = (appId: string) => ({ appId, ready: true } as unknown as FrameCtx);

  it("the command carries its name and nothing else", () => {
    expect(stainForgotCommand()).toEqual({ type: "command", name: "labs.stain.forgot", args: {} });
    expect(STAIN_FORGOT_COMMAND).toBe("labs.stain.forgot");
  });

  it("hears only the sheet's word, gathers a burst, and tells each Agent frame once with the switch on", async () => {
    const t = fakeTimers();
    const posted: [FrameCtx, unknown][] = [];
    const a = ctx(AGENT_APP);
    const b = ctx(AGENT_APP);
    const readOn = vi.fn(async () => true);
    const f = createStainForgotAgent({ readOn, agents: () => [a, b], post: (c, m) => { posted.push([c, m]); }, setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(f.heard("agent")).toBe(false);
    expect(t.size()).toBe(0);
    expect(f.heard("sheet")).toBe(true);
    expect(f.heard("sheet")).toBe(true);
    expect(t.size()).toBe(1);
    expect(posted).toEqual([]);
    t.run();
    await flush();
    expect(readOn).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([[a, stainForgotCommand()], [b, stainForgotCommand()]]);
  });

  it("tells nothing with the switch off or unreadable, reads nothing with no Agent frame, and stop drops a pending tell", async () => {
    const t = fakeTimers();
    const post = vi.fn();
    let on: boolean | "throw" = false;
    const readOn = vi.fn(async () => { if (on === "throw") throw new Error("no"); return on; });
    let agents: FrameCtx[] = [ctx(AGENT_APP)];
    const f = createStainForgotAgent({ readOn, agents: () => agents, post, setTimer: t.setTimer, clearTimer: t.clearTimer });
    f.heard("sheet");
    t.run();
    await flush();
    on = "throw";
    f.heard("sheet");
    t.run();
    await flush();
    expect(readOn).toHaveBeenCalledTimes(2);
    expect(post).not.toHaveBeenCalled();
    on = true;
    agents = [];
    f.heard("sheet");
    t.run();
    await flush();
    expect(readOn).toHaveBeenCalledTimes(2);
    agents = [ctx(AGENT_APP)];
    f.heard("sheet");
    f.stop();
    t.run();
    await flush();
    expect(post).not.toHaveBeenCalled();
    expect(f.heard("sheet")).toBe(false);
  });
});

describe("wired to the bridge", () => {
  const regs: { unregister(): void }[] = [];
  beforeEach(() => {
    invoke.mockImplementation(async (req: { action: string }) => {
      if (req.action === "agent.stain.carried.forget.v1") return { status: "ok", output: { forgot: 1, undo: "stu_0123456789abcdef01234567" } };
      if (req.action === "agent.stain.carried.restore.v1") return { status: "ok", output: { restored: 1 } };
      return { status: "ok", output: { values: [] } };
    });
  });
  afterEach(() => {
    regs.splice(0).forEach((r) => { r.unregister(); });
    resetStainForgotAgentForTest();
    resetStainNotesForTest();
    invoke.mockReset();
    readLab.mockClear();
    labOnNow.on = true;
  });

  const frame = (appId: string, ready = true) => {
    const got: Record<string, unknown>[] = [];
    const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
    const reg = registerFrame({ itemId: `${appId}-${regs.length}`, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    regs.push(reg);
    if (ready) markReady(reg.ctx);
    const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
    const told = () => got.filter((m) => m.type === "command" && m.name === STAIN_FORGOT_COMMAND);
    return { ctx: reg.ctx, say, told, got };
  };

  it("each Forget and Undo in What Mini kept from web pages tells every ready Agent frame, and no other app", async () => {
    wireStainForgotAgent();
    wireStainForgotAgent();
    const agent = frame(AGENT_APP);
    const other = frame(AGENT_APP);
    const cold = frame(AGENT_APP, false);
    const notes = frame(NOTES_APP);
    await forgetMarkThenTell("refunds@harbourferries.example", SITE);
    await settle();
    expect(agent.told()).toEqual([{ mini: 1, type: "command", name: STAIN_FORGOT_COMMAND, args: {} }]);
    expect(other.told()).toHaveLength(1);
    expect(cold.got).toEqual([]);
    expect(notes.told()).toEqual([]);
    await forgetAllMarksThenTell();
    await settle();
    expect(await forgetValueMarks("refunds@harbourferries.example", SITE, async () => true)).toEqual({ undo: "stu_0123456789abcdef01234567" });
    await settle();
    expect(await restoreValueMarks("stu_0123456789abcdef01234567", async () => true)).toBe("back");
    await settle();
    expect(agent.told()).toHaveLength(4);
  });

  it("a burst tells once, and the switch is read again before telling", async () => {
    wireStainForgotAgent();
    const agent = frame(AGENT_APP);
    stainForgot();
    stainForgot();
    stainForgot();
    await settle();
    expect(agent.told()).toHaveLength(1);
    expect(readLab).toHaveBeenCalledTimes(1);
  });

  it("the Agent's own memory sheet's word is never told back to the Agent's frames, while the relays still hear it", async () => {
    wireStainNotes();
    wireStainForgotAgent();
    const agent = frame(AGENT_APP);
    frame(NOTES_APP);
    await flush();
    const asked = invoke.mock.calls.length;
    agent.say({ type: "stain.forgot" });
    await settle();
    expect(invoke.mock.calls.length).toBeGreaterThan(asked);
    expect(agent.told()).toEqual([]);
  });

  it("tells nothing with the switch off, and nothing once reset", async () => {
    labOnNow.on = false;
    wireStainForgotAgent();
    const agent = frame(AGENT_APP);
    stainForgot();
    await settle();
    expect(agent.told()).toEqual([]);
    labOnNow.on = true;
    stainForgot();
    resetStainForgotAgentForTest();
    await settle();
    stainForgot();
    await settle();
    expect(agent.told()).toEqual([]);
  });
});
