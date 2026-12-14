// Kin, round two hundred and sixty-four: a found file moved with a plain `mv` and then edited is followed to its new name.
// Round two hundred and forty-nine followed a plain move only where the untracked file's text was exactly the text git holds
// for the gone one, so a file moved and then changed read as gone, though git itself calls it renamed once the move is staged.
// Now the same one diff is read once more for git's own similar-rename guess: at least half of the gone file's text, by line,
// still in one untracked file with its extension, more than in any other, and no other gone file closest to it. No new ask, no
// path or text leaves the Agent, and exact moves come first as before.
import { checkEntryKin } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NEAR_MOVE_MIN, exactMovesOf, gitRenames, plainMovesOf, sharedShare } from "../src/ui/kinGitMoves";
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

const QUEUE = [
  "export const size = 8;",
  "",
  "export function push(q: number[], v: number) {",
  "  if (q.length >= size) q.shift();",
  "  q.push(v);",
  "}",
];
/** The queue after the person's edit: one line changed, most of the text still there. */
const EDITED = [...QUEUE.slice(0, 3), "  if (q.length >= size * 2) q.shift();", ...QUEUE.slice(4)];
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

const editedMove = { files: [deletedRow("src/queue.ts"), untrackedRow("src/queue-ring.ts")] };
const editedDiff = { patch: delPatch("src/queue.ts", QUEUE) + addPatch("src/queue-ring.ts", EDITED) };

type Ask = (o?: unknown) => Promise<unknown>;

