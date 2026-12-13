// @vitest-environment happy-dom
// Stain (Labs), round one hundred and thirty-one (round one hundred and twenty-two's gap): a rename heard in another of Mini's
// windows. Every shell window shares one local storage, so a rename kept in another window is already in this window's record;
// the browser tells this window by a `storage` event on `STAIN_MOVES_KEY`. Now, with the Stain switch read again and on, this
// window tells each of its ready Agent frames the kept renames of that frame's workspace not told yet and not asked of that
// frame yet, oldest first, in the same `command labs.stain.moved {from, path, workspace}`, marking told only those a view
// answered it followed (and nothing when it skipped an earlier untold one). Nothing with the switch off or to another app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { STAIN_MOVES_KEY, dropStainMoves, keptStainMoves, noteStainMove, untoldStainMoves } from "../state/stainMoves";
import { broadcast, markReady, registerFrame } from "./bridge";
import { STAIN_MOVED_COMMAND, resetStainRenamesForTest, tellStainMovedFromOtherWindow, wireStainRenames } from "./stainRenames";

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
const NOT_FOLLOWED: Answer = { output: { followed: false } };

/** A frame of `appId` bound to `workspace`: what it was posted. It answers each `labs.stain.moved` with `answer(args)`. */
const frame = (appId: string, itemId: string, workspace = "ws-a", ready = true, answer: (args: { from?: string }) => Answer = () => FOLLOWED) => {
  const got: unknown[] = [];
  const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const win = { postMessage: (m: unknown) => {
    got.push(m);
    const { type, name, id, args } = m as { type?: unknown; name?: unknown; id?: unknown; args?: { from?: string } };
    const said = answer(args ?? {});
    if (said && type === "command" && name === STAIN_MOVED_COMMAND && typeof id === "string") setTimeout(() => { send({ type: "commandResult", re: id, ...said }); }, 0);
  } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {}, context: { workspace } });
  regs.push(r);
  if (ready) markReady(r.ctx);
  return { got, ctx: r.ctx };
};
const moved = (got: unknown[]) => got
  .filter((m) => (m as { type?: unknown }).type === "command" && (m as { name?: unknown }).name === STAIN_MOVED_COMMAND)
  .map((m) => (m as { args: unknown }).args);
const args = (from: string, path: string, workspace = "ws-a") => ({ from, path, workspace });

/** Another window keeps a rename: it lands in the shared local storage, and this window hears the `storage` event. */
const keepElsewhere = async (workspace: string, from: string, to: string, at: number) => {
  const oldValue = localStorage.getItem(STAIN_MOVES_KEY);
  await noteStainMove({ workspace, from, to }, async () => true, () => at);
  window.dispatchEvent(new StorageEvent("storage", { key: STAIN_MOVES_KEY, oldValue, newValue: localStorage.getItem(STAIN_MOVES_KEY) }));
};
/** Another window wrote the record again (a told mark, say) without adding a rename. */
const touchedElsewhere = () => { window.dispatchEvent(new StorageEvent("storage", { key: STAIN_MOVES_KEY, newValue: localStorage.getItem(STAIN_MOVES_KEY) })); };

