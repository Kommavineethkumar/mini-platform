// Kin, round two hundred and seventy: a found file followed to its new name and then moved back. A rename the person made in
// Files, or one git recorded for a file moved in the Terminal (round two hundred and forty-six), is kept in memory and the row
// names and opens the file there. When the person then moves it back (a plain `mv` in the Terminal, say), git has nothing left
// to record, so the row read as gone. Now, when the Agent finds such a path gone (the shell's quiet `kin:there` question, which
// Kin sends only while it is on, or a press of Open in the Editor), the name the file had before the newest kept rename that
// brought it there is followed back, only when the host says plainly that it is there. Tested through the real sidebar
// (`publishSidebar`, its real `sidebar.action` handler and row builders) and the real stores; no path leaves the Agent.
import { checkEntryKin } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KinMovesHeard, type HeardMove } from "../src/ui/kinMovedHeard";
import { FOUND_CHECK_FILES, FOUND_OPEN_FILE, movedBackOf, publishSidebar, type FoundRun } from "../src/ui/sidebar";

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
const renamed = (from: string, to: string) => ({ path: to, origPath: from, index: "R", worktree: ".", staged: true, unstaged: false, untracked: false, conflicted: false });
const move = (from: string, to: string, at: number): HeardMove => ({ from, to, at });

