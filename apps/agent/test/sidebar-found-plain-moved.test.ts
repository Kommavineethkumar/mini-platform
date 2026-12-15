// Kin, round two hundred and forty-nine: a found file moved with a plain `mv` in the Terminal, not yet staged, is followed to
// its new name. Git records no rename for such a move until it is staged; it lists the file as deleted in the work tree beside
// an untracked one. For a found file the Agent finds gone, and only when git lists it that way, the Agent asks `host.git`
// `diff` once (read-only, already declared, with `includeUntracked`) for those paths alone and follows the file to the one
// untracked file whose text is exactly the text git holds for it, as git pairs an exact rename once staged. Never a near match,
// an empty or binary file, two candidates, or on any doubt; no path or text leaves the Agent.
import { checkEntryKin } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GIT_RENAMES_MS, MAX_MOVE_CANDIDATES, exactMovesOf, gitRenames, unstagedOf } from "../src/ui/kinGitMoves";
import { FOUND_CHECK_FILES, FOUND_OPEN_FILE, publishSidebar, type FoundRun } from "../src/ui/sidebar";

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

const QUEUE = ["export const size = 8;", "", "export function push() {}"];
/** The patch git gives for a tracked file deleted in the work tree. */
const delPatch = (path: string, lines: readonly string[], noEol = false) =>
  `diff --git a/${path} b/${path}\ndeleted file mode 100644\nindex 3b18e51..0000000\n--- a/${path}\n+++ /dev/null\n` +
  `@@ -1${lines.length === 1 ? "" : `,${lines.length}`} +0,0 @@\n${lines.map((l) => `-${l}\n`).join("")}${noEol ? "\\ No newline at end of file\n" : ""}`;
