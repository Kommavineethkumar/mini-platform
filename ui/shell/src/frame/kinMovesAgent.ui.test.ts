// @vitest-environment happy-dom
// Kin, round two hundred and thirty-seven: a rename the person made in Files reaches the Agent's frames too, so its found rows
// name and open the file where it is now. With Kin on, each rename passed on to the Editor is also told to every ready Agent
// frame of the same workspace as `labs.kin.moved {workspace, from, path, at}`, kept in this window's memory only (never on
// disk) for an Agent frame that gets ready later or is shown another workspace. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labKin, labsKnown } from "../state/labSignals";
import { AGENT_APP as LABS_AGENT_APP } from "../state/labs";
import { markReady, post, registerFrame } from "./bridge";
import {
  AGENT_APP, EDITOR_APP, FILES_APP, KEPT_MOVES_KEY, KIN_AGENT_MOVED_COMMAND, KIN_MOVED_COMMAND, MAX_PENDING_MOVES,
  agentMovedCommand, heardForAgentForTest, noteBarRename, resetKinMovesForTest, wireKinMoves,
} from "./kinMoves";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function frame(appId: string, itemId: string, workspace = "ws-a", ready = true) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {}, context: { workspace } });
  regs.push(r);
  if (ready) markReady(r.ctx);
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const told = (name = KIN_AGENT_MOVED_COMMAND) => got.filter((m) => m.type === "command" && m.name === name).map((m) => m.args as Record<string, unknown>);
  const paths = () => told().map((a) => [a.workspace, a.from, a.path]);
  return { ctx: r.ctx, say, told, paths, got };
}

const moved = (from: string, to: string) => ({ type: "files.moved", from, to });