/** The Agent's real sidebar over a host whose files are `there`, whose git answers `status`, with the person's renames `person`. */
const harness = (opts: { there?: Set<string>; status?: () => Promise<unknown>; runs?: Record<string, FoundRun>; person?: KinMovesHeard; taken?: () => boolean } = {}) => {
  const handlers: Record<string, (e: Record<string, unknown>) => Promise<unknown>> = {};
  const views: unknown[] = [];
  const sets: { id: string; title?: string; actions?: unknown }[][] = [];
  const stats: string[] = [];
  const there = opts.there ?? new Set<string>();
  let status = opts.status ?? (async () => ({ files: [] }));
  const mini = {
    context: { workspace: "w1" },
    cap: async (_id: string, _op: string, args: { path: string }) => { stats.push(args.path); return there.has(args.path) ? { exists: true, kind: "file" } : { exists: false }; },
    git: { status: () => status() },
    sidebar: {
      set: async (entries: { id: string }[]) => { sets.push(entries); },
      upsert: async (entries: { id: string }[]) => { sets.push(entries); },
      on: (name: string, h: (e: Record<string, unknown>) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
    },
    ui: { openView: (v: unknown) => { views.push(v); } },
  };
  const state = { convs: [conv], runs: opts.runs ?? { r1: run() } };
  const c = { mini, state, runningConversations: () => new Set(), open: async () => {}, subscribe: () => () => {}, folderTaken: opts.taken ?? (() => false) };
  const stop = publishSidebar(mini as never, c as never, opts.person ? { kinMoves: opts.person } : {});
  const row = (id = "found:r1:f0") => [...sets].reverse().flat().find((e) => e.id === id);
  const check = (ids: unknown = ["found:r1:f0"]) => handlers.action?.({ id: "found:r1:f0", action: FOUND_CHECK_FILES, ids });
  const press = (id = "found:r1:f0") => handlers.action?.({ id, action: FOUND_OPEN_FILE });
  const setStatus = (s: () => Promise<unknown>) => { status = s; };
  return { views, sets, stats, there, state, stop, row, check, press, setStatus };
};

afterEach(() => { vi.useRealTimers(); });

describe("the name a file had before it was moved (movedBackOf)", () => {
  const runs = { r1: run() };
  it("is the newest kept rename's old name, a folder's too, made since the file's run started", () => {
    expect(movedBackOf([move("src/queue.ts", "src/queue-ring.ts", 20)], "src/queue-ring.ts", 1, runs)).toBe("src/queue.ts");
    // A chain: the newest rename that brought it here is undone, one step.
    expect(movedBackOf([move("src/queue.ts", "src/a.ts", 20), move("src/a.ts", "src/b.ts", 30)], "src/b.ts", 1, runs)).toBe("src/a.ts");
    // A folder renamed: the file's place under the folder's old name.
    expect(movedBackOf([move("src", "lib", 20)], "lib/queue.ts", 1, runs)).toBe("src/queue.ts");
    // A later rename of something else does not hide the one that brought it here.
    expect(movedBackOf([move("src/queue.ts", "src/q.ts", 20), move("docs/a.md", "docs/b.md", 30)], "src/q.ts", 1, runs)).toBe("src/queue.ts");
  });

  it("is nothing with no such rename, one made before the run started, a run's own file at the old name since, or an odd path", () => {
    expect(movedBackOf([], "src/q.ts", 1, runs)).toBeUndefined();
    expect(movedBackOf([move("src/a.ts", "src/b.ts", 20)], "src/q.ts", 1, runs)).toBeUndefined();
    expect(movedBackOf([move("src/queue.ts", "src/q.ts", 20)], "src/q.ts", 25, runs)).toBeUndefined();
    const wroteAgain = { r1: run(), r2: run({ id: "r2", startedAt: 30, endedAt: 31, files: [{ action: "editor.write.v1", app: EDITOR, path: "src/queue.ts", existed: false, at: 30 }] }) };
    expect(movedBackOf([move("src/queue.ts", "src/q.ts", 20)], "src/q.ts", 1, wroteAgain)).toBeUndefined();
    expect(movedBackOf([move("src/queue.ts", "src/q.ts", 20)], "/abs/src/q.ts", 1, runs)).toBeUndefined();
    expect(movedBackOf([move("src/queue.ts", "src/q.ts", 20)], "../src/q.ts", 1, runs)).toBeUndefined();
  });
});

describe("a found file followed to its new name and then moved back (Kin, round two hundred and seventy)", () => {
  it("after git followed it, is followed back on the shell's question and opens where it is", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts", "src/queue-ring.ts"]), status: async () => ({ files: [renamed("src/queue.ts", "src/queue-ring.ts")] }) });
    expect(await h.check(["found:r1:f0", "found:r1:f1"])).toEqual({ done: true, gone: [] });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row()?.title).toBe("queue-ring.ts");
    // Moved back in the Terminal: git records nothing now, and the old name is there again.
    h.there.delete("src/queue-ring.ts");
    h.there.add("src/queue.ts");
    h.setStatus(async () => ({ files: [] }));
    const answer = await h.check(["found:r1:f0", "found:r1:f1"]);
    expect(answer).toEqual({ done: true, gone: [] });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row()?.title).toBe("queue.ts");
    expect(h.row()?.actions).toEqual(OPEN_FILE);
    expect(h.row("found:r1:f1")?.title).toBe("ring.ts");
    expect(await h.press()).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue.ts", kinFrom: "c1" } }]);
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    expect(JSON.stringify(answer)).not.toContain("src/");
    for (const s of h.sets) for (const e of s) expect(checkEntryKin(e as never).ok).toBe(true);
    // Moved again (git records it again): followed forward once more.
    h.there.delete("src/queue.ts");
    h.there.add("src/queue-ring.ts");
    h.setStatus(async () => ({ files: [renamed("src/queue.ts", "src/queue-ring.ts")] }));
    expect(await h.check()).toEqual({ done: true, gone: [] });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row()?.title).toBe("queue-ring.ts");
    h.stop();
  });

  it("after a rename the person made in Files, is followed back on a press, which opens it and names it by its old name", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const person = new KinMovesHeard();
    person.add({ workspace: "w1", from: "src/queue.ts", to: "src/queue-ring.ts", at: 20 });
    const h = harness({ there: new Set(["src/queue.ts"]), person });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row()?.title).toBe("queue-ring.ts");
    expect(await h.press()).toEqual({ done: true, title: "queue.ts" });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue.ts", kinFrom: "c1" } }]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row()?.title).toBe("queue.ts");
    expect(h.row()?.actions).toEqual(OPEN_FILE);
    // The person's own store keeps only what Mini's window told it.
    expect(person.of("w1")).toEqual([{ from: "src/queue.ts", to: "src/queue-ring.ts", at: 20 }]);
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    h.stop();
  });

  it("after a folder the person renamed, follows each file of it back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const person = new KinMovesHeard();
    person.add({ workspace: "w1", from: "src", to: "lib", at: 20 });
    const h = harness({ there: new Set(["src/queue.ts", "src/ring.ts"]), person });
    await vi.advanceTimersByTimeAsync(20);
    expect([h.row()?.title, h.row("found:r1:f1")?.title]).toEqual(["queue.ts", "ring.ts"]);
    expect(await h.check(["found:r1:f0", "found:r1:f1"])).toEqual({ done: true, gone: [] });
    expect(await h.press("found:r1:f1")).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/ring.ts", kinFrom: "c1" } }]);
    h.stop();
  });

  it("reads as gone as before when the old name is not there, on any doubt, after a private run, or for a run's own rename", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const heardAt20 = () => { const p = new KinMovesHeard(); p.add({ workspace: "w1", from: "src/queue.ts", to: "src/queue-ring.ts", at: 20 }); return p; };
    // Not there under either name.
    const nowhere = harness({ person: heardAt20() });
    expect(await nowhere.check()).toEqual({ done: true, gone: ["found:r1:f0"] });
    expect(nowhere.stats).toEqual(["src/queue-ring.ts", "src/queue.ts"]);
    nowhere.stop();
    // The host cannot say (the person took the folder back): nothing is followed or marked.
    let taken = false;
    const doubt = harness({ there: new Set(["src/queue.ts"]), person: heardAt20(), taken: () => taken });
    taken = true;
    expect(await doubt.check()).toEqual({ done: true, gone: [] });
    expect(doubt.views).toEqual([]);
    doubt.stop();
    // A run that may not share did something since: it may have moved the file itself.
    const hid = run({ id: "r9", conversationId: "c9", context: { incognito: true }, startedAt: 30, endedAt: 31, files: [] });
    const hidden = harness({ there: new Set(["src/queue.ts"]), person: heardAt20(), runs: { r1: run(), r9: hid } });
    expect(await hidden.check()).toEqual({ done: true, gone: ["found:r1:f0"] });
    expect(await hidden.press()).toEqual({ done: false, gone: true });
    expect(hidden.views).toEqual([]);
    hidden.stop();
    // A rename the run made itself is not undone: with nothing the person or git renamed, it reads as gone.
    const own = run({
      steps: [{ id: "s2", kind: "tool", action: "files.rename.v1", title: "Rename", status: "ok", startedAt: 4, output: { path: "src/queue-ring.ts", from: "src/queue.ts" } }] as FoundRun["steps"],
    });
    const runs = harness({ there: new Set(["src/queue.ts"]), runs: { r1: own } });
    await vi.advanceTimersByTimeAsync(20);
    expect(runs.row()?.title).toBe("queue-ring.ts");
    expect(await runs.check()).toEqual({ done: true, gone: ["found:r1:f0"] });
    runs.stop();
  });

  it("asks nothing unless the shell asks or the person presses", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const person = new KinMovesHeard();
    person.add({ workspace: "w1", from: "src/queue.ts", to: "src/queue-ring.ts", at: 20 });
    const h = harness({ there: new Set(["src/queue.ts"]), person });
    await vi.advanceTimersByTimeAsync(50);
    expect(h.stats).toEqual([]);
    expect(h.views).toEqual([]);
    h.stop();
  });
});