/** The patch the host makes for an untracked text file (`new_file_patch`). */
const addPatch = (path: string, lines: readonly string[], noEol = false) =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n` +
  `${lines.map((l) => `+${l}\n`).join("")}${noEol ? "\\ No newline at end of file\n" : ""}`;
const deletedRow = (path: string) => ({ path, origPath: null, index: ".", worktree: "D", staged: false, unstaged: true, untracked: false, conflicted: false });
const untrackedRow = (path: string) => ({ path, origPath: null, index: "?", worktree: "?", staged: false, unstaged: false, untracked: true, conflicted: false });
const renamedRow = (from: string, to: string) => ({ path: to, origPath: from, index: "R", worktree: ".", staged: true, unstaged: false, untracked: false, conflicted: false });

const plainMove = { files: [deletedRow("src/queue.ts"), untrackedRow("src/queue-ring.ts")] };
const plainDiff = { patch: delPatch("src/queue.ts", QUEUE) + addPatch("src/queue-ring.ts", QUEUE) };

type Ask = (o?: unknown) => Promise<unknown>;

/** The Agent's sidebar over a host whose files are `there` and whose git answers `status` and `diff`. */
const harness = (opts: { there?: Set<string>; status?: Ask; diff?: Ask | null; runs?: Record<string, FoundRun> } = {}) => {
  const handlers: Record<string, (e: Record<string, unknown>) => Promise<unknown>> = {};
  const views: unknown[] = [];
  const sets: { id: string; title?: string; actions?: unknown }[][] = [];
  const asks: { op: string; o: unknown }[] = [];
  const there = opts.there ?? new Set<string>();
  const status: Ask = opts.status ?? (async () => plainMove);
  const diff: Ask = opts.diff ?? (async () => plainDiff);
  const mini = {
    context: { workspace: "w1" },
    cap: async (_id: string, _op: string, args: { path: string }) => (there.has(args.path) ? { exists: true, kind: "file" } : { exists: false }),
    git: {
      status: (o?: unknown) => { asks.push({ op: "status", o }); return status(o); },
      ...(opts.diff === null ? {} : { diff: (o?: unknown) => { asks.push({ op: "diff", o }); return diff(o); } }),
    },
    sidebar: {
      set: async (entries: { id: string }[]) => { sets.push(entries); },
      upsert: async (entries: { id: string }[]) => { sets.push(entries); },
      on: (name: string, h: (e: Record<string, unknown>) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
    },
    ui: { openView: (v: unknown) => { views.push(v); } },
  };
  const state = { convs: [conv], runs: opts.runs ?? { r1: run() } };
  const c = { mini, state, runningConversations: () => new Set(), open: async () => {}, subscribe: () => () => {}, folderTaken: () => false };
  const stop = publishSidebar(mini as never, c as never);
  const row = (id: string) => [...sets].reverse().flat().find((e) => e.id === id);
  const check = (ids: unknown) => handlers.action?.({ id: "found:r1:f0", action: FOUND_CHECK_FILES, ids });
  const press = (id = "found:r1:f0") => handlers.action?.({ id, action: FOUND_OPEN_FILE });
  return { views, sets, asks, there, stop, row, check, press };
};

afterEach(() => { vi.useRealTimers(); });

describe("what git lists for a plain move", () => {
  it("reads only gone files deleted in the work tree, and untracked files, the gone file's extension first", () => {
    const out = unstagedOf({ files: [
      deletedRow("src/queue.ts"),
      { ...deletedRow("src/staged.ts"), index: "D", worktree: "." }, // an `rm` already staged
      { ...deletedRow("src/edited.ts"), worktree: "M" },
      deletedRow("src/not-gone.ts"), // not asked about
      untrackedRow("notes.md"), untrackedRow("src/ring.ts"), untrackedRow("/etc/x.ts"), untrackedRow("../y.ts"), untrackedRow("src//z.ts"),
      untrackedRow("src/queue.ts"), null, "?", { index: "?", worktree: "?", path: 7 },
    ] }, ["src/queue.ts", "src/staged.ts", "src/edited.ts"]);
    expect(out).toEqual({ deleted: ["src/queue.ts"], untracked: ["src/ring.ts", "notes.md"] });
    // Nothing to compare: no gone file listed as deleted, no untracked file, nothing asked, or an odd answer.
    expect(unstagedOf({ files: [untrackedRow("a.ts")] }, ["src/queue.ts"])).toEqual({ deleted: [], untracked: [] });
    expect(unstagedOf({ files: [deletedRow("src/queue.ts")] }, ["src/queue.ts"])).toEqual({ deleted: [], untracked: [] });
    expect(unstagedOf(plainMove, [])).toEqual({ deleted: [], untracked: [] });
    for (const odd of [undefined, null, 3, "x", {}, { files: "x" }]) expect(unstagedOf(odd, ["src/queue.ts"])).toEqual({ deleted: [], untracked: [] });
    // At most MAX_MOVE_CANDIDATES untracked files.
    const many = Array.from({ length: MAX_MOVE_CANDIDATES + 9 }, (_, i) => untrackedRow(`u${i}.md`));
    const capped = unstagedOf({ files: [deletedRow("src/queue.ts"), ...many, untrackedRow("late.ts")] }, ["src/queue.ts"]);
    expect(capped.untracked.length).toBe(MAX_MOVE_CANDIDATES);
    expect(capped.untracked[0]).toBe("late.ts");
  });

  it("pairs a gone file with the one untracked file whose text is exactly git's", () => {
    expect([...exactMovesOf(plainDiff, ["src/queue.ts"], ["src/queue-ring.ts"])]).toEqual([["src/queue.ts", "src/queue-ring.ts"]]);
    // A one-line file, and a file with no newline at its end on both sides.
    const one = delPatch("a.ts", ["x"], true) + addPatch("lib/a.ts", ["x"], true);
    expect([...exactMovesOf({ patch: one }, ["a.ts"], ["lib/a.ts"])]).toEqual([["a.ts", "lib/a.ts"]]);
    // Two plain moves in one answer.
    const two = delPatch("a.ts", ["a"]) + delPatch("b.ts", ["b"]) + addPatch("x/b.ts", ["b"]) + addPatch("x/a.ts", ["a"]);
    expect([...exactMovesOf({ patch: two }, ["a.ts", "b.ts"], ["x/a.ts", "x/b.ts"])].sort()).toEqual([["a.ts", "x/a.ts"], ["b.ts", "x/b.ts"]]);
  });

  it("pairs nothing that is not plainly the same file", () => {
    const none = (patch: string, deleted = ["src/queue.ts"], untracked = ["src/queue-ring.ts"]) => exactMovesOf({ patch }, deleted, untracked).size;
    const del = delPatch("src/queue.ts", QUEUE);
    expect(none(del + addPatch("src/queue-ring.ts", [...QUEUE, "// edited"])), "edited after the move").toBe(0);
    expect(none(del + addPatch("src/queue-ring.ts", QUEUE, true)), "the end-of-file newline differs").toBe(0);
    expect(none(del + addPatch("src/queue-ring.ts", QUEUE) + addPatch("src/copy.ts", QUEUE), ["src/queue.ts"], ["src/queue-ring.ts", "src/copy.ts"]), "two untracked files match").toBe(0);
    expect(none(del + delPatch("src/twin.ts", QUEUE) + addPatch("src/queue-ring.ts", QUEUE), ["src/queue.ts", "src/twin.ts"]), "two gone files share the text").toBe(0);
    expect(none(del + addPatch("src/queue-ring.ts", QUEUE), ["src/queue.ts"], []), "not an untracked file asked about").toBe(0);
    expect(none(del + addPatch("src/queue-ring.ts", QUEUE), [], ["src/queue-ring.ts"]), "not a gone file asked about").toBe(0);
    expect(none(del + del + addPatch("src/queue-ring.ts", QUEUE)), "a section seen twice").toBe(0);
    const empty = "diff --git a/src/queue.ts b/src/queue.ts\ndeleted file mode 100644\nindex e69de29..0000000\n";
    expect(none(`${empty}diff --git a/src/queue-ring.ts b/src/queue-ring.ts\nnew file mode 100644\n`), "an empty file").toBe(0);
    const binary = "diff --git a/src/queue.ts b/src/queue.ts\ndeleted file mode 100644\nBinary files a/src/queue.ts and /dev/null differ\n";
    expect(none(binary + addPatch("src/queue-ring.ts", QUEUE)), "a binary file").toBe(0);
    const cut = del.split("\n").slice(0, -2).join("\n");
    expect(none(`${cut}\n${addPatch("src/queue-ring.ts", QUEUE.slice(0, -1))}`), "a section cut short").toBe(0);
    expect(none(delPatch("dir", ["a"]) + addPatch("dir/inner", ["a"]), ["dir"], ["dir/inner"]), "a folder into itself").toBe(0);
    for (const odd of [undefined, null, 3, {}, { patch: 3 }, { patch: "" }, { patch: "garbage" }]) expect(exactMovesOf(odd, ["src/queue.ts"], ["src/queue-ring.ts"]).size).toBe(0);
  });
});

describe("asking git for a plain move", () => {
  const ask = (git: Record<string, unknown>, ws = { workspace: "w1" }) => ({ mini: { context: ws, git } });

  it("asks diff once, for those paths alone, after the status, and keeps what git records first", async () => {
    const seen: unknown[] = [];
    const git = {
      status: async (o?: unknown) => { seen.push(["status", o]); return { files: [...plainMove.files, renamedRow("src/a.ts", "src/b.ts")] }; },
      diff: async (o?: unknown) => { seen.push(["diff", o]); return plainDiff; },
    };
    const out = await gitRenames(ask(git), ["src/queue.ts", "src/a.ts"]);
    expect([...out ?? []].sort()).toEqual([["src/a.ts", "src/b.ts"], ["src/queue.ts", "src/queue-ring.ts"]]);
    expect(seen).toEqual([["status", {}], ["diff", { paths: ["src/queue.ts", "src/queue-ring.ts"], includeUntracked: true }]]);
  });

  it("asks no diff when nothing gone is listed as a plain move, nothing is gone, or there is no diff", async () => {
    let diffs = 0;
    const diff = async () => { diffs++; return plainDiff; };
    expect([...(await gitRenames(ask({ status: async () => ({ files: [renamedRow("src/queue.ts", "src/q.ts")] }), diff }), ["src/queue.ts"])) ?? []]).toEqual([["src/queue.ts", "src/q.ts"]]);
    expect((await gitRenames(ask({ status: async () => plainMove, diff })))?.size).toBe(0);
    expect((await gitRenames(ask({ status: async () => ({ files: [deletedRow("src/queue.ts")] }), diff }), ["src/queue.ts"]))?.size).toBe(0);
    expect(diffs).toBe(0);
    expect((await gitRenames(ask({ status: async () => plainMove }), ["src/queue.ts"]))?.size).toBe(0);
  });

  it("keeps only the recorded renames on any doubt about the diff, and null when the workspace changed", async () => {
    const status = async () => ({ files: [...plainMove.files, renamedRow("src/a.ts", "src/b.ts")] });
    const recorded = [["src/a.ts", "src/b.ts"]];
    expect([...(await gitRenames(ask({ status, diff: async () => { throw new Error("refused"); } }), ["src/queue.ts"])) ?? []]).toEqual(recorded);
    expect([...(await gitRenames(ask({ status, diff: async () => ({ patch: 7 }) }), ["src/queue.ts"])) ?? []]).toEqual(recorded);
    let taken = false;
    const takenLater = { ...ask({ status: async () => { taken = true; return status(); }, diff: async () => plainDiff }), folderTaken: () => taken };
    expect([...(await gitRenames(takenLater, ["src/queue.ts"])) ?? []]).toEqual(recorded);
    const ws = { workspace: "w1" };
    expect(await gitRenames(ask({ status, diff: async () => { ws.workspace = "w2"; return plainDiff; } }, ws), ["src/queue.ts"])).toBeNull();
    // One wait for both asks: a diff with no answer by then keeps the recorded renames.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = gitRenames(ask({ status, diff: () => new Promise(() => {}) }), ["src/queue.ts"]);
    await vi.advanceTimersByTimeAsync(GIT_RENAMES_MS + 10);
    expect([...(await slow) ?? []]).toEqual(recorded);
  });
});

describe("a found file moved with a plain mv", () => {
  it("is followed on the shell's question: published again by its new name, still offered, and answered as not gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts", "src/queue-ring.ts"]) });
    expect(h.row("found:r1:f0")?.title).toBe("queue.ts");
    const answer = await h.check(["found:r1:f0", "found:r1:f1"]);
    expect(answer).toEqual({ done: true, gone: [] });
    expect(h.asks.map((a) => a.op)).toEqual(["status", "diff"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.title).toBe("queue-ring.ts");
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    expect(JSON.stringify(h.sets)).not.toContain("push()");
    expect(JSON.stringify(answer)).not.toContain("src/");
    for (const s of h.sets) for (const e of s) expect(checkEntryKin(e as never).ok).toBe(true);
    expect(await h.press()).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue-ring.ts", kinFrom: "c1" } }]);
    // Followed once: the next question checks the new path, and git is not asked again.
    expect(await h.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    expect(h.asks.length).toBe(2);
    h.stop();
  });

  it("is followed on a press too, which opens it there and names it by its new name", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/queue-ring.ts"]) });
    expect(await h.press()).toEqual({ done: true, title: "queue-ring.ts" });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue-ring.ts", kinFrom: "c1" } }]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.title).toBe("queue-ring.ts");
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    h.stop();
  });

  it("reads as gone as before when the text differs, two files match, the new path is not there, or on any doubt", async () => {
    const cases: { name: string; there?: string[]; status?: Ask; diff?: Ask | null; runs?: Record<string, FoundRun> }[] = [
      // Round two hundred and sixty-four: a file edited after the move is followed now while at least half its text is still
      // there (sidebar-found-edited-moved.test.ts); one rewritten past that still reads as gone.
      { name: "rewritten after the move", there: ["src/queue-ring.ts"], diff: async () => ({ patch: delPatch("src/queue.ts", QUEUE) + addPatch("src/queue-ring.ts", ["export const size = 16;", "", "export function pop() {}"]) }) },
      { name: "two untracked copies", there: ["src/queue-ring.ts", "src/copy.ts"], status: async () => ({ files: [...plainMove.files, untrackedRow("src/copy.ts")] }), diff: async () => ({ patch: plainDiff.patch + addPatch("src/copy.ts", QUEUE) }) },
      { name: "the new path is not there", there: [] },
      { name: "no diff here", there: ["src/queue-ring.ts"], diff: null },
      { name: "the diff refused", there: ["src/queue-ring.ts"], diff: async () => { throw new Error("not a repository"); } },
      { name: "a run that may not share since", there: ["src/queue-ring.ts"], runs: { r1: run(), r9: run({ id: "r9", conversationId: "c9", context: { incognito: true }, startedAt: 6, endedAt: 7, files: [] }) } },
    ];
    for (const k of cases) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const h = harness({ there: new Set(k.there ?? []), ...(k.status ? { status: k.status } : {}), ...(k.diff !== undefined ? { diff: k.diff } : {}), ...(k.runs ? { runs: k.runs } : {}) });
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

  it("asks git nothing while the view only publishes or when every file is there", async () => {
    const quiet = harness();
    expect(quiet.asks).toEqual([]);
    quiet.stop();
    const all = harness({ there: new Set(["src/queue.ts", "src/ring.ts"]) });
    expect(await all.check(["found:r1:f0", "found:r1:f1"])).toEqual({ done: true, gone: [] });
    expect(all.asks).toEqual([]);
    all.stop();
  });
});