describe("a rename kept in another of Mini's windows", () => {
  it("is told to this window's ready Agent chat, oldest first, paths only, and marked told on its answer", async () => {
    settings();
    wireStainRenames();
    const agent = frame(AGENT_APP, "agent-1", "ws-a");
    const notes = frame("dev.mini.notes", "notes-1", "ws-a");
    await flush();
    const now = Date.now();
    await keepElsewhere("ws-a", "docs/refund.md", "docs/refund-v2.md", now - 2);
    await flush();
    expect(moved(agent.got)).toEqual([args("docs/refund.md", "docs/refund-v2.md")]);
    expect(Object.keys((moved(agent.got)[0] ?? {}) as object).sort()).toEqual(["from", "path", "workspace"]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
    await keepElsewhere("ws-a", "docs/refund-v2.md", "papers/refund-final.md", now - 1);
    await flush();
    expect(moved(agent.got)).toEqual([args("docs/refund.md", "docs/refund-v2.md"), args("docs/refund-v2.md", "papers/refund-final.md")]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
    expect(moved(notes.got)).toEqual([]);
  });

  it("tells the same rename to one frame once, however often the other window writes the record", async () => {
    settings();
    wireStainRenames();
    let follows = false;
    const agent = frame(AGENT_APP, "agent-1", "ws-a", true, () => (follows ? FOLLOWED : NOT_FOLLOWED));
    await flush();
    await keepElsewhere("ws-a", "a.md", "b.md", Date.now() - 2);
    await flush();
    expect(moved(agent.got)).toEqual([args("a.md", "b.md")]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    touchedElsewhere();
    touchedElsewhere();
    await flush();
    expect(moved(agent.got)).toHaveLength(1);
    // A new rename tells only the new one; an earlier one this frame was asked and did not follow is skipped, so nothing is
    // marked: the later one is never marked told before the earlier.
    follows = true;
    await keepElsewhere("ws-a", "c.md", "d.md", Date.now() - 1);
    await flush();
    expect(moved(agent.got)).toEqual([args("a.md", "b.md"), args("c.md", "d.md")]);
    expect(untoldStainMoves("ws-a").map((m) => m.from)).toEqual(["a.md", "c.md"]);
    // A view that gets ready (a reload) starts afresh and hears both, oldest first, and marks them.
    markReady(agent.ctx);
    await flush();
    expect(moved(agent.got).slice(2)).toEqual([args("a.md", "b.md"), args("c.md", "d.md")]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
  });

  it("tells each frame its own workspace's renames: another workspace's wait for a switch, which is not told again", async () => {
    settings();
    wireStainRenames();
    const agent = frame(AGENT_APP, "agent-1", "ws-b");
    await flush();
    await keepElsewhere("ws-a", "a.md", "b.md", Date.now() - 1);
    await flush();
    expect(moved(agent.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    broadcast({ type: "context", context: { workspace: "ws-a" } });
    await flush();
    expect(moved(agent.got)).toEqual([args("a.md", "b.md")]);
    touchedElsewhere();
    await flush();
    expect(moved(agent.got)).toHaveLength(1);
    // After the switch the frame is in ws-a: a new rename there is told live.
    await keepElsewhere("ws-a", "b.md", "c.md", Date.now());
    await flush();
    expect(moved(agent.got).slice(1)).toEqual([args("b.md", "c.md")]);
  });

  it("leaves a rename no view here followed for a chat opened later", async () => {
    settings();
    wireStainRenames();
    const stream = frame(AGENT_APP, "agent-stream", "ws-a", true, () => ({ error: { code: "not_found", message: "no" } }));
    await flush();
    await keepElsewhere("ws-a", "a.md", "b.md", Date.now());
    await flush();
    expect(moved(stream.got)).toEqual([args("a.md", "b.md")]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    const chat = frame(AGENT_APP, "agent-chat", "ws-a");
    await flush();
    expect(moved(chat.got)).toEqual([args("a.md", "b.md")]);
    expect(moved(stream.got)).toHaveLength(1);
    expect(untoldStainMoves("ws-a")).toEqual([]);
  });

  it("tells nothing with the switch off, for another key, a removed record, no ready Agent frame, or once unwired", async () => {
    labOn = false;
    const spy = settings();
    wireStainRenames();
    const loading = frame(AGENT_APP, "agent-loading", "ws-a", false);
    await keepElsewhere("ws-a", "a.md", "b.md", Date.now() - 2);
    await flush();
    // No ready Agent frame: the switch is not even read.
    expect(spy).not.toHaveBeenCalled();
    const agent = frame(AGENT_APP, "agent-1", "ws-a");
    await flush();
    touchedElsewhere();
    await flush();
    expect(moved(agent.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    labOn = true;
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.other.v1", newValue: "{}" }));
    dropStainMoves();
    window.dispatchEvent(new StorageEvent("storage", { key: STAIN_MOVES_KEY, newValue: null }));
    await flush();
    expect(moved(agent.got)).toEqual([]);
    expect(moved(loading.got)).toEqual([]);
    expect(keptStainMoves()).toEqual([]);
    // Unwired: a rename kept elsewhere tells nothing here.
    resetStainRenamesForTest();
    await keepElsewhere("ws-a", "c.md", "d.md", Date.now());
    await flush();
    expect(moved(agent.got)).toEqual([]);
    // The switch cannot be read: nothing.
    expect(await tellStainMovedFromOtherWindow(async () => { throw new Error("no"); })).toBe(0);
    expect(await tellStainMovedFromOtherWindow(async () => false)).toBe(0);
    expect(moved(agent.got)).toEqual([]);
  });
});
