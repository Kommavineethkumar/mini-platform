// host.fs and host.git for a test, over a folder of its own with git in it: the same git commands the host runs
// (crates/mini-caps/src/git.rs `op_status`, `op_diff`, `op_log`), so what the Editor reads is what git says.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GitCommit, GitDiff, GitDiffFile, GitDiffOptions, GitStatus, GitStatusFile } from "@mini/types";

export const refusal = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, detail });

/** `at`: a folder that is there already, for a repository inside another folder. */
export function gitHost(at_?: string) {
  const dir = at_ ?? mkdtempSync(join(tmpdir(), "ed-githost-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_LITERAL_PATHSPECS: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = (...args: string[]): string => execFileSync("git", ["-C", dir, "-c", "core.quotepath=off", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  /** Without the literal path mode, as the host runs `stash` (crates/mini-caps/src/git/branches.rs). */
  const free = (...args: string[]): string => execFileSync("git", ["-C", dir, "--no-literal-pathspecs", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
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
    const base = ["diff", "--no-color", "--no-ext-diff", "-M", o.base ?? "HEAD", ...(o.to ? [o.to] : [])], tail = ["--", ...(o.paths ?? [])];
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
    return { files, patch: o.stat ? null : patch, truncated: false, additions: 0, deletions: 0, staged: false, base: o.base ?? null };
  };
  const log = async (o: { paths?: string[]; limit?: number; since?: string; ref?: string } = {}): Promise<GitCommit[]> => {
    check("log");
    return run("log", `-n${o.limit ?? 50}`, "--format=%H%x1f%s%x1f%at%x1f%P", ...(o.since ? [`${o.since}..${o.ref ?? "HEAD"}`] : []), "--", ...(o.paths ?? [])).split("\n").filter(Boolean).map((l) => l.split("\x1f")).map(([sha = "", subject = "", at, up]) => ({ sha, short: sha.slice(0, 7), author: "t", email: "t@t", at: Number(at) * 1000, parents: up ? up.split(" ") : [], subject }));
  };

  const show = async (o: { path: string; rev?: string; index?: boolean }) => {
    check(`show ${o.path}`);
    let text: string | null = null;
    try { text = run("show", `${o.rev ?? ""}:${o.path}`); } catch { /* not in it */ }
    return { kind: text === null ? "missing" : "text", text, size: text?.length ?? null, path: o.path, rev: o.rev ?? null, sha: null, index: !!o.index };
  };

  return {
    dir, run, free, put, asked, refused,
    text: (path: string) => readFileSync(at(path), "utf8"),
    remove: (path: string) => rmSync(at(path)),
    commit: (subject = "x") => { run("add", "-A"); run("commit", "-qm", subject); },
    git: { status, diff, log, show },
    fs: {
      list: async (p: string) => readdirSync(at(p), { withFileTypes: true }).filter((e) => e.name !== ".git").map((e) => ({ name: e.name, path: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: statSync(join(at(p), e.name), { throwIfNoEntry: false })?.mtimeMs ?? 1 })),
      stat: async (p: string) => { if (!existsSync(at(p))) return { exists: false }; const s = statSync(at(p)); return { exists: true, kind: s.isDirectory() ? "dir" : "file", size: s.size, mtime: s.mtimeMs }; },
      read: async (p: string) => { if (!existsSync(at(p))) throw refusal("not_found", "that file does not exist"); return readFileSync(at(p), "utf8"); },
      write: async (p: string, text: string) => { put(p, text); },
      watch: async () => () => {},
    },
    end: () => rmSync(dir, { recursive: true, force: true }),
  };
}
