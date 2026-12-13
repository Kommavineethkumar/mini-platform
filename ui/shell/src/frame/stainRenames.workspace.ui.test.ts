// @vitest-environment happy-dom
// Stain (Labs), round one hundred and twenty-eight (round one hundred and twenty-two's gap): an Agent frame that stays open
// while the person switches workspace learns of it from the shell's `context {context}` message, not by getting ready again.
// Now, each time the window posts `context` to a ready Agent frame, it reads the Stain switch again and, with it on, tells that
// frame the kept renames of the message's workspace not told yet, oldest first, in the same `command labs.stain.moved {from,
// path, workspace}`, marking told only those a view answered it followed. Nothing with the switch off, nothing to another app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { noteStainMove, untoldStainMoves } from "../state/stainMoves";
import { broadcast, markReady, post, registerFrame } from "./bridge";
import { STAIN_MOVED_COMMAND, catchUpStainMovedOnSwitch, resetStainRenamesForTest, wireStainRenames } from "./stainRenames";

let labOn = true;
const settings = () => vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: labOn } : {}) as never);

const regs: { unregister(): void }[] = [];
beforeEach(() => { localStorage.clear(); labOn = true; });
afterEach(() => {
  regs.splice(0).forEach((r) => { r.unregister(); });
  resetStainRenamesForTest();
  localStorage.clear();
  vi.restoreAllMocks();
});
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

type Answer = Record<string, unknown> | null;
const FOLLOWED: Answer = { output: { followed: true } };
const NOT_HANDLED: Answer = { error: { code: "not_found", message: "This view does not handle \"labs.stain.moved\"." } };

/** A frame of `appId` bound to `workspace`: what it was posted. It answers each `labs.stain.moved` with `answer()`. */
const frame = (appId: string, itemId: string, workspace = "ws-b", ready = true, answer: () => Answer = () => FOLLOWED) => {
  const got: unknown[] = [];
  const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const win = { postMessage: (m: unknown) => {
    got.push(m);
    const { type, name, id } = m as { type?: unknown; name?: unknown; id?: unknown };
    const said = answer();
    if (said && type === "command" && name === STAIN_MOVED_COMMAND && typeof id === "string") setTimeout(() => { send({ type: "commandResult", re: id, ...said }); }, 0);
  } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {}, context: { workspace } });
  regs.push(r);
  if (ready) markReady(r.ctx);
  return { got, ctx: r.ctx, unregister: () => { r.unregister(); } };
};
const moved = (got: unknown[]) => got
  .filter((m) => (m as { type?: unknown }).type === "command" && (m as { name?: unknown }).name === STAIN_MOVED_COMMAND)
  .map((m) => (m as { args: unknown }).args);
const args = (from: string, path: string, workspace = "ws-a") => ({ from, path, workspace });
/** Keep a rename as the window does when no Agent view heard it (nothing told). */
const keep = (workspace: string, from: string, to: string, at: number) => noteStainMove({ workspace, from, to }, async () => true, () => at);
/** The shell's own switch: `context` to the ready frames, as state/store.ts posts it. */
const switchTo = (workspace: string) => { broadcast({ type: "context", context: { workspace } }); };

