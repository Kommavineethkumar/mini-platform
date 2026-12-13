// Kin, round two hundred and forty-six: a found file moved in the Terminal (or by any tool) reads as gone only when git has
// recorded no rename for it. When the Agent finds a found file gone (the shell's quiet `kin:there` question, or a press of Open
// in the Editor), it asks git once for the renames recorded in its index (`host.git` `status`, read-only, already declared) and
// follows the file to its new path when the host says it is there: the row is published again under its new name, still
// offering Open in the Editor, and opens there. Nothing is inferred from content, no path leaves the Agent, and on any doubt the
// file reads as gone as before.
import { checkEntryKin } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GIT_RENAMES_MS, MAX_GIT_STATUS_FILES, gitRenames, gitRenamesOf } from "../src/ui/kinGitMoves";
import { KinMovesHeard } from "../src/ui/kinMovedHeard";
import { FOUND_CHECK_FILES, FOUND_OPEN_FILE, checkFoundFiles, gitFollower, privateSince, publishSidebar, type FoundGone, type FoundRun } from "../src/ui/sidebar";

const EDITOR = "dev.mini.editor";
const conv = { id: "c1", title: "Queues", updatedAt: 10, lastRunId: "r1", lastStatus: "done" as const };
const files = [
  { action: "editor.write.v1", app: EDITOR, path: "src/queue.ts", existed: true, at: 3 },
  { action: "editor.write.v1", app: EDITOR, path: "src/ring.ts", existed: true, at: 4 },
];
const run = (over: Partial<FoundRun> = {}): FoundRun => ({
  id: "r1", conversationId: "c1", startedAt: 1, endedAt: 5, steps: [], sources: [], files, ...over,
});
const OPEN_FILE = [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }];
const renamed = (from: string, to: string, index = "R") => ({ path: to, origPath: from, index, worktree: ".", staged: true, unstaged: false, untracked: false, conflicted: false });

type Status = () => Promise<unknown>;

