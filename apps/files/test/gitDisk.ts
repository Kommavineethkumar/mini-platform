// host.fs, storage.kv and host.git for a test, over a real folder with git in it: the same git commands the host runs
// (crates/mini-caps/src/git.rs `op_status`, `op_diff`, `op_log`), so what Files shows is what git says.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { GitCommit, GitDiff, GitDiffFile, GitDiffOptions, GitStatus, GitStatusFile } from "@mini/types";

export const refusal = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, detail });

/** `in_`: a folder that is there already, for a repository inside another folder. */
export function gitDisk(in_?: string) {
  const dir = in_ ?? mkdtempSync(join(tmpdir(), "files-git-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_LITERAL_PATHSPECS: "1", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const gitAs = (who: string, ...args: string[]): string => execFileSync("git", ["-C", dir, "-c", "core.quotepath=off", ...args], { env: { ...env, GIT_AUTHOR_NAME: who }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const run = (...args: string[]) => gitAs("Ada", ...args);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
  const at = (p: string) => join(dir, p.replace("${workspace}", ""));
  const asked: string[] = [], refused: { error?: Error } = {};
  const check = (op: string) => { asked.push(op); if (refused.error) throw refused.error; };
  /** `ago`: minutes since it changed. */
  const put = (path: string, text: string, ago = 0) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); const t = Date.now() / 1000 - ago * 60; utimesSync(at(path), t, t); };

  const status = async (): Promise<GitStatus> => {
    check("status");
    const s: GitStatus = { repo: dir, branch: null, head: null, upstream: null, ahead: 0, behind: 0, files: [], clean: true };
    const recs = run("status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all").split("\0").filter(Boolean);
    const file = (xy: string, path: string, orig?: string): GitStatusFile => ({ path, origPath: orig ?? null, index: xy[0] ?? ".", worktree: xy[1] ?? ".", staged: false, unstaged: false, untracked: xy === "??", conflicted: false });
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i] ?? "", f = r.split(" ");
      if (r.startsWith("# branch.oid ")) s.head = f[2] === "(initial)" ? null : f[2] ?? null;
      else if (r[0] === "1") s.files.push(file(f[1] ?? "", f.slice(8).join(" ")));
      else if (r[0] === "2") s.files.push(file(f[1] ?? "", f.slice(9).join(" "), recs[++i]));
      else if (r[0] === "?") s.files.push(file("??", r.slice(2)));
    }
    return s;
  };
  const diff = async (o: GitDiffOptions = {}): Promise<GitDiff> => {
    check(`diff ${o.paths?.join(" ") ?? ""}`);
    const tail = ["--", ...(o.paths ?? [])], files: GitDiffFile[] = [];
    let patch = run("diff", "--no-color", "--no-ext-diff", "-M", o.base ?? "HEAD", `-U${o.context ?? 3}`, ...tail);
    if (o.includeUntracked) for (const p of run("ls-files", "--others", "--exclude-standard", "-z", ...tail).split("\0").filter(Boolean)) {
      const text = readFileSync(join(dir, p), "utf8"), rows = text.replace(/\n$/, "").split("\n");
      if (!text.includes("\uFFFD")) patch += `diff --git a/${p} b/${p}\nnew file mode 100644\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${text ? rows.length : 0} @@\n${text ? rows.map((l) => `+${l}\n`).join("") : ""}${text && !text.endsWith("\n") ? "\\ No newline at end of file\n" : ""}`;
    }
    return { files, patch, truncated: false, additions: 0, deletions: 0, staged: false, base: o.base ?? null };
  };
  const log = async (o: { paths?: string[]; limit?: number } = {}): Promise<GitCommit[]> => {
    check("log");
    return run("log", `-n${o.limit ?? 50}`, "--format=%H%x00%h%x00%an%x00%ae%x00%at%x00%P%x00%s%x1e", "--", ...(o.paths ?? [])).split("\x1e").map((r) => r.trim()).filter(Boolean).map((r) => {
      const [sha = "", short = "", author = "", email = "", time = "", parents = "", subject = ""] = r.split("\0");
      return { sha, short, author, email, at: Number(time) * 1000, parents: parents.split(" ").filter(Boolean), subject };
    });
  };

  const stat = (p: string) => { if (!existsSync(at(p))) return { exists: false, kind: "", size: 0, mtime: null }; const s = statSync(at(p)); return { exists: true, kind: s.isDirectory() ? "dir" : "file", size: s.size, mtime: Math.round(s.mtimeMs) }; };
  const kv = new Map<string, unknown>();
  const cap = async (capability: string, op: string, args: { key: string; value?: unknown; prefix?: string; path: string; from?: string; to?: string; content?: string; encoding?: "base64"; recursive?: boolean; createDirs?: boolean; expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown } }): Promise<unknown> => {
    if (capability === "storage.kv") {
      if (op === "get") return { value: kv.get(args.key) ?? null };
      if (op === "set") { kv.set(args.key, args.value); return {}; }
      if (op === "delete") { kv.delete(args.key); return {}; }
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value })) };
      if (op === "compareExchange") { if (args.replacement?.present) kv.set(args.key, args.replacement.value); else kv.delete(args.key); return { swapped: true }; }
    }
    const path = args.path ?? args.from ?? "";
    if (op === "stat") return stat(path);
    if (op === "list") return { entries: readdirSync(at(path)).map((name) => ({ name, ...stat(`${path}/${name}`) })).sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)) };
    if (op === "read") { if (!existsSync(at(path))) throw refusal("not_found", "that file does not exist"); const b = readFileSync(at(path)); return { content: b.toString(args.encoding ?? "utf8"), size: b.length }; }
    if (op === "write" || op === "create") { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), args.content ?? ""); return { ok: true }; }
    if (op === "mkdir") { mkdirSync(at(path), { recursive: true }); return { created: true }; }
    if (op === "rename") { renameSync(at(path), at(args.to ?? "")); return { ok: true }; }
    if (op === "remove") { rmSync(at(path), { recursive: true }); return { ok: true }; }
    throw new Error(`no ${capability} ${op} here`);
  };
  const ctx = { actor: { kind: "user" }, context: { workspace: "ws-git" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("not used"); }, cap } as unknown as WorkerCtx;

  return {
    dir, run, put, asked, refused, ctx,
    remove: (path: string) => rmSync(at(path), { recursive: true }),
    commit: (subject: string, who = "Ada") => { run("add", "-A"); gitAs(who, "commit", "-qm", subject); },
    git: { status, diff, log },
    fs: { stat: async (p: string) => stat(p), read: async (p: string, o?: { encoding?: "base64" }) => { if (!existsSync(at(p))) throw refusal("not_found", "that file does not exist"); return readFileSync(at(p)).toString(o?.encoding ?? "utf8"); } },
    end: () => rmSync(dir, { recursive: true, force: true }),
  };
}