describe("an Agent view whose workspace changes after it got ready", () => {
  it("is told, on the switch, the untold renames of the new workspace, oldest first, once, paths only", async () => {
    settings();
    wireStainRenames();
    const agent = frame(AGENT_APP, "agent-1", "ws-b");
    const notes = frame("dev.mini.notes", "notes-1", "ws-b");
    await flush();
    expect(moved(agent.got)).toEqual([]);
    const now = Date.now();
    await keep("ws-a", "docs/refund.md", "docs/refund-v2.md", now - 3);
    await keep("ws-a", "docs/refund-v2.md", "papers/refund-final.md", now - 2);
    await keep("ws-c", "x.md", "y.md", now - 1);
    switchTo("ws-a");
    await flush();
    expect(moved(agent.got)).toEqual([args("docs/refund.md", "docs/refund-v2.md"), args("docs/refund-v2.md", "papers/refund-final.md")]);
    expect(Object.keys((moved(agent.got)[0] ?? {}) as object).sort()).toEqual(["from", "path", "workspace"]);
    expect(moved(notes.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
    expect(untoldStainMoves("ws-c")).toHaveLength(1);
    // Switching to it again tells nothing new; another workspace tells its own.
    switchTo("ws-a");
    await flush();
    expect(moved(agent.got)).toHaveLength(2);
    switchTo("ws-c");
    await flush();
    expect(moved(agent.got).slice(2)).toEqual([args("x.md", "y.md", "ws-c")]);
    expect(untoldStainMoves("ws-c")).toEqual([]);
  });

  it("marks told only what a chat followed: a view that is not a chat leaves them for the next", async () => {
    settings();
    wireStainRenames();
    const stream = frame(AGENT_APP, "agent-stream", "ws-b", true, () => NOT_HANDLED);
    const plan = frame(AGENT_APP, "agent-plan", "ws-b", true, () => ({ output: { followed: false } }));
    await flush();
    const now = Date.now();
    await keep("ws-a", "a.md", "b.md", now - 2);
    switchTo("ws-a");
    await flush();
    expect(moved(stream.got)).toEqual([args("a.md", "b.md")]);
    expect(moved(plan.got)).toEqual([args("a.md", "b.md")]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    let follows = false;
    const chat = frame(AGENT_APP, "agent-chat", "ws-b", true, () => (follows ? FOLLOWED : { output: { followed: false } }));
    await flush();
    expect(moved(chat.got)).toEqual([]);
    follows = true;
    switchTo("ws-a");
    await flush();
    expect(moved(chat.got)).toEqual([args("a.md", "b.md")]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
  });

  it("tells nothing with the switch off, then tells them on the next switch once it is on", async () => {
    labOn = false;
    settings();
    wireStainRenames();
    const agent = frame(AGENT_APP, "agent-1", "ws-b");
    await flush();
    await keep("ws-a", "a.md", "b.md", Date.now());
    switchTo("ws-a");
    await flush();
    expect(moved(agent.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    labOn = true;
    switchTo("ws-a");
    await flush();
    expect(moved(agent.got)).toEqual([args("a.md", "b.md")]);
  });

  it("tells nothing for a context with no workspace, to a frame not ready or closed, to another app, or when not wired", async () => {
    settings();
    const agent = frame(AGENT_APP, "agent-1", "ws-b");
    await keep("ws-a", "a.md", "b.md", Date.now());
    // Not wired: the switch tells nothing.
    switchTo("ws-a");
    await flush();
    expect(moved(agent.got)).toEqual([]);
    const on = async () => true;
    expect(await catchUpStainMovedOnSwitch(agent.ctx, {}, on)).toBe(0);
    expect(await catchUpStainMovedOnSwitch(agent.ctx, null, on)).toBe(0);
    expect(await catchUpStainMovedOnSwitch(agent.ctx, { workspace: 7 }, on)).toBe(0);
    expect(await catchUpStainMovedOnSwitch(agent.ctx, { workspace: "" }, on)).toBe(0);
    const files = frame("dev.mini.files", "files-1", "ws-b");
    expect(await catchUpStainMovedOnSwitch(files.ctx, { workspace: "ws-a" }, on)).toBe(0);
    const loading = frame(AGENT_APP, "agent-loading", "ws-b", false);
    expect(await catchUpStainMovedOnSwitch(loading.ctx, { workspace: "ws-a" }, on)).toBe(0);
    // Closed while the switch was read.
    const closing = frame(AGENT_APP, "agent-closing", "ws-b");
    const told = catchUpStainMovedOnSwitch(closing.ctx, { workspace: "ws-a" }, async () => { closing.unregister(); return true; });
    expect(await told).toBe(0);
    // The switch cannot be read.
    expect(await catchUpStainMovedOnSwitch(agent.ctx, { workspace: "ws-a" }, async () => { throw new Error("no"); })).toBe(0);
    expect(moved(agent.got)).toEqual([]);
    expect(moved(files.got)).toEqual([]);
    expect(moved(loading.got)).toEqual([]);
    expect(moved(closing.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    // Wired, a `context` posted to a frame not ready (as `broadcast` never does) still tells nothing.
    wireStainRenames();
    post(loading.ctx, { type: "context", context: { workspace: "ws-a" } });
    await flush();
    expect(moved(loading.got)).toEqual([]);
    // Once wired, the ready one is told on the switch.
    switchTo("ws-a");
    await flush();
    expect(moved(agent.got)).toEqual([args("a.md", "b.md")]);
  });
});
