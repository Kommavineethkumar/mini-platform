// @vitest-environment happy-dom
// Kin, round two hundred and sixty-seven: a rename the person made in Files reaches the Agent views of Mini's other windows,
// and a window that reloaded hears back what the others heard. Each "window" here is its own copy of the real shell modules
// (bridge, lab switch, kinMoves, window bus), joined by one in-memory BroadcastChannel, so the real sender and the real
// receiver run on both sides; only the app frames are stand-ins that record what the shell posts them.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserBus, ChannelLike, KinMovedWord, Timers } from "../state/runtimeBus";
import type { FrameCtx } from "./bridge";

const HOST = "http://127.0.0.1:7410";

let channels: ChannelLike[] = [];
const channel = (): ChannelLike => {
  const ch: ChannelLike = {
    onmessage: null,
    postMessage(data) { const copy = JSON.stringify(data); for (const o of [...channels]) if (o !== ch) o.onmessage?.({ data: JSON.parse(copy) }); },
    close() { channels = channels.filter((c) => c !== ch); },
  };
  channels.push(ch);
  return ch;
};
const timers = (): Timers => ({ set: () => 0, clear() {}, every: () => 0, stop() {} });
/** Everything said on the channel, as a window outside Mini's would see it if it could listen. */
const wire: Record<string, unknown>[] = [];

interface AppFrame {
  ctx: FrameCtx;
  say(data: Record<string, unknown>): void;
  told(name?: string): Record<string, unknown>[];
  paths(): unknown[][];
  got: Record<string, unknown>[];
  ready(): void;
}
interface Win {
  self: string;
  bus: BrowserBus;
  bridge: typeof import("./bridge");
  labs: typeof import("../state/labSignals");
  kinMoves: typeof import("./kinMoves");
  runtime: typeof import("../state/runtimeBus");
  frame(appId: string, itemId: string, workspace?: string, ready?: boolean): AppFrame;
  heard(): string[][];
  close(): void;
}
const open: Win[] = [];

/** One shell window: fresh copies of the real modules, its own bus on the shared channel, Kin as given. */
async function openWindow(self: string, kin = true): Promise<Win> {
  vi.resetModules();
  const bridge = await import("./bridge");
  const labs = await import("../state/labSignals");
  const kinMoves = await import("./kinMoves");
  const runtime = await import("../state/runtimeBus");
  const bus = runtime.createBrowserBus({ self, channel: channel(), timers: timers(), kinMoved: runtime.kinMovedHeardHere, kinMovedAsk: runtime.kinMovedAskedHere });
  runtime.resetRuntimeBus(bus);
  labs.labsKnown.value = true;
  labs.labKin.value = kin;
  kinMoves.wireKinMoves();
  const regs: { unregister(): void }[] = [];
  function frame(appId: string, itemId: string, workspace = "ws-a", ready = true): AppFrame {
    const got: Record<string, unknown>[] = [];
    const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
    const r = bridge.registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {}, context: { workspace } });
    regs.push(r);
    if (ready) bridge.markReady(r.ctx);
    const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
    const told = (name = kinMoves.KIN_AGENT_MOVED_COMMAND) => got.filter((m) => m.type === "command" && m.name === name).map((m) => m.args as Record<string, unknown>);
    const paths = () => told().map((a) => [a.workspace, a.from, a.path]);
    return { ctx: r.ctx, say, told, paths, got, ready: () => bridge.markReady(r.ctx) };
  }
  const w: Win = {
    self, bus, bridge, labs, kinMoves, runtime, frame,
    /** The renames this window keeps for its Agent frames, as [workspace, from, to]. */
    heard: () => kinMoves.heardForAgentForTest().map((m) => [m.workspace, m.from, m.to]),
    /** A reload of this window: its document and everything in its memory go; a new copy opens. */
    close() { kinMoves.resetKinMovesForTest(); bus.close(); regs.splice(0).forEach((r) => { r.unregister(); }); labs.labKin.value = false; },
  };
  open.push(w);
  return w;
}

/** A listener on the channel that is not a window of Mini, to see what is said. */
function tap() {
  const ch = channel();
  ch.onmessage = (ev) => { wire.push(ev.data as Record<string, unknown>); };
}

const moved = (from: string, to: string) => ({ type: "files.moved", from, to });

afterEach(() => {
  open.splice(0).forEach((w) => { w.close(); });
  channels = [];
  wire.length = 0;
  localStorage.clear();
});