/** The Agent's sidebar over a host whose files are `there` and whose git answers `status`. */
const harness = (opts: { there?: Set<string>; status?: Status | null; runs?: Record<string, FoundRun>; taken?: boolean } = {}) => {
  const handlers: Record<string, (e: Record<string, unknown>) => Promise<unknown>> = {};
  const views: unknown[] = [];
  const sets: { id: string; title?: string; actions?: unknown }[][] = [];
  const stats: string[] = [];
  let gitAsks = 0;
  const there = opts.there ?? new Set<string>();
  const status: Status = opts.status ?? (async () => ({ files: [renamed("src/queue.ts", "src/queue-ring.ts")] }));
  const mini = {
    context: { workspace: "w1" },
    cap: async (_id: string, _op: string, args: { path: string }) => { stats.push(args.path); return there.has(args.path) ? { exists: true, kind: "file" } : { exists: false }; },
    ...(opts.status === null ? {} : { git: { status: (o?: unknown) => { gitAsks++; expect(o).toEqual({}); return status(); } } }),
    sidebar: {
      set: async (entries: { id: string }[]) => { sets.push(entries); },
      upsert: async (entries: { id: string }[]) => { sets.push(entries); },
      on: (name: string, h: (e: Record<string, unknown>) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
    },
    ui: { openView: (v: unknown) => { views.push(v); } },
  };
  const state = { convs: [conv], runs: opts.runs ?? { r1: run() } };
  const c = { mini, state, runningConversations: () => new Set(), open: async () => {}, subscribe: () => () => {}, folderTaken: () => !!opts.taken };
  const stop = publishSidebar(mini as never, c as never);
  const row = (id: string) => [...sets].reverse().flat().find((e) => e.id === id);
  const check = (ids: unknown) => handlers.action?.({ id: "found:r1:f0", action: FOUND_CHECK_FILES, ids });
  const press = (id = "found:r1:f0") => handlers.action?.({ id, action: FOUND_OPEN_FILE });
  return { views, sets, stats, there, state, stop, row, check, press, gitAsks: () => gitAsks };
};

afterEach(() => { vi.useRealTimers(); });

describe("the renames git has recorded", () => {
  it("reads only index renames between two workspace paths", () => {
    const out = gitRenamesOf({ files: [
      renamed("src/queue.ts", "src/ring.ts"),
      renamed("a.ts", "b.ts", "C"), // a copy
      renamed("c.ts", "d.ts", "M"),
      { path: "e.ts", index: "?", origPath: null },
      renamed("/etc/x", "y.ts"), renamed("x.ts", "../y.ts"), renamed("x.ts", "C:/y.ts"), renamed("x.ts", "src//y.ts"),
      renamed("same.ts", "same.ts"), renamed("dir", "dir/inner"), renamed("dir/inner", "dir"),
      renamed("twice.ts", "one.ts"), renamed("twice.ts", "two.ts"),
      renamed("ctl.ts", "c\u0007.ts"), { index: "R", origPath: 7, path: "x" }, null, "R",
    ] });
    expect([...out]).toEqual([["src/queue.ts", "src/ring.ts"]]);
    for (const odd of [undefined, null, 3, "x", {}, { files: "x" }, { files: {} }]) expect(gitRenamesOf(odd).size).toBe(0);
    const many = Array.from({ length: MAX_GIT_STATUS_FILES + 5 }, (_, i) => renamed(`f${i}.ts`, `g${i}.ts`));
    expect(gitRenamesOf({ files: many }).size).toBe(MAX_GIT_STATUS_FILES);
  });

  it("asks git once, with no repository named, and answers null on every doubt", async () => {
    const ok = { mini: { context: { workspace: "w1" }, git: { status: async (o?: unknown) => { expect(o).toEqual({}); return { files: [renamed("a.ts", "b.ts")] }; } } } };
    expect([...(await gitRenames(ok)) ?? []]).toEqual([["a.ts", "b.ts"]]);
    expect(await gitRenames({ mini: { context: { workspace: "w1" } } })).toBeNull();
    expect(await gitRenames({ ...ok, folderTaken: () => true })).toBeNull();
    expect(await gitRenames({ ...ok, folderTaken: () => { throw new Error("x"); } })).toBeNull();
    expect(await gitRenames({ mini: { context: { workspace: "w1" }, git: { status: async () => { throw new Error("not a repository"); } } } })).toBeNull();
    expect(await gitRenames({ mini: { context: { workspace: "w1" }, git: { status: async () => ({ clean: true }) } } })).toBeNull();
    const moving = { mini: { context: { workspace: "w1" }, git: { status: async () => { moving.mini.context.workspace = "w2"; return { files: [renamed("a.ts", "b.ts")] }; } } } };
    expect(await gitRenames(moving)).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = gitRenames({ mini: { context: { workspace: "w1" }, git: { status: () => new Promise(() => {}) } } });
    await vi.advanceTimersByTimeAsync(GIT_RENAMES_MS + 10);
    expect(await slow).toBeNull();
  });

  it("a run that may not share and did something since the file's run started stops the follow", () => {
    expect(privateSince({ r1: run() }, 1)).toBe(false);
    const hid = run({ id: "r9", conversationId: "c9", context: { incognito: true }, startedAt: 2, endedAt: 8 });
    expect(privateSince({ r1: run(), r9: hid }, 1)).toBe(true);
    expect(privateSince({ r1: run(), r9: hid }, 9)).toBe(false);
    expect(privateSince(undefined, 0)).toBe(false);
  });
});

describe("a found file git records as renamed", () => {
  it("is followed on the shell's question: published again by its new name, still offered, and answered as not gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts", "src/queue-ring.ts"]) });
    expect(h.row("found:r1:f0")?.title).toBe("queue.ts");
    const answer = await h.check(["found:r1:f0", "found:r1:f1"]);
    expect(answer).toEqual({ done: true, gone: [] });
    expect(h.gitAsks()).toBe(1);
    expect(h.stats).toEqual(["src/queue.ts", "src/ring.ts", "src/queue-ring.ts"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.title).toBe("queue-ring.ts");
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    expect(h.row("found:r1:f1")?.title).toBe("ring.ts");
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    expect(JSON.stringify(answer)).not.toContain("src/");
    for (const s of h.sets) for (const e of s) expect(checkEntryKin(e as never).ok).toBe(true);
    // The press opens the file where it is now, with the chat as where it opened from.
    expect(await h.press()).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue-ring.ts", kinFrom: "c1" } }]);
    // Followed once: the next question checks the new path, and git is not asked again.
    expect(await h.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    expect(h.gitAsks()).toBe(1);
    h.stop();
  });

  it("is followed on a press too, which opens it there and names it by its new name", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/queue-ring.ts"]) });
    const answer = await h.press();
    expect(answer).toEqual({ done: true, title: "queue-ring.ts" });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue-ring.ts", kinFrom: "c1" } }]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.title).toBe("queue-ring.ts");
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    h.stop();
  });

  it("asks git once for every gone file of one question, and only when a file is gone", async () => {
    const both = harness({
      there: new Set(["lib/queue.ts", "lib/ring.ts"]),
      status: async () => ({ files: [renamed("src/queue.ts", "lib/queue.ts"), renamed("src/ring.ts", "lib/ring.ts")] }),
    });
    expect(await both.check(["found:r1:f0", "found:r1:f1"])).toEqual({ done: true, gone: [] });
    expect(both.gitAsks()).toBe(1);
    expect(await both.press("found:r1:f1")).toEqual({ done: true });
    expect(both.views).toEqual([{ app: EDITOR, view: "main", params: { path: "lib/ring.ts", kinFrom: "c1" } }]);
    both.stop();

    const allThere = harness({ there: new Set(["src/queue.ts", "src/ring.ts"]) });
    expect(await allThere.check(["found:r1:f0", "found:r1:f1"])).toEqual({ done: true, gone: [] });
    expect(await allThere.press()).toEqual({ done: true });
    expect(allThere.gitAsks()).toBe(0);
    allThere.stop();

    // Publishing alone, as the view does whatever the lab says, asks git nothing.
    const quiet = harness();
    expect(quiet.gitAsks()).toBe(0);
    expect(quiet.stats).toEqual([]);
    quiet.stop();
  });

  it("reads as gone as before when git records no rename for it, or on any doubt", async () => {
    const cases: { name: string; there?: string[]; status?: Status | null; runs?: Record<string, FoundRun>; taken?: boolean }[] = [
      { name: "no rename recorded and no diff to compare (a plain mv, not staged)", there: ["src/ring.ts", "src/queue-ring.ts"], status: async () => ({ files: [{ path: "src/queue.ts", index: ".", worktree: "D" }, { path: "src/queue-ring.ts", index: "?", worktree: "?" }] }) },
      { name: "a copy, not a rename", there: ["src/ring.ts", "src/queue-ring.ts"], status: async () => ({ files: [renamed("src/queue.ts", "src/queue-ring.ts", "C")] }) },
      { name: "the new path is not there", there: ["src/ring.ts"] },
      { name: "no git here", there: ["src/ring.ts", "src/queue-ring.ts"], status: null },
      { name: "not a repository", there: ["src/ring.ts", "src/queue-ring.ts"], status: async () => { throw new Error("not a repository"); } },
      { name: "a run that may not share since", there: ["src/ring.ts", "src/queue-ring.ts"], runs: { r1: run(), r9: run({ id: "r9", conversationId: "c9", context: { incognito: true }, startedAt: 6, endedAt: 7, files: [] }) } },
    ];
    for (const k of cases) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const h = harness({ there: new Set(k.there ?? []), ...(k.status !== undefined ? { status: k.status } : {}), ...(k.runs ? { runs: k.runs } : {}) });
      expect(await h.check(["found:r1:f0"]), k.name).toEqual({ done: true, gone: ["found:r1:f0"] });
      await vi.advanceTimersByTimeAsync(20);
      expect(h.row("found:r1:f0")?.title, k.name).toBe("queue.ts");
      expect(h.row("found:r1:f0")?.actions, k.name).toBeUndefined();
      expect(await h.press(), k.name).toEqual({ done: false, gone: true });
      expect(h.views, k.name).toEqual([]);
      h.stop();
      vi.useRealTimers();
    }
  });

  it("follows only the gone file git names, keeps the move in memory only, and moves nothing else", async () => {
    const moves = new KinMovesHeard();
    const state = { convs: [conv], runs: { r1: run() } };
    const there = new Set(["src/ring.ts", "src/queue-ring.ts", "src/other.ts"]);
    const c = {
      mini: {
        context: { workspace: "w1" },
        cap: async (_: string, __: string, a: { path: string }) => (there.has(a.path) ? { exists: true } : { exists: false }),
        git: { status: async () => ({ files: [renamed("src/queue.ts", "src/queue-ring.ts"), renamed("src/old.ts", "src/other.ts")] }) },
      },
      state,
    };
    const follow = gitFollower(c as never, moves);
    const gone: FoundGone = new Map();
    const out = await checkFoundFiles(c as never, ["found:r1:f0", "found:r1:f1"], gone, () => 50, () => moves.of("w1"), follow);
    expect(out).toEqual({ gone: [], changed: true });
    expect(moves.of("w1")).toEqual([{ from: "src/queue.ts", to: "src/queue-ring.ts", at: 50 }]);
    expect(moves.of("w2")).toEqual([]);
    expect(gone.size).toBe(0);
    // A follow with no workspace, or for files git does not name, keeps nothing.
    const none = gitFollower({ ...c, mini: { ...c.mini, context: {} } } as never, new KinMovesHeard());
    expect((await none([{ path: "src/queue.ts", since: 0 }], 60)).size).toBe(0);
    expect((await follow([{ path: "src/ring.ts", since: 0 }], 60)).size).toBe(0);
    expect(moves.of("w1").length).toBe(1);
  });
});
