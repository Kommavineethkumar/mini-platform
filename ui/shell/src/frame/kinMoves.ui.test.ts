// @vitest-environment happy-dom
// Kin, round eighty-three: the person's rename in Files reaches the Editor, so its makers and Copy links follow the file. The
// shell reads `files.moved {from, to}` only from Files and only with the lab on, takes the workspace from the Files frame, and
// says `kin.moved {workspace, from, to}` to one ready Editor frame of that workspace, or keeps it until one is ready. The real
// shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labKin, labsKnown } from "../state/labSignals";
import { parseAppMessage } from "../state/bridgeMsg";
import { markReady, registerFrame } from "./bridge";
import { EDITOR_APP, FILES_APP, KIN_MOVED_COMMAND, MAX_PENDING_MOVES, pendingMovesForTest, resetKinMovesForTest, wireKinMoves } from "./kinMoves";

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];

function frame(appId: string, itemId: string, workspace = "ws-a", ready = true) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {}, context: { workspace } });
  regs.push(r);
  if (ready) markReady(r.ctx);
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  return { ctx: r.ctx, say, told: () => got.filter((m) => m.type === "command" && m.name === KIN_MOVED_COMMAND).map((m) => m.args) };
}

const moved = (from: string, to: string) => ({ type: "files.moved", from, to });

beforeEach(() => { localStorage.clear(); labsKnown.value = true; labKin.value = false; resetKinMovesForTest(); wireKinMoves(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labKin.value = false; labsKnown.value = false; resetKinMovesForTest(); localStorage.clear(); });

describe("a rename in Files reaches the Editor", () => {
  it("with Kin on, to one Editor frame of the Files frame's workspace, the paths only", () => {
    labKin.value = true;
    const files = frame(FILES_APP, "files-1");
    const ed1 = frame(EDITOR_APP, "editor-1"), ed2 = frame(EDITOR_APP, "editor-2"), other = frame(EDITOR_APP, "editor-b", "ws-b");
    files.say(moved("notes/plan.md", "notes/roadmap.md"));
    expect(ed1.told()).toEqual([{ workspace: "ws-a", from: "notes/plan.md", to: "notes/roadmap.md" }]);
    expect(ed2.told()).toEqual([]);
    expect(other.told()).toEqual([]);
    // A folder: the same message; the Editor moves everything under it.
    files.say(moved("notes", "docs"));
    expect(ed1.told()).toEqual([{ workspace: "ws-a", from: "notes/plan.md", to: "notes/roadmap.md" }, { workspace: "ws-a", from: "notes", to: "docs" }]);
  });

  it("says nothing with Kin off, and drops what it kept when Kin goes off", () => {
    const files = frame(FILES_APP, "files-1");
    const ed = frame(EDITOR_APP, "editor-1");
    files.say(moved("a.md", "b.md"));
    expect(ed.told()).toEqual([]);
    labKin.value = true;
    const late = frame(FILES_APP, "files-b", "ws-b");
    late.say(moved("a.md", "b.md"));
    expect(pendingMovesForTest()).toHaveLength(1);
    labKin.value = false;
    expect(pendingMovesForTest()).toEqual([]);
    labKin.value = true;
    expect(frame(EDITOR_APP, "editor-b", "ws-b").told()).toEqual([]);
  });

  it("is read only from Files: an Editor, Notes or the Agent cannot say it", () => {
    labKin.value = true;
    const ed = frame(EDITOR_APP, "editor-1");
    for (const [app, id] of [[EDITOR_APP, "editor-2"], ["dev.mini.notes", "notes-1"], ["dev.mini.agent", "agent-1"]] as const) frame(app, id).say(moved("a.md", "b.md"));
    expect(ed.told()).toEqual([]);
    expect(pendingMovesForTest()).toEqual([]);
  });

  it("keeps a move until an Editor of its workspace is ready, then says it once, oldest first", () => {
    labKin.value = true;
    const files = frame(FILES_APP, "files-1");
    const notReady = frame(EDITOR_APP, "editor-1", "ws-a", false);
    files.say(moved("a.md", "b.md"));
    files.say(moved("src", "lib"));
    expect(notReady.told()).toEqual([]);
    expect(frame(EDITOR_APP, "editor-b", "ws-b").told()).toEqual([]); // another workspace hears none of it
    markReady(notReady.ctx);
    expect(notReady.told()).toEqual([{ workspace: "ws-a", from: "a.md", to: "b.md" }, { workspace: "ws-a", from: "src", to: "lib" }]);
    expect(pendingMovesForTest()).toEqual([]);
    expect(frame(EDITOR_APP, "editor-2").told()).toEqual([]);
  });

  it("keeps at most MAX_PENDING_MOVES, the newest", () => {
    labKin.value = true;
    const files = frame(FILES_APP, "files-1");
    for (let i = 0; i < MAX_PENDING_MOVES + 5; i++) files.say(moved(`f${i}.md`, `g${i}.md`));
    expect(pendingMovesForTest()).toHaveLength(MAX_PENDING_MOVES);
    expect(pendingMovesForTest()[0]?.from).toBe("f5.md");
  });
});

describe("files.moved is read defensively", () => {
  const src = {};
  const parse = (data: Record<string, unknown>) => parseAppMessage({ data: { mini: 1, ...data }, source: src, origin: "null" }, src);
  it("takes two workspace paths and nothing else", () => {
    expect(parse({ ...moved("a/b.md", "a/c.md"), extra: 1 })).toEqual({ type: "files.moved", from: "a/b.md", to: "a/c.md" });
  });
  it("drops the same path twice, an absolute, empty, dotted or control-character path, or a non-string", () => {
    for (const [from, to] of [["a.md", "a.md"], ["/etc/x", "y"], ["", "y"], ["a/../b", "c"], ["a/./b", "c"], ["a//b", "c"], ["a\nb", "c"], [1, "c"], ["a", "b".repeat(4097)]]) {
      expect(parse({ type: "files.moved", from, to })).toBeNull();
    }
  });
});