describe("renames heard in another of Mini's windows (Kin, round two hundred and sixty-seven)", () => {
  it("tells the Agent frames of another window, of that workspace only, with the time the first window heard it", async () => {
    const a = await openWindow("browser:a");
    const filesA = a.frame("dev.mini.files", "files-1");
    const agentA = a.frame("dev.mini.agent", "agent-a");
    const editorA = a.frame("dev.mini.editor", "editor-a"); // so round ninety keeps nothing for an Editor not open yet
    const b = await openWindow("browser:b");
    const agentB = b.frame("dev.mini.agent", "agent-b");
    const agentBOther = b.frame("dev.mini.agent", "agent-b2", "ws-b");
    const editorB = b.frame("dev.mini.editor", "editor-b");
    const notesB = b.frame("dev.mini.notes", "notes-b");
    tap();
    filesA.say(moved("src/queue.ts", "src/ring.ts"));
    expect(agentA.paths()).toEqual([["ws-a", "src/queue.ts", "src/ring.ts"]]);
    expect(agentB.paths()).toEqual([["ws-a", "src/queue.ts", "src/ring.ts"]]);
    // The same rename: the same time on both sides, so the Agent keeps it once wherever it hears it.
    expect(agentB.told()[0]).toEqual(agentA.told()[0]);
    expect(Object.keys(agentB.told()[0] ?? {}).sort()).toEqual(["at", "from", "path", "workspace"]);
    expect(agentBOther.told()).toEqual([]);
    // Never another app of that window: not its Editor (Files' own window passed it there), not Notes.
    expect(editorB.got).toEqual([]);
    expect(notesB.got).toEqual([]);
    // On the channel: only the four fields, once, and nothing is said on again by the window that heard it.
    const said = wire.filter((m) => m.t === "kinMoved");
    expect(said).toHaveLength(1);
    expect(said[0]).toEqual({ t: "kinMoved", from: "browser:a", moves: [{ workspace: "ws-a", from: "src/queue.ts", to: "src/ring.ts", at: agentA.told()[0]?.at }] });
    // Kept in memory only, in both windows: nothing for the Agent on disk.
    expect(b.heard()).toEqual([["ws-a", "src/queue.ts", "src/ring.ts"]]);
    expect(editorA.told(a.kinMoves.KIN_MOVED_COMMAND)).toEqual([{ workspace: "ws-a", from: "src/queue.ts", to: "src/ring.ts" }]);
    expect(localStorage.length).toBe(0);
  });

  it("tells a rename the bar ran for the person too, and an Agent frame ready later in the other window hears it", async () => {
    const a = await openWindow("browser:a");
    const b = await openWindow("browser:b");
    expect(a.kinMoves.noteBarRename({ appId: "dev.mini.files", id: "files.rename.v1" }, { path: "docs/b.md", from: "docs/a.md" }, "ws-a")).toBe(true);
    const late = b.frame("dev.mini.agent", "agent-b", "ws-a", false);
    expect(late.told()).toEqual([]);
    late.ready();
    expect(late.paths()).toEqual([["ws-a", "docs/a.md", "docs/b.md"]]);
  });

  it("hears back, after a reload, what the other windows heard, oldest first and each once", async () => {
    const a = await openWindow("browser:a");
    const filesA = a.frame("dev.mini.files", "files-1");
    const filesAB = a.frame("dev.mini.files", "files-2", "ws-b");
    let b = await openWindow("browser:b");
    const c = await openWindow("browser:c");
    filesA.say(moved("a.md", "b.md"));
    filesAB.say(moved("x.md", "y.md"));
    filesA.say(moved("src", "lib"));
    expect(c.heard()).toHaveLength(3);
    // Window b reloads: its memory is gone.
    b.close();
    b = await openWindow("browser:b");
    expect(b.heard()).toEqual([]);
    tap();
    const agent = b.frame("dev.mini.agent", "agent-b", "ws-a", false);
    expect(wire.filter((m) => m.t === "kinMovedAsk")).toEqual([]);
    agent.ready();
    // It asked once, carrying nothing; both a and c answered it alone.
    expect(wire.filter((m) => m.t === "kinMovedAsk")).toEqual([{ t: "kinMovedAsk", from: "browser:b" }]);
    const answers = wire.filter((m) => m.t === "kinMoved");
    expect(answers.map((m) => [m.from, m.to]).sort()).toEqual([["browser:a", "browser:b"], ["browser:c", "browser:b"]]);
    // The Agent frame hears its workspace's renames, oldest first, once though two windows answered.
    expect(agent.paths()).toEqual([["ws-a", "a.md", "b.md"], ["ws-a", "src", "lib"]]);
    const ats = agent.told().map((m) => m.at as number);
    expect(ats[0] ?? 0).toBeLessThanOrEqual(ats[1] ?? 0);
    expect(b.heard()).toEqual([["ws-a", "a.md", "b.md"], ["ws-b", "x.md", "y.md"], ["ws-a", "src", "lib"]]);
    // A second Agent frame, and a reload of the frame, are told from memory; the window does not ask again.
    b.frame("dev.mini.agent", "agent-b2", "ws-b");
    agent.ready();
    expect(wire.filter((m) => m.t === "kinMovedAsk")).toHaveLength(1);
    expect(agent.told()).toHaveLength(4);
    // A window that only answered tells its own frames nothing new.
    expect(c.heard()).toHaveLength(3);
  });

  it("tells an older rename heard elsewhere after a newer one, and a frame shown that workspace later hears all in order", async () => {
    const b = await openWindow("browser:b");
    const agent = b.frame("dev.mini.agent", "agent-b");
    const other = b.frame("dev.mini.agent", "agent-x", "ws-x");
    const peer = await import("../state/runtimeBus").then((r) => r.createBrowserBus({ self: "browser:p", channel: channel(), timers: timers() }));
    const say = (moves: KinMovedWord[]) => { peer.kinMoved?.(moves); };
    say([{ workspace: "ws-a", from: "n.md", to: "o.md", at: 2000 }]);
    say([{ workspace: "ws-a", from: "l.md", to: "m.md", at: 1000 }, { workspace: "ws-a", from: "n.md", to: "o.md", at: 2000 }]);
    expect(agent.told().map((m) => [m.from, m.at])).toEqual([["n.md", 2000], ["l.md", 1000]]);
    expect(b.heard()).toEqual([["ws-a", "l.md", "m.md"], ["ws-a", "n.md", "o.md"]]);
    expect(other.told()).toEqual([]);
    b.bridge.post(other.ctx, { type: "context", context: { workspace: "ws-a" } });
    expect(other.told().map((m) => m.from)).toEqual(["l.md", "n.md"]);
    peer.close();
  });

  it("with Kin off in a window, it says nothing, asks nothing, answers nothing and drops what it is told", async () => {
    const off = await openWindow("browser:off", false);
    const filesOff = off.frame("dev.mini.files", "files-off");
    const agentOff = off.frame("dev.mini.agent", "agent-off");
    const on = await openWindow("browser:on");
    const filesOn = on.frame("dev.mini.files", "files-on");
    tap();
    filesOff.say(moved("a.md", "b.md"));
    filesOn.say(moved("c.md", "d.md"));
    expect(off.heard()).toEqual([]);
    expect(agentOff.told()).toEqual([]);
    // The window with Kin on asked nobody when it opened (no Agent frame yet) and was answered by nobody.
    on.frame("dev.mini.agent", "agent-on");
    expect(wire.filter((m) => m.t === "kinMovedAsk")).toEqual([{ t: "kinMovedAsk", from: "browser:on" }]);
    expect(wire.filter((m) => m.t === "kinMoved").map((m) => m.from)).toEqual(["browser:on"]);
    // Kin goes on in the window that was off: it asks once its Agent frame is there, and keeps only what it hears from now.
    off.labs.labKin.value = true;
    expect(wire.filter((m) => m.t === "kinMovedAsk").map((m) => m.from)).toEqual(["browser:on", "browser:off"]);
    expect(off.heard()).toEqual([["ws-a", "c.md", "d.md"]]);
    expect(agentOff.paths()).toEqual([["ws-a", "c.md", "d.md"]]);
    // Kin goes off: what was heard from elsewhere is dropped too.
    off.labs.labKin.value = false;
    expect(off.heard()).toEqual([]);
  });

  it("reads only well-formed renames from the channel, and a window never acts on an answer meant for another", async () => {
    const b = await openWindow("browser:b");
    const agent = b.frame("dev.mini.agent", "agent-b");
    const raw = channel();
    const post = (m: Record<string, unknown>) => { raw.postMessage({ from: "browser:z", ...m }); };
    post({ t: "kinMoved", moves: [{ workspace: "ws-a", from: "/etc/passwd", to: "b.md", at: 1 }, { workspace: "ws-a", from: "../a.md", to: "b.md", at: 1 }, { workspace: "ws-a", from: "a.md", to: "a.md", at: 1 }, { workspace: "ws-a", from: "a.md", to: "b.md", at: 0 }, { workspace: "", from: "a.md", to: "b.md", at: 1 }, { workspace: "ws-a", from: "a\n.md", to: "b.md", at: 1 }] });
    post({ t: "kinMoved", moves: { workspace: "ws-a", from: "a.md", to: "b.md", at: 1 } });
    post({ t: "kinMoved", to: "browser:c", moves: [{ workspace: "ws-a", from: "a.md", to: "b.md", at: 1 }] });
    expect(agent.got.filter((m) => m.type === "command")).toEqual([]);
    expect(b.heard()).toEqual([]);
    post({ t: "kinMoved", to: "browser:b", moves: [{ workspace: "ws-a", from: "a.md", to: "b.md", at: 1, title: "Queue", extra: "x" }] });
    expect(agent.told()).toEqual([{ workspace: "ws-a", from: "a.md", path: "b.md", at: 1 }]);
  });

  it("uses only a bus the window already made, and takes nothing once unwired", async () => {
    const a = await openWindow("browser:a");
    const filesA = a.frame("dev.mini.files", "files-1");
    a.runtime.resetRuntimeBus(null);
    tap();
    filesA.say(moved("a.md", "b.md"));
    a.frame("dev.mini.agent", "agent-a");
    expect(a.runtime.existingRuntimeBus()).toBeNull();
    expect(wire).toEqual([]);
    expect(a.heard()).toEqual([["ws-a", "a.md", "b.md"]]);
  });

  it("takes nothing from another window once unwired", async () => {
    const a = await openWindow("browser:a");
    const agentA = a.frame("dev.mini.agent", "agent-a");
    const b = await openWindow("browser:b");
    a.kinMoves.resetKinMovesForTest();
    b.frame("dev.mini.files", "files-b").say(moved("c.md", "d.md"));
    expect(a.heard()).toEqual([]);
    expect(agentA.told()).toEqual([]);
  });
});
