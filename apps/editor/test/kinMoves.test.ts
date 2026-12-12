// Kin, round eighty-three: a maker and a Copy link follow a file the person renamed in Files (src/kinMoves.ts). Pure moves of
// the kept records, and the shell's `kin.moved` command read back defensively.
import { afterEach, describe, expect, it } from "vitest";
import { KIN_MOVED_COMMAND, MAX_QUEUED_MOVES, forksMoved, kinMoves, madeMoved, movedPath, readKinMove, watchKinMoves } from "../src/kinMoves";
import type { MadeFile, Places } from "../src/place";

const AGENT = "dev.mini.agent";
const made = (path: string, id = "c1", at = 1): MadeFile => ({ path, appId: AGENT, id, at });
const places = (forks: { path: string; from: string; at?: number }[]): Places => ({ v: 1, pins: [{ path: "keep.md", at: 1 }], forks: forks.map((f) => ({ at: 1, ...f })) });

afterEach(() => { kinMoves.reset(); });

describe("movedPath", () => {
  it("moves the file itself and anything under a folder, nothing else", () => {
    expect(movedPath("a.md", "a.md", "b.md")).toBe("b.md");
    expect(movedPath("notes/x/y.md", "notes", "docs")).toBe("docs/x/y.md");
    expect(movedPath("notes-old/y.md", "notes", "docs")).toBeNull();
    expect(movedPath("other.md", "a.md", "b.md")).toBeNull();
  });
});

describe("a maker follows a renamed file", () => {
  it("one file: keeps its chat and time at the new path, others stay", () => {
    expect(madeMoved([made("plan.md", "c1", 5), made("util.ts", "c2")], "plan.md", "roadmap.md")).toEqual([made("roadmap.md", "c1", 5), made("util.ts", "c2")]);
  });

  it("a folder: every maker under it moves, a look-alike sibling does not", () => {
    const out = madeMoved([made("notes/a.md"), made("notes/sub/b.md", "c2"), made("notes-old/c.md", "c3")], "notes", "docs");
    expect(out.map((m) => m.path)).toEqual(["docs/a.md", "docs/sub/b.md", "notes-old/c.md"]);
  });

  it("no record under the old path: the very same list", () => {
    const list = [made("util.ts")];
    expect(madeMoved(list, "plan.md", "roadmap.md")).toBe(list);
    expect(madeMoved([], "plan.md", "roadmap.md")).toEqual([]);
  });

  it("wins over a maker kept for a file once at the new path, and drops one whose new path cannot be a row", () => {
    expect(madeMoved([made("b.md", "old"), made("a.md", "c1")], "a.md", "b.md")).toEqual([made("b.md", "c1")]);
    expect(madeMoved([made("a.md")], "a.md", "x".repeat(201))).toEqual([]);
  });
});

describe("a Copy link follows a renamed copy or original", () => {
  it("the copy or the file it came from, each where it went; pins stay", () => {
    const p = places([{ path: "plan copy.md", from: "plan.md" }]);
    expect(forksMoved(p, "plan.md", "roadmap.md")).toEqual({ ...p, forks: [{ path: "plan copy.md", from: "roadmap.md", at: 1 }] });
    expect(forksMoved(p, "plan copy.md", "draft.md").forks).toEqual([{ path: "draft.md", from: "plan.md", at: 1 }]);
    expect(forksMoved(p, "plan.md", "roadmap.md").pins).toBe(p.pins);
  });

  it("a folder moves both ends that are under it", () => {
    const p = places([{ path: "notes/a copy.md", from: "notes/a.md" }, { path: "x.md", from: "notes/sub/y.md" }, { path: "z.md", from: "w.md" }]);
    expect(forksMoved(p, "notes", "docs").forks).toEqual([
      { path: "docs/a copy.md", from: "docs/a.md", at: 1 }, { path: "x.md", from: "docs/sub/y.md", at: 1 }, { path: "z.md", from: "w.md", at: 1 },
    ]);
  });

  it("no link under the old path: the very same places", () => {
    const p = places([{ path: "z.md", from: "w.md" }]);
    expect(forksMoved(p, "a.md", "b.md")).toBe(p);
    const none: Places = { v: 1, pins: [] };
    expect(forksMoved(none, "a.md", "b.md")).toBe(none);
  });

  it("a moved copy wins over a link kept for a file once at its new path; a link that would name itself goes", () => {
    const p = places([{ path: "b.md", from: "old.md" }, { path: "a.md", from: "src.md" }]);
    expect(forksMoved(p, "a.md", "b.md").forks).toEqual([{ path: "b.md", from: "src.md", at: 1 }]);
    expect(forksMoved(places([{ path: "a.md", from: "b.md" }]), "a.md", "b.md")).not.toHaveProperty("forks");
  });
});

describe("the shell's kin.moved", () => {
  it("reads two workspace paths and the workspace", () => {
    expect(readKinMove({ workspace: "ws-a", from: "a/b.md", to: "a/c.md", extra: 1 })).toEqual({ workspace: "ws-a", from: "a/b.md", to: "a/c.md" });
  });

  it("drops anything else: the same path, an absolute or dotted path, a folder into itself, no workspace", () => {
    for (const args of [null, [], "x", { workspace: "ws-a", from: "a.md", to: "a.md" }, { workspace: "ws-a", from: "/a.md", to: "b.md" },
      { workspace: "ws-a", from: "a/../b", to: "c" }, { workspace: "ws-a", from: "a", to: "a/b" }, { workspace: "ws-a", from: "a/b", to: "a" },
      { from: "a.md", to: "b.md" }, { workspace: "ws-a", from: "a\u0000", to: "b" }, { workspace: "ws-a", from: 1, to: "b" }]) {
      expect(readKinMove(args)).toBeNull();
    }
  });

  it("is heard before the view is up, kept until taken, at most MAX_QUEUED_MOVES", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const stop = watchKinMoves({ on: (_ev, cb) => { fn = cb; return () => { fn = undefined; }; } });
    fn?.({ name: "labs.kin", args: { on: true } });
    fn?.({ name: KIN_MOVED_COMMAND, args: { workspace: "ws-a", from: "a.md", to: "a.md" } });
    expect(kinMoves.take()).toEqual([]);
    let heard = 0;
    const off = kinMoves.subscribe(() => { heard++; });
    for (let i = 0; i < MAX_QUEUED_MOVES + 2; i++) fn?.({ name: KIN_MOVED_COMMAND, args: { workspace: "ws-a", from: `f${i}.md`, to: `g${i}.md` } });
    expect(heard).toBe(MAX_QUEUED_MOVES + 2);
    const taken = kinMoves.take();
    expect(taken).toHaveLength(MAX_QUEUED_MOVES);
    expect(taken[0]).toEqual({ workspace: "ws-a", from: "f2.md", to: "g2.md" });
    expect(kinMoves.take()).toEqual([]);
    off(); stop();
    expect(fn).toBeUndefined();
  });
});
