// @vitest-environment happy-dom
// Stain (Labs), round one hundred and twenty-two (round one hundred and thirteen's gap): a rename Mini's window kept while no
// Agent view was open reached no Agent. Now each kept rename is marked once an Agent frame was told it, and an Agent frame that
// gets ready later is told, with the switch read again and on, the kept renames of its own workspace not told yet, oldest
// first, in the same `command labs.stain.moved {from, path, workspace}`. A live rename first tells any earlier one of its
// workspace still untold. Nothing with the switch off, nothing to another app, paths only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { STAIN_MOVES_KEY, keptStainMoves, markStainMovesTold, noteStainMove, readStainMoves, untoldStainMoves } from "../state/stainMoves";
import { markReady, registerFrame } from "./bridge";
import { FILES_APP } from "./kinMoves";
import { STAIN_MOVED_ANSWER_MS, STAIN_MOVED_COMMAND, catchUpStainMoved, resetStainRenamesForTest, stainMovedFollowed, wireStainRenames } from "./stainRenames";

const NOW = Date.now();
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

/**
 * A frame of `appId`: what it was posted, a way to send from it, and to make it ready (again, as a reload does). It answers each
 * `labs.stain.moved` it is asked with `answer` (round one hundred and twenty-five: a chat view answers `{followed: true}`), as
 * the SDK does with `commandResult`; `answer` null answers nothing.
 */
type Answer = Record<string, unknown> | null;
const frame = (appId: string, itemId: string, workspace: string | null = "ws-a", ready = true, answer: Answer | ((args: unknown) => Answer) = { output: { followed: true } }) => {
  const got: unknown[] = [];
  const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const win = { postMessage: (m: unknown) => {
    got.push(m);
    const { type, name, id } = m as { type?: unknown; name?: unknown; id?: unknown };
    const said = typeof answer === "function" ? answer((m as { args?: unknown }).args) : answer;
    if (said && type === "command" && name === STAIN_MOVED_COMMAND && typeof id === "string") setTimeout(() => { send({ type: "commandResult", re: id, ...said }); }, 0);
  } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {}, ...(workspace ? { context: { workspace } } : {}) });
  regs.push(r);
  const makeReady = () => { r.ctx.ready = false; markReady(r.ctx); };
  if (ready) makeReady();
  return { got, send, ctx: r.ctx, makeReady, unregister: () => { r.unregister(); } };
};
const moved = (got: unknown[]) => got
  .filter((m) => (m as { type?: unknown }).type === "command" && (m as { name?: unknown }).name === STAIN_MOVED_COMMAND)
  .map((m) => (m as { args: unknown }).args);
const args = (from: string, path: string, workspace = "ws-a") => ({ from, path, workspace });

describe("the told mark on a kept rename", () => {
  it("reads back only a true told, keeps it through a later keep, and marks only the renames named", async () => {
    const raw = JSON.stringify({ v: 1, moves: [
      { workspace: "ws-a", from: "a.md", to: "b.md", at: NOW - 3, told: true },
      { workspace: "ws-a", from: "b.md", to: "c.md", at: NOW - 2, told: "yes" },
      { workspace: "ws-b", from: "x.md", to: "y.md", at: NOW - 1 },
    ] });
    expect(readStainMoves(raw, NOW)).toEqual([
      { workspace: "ws-a", from: "a.md", to: "b.md", at: NOW - 3, told: true },
      { workspace: "ws-a", from: "b.md", to: "c.md", at: NOW - 2 },
      { workspace: "ws-b", from: "x.md", to: "y.md", at: NOW - 1 },
    ]);
    localStorage.setItem(STAIN_MOVES_KEY, raw);
    expect(untoldStainMoves("ws-a", NOW).map((m) => m.from)).toEqual(["b.md"]);
    expect(await noteStainMove({ workspace: "ws-a", from: "c.md", to: "d.md" }, async () => true, () => NOW)).toBe(true);
    expect(keptStainMoves(NOW).filter((m) => m.told).map((m) => m.from)).toEqual(["a.md"]);
    markStainMovesTold(untoldStainMoves("ws-a", NOW).slice(0, 1), NOW);
    expect(untoldStainMoves("ws-a", NOW).map((m) => m.from)).toEqual(["c.md"]);
    expect(untoldStainMoves("ws-b", NOW).map((m) => m.from)).toEqual(["x.md"]);
    // A rename no longer kept is not added back by a mark.
    markStainMovesTold([{ workspace: "ws-z", from: "p.md", to: "q.md", at: NOW, told: true }], NOW);
    expect(keptStainMoves(NOW).some((m) => m.workspace === "ws-z")).toBe(false);
  });
});

