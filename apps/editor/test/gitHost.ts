// host.fs and host.git for a test, over a folder of its own with git in it: the same git commands the host runs
// (crates/mini-caps/src/git.rs `op_status`, `op_diff`, `op_log`, `op_stage_hunk`, `op_commit`, and git/amending.rs), so what the
// Editor reads is what git says, and what it stages and commits is what git makes of it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GitCommit, GitDiff, GitDiffFile, GitDiffOptions, GitExactOptions, GitStatus, GitStatusFile } from "@mini/types";

export const refusal = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, detail });

export function gitHost() {
  const dir = mkdtempSync(join(tmpdir(), "ed-githost-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_LITERAL_PATHSPECS: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = (...args: string[]): string => execFileSync("git", ["-C", dir, "-c", "core.quotepath=off", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
  const at = (p: string) => join(dir, p.replace("${workspace}", ""));
  const put = (path: string, text: string) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); };
  const lines = (t: string) => (t ? t.split("\n").length - (t.endsWith("\n") ? 1 : 0) : 0);
  const refused: { error?: Error } = {};
  const asked: string[] = [];
  const check = (op: string) => { asked.push(op); if (refused.error) throw refused.error; };

  const status = async (): Promise<GitStatus> => {
    check("status");
    const s: GitStatus = { repo: dir, branch: null, head: null, upstream: null, ahead: 0, behind: 0, files: [], clean: true };
    const recs = run("status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all").split("\0").filter(Boolean);
    const file = (xy: string, path: string, orig?: string): GitStatusFile => ({ path, origPath: orig ?? null, index: xy[0] ?? ".", worktree: xy[1] ?? ".", staged: false, unstaged: false, untracked: xy === "??", conflicted: false });
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i] ?? "", f = r.split(" ");
      if (r.startsWith("# branch.head ")) s.branch = f[2] ?? null;
      else if (r.startsWith("# branch.oid ")) s.head = f[2] === "(initial)" ? null : f[2] ?? null;
      else if (r[0] === "1") s.files.push(file(f[1] ?? "", f.slice(8).join(" ")));
      else if (r[0] === "2") s.files.push(file(f[1] ?? "", f.slice(9).join(" "), recs[++i]));
      else if (r[0] === "u") s.files.push({ ...file(f[1] ?? "", f.slice(10).join(" ")), conflicted: true });
      else if (r[0] === "?") s.files.push(file("??", r.slice(2)));
    }
    return s;
  };
  const diff = async (o: GitDiffOptions = {}): Promise<GitDiff> => {
    check(o.stat ? "diff stat" : `diff ${o.paths?.join(" ") ?? ""}`);
    const base = ["diff", "--no-color", "--no-ext-diff", "-M", ...(o.staged ? ["--cached"] : o.base ? [o.base] : [])], tail = ["--", ...(o.paths ?? [])];
    const files: GitDiffFile[] = [], stat = run(...base, "--numstat", "-z", ...tail).split("\0");
    for (let i = 0; i < stat.length; i++) {
      const [a = "", d = "", path = ""] = (stat[i] ?? "").split("\t");
      if (!a) continue;
      const old = path ? undefined : stat[++i];
      files.push({ path: path || (stat[++i] ?? ""), oldPath: old ?? null, additions: Number(a) || 0, deletions: Number(d) || 0, binary: a === "-" });
    }
    let patch = o.stat ? "" : run(...base, `-U${o.context ?? 3}`, ...tail);
    if (o.includeUntracked) for (const p of run("ls-files", "--others", "--exclude-standard", "-z", ...tail).split("\0").filter(Boolean)) {
      const text = readFileSync(join(dir, p), "utf8"), n = lines(text), binary = text.includes("\uFFFD");
      files.push({ path: p, oldPath: null, additions: binary ? 0 : n, deletions: 0, binary, untracked: true });
      if (!binary && !o.stat) patch += `diff --git a/${p} b/${p}\nnew file mode 100644\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${n} @@\n${text ? text.replace(/\n$/, "").split("\n").map((l) => `+${l}\n`).join("") : ""}${text && !text.endsWith("\n") ? "\\ No newline at end of file\n" : ""}`;
    }
    return { files, patch: o.stat ? null : patch, patchHash: o.stat ? null : createHash("sha256").update(patch).digest("hex"), truncated: false, additions: 0, deletions: 0, staged: false, base: o.base ?? null };
  };
  const log = async (o: { paths?: string[]; limit?: number } = {}): Promise<GitCommit[]> => {
    check("log");
    return run("log", `-n${o.limit ?? 50}`, "--format=%H%x1f%s%x1f%at", "--", ...(o.paths ?? [])).split("\n").filter(Boolean).map((l) => l.split("\x1f")).map(([sha = "", subject = "", at]) => ({ sha, short: sha.slice(0, 7), author: "t", email: "t@t", at: Number(at) * 1000, parents: [], subject }));
  };

  const hunk = (reverse: boolean) => async (o: { path: string; hunkHeader: string; patchHash: string }) => {
    check(reverse ? "unstageHunk" : "stageHunk");
    const d = await diff({ paths: [o.path], staged: reverse });
    if (d.patchHash !== o.patchHash) throw refusal("invalid_input", "Patch is stale; refresh before staging");
    const lines = (d.patch ?? "").match(/[^\n]*\n/g) ?? [], starts = lines.flatMap((l, i) => (l.startsWith("@@ ") ? [i] : [])), n = starts.findIndex((i) => lines[i]?.replace(/\n$/, "") === o.hunkHeader);
    if (n < 0) throw refusal("invalid_input", "Hunk no longer exists");
    execFileSync("git", ["-C", dir, "apply", "--cached", "--whitespace=nowarn", ...(reverse ? ["-R"] : [])], { env, input: [...lines.slice(0, starts[0]), ...lines.slice(starts[n], starts[n + 1])].join("") });
    return status();
  };
  const paths = (o: { paths?: string[] }) => (o.paths?.length ? ["--", ...o.paths] : []);
  const last = () => ({ sha: run("rev-parse", "HEAD").trim(), short: run("rev-parse", "--short", "HEAD").trim(), subject: run("log", "-1", "--format=%s").trim(), message: run("log", "-1", "--format=%B").trim() });
  /** What the host asks before the last commit is touched. */
  const unsent = (head: string) => {
    if (run("rev-parse", "HEAD").trim() !== head) throw refusal("conflict", "moved", { reason: "head_moved" });
    const on = run("for-each-ref", "--count=1", "--contains=HEAD", "--format=%(refname:lstrip=2)", "refs/remotes").trim();
    if (on) throw refusal("conflict", "sent", { reason: "already_sent", on });
  };
  const writes = {
    stage: async (o: { paths?: string[] }) => { check("stage"); run("add", ...paths(o)); return status(); },
    unstage: async (o: { paths?: string[] }) => { check("unstage"); run("reset", "-q", ...paths(o)); return status(); },
    stageHunk: hunk(false), unstageHunk: hunk(true),
    show: async (o: { path: string; rev?: string }) => { check("show"); return { path: o.path, kind: "text" as const, text: run("show", `${o.rev ?? ""}:${o.path}`), size: 0, rev: o.rev ?? null, sha: null, index: !o.rev }; },
    commit: async (o: { message: string; paths?: string[] }) => { check("commit"); run("commit", "-qm", o.message, ...paths(o)); return last(); },
    amend: async (o: { head: string; message?: string; paths?: string[]; staged?: boolean; dryRun?: boolean }) => {
      check("amend"); unsent(o.head);
      if (!o.dryRun) run("commit", "-q", "--amend", ...(o.message ? ["-m", o.message] : ["--no-edit"]), ...(o.staged ? [] : ["--only"]), ...paths(o));
      return { commit: last(), was: o.head };
    },
    uncommit: async (o: { head: string; dryRun?: boolean }) => { check("uncommit"); unsent(o.head); const was = last(); if (!o.dryRun) run("reset", "-q", "--soft", "HEAD~1"); return { ...(await status()), uncommitted: was }; },
    /** git/exact.rs in short: a private index, the commit, and then the real index says of these files what the commit does. */
    commitExactly: async (o: GitExactOptions) => {
      check("commitExactly");
      const was = run("rev-parse", "HEAD").trim(), index = join(dir, ".git", "next"), own = { ...env, GIT_INDEX_FILE: index };
      const go = (args: string[], input?: string) => execFileSync("git", ["-C", dir, ...args], { env: own, input, stdio: ["pipe", "pipe", "ignore"] });
      if (o.head && o.head !== was) throw refusal("conflict", "moved", { reason: "head_moved" });
      try {
        go(["read-tree", "HEAD"]);
        for (const f of o.files) {
          if (!f.hunks) { go(f.untrack ? ["rm", "-q", "--cached", "--", f.path] : ["add", "-A", "--", f.path]); continue; }
          const d = await diff({ base: "HEAD", paths: [f.path] });
          if (d.patchHash !== f.patchHash) throw refusal("conflict", "stale", { reason: "patch_stale", path: f.path });
          const [top = "", ...hunks] = (d.patch ?? "").split(/^(?=@@ )/m);
          go(["apply", "--cached", "--whitespace=nowarn"], top + hunks.filter((h) => f.hunks?.includes(h.split("\n", 1)[0] ?? "")).join(""));
        }
        go(["commit", "-qm", o.message, ...(o.amend ? ["--amend"] : [])]);
      } finally { rmSync(index, { force: true }); }
      run("reset", "-q", "--", ...o.files.map((f) => f.path));
      return { commit: last(), was, settled: true };
    },
    commitInfo: async (o: { rev: string }) => { check("commitInfo"); return { subject: run("log", "-1", "--format=%s", o.rev).trim(), body: run("log", "-1", "--format=%b", o.rev).trim() }; },
  };

  return {
    dir, run, put, asked, refused,
    text: (path: string) => readFileSync(at(path), "utf8"),
    remove: (path: string) => rmSync(at(path)),
    commit: (subject = "x") => { run("add", "-A"); run("commit", "-qm", subject); },
    git: { status, diff, log, ...writes },
    fs: {
      list: async (p: string) => readdirSync(at(p), { withFileTypes: true }).filter((e) => e.name !== ".git").map((e) => ({ name: e.name, path: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: 1 })),
      stat: async (p: string) => { if (!existsSync(at(p))) return { exists: false }; const s = statSync(at(p)); return { exists: true, kind: s.isDirectory() ? "dir" : "file", size: s.size, mtime: s.mtimeMs }; },
      read: async (p: string) => { if (!existsSync(at(p))) throw refusal("not_found", "that file does not exist"); return readFileSync(at(p), "utf8"); },
      write: async (p: string, text: string) => { put(p, text); },
      watch: async () => () => {},
    },
    end: () => rmSync(dir, { recursive: true, force: true }),
  };
}