/** The Agent's real sidebar over a host whose files are `there` and whose git answers `status` and `diff`. */
const harness = (opts: { there?: Set<string>; status?: Ask; diff?: Ask } = {}) => {
  const handlers: Record<string, (e: Record<string, unknown>) => Promise<unknown>> = {};
  const views: unknown[] = [];
  const sets: { id: string; title?: string; actions?: unknown }[][] = [];
  const asks: { op: string; o: unknown }[] = [];
  const there = opts.there ?? new Set<string>();
  const status: Ask = opts.status ?? (async () => editedMove);
  const diff: Ask = opts.diff ?? (async () => editedDiff);
  const mini = {
    context: { workspace: "w1" },
    cap: async (_id: string, _op: string, args: { path: string }) => (there.has(args.path) ? { exists: true, kind: "file" } : { exists: false }),
    git: {
      status: (o?: unknown) => { asks.push({ op: "status", o }); return status(o); },
      diff: (o?: unknown) => { asks.push({ op: "diff", o }); return diff(o); },
    },
    sidebar: {
      set: async (entries: { id: string }[]) => { sets.push(entries); },
      upsert: async (entries: { id: string }[]) => { sets.push(entries); },
      on: (name: string, h: (e: Record<string, unknown>) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
    },
    ui: { openView: (v: unknown) => { views.push(v); } },
  };
  const state = { convs: [conv], runs: { r1: run() } };
  const c = { mini, state, runningConversations: () => new Set(), open: async () => {}, subscribe: () => () => {}, folderTaken: () => false };
  const stop = publishSidebar(mini as never, c as never);
  const row = (id: string) => [...sets].reverse().flat().find((e) => e.id === id);
  const check = (ids: unknown) => handlers.action?.({ id: "found:r1:f0", action: FOUND_CHECK_FILES, ids });
  const press = (id = "found:r1:f0") => handlers.action?.({ id, action: FOUND_OPEN_FILE });
  return { views, sets, asks, stop, row, check, press };
};

afterEach(() => { vi.useRealTimers(); });

describe("how much of a file is still there", () => {
  it("is the share of the larger text's characters in the lines both hold", () => {
    expect(sharedShare("a\nb\n", "a\nb\n")).toBe(1);
    expect(sharedShare("a\nb\n", "a\nc\n")).toBe(0.5);
    expect(sharedShare("a\nb\n", "a\nb\nc\nd\n")).toBe(0.5);
    expect(sharedShare("a\nb\nc\nd\n", "a\nb\n")).toBe(0.5);
    // A line counts as often as both hold it, and the last line's newline counts.
    expect(sharedShare("x\nx\nx\nx\n", "x\ny\ny\ny\n")).toBe(0.25);
    expect(sharedShare("a\nb", "a\nb\n")).toBe(0.5);
    expect(sharedShare("", "a\n")).toBe(0);
    expect(sharedShare("a\n", "")).toBe(0);
    expect(sharedShare("one\n", "two\n")).toBe(0);
    const text = (l: readonly string[]) => `${l.join("\n")}\n`;
    expect(sharedShare(text(QUEUE), text(EDITED))).toBeGreaterThanOrEqual(NEAR_MOVE_MIN);
    expect(NEAR_MOVE_MIN).toBe(0.5);
  });
});

describe("git's guess for a file moved and then edited", () => {
  const moves = (patch: string, deleted = ["src/queue.ts"], untracked = ["src/queue-ring.ts"]) => [...plainMovesOf({ patch }, deleted, untracked)].sort();
  const del = delPatch("src/queue.ts", QUEUE);

  it("follows a gone file to the one untracked file with its extension that still holds at least half its text", () => {
    expect(moves(editedDiff.patch)).toEqual([["src/queue.ts", "src/queue-ring.ts"]]);
    // Exactly half, as git's -M50% takes it.
    expect(moves(delPatch("a.ts", ["a", "b"]) + addPatch("x/a.ts", ["a", "c"]), ["a.ts"], ["x/a.ts"])).toEqual([["a.ts", "x/a.ts"]]);
    // The round two hundred and forty-nine pure check is unchanged: no exact match here.
    expect(exactMovesOf(editedDiff, ["src/queue.ts"], ["src/queue-ring.ts"]).size).toBe(0);
  });

  it("takes the untracked file that holds the most, and an exact move first", () => {
    const less = [...QUEUE.slice(0, 3), "  return;", "}", "// a", "// b"];
    expect(moves(del + addPatch("src/other.ts", less) + addPatch("src/queue-ring.ts", EDITED), ["src/queue.ts"], ["src/other.ts", "src/queue-ring.ts"])).toEqual([["src/queue.ts", "src/queue-ring.ts"]]);
    // An exact copy wins over a near one, and an untracked file an exact move took is no one else's near match.
    expect(moves(del + addPatch("src/near.ts", EDITED) + addPatch("src/exact.ts", QUEUE), ["src/queue.ts"], ["src/near.ts", "src/exact.ts"])).toEqual([["src/queue.ts", "src/exact.ts"]]);
    const twin = [...QUEUE, "// twin"];
    expect(moves(del + delPatch("src/twin.ts", twin) + addPatch("src/exact.ts", QUEUE), ["src/queue.ts", "src/twin.ts"], ["src/exact.ts"])).toEqual([["src/queue.ts", "src/exact.ts"]]);
    // Two moves at once, one exact and one edited.
    const both = del + delPatch("src/b.ts", ["b1", "b2", "b3", "b4"]) + addPatch("lib/b.ts", ["b1", "b2", "b3", "b5"]) + addPatch("lib/queue.ts", QUEUE);
    expect(moves(both, ["src/queue.ts", "src/b.ts"], ["lib/b.ts", "lib/queue.ts"])).toEqual([["src/b.ts", "lib/b.ts"], ["src/queue.ts", "lib/queue.ts"]]);
  });

  it("follows nothing that is not plainly the same file", () => {
    expect(moves(del + addPatch("src/queue-ring.ts", ["export const size = 16;", "", "export function pop() {}"])), "less than half is left").toEqual([]);
    expect(moves(del + addPatch("src/queue-ring.ts", EDITED) + addPatch("src/copy.ts", EDITED), ["src/queue.ts"], ["src/queue-ring.ts", "src/copy.ts"]), "two untracked files hold the most").toEqual([]);
    expect(moves(del + addPatch("src/queue-ring.ts", QUEUE) + addPatch("src/copy.ts", QUEUE), ["src/queue.ts"], ["src/queue-ring.ts", "src/copy.ts"]), "two exact copies").toEqual([]);
    const twin = [...QUEUE, "// twin"];
    expect(moves(del + delPatch("src/twin.ts", twin) + addPatch("src/queue-ring.ts", EDITED), ["src/queue.ts", "src/twin.ts"]), "two gone files closest to one").toEqual([]);
    expect(moves(del + addPatch("src/queue-ring.tsx", EDITED), ["src/queue.ts"], ["src/queue-ring.tsx"]), "another extension").toEqual([]);
    expect(moves(del + addPatch("src/queue-ring.ts", EDITED), ["src/queue.ts"], []), "not an untracked file asked about").toEqual([]);
    expect(moves(del + addPatch("src/queue-ring.ts", EDITED), [], ["src/queue-ring.ts"]), "not a gone file asked about").toEqual([]);
    expect(moves(del + del + addPatch("src/queue-ring.ts", EDITED)), "a section seen twice").toEqual([]);
    expect(moves(del + addPatch("src/queue-ring.ts", EDITED) + addPatch("src/queue-ring.ts", EDITED)), "a new file seen twice").toEqual([]);
    expect(moves(delPatch("dir.ts", QUEUE) + addPatch("dir.ts/inner.ts", EDITED), ["dir.ts"], ["dir.ts/inner.ts"]), "a folder into itself").toEqual([]);
    const binary = "diff --git a/src/queue.ts b/src/queue.ts\ndeleted file mode 100644\nBinary files a/src/queue.ts and /dev/null differ\n";
    expect(moves(binary + addPatch("src/queue-ring.ts", EDITED)), "a binary file").toEqual([]);
    const empty = "diff --git a/src/queue-ring.ts b/src/queue-ring.ts\nnew file mode 100644\n";
    expect(moves(del + empty), "an empty file").toEqual([]);
    for (const odd of [undefined, null, 3, {}, { patch: 3 }, { patch: "" }, { patch: "garbage" }]) expect(plainMovesOf(odd, ["src/queue.ts"], ["src/queue-ring.ts"]).size).toBe(0);
  });

  it("asks git nothing more than round two hundred and forty-nine did", async () => {
    const seen: unknown[] = [];
    const git = {
      status: async (o?: unknown) => { seen.push(["status", o]); return editedMove; },
      diff: async (o?: unknown) => { seen.push(["diff", o]); return editedDiff; },
    };
    expect([...(await gitRenames({ mini: { context: { workspace: "w1" }, git } }, ["src/queue.ts"])) ?? []]).toEqual([["src/queue.ts", "src/queue-ring.ts"]]);
    expect(seen).toEqual([["status", {}], ["diff", { paths: ["src/queue.ts", "src/queue-ring.ts"], includeUntracked: true }]]);
  });
});

describe("a found file moved with a plain mv and then edited", () => {
  it("is followed on the shell's question: published again by its new name, still offered, and answered as not gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts", "src/queue-ring.ts"]) });
    expect(h.asks).toEqual([]);
    expect(h.row("found:r1:f0")?.title).toBe("queue.ts");
    const answer = await h.check(["found:r1:f0", "found:r1:f1"]);
    expect(answer).toEqual({ done: true, gone: [] });
    expect(h.asks.map((a) => a.op)).toEqual(["status", "diff"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.title).toBe("queue-ring.ts");
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    // Neither path nor any of the text leaves the Agent: only the row's title and its action id go out.
    const out = JSON.stringify(h.sets) + JSON.stringify(answer);
    expect(out).not.toContain("src/");
    expect(out).not.toContain("q.shift");
    expect(out).not.toContain("size * 2");
    for (const s of h.sets) for (const e of s) expect(checkEntryKin(e as never).ok).toBe(true);
    expect(await h.press()).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue-ring.ts", kinFrom: "c1" } }]);
    // Followed once: git is not asked again.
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

  it("reads as gone as before when less than half is left, two files come as close, or the new path is not there", async () => {
    const cases: { name: string; there: string[]; status?: Ask; diff?: Ask }[] = [
      { name: "less than half left", there: ["src/queue-ring.ts"], diff: async () => ({ patch: delPatch("src/queue.ts", QUEUE) + addPatch("src/queue-ring.ts", ["// new"]) }) },
      { name: "two as close", there: ["src/queue-ring.ts", "src/copy.ts"], status: async () => ({ files: [...editedMove.files, untrackedRow("src/copy.ts")] }), diff: async () => ({ patch: editedDiff.patch + addPatch("src/copy.ts", EDITED) }) },
      { name: "the new path is not there", there: [] },
    ];
    for (const k of cases) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const h = harness({ there: new Set(k.there), ...(k.status ? { status: k.status } : {}), ...(k.diff ? { diff: k.diff } : {}) });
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
});
