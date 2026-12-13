// @vitest-environment happy-dom
// Kin, round ninety: the moves the shell keeps for an Editor that is not open yet live in this window's local storage while
// Kin is on, paths only, at most MAX_PENDING_MOVES per workspace, so a reload of Mini's window keeps them; the next Editor of
// that workspace to get ready hears them once. Kin off removes the key. The real shell bridge; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labKin, labsKnown } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import {
  EDITOR_APP, FILES_APP, KEPT_MOVES_KEY, KIN_MOVED_COMMAND, MAX_PENDING_MOVES, MAX_PENDING_WORKSPACES, boundMoves, pendingMovesForTest, readKeptMoves,
  resetKinMovesForTest, wireKinMoves,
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
  return { ctx: r.ctx, say, told: () => got.filter((m) => m.type === "command" && m.name === KIN_MOVED_COMMAND).map((m) => m.args) };
}
const moved = (from: string, to: string) => ({ type: "files.moved", from, to });
const stored = () => JSON.parse(localStorage.getItem(KEPT_MOVES_KEY) ?? "null");
/** A reload of Mini's window: this document's memory goes, local storage stays. */
const reload = () => { regs.splice(0).forEach((r) => { r.unregister(); }); resetKinMovesForTest(); wireKinMoves(); };

beforeEach(() => { localStorage.clear(); labsKnown.value = true; labKin.value = true; resetKinMovesForTest(); wireKinMoves(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labKin.value = false; labsKnown.value = false; resetKinMovesForTest(); localStorage.clear(); });

describe("moves kept across a reload of Mini's window", () => {
  it("keeps a move for a closed Editor in local storage, paths only, and says it to the next Editor after a reload", () => {
    frame(FILES_APP, "files-1").say(moved("plan.md", "roadmap.md"));
    expect(stored()).toEqual({ v: 1, moves: [{ workspace: "ws-a", from: "plan.md", to: "roadmap.md" }] });
    reload();
    expect(pendingMovesForTest()).toEqual([{ workspace: "ws-a", from: "plan.md", to: "roadmap.md" }]);
    expect(frame(EDITOR_APP, "editor-b", "ws-b").told()).toEqual([]);
    const ed = frame(EDITOR_APP, "editor-1");
    expect(ed.told()).toEqual([{ workspace: "ws-a", from: "plan.md", to: "roadmap.md" }]);
    expect(localStorage.getItem(KEPT_MOVES_KEY)).toBeNull();
    expect(frame(EDITOR_APP, "editor-2").told()).toEqual([]);
  });

  it("waits for the core settings after a reload: kept while Kin is not known, said once it is on", () => {
    frame(FILES_APP, "files-1").say(moved("a.md", "b.md"));
    labsKnown.value = false; labKin.value = false;
    reload();
    const ed = frame(EDITOR_APP, "editor-1");
    expect(ed.told()).toEqual([]);
    expect(stored()?.moves).toHaveLength(1);
    labKin.value = true; labsKnown.value = true; // as labs.ts applies the core settings: the switches, then "known"
    expect(ed.told()).toEqual([{ workspace: "ws-a", from: "a.md", to: "b.md" }]);
    expect(localStorage.getItem(KEPT_MOVES_KEY)).toBeNull();
  });

  it("removes what it kept when Kin goes off, and a reload with Kin off says nothing", () => {
    frame(FILES_APP, "files-1").say(moved("a.md", "b.md"));
    labKin.value = false;
    expect(localStorage.getItem(KEPT_MOVES_KEY)).toBeNull();
    localStorage.setItem(KEPT_MOVES_KEY, JSON.stringify({ v: 1, moves: [{ workspace: "ws-a", from: "a.md", to: "b.md" }] }));
    reload();
    expect(pendingMovesForTest()).toEqual([]);
    expect(localStorage.getItem(KEPT_MOVES_KEY)).toBeNull();
    labKin.value = true;
    expect(frame(EDITOR_APP, "editor-1").told()).toEqual([]);
  });

  it("keeps at most MAX_PENDING_MOVES per workspace, the newest, and another workspace's moves too", () => {
    const files = frame(FILES_APP, "files-1"), filesB = frame(FILES_APP, "files-b", "ws-b");
    filesB.say(moved("x.md", "y.md"));
    for (let i = 0; i < MAX_PENDING_MOVES + 5; i++) files.say(moved(`f${i}.md`, `g${i}.md`));
    const kept = stored().moves as { workspace: string; from: string }[];
    expect(kept.filter((m) => m.workspace === "ws-a")).toHaveLength(MAX_PENDING_MOVES);
    expect(kept.find((m) => m.workspace === "ws-a")?.from).toBe("f5.md");
    expect(kept.filter((m) => m.workspace === "ws-b")).toEqual([{ workspace: "ws-b", from: "x.md", to: "y.md" }]);
  });
});

describe("kept moves read back defensively", () => {
  it("takes only a workspace and two workspace paths from each, and drops anything else", () => {
    const raw = JSON.stringify({ v: 1, moves: [
      { workspace: "ws-a", from: "a.md", to: "b.md", extra: "x" }, { workspace: "ws-a", from: "/etc/x", to: "y" }, { workspace: "", from: "a", to: "b" },
      { workspace: "ws-a", from: "a", to: "a" }, { workspace: "ws-a", from: "a/../b", to: "c" }, { workspace: 1, from: "a", to: "b" }, null, "x",
    ] });
    expect(readKeptMoves(raw)).toEqual([{ workspace: "ws-a", from: "a.md", to: "b.md" }]);
    for (const bad of [null, "", "{", "[]", JSON.stringify({ v: 2, moves: [] }), JSON.stringify({ v: 1 })]) expect(readKeptMoves(bad)).toEqual([]);
  });

  it("bounds the workspaces too, dropping the one whose moves are oldest", () => {
    const moves = Array.from({ length: MAX_PENDING_WORKSPACES + 1 }, (_, i) => ({ workspace: `ws-${i}`, from: "a", to: "b" }));
    const kept = boundMoves(moves);
    expect(kept).toHaveLength(MAX_PENDING_WORKSPACES);
    expect(kept[0]?.workspace).toBe("ws-1");
  });
});