describe("an Agent view opened later hears the renames it missed", () => {
  it("renames kept with no Agent view open are told, oldest first, to the next one of their workspace, once", async () => {
    settings();
    wireStainRenames();
    const files = frame(FILES_APP, "files-1");
    files.send({ type: "files.moved", from: "docs/refund.md", to: "docs/refund-v2.md" });
    await flush();
    files.send({ type: "files.moved", from: "docs/refund-v2.md", to: "papers/refund-final.md" });
    await flush();
    expect(untoldStainMoves("ws-a")).toHaveLength(2);
    const notes = frame("dev.mini.notes", "notes-1");
    const agent = frame(AGENT_APP, "agent-1");
    await flush();
    expect(moved(agent.got)).toEqual([args("docs/refund.md", "docs/refund-v2.md"), args("docs/refund-v2.md", "papers/refund-final.md")]);
    expect(Object.keys((moved(agent.got)[0] ?? {}) as object).sort()).toEqual(["from", "path", "workspace"]);
    expect(moved(notes.got)).toEqual([]);
    expect(moved(files.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
    // A second view, or the same one reloaded, is told nothing again.
    const agent2 = frame(AGENT_APP, "agent-2");
    agent.makeReady();
    await flush();
    expect(moved(agent2.got)).toEqual([]);
    expect(moved(agent.got)).toHaveLength(2);
  });

  it("a view of another workspace is told only its own; the first view of that workspace gets the rest", async () => {
    settings();
    wireStainRenames();
    const files = frame(FILES_APP, "files-1", "ws-a");
    files.send({ type: "files.moved", from: "a.md", to: "b.md" });
    await flush();
    const other = frame(AGENT_APP, "agent-b", "ws-b");
    const none = frame(AGENT_APP, "agent-none", null);
    await flush();
    expect(moved(other.got)).toEqual([]);
    expect(moved(none.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    const mine = frame(AGENT_APP, "agent-a", "ws-a");
    await flush();
    expect(moved(mine.got)).toEqual([args("a.md", "b.md")]);
  });

  it("a live rename tells first an earlier one of its workspace still untold, so the Agent hears them in order", async () => {
    settings();
    wireStainRenames();
    const files = frame(FILES_APP, "files-1", "ws-a");
    files.send({ type: "files.moved", from: "a.md", to: "b.md" });
    await flush();
    const other = frame(AGENT_APP, "agent-b", "ws-b");
    await flush();
    expect(moved(other.got)).toEqual([]);
    files.send({ type: "files.moved", from: "b.md", to: "c.md" });
    await flush();
    expect(moved(other.got)).toEqual([args("a.md", "b.md"), args("b.md", "c.md")]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
    files.send({ type: "files.moved", from: "c.md", to: "d.md" });
    await flush();
    expect(moved(other.got)).toEqual([args("a.md", "b.md"), args("b.md", "c.md"), args("c.md", "d.md")]);
  });

  it("with the switch off when the view gets ready nothing is told or marked; on again, its reload hears them", async () => {
    settings();
    wireStainRenames();
    frame(FILES_APP, "files-1").send({ type: "files.moved", from: "a.md", to: "b.md" });
    await flush();
    labOn = false;
    const agent = frame(AGENT_APP, "agent-1");
    await flush();
    expect(moved(agent.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    labOn = true;
    agent.makeReady();
    await flush();
    expect(moved(agent.got)).toEqual([args("a.md", "b.md")]);
  });

  it("tells nothing to another app, to a view closed before the switch was read, or when the switch cannot be read", async () => {
    await noteStainMove({ workspace: "ws-a", from: "a.md", to: "b.md" }, async () => true);
    const editor = frame("dev.mini.editor", "editor-1", "ws-a", false);
    expect(await catchUpStainMoved(editor.ctx, async () => true)).toBe(0);
    const agent = frame(AGENT_APP, "agent-1", "ws-a");
    let release: (on: boolean) => void = () => undefined;
    const pending = catchUpStainMoved(agent.ctx, () => new Promise<boolean>((r) => { release = r; }));
    agent.unregister();
    release(true);
    expect(await pending).toBe(0);
    const agent2 = frame(AGENT_APP, "agent-2", "ws-a", false);
    agent2.ctx.ready = true;
    expect(await catchUpStainMoved(agent2.ctx, async () => { throw new Error("away"); })).toBe(0);
    expect(moved(agent.got)).toEqual([]);
    expect(moved(agent2.got)).toEqual([]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    expect(await catchUpStainMoved(agent2.ctx, async () => true)).toBe(1);
    expect(moved(agent2.got)).toEqual([args("a.md", "b.md")]);
  });
});

// Round one hundred and twenty-five (round one hundred and twenty-two's gap): a view that is not a chat (Stream, a task plan or
// proposal card, the hand-off preview) does not handle the command, and the SDK answers `not_found`. Only a view's answer that
// it followed the rename marks it told; anything else leaves it for the next view.
const NOT_HANDLED = { error: { code: "not_found", message: "This view does not handle \"labs.stain.moved\"." } };

describe("a rename is marked told only once an Agent view followed it", () => {
  it("reads only a followed true without an error as followed", () => {
    expect(stainMovedFollowed({ output: { followed: true } })).toBe(true);
    expect(stainMovedFollowed({ output: { followed: false } })).toBe(false);
    expect(stainMovedFollowed({ output: { followed: "yes" } })).toBe(false);
    expect(stainMovedFollowed({ output: { received: true } })).toBe(false);
    expect(stainMovedFollowed({ output: null })).toBe(false);
    expect(stainMovedFollowed({})).toBe(false);
    expect(stainMovedFollowed({ output: { followed: true }, error: { code: "timeout" } })).toBe(false);
    expect(stainMovedFollowed(NOT_HANDLED)).toBe(false);
  });

  it("a view that is not a chat is told but marks nothing; the chat opened later hears it and marks it", async () => {
    settings();
    wireStainRenames();
    const files = frame(FILES_APP, "files-1");
    files.send({ type: "files.moved", from: "docs/refund.md", to: "docs/refund-v2.md" });
    await flush();
    const stream = frame(AGENT_APP, "agent-stream", "ws-a", true, NOT_HANDLED);
    await flush();
    expect(moved(stream.got)).toEqual([args("docs/refund.md", "docs/refund-v2.md")]);
    expect(untoldStainMoves("ws-a")).toHaveLength(1);
    // A live rename with only that view open: told, still untold, the earlier one first.
    files.send({ type: "files.moved", from: "docs/refund-v2.md", to: "papers/refund-final.md" });
    await flush();
    expect(moved(stream.got).slice(1)).toEqual([args("docs/refund.md", "docs/refund-v2.md"), args("docs/refund-v2.md", "papers/refund-final.md")]);
    expect(untoldStainMoves("ws-a")).toHaveLength(2);
    // A plan card that answers it did not follow is the same.
    const plan = frame(AGENT_APP, "agent-plan", "ws-a", true, { output: { followed: false } });
    await flush();
    expect(moved(plan.got)).toHaveLength(2);
    expect(untoldStainMoves("ws-a")).toHaveLength(2);
    const chat = frame(AGENT_APP, "agent-chat");
    await flush();
    expect(moved(chat.got)).toEqual([args("docs/refund.md", "docs/refund-v2.md"), args("docs/refund-v2.md", "papers/refund-final.md")]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
    // Followed once, a later view or a reload is told nothing.
    stream.makeReady();
    const chat2 = frame(AGENT_APP, "agent-chat-2");
    await flush();
    expect(moved(chat2.got)).toEqual([]);
    expect(moved(stream.got)).toHaveLength(3);
  });

  it("a live rename told to a chat and a view that is not one is marked once the chat followed it", async () => {
    settings();
    wireStainRenames();
    const stream = frame(AGENT_APP, "agent-stream", "ws-a", true, NOT_HANDLED);
    const chat = frame(AGENT_APP, "agent-chat");
    await flush();
    frame(FILES_APP, "files-1").send({ type: "files.moved", from: "a.md", to: "b.md" });
    await flush();
    expect(moved(stream.got)).toEqual([args("a.md", "b.md")]);
    expect(moved(chat.got)).toEqual([args("a.md", "b.md")]);
    expect(untoldStainMoves("ws-a")).toEqual([]);
  });

  it("marks only from the oldest up to the first rename no view followed, so a later one is never marked first", async () => {
    await noteStainMove({ workspace: "ws-a", from: "a.md", to: "b.md" }, async () => true, () => NOW - 2);
    await noteStainMove({ workspace: "ws-a", from: "b.md", to: "c.md" }, async () => true, () => NOW - 1);
    await noteStainMove({ workspace: "ws-a", from: "c.md", to: "d.md" }, async () => true, () => NOW);
    const agent = frame(AGENT_APP, "agent-1", "ws-a", false, (a) => ({ output: { followed: (a as { from?: unknown }).from !== "b.md" } }));
    agent.ctx.ready = true;
    expect(await catchUpStainMoved(agent.ctx, async () => true)).toBe(3);
    expect(moved(agent.got)).toEqual([args("a.md", "b.md"), args("b.md", "c.md"), args("c.md", "d.md")]);
    expect(untoldStainMoves("ws-a").map((m) => m.from)).toEqual(["b.md", "c.md"]);
  });

  it("a view that does not answer in time leaves it untold", async () => {
    vi.useFakeTimers();
    try {
      await noteStainMove({ workspace: "ws-a", from: "a.md", to: "b.md" }, async () => true);
      const agent = frame(AGENT_APP, "agent-1", "ws-a", false, null);
      agent.ctx.ready = true;
      const told = catchUpStainMoved(agent.ctx, async () => true);
      await vi.advanceTimersByTimeAsync(STAIN_MOVED_ANSWER_MS - 1);
      expect(untoldStainMoves("ws-a")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2);
      expect(await told).toBe(1);
      expect(moved(agent.got)).toEqual([args("a.md", "b.md")]);
      expect(untoldStainMoves("ws-a")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
