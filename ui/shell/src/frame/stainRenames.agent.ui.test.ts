// @vitest-environment happy-dom
// Stain (Labs), round one hundred and thirteen: once Mini's window keeps a rename the person made in Files (round one hundred
// and ten), it tells the Agent's frames in this window, paths only (`command labs.stain.moved {from, path, workspace}`), so the
// Agent's own memory sheet follows it too. No other app is told, nothing is told for a rename not kept (the switch off, a bad
// path, the same path), and the message carries nothing but the two paths and the workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { STAIN_MOVES_KEY } from "../state/stainMoves";
import { markReady, registerFrame } from "./bridge";
import { FILES_APP } from "./kinMoves";
import { STAIN_MOVED_COMMAND, keepStainRename, noteStainBarRename, resetStainRenamesForTest, stainMovedCommand, wireStainRenames } from "./stainRenames";

const agentOn = (on: boolean) => vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: on } : {}) as never);

const regs: { unregister(): void }[] = [];
beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  regs.splice(0).forEach((r) => { r.unregister(); });
  resetStainRenamesForTest();
  localStorage.clear();
  vi.restoreAllMocks();
});
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** A ready frame of `appId`: what it was posted, and a way to send from it. */
const frame = (appId: string, itemId: string, workspace = "ws-a") => {
  const got: unknown[] = [];
  const win = { postMessage: (m: unknown) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {}, context: { workspace } });
  regs.push(r);
  markReady(r.ctx);
  got.length = 0;
  const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  return { got, send };
};
// Round one hundred and twenty-five: each goes with an id, for the view's answer; the message is otherwise the same.
const movedTold = (got: unknown[]) => got
  .filter((m) => (m as { type?: unknown; name?: unknown }).type === "command" && (m as { name?: unknown }).name === STAIN_MOVED_COMMAND)
  .map((m) => { const { id: _id, ...rest } = m as { id?: unknown }; return rest; });

describe("telling the Agent's frames of a kept rename", () => {
  it("the command carries only the two paths and the workspace", () => {
    expect(stainMovedCommand({ workspace: "ws-a", from: "docs/refund.md", to: "docs/refund-final.md" }))
      .toEqual({ type: "command", name: "labs.stain.moved", args: { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "ws-a" } });
  });

  it("a rename heard from Files and kept with Stain on reaches Agent frames only, once, paths only", async () => {
    agentOn(true);
    wireStainRenames();
    const files = frame(FILES_APP, "files-1");
    const agent = frame(AGENT_APP, "agent-1", "ws-b");
    const agent2 = frame(AGENT_APP, "agent-2");
    const notes = frame("dev.mini.notes", "notes-1");
    const editor = frame("dev.mini.editor", "editor-1");
    files.send({ type: "files.moved", from: "docs/refund.md", to: "docs/refund-final.md" });
    await flush();
    const want = { mini: 1, type: "command", name: STAIN_MOVED_COMMAND, args: { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "ws-a" } };
    expect(movedTold(agent.got)).toEqual([want]);
    expect(movedTold(agent2.got)).toEqual([want]);
    expect(Object.keys((movedTold(agent.got)[0] as { args: object }).args).sort()).toEqual(["from", "path", "workspace"]);
    expect(movedTold(notes.got)).toEqual([]);
    expect(movedTold(editor.got)).toEqual([]);
    expect(movedTold(files.got)).toEqual([]);
  });

  it("the bar's run of Files' rename tells them too, in the workspace it was asked in", async () => {
    agentOn(true);
    wireStainRenames();
    const agent = frame(AGENT_APP, "agent-1");
    expect(noteStainBarRename({ appId: FILES_APP, id: "files.rename.v1" }, { path: "b.md", from: "a.md" }, "ws-c")).toBe(true);
    await flush();
    expect(movedTold(agent.got)).toEqual([{ mini: 1, type: "command", name: STAIN_MOVED_COMMAND, args: { from: "a.md", path: "b.md", workspace: "ws-c" } }]);
  });

  it("tells nothing with Stain off, for another app's word, or for a rename that is not one", async () => {
    agentOn(false);
    wireStainRenames();
    const files = frame(FILES_APP, "files-1");
    const agent = frame(AGENT_APP, "agent-1");
    files.send({ type: "files.moved", from: "a.md", to: "b.md" });
    noteStainBarRename({ appId: FILES_APP, id: "files.rename.v1" }, { path: "d.md", from: "c.md" }, "ws-a");
    await flush();
    expect(localStorage.getItem(STAIN_MOVES_KEY)).toBeNull();
    expect(movedTold(agent.got)).toEqual([]);
    vi.restoreAllMocks();
    agentOn(true);
    frame("dev.mini.editor", "editor-1").send({ type: "files.moved", from: "x.md", to: "y.md" });
    agent.send({ type: "files.moved", from: "p.md", to: "q.md" });
    files.send({ type: "files.moved", from: "a.md", to: "a.md" });
    files.send({ type: "files.moved", from: "../a.md", to: "b.md" });
    await flush();
    expect(movedTold(agent.got)).toEqual([]);
  });

  it("tells only once the rename was kept, and never rejects", async () => {
    const tell = vi.fn();
    expect(await keepStainRename({ workspace: "ws-a", from: "a.md", to: "b.md" }, { keep: async () => false, tell })).toBe(false);
    expect(await keepStainRename({ workspace: "ws-a", from: "a.md", to: "b.md" }, { keep: async () => { throw new Error("storage"); }, tell })).toBe(false);
    expect(tell).not.toHaveBeenCalled();
    expect(await keepStainRename({ workspace: "ws-a", from: "a.md", to: "b.md" }, { keep: async () => true, tell: () => { throw new Error("gone"); } })).toBe(true);
    expect(await keepStainRename({ workspace: "ws-a", from: "a.md", to: "b.md" }, { keep: async () => true, tell })).toBe(true);
    expect(tell).toHaveBeenCalledWith({ workspace: "ws-a", from: "a.md", to: "b.md" });
  });
});