beforeEach(() => { localStorage.clear(); labsKnown.value = true; labKin.value = false; resetKinMovesForTest(); wireKinMoves(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labKin.value = false; labsKnown.value = false; resetKinMovesForTest(); localStorage.clear(); });

describe("a rename in Files reaches the Agent's frames (Kin, round two hundred and thirty-seven)", () => {
  it("names the Agent as the labs list does, and its command carries two paths, the workspace and a time only", () => {
    expect(AGENT_APP).toBe(LABS_AGENT_APP);
    expect(agentMovedCommand({ workspace: "ws-a", from: "a.md", to: "b.md", at: 7 })).toEqual({ type: "command", name: KIN_AGENT_MOVED_COMMAND, args: { workspace: "ws-a", from: "a.md", path: "b.md", at: 7 } });
  });

  it("with Kin on, tells every ready Agent frame of the Files frame's workspace, and the Editor as before", () => {
    labKin.value = true;
    const files = frame(FILES_APP, "files-1");
    const a1 = frame(AGENT_APP, "agent-1"), a2 = frame(AGENT_APP, "agent-2"), other = frame(AGENT_APP, "agent-b", "ws-b");
    const notes = frame("dev.mini.notes", "notes-1");
    const ed = frame(EDITOR_APP, "editor-1");
    const before = Date.now();
    files.say(moved("src/queue.ts", "src/ring.ts"));
    expect(a1.paths()).toEqual([["ws-a", "src/queue.ts", "src/ring.ts"]]);
    expect(a2.paths()).toEqual([["ws-a", "src/queue.ts", "src/ring.ts"]]);
    const at = a1.told()[0]?.at;
    expect(typeof at === "number" && at >= before && at <= Date.now()).toBe(true);
    expect(Object.keys(a1.told()[0] ?? {}).sort()).toEqual(["at", "from", "path", "workspace"]);
    expect(other.told()).toEqual([]);
    expect(notes.got).toEqual([]);
    expect(ed.told(KIN_MOVED_COMMAND)).toEqual([{ workspace: "ws-a", from: "src/queue.ts", to: "src/ring.ts" }]);
    // The Editor's command is not the Agent's.
    expect(ed.told()).toEqual([]);
    expect(a1.told(KIN_MOVED_COMMAND)).toEqual([]);
    // Kept in memory only: nothing for the Agent is written to storage.
    expect(localStorage.getItem(KEPT_MOVES_KEY)).toBeNull();
  });

  it("tells a rename the bar ran for the person too", () => {
    labKin.value = true;
    const a = frame(AGENT_APP, "agent-1");
    expect(noteBarRename({ appId: FILES_APP, id: "files.rename.v1" }, { path: "docs/b.md", from: "docs/a.md" }, "ws-a")).toBe(true);
    expect(a.paths()).toEqual([["ws-a", "docs/a.md", "docs/b.md"]]);
  });

  it("tells nothing and keeps nothing with Kin off, and drops what it heard when Kin goes off", () => {
    const files = frame(FILES_APP, "files-1");
    const a = frame(AGENT_APP, "agent-1");
    files.say(moved("a.md", "b.md"));
    expect(a.told()).toEqual([]);
    expect(heardForAgentForTest()).toEqual([]);
    labKin.value = true;
    files.say(moved("b.md", "c.md"));
    expect(heardForAgentForTest()).toHaveLength(1);
    labKin.value = false;
    expect(heardForAgentForTest()).toEqual([]);
    // A frame ready now, with Kin off, hears nothing.
    expect(frame(AGENT_APP, "agent-2").told()).toEqual([]);
    labKin.value = true;
    expect(frame(AGENT_APP, "agent-3").told()).toEqual([]);
  });

  it("is read only from Files: the Agent, the Editor or Notes cannot say it", () => {
    labKin.value = true;
    const a = frame(AGENT_APP, "agent-1");
    for (const [app, id] of [[AGENT_APP, "agent-2"], [EDITOR_APP, "editor-1"], ["dev.mini.notes", "notes-1"]] as const) frame(app, id).say(moved("a.md", "b.md"));
    expect(a.told()).toEqual([]);
    expect(heardForAgentForTest()).toEqual([]);
  });

  it("tells an Agent frame that gets ready later the renames of its own workspace, oldest first, each time it gets ready", () => {
    labKin.value = true;
    const files = frame(FILES_APP, "files-1"), filesB = frame(FILES_APP, "files-b", "ws-b");
    files.say(moved("a.md", "b.md"));
    filesB.say(moved("x.md", "y.md"));
    files.say(moved("src", "lib"));
    const late = frame(AGENT_APP, "agent-1", "ws-a", false);
    expect(late.told()).toEqual([]);
    markReady(late.ctx);
    expect(late.paths()).toEqual([["ws-a", "a.md", "b.md"], ["ws-a", "src", "lib"]]);
    const ats = late.told().map((a) => a.at as number);
    expect(ats[0] ?? 0).toBeLessThanOrEqual(ats[1] ?? 0);
    // A reload (a new document) hears them again; the Agent keeps each once.
    markReady(late.ctx);
    expect(late.told()).toHaveLength(4);
    expect(frame(AGENT_APP, "agent-b", "ws-b").paths()).toEqual([["ws-b", "x.md", "y.md"]]);
  });

  it("tells an open Agent frame shown another workspace that workspace's renames, once per switch", () => {
    labKin.value = true;
    frame(FILES_APP, "files-b", "ws-b").say(moved("x.md", "y.md"));
    const a = frame(AGENT_APP, "agent-1");
    expect(a.told()).toEqual([]);
    post(a.ctx, { type: "context", context: { workspace: "ws-b" } });
    expect(a.paths()).toEqual([["ws-b", "x.md", "y.md"]]);
    post(a.ctx, { type: "context", context: { workspace: "ws-b" } });
    expect(a.told()).toHaveLength(1);
    // Once switched, a new rename in that workspace reaches it live; one in the old workspace does not.
    frame(FILES_APP, "files-b2", "ws-b").say(moved("y.md", "z.md"));
    frame(FILES_APP, "files-a", "ws-a").say(moved("p.md", "q.md"));
    expect(a.paths()).toEqual([["ws-b", "x.md", "y.md"], ["ws-b", "y.md", "z.md"]]);
    // With Kin off, a switch tells nothing.
    labKin.value = false;
    post(a.ctx, { type: "context", context: { workspace: "ws-a" } });
    expect(a.told()).toHaveLength(2);
  });

  it("keeps at most MAX_PENDING_MOVES per workspace for a later frame, the newest", () => {
    labKin.value = true;
    const files = frame(FILES_APP, "files-1");
    frame(EDITOR_APP, "editor-1"); // so the Editor's own kept list stays empty
    for (let i = 0; i < MAX_PENDING_MOVES + 3; i++) files.say(moved(`f${i}.md`, `g${i}.md`));
    expect(heardForAgentForTest()).toHaveLength(MAX_PENDING_MOVES);
    const late = frame(AGENT_APP, "agent-1");
    expect(late.paths()[0]).toEqual(["ws-a", "f3.md", "g3.md"]);
    expect(localStorage.getItem(KEPT_MOVES_KEY)).toBeNull();
  });
});
