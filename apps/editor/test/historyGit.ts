// The part of host.git that `labsHistory` reads, for a test, over a folder of its own with git in it: the same git commands as
// the host's (crates/mini-caps/src/git/history.rs and `op_log`), so what the Editor is told is what git says.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GitBlame, GitBlameCommit, GitBlameOptions, GitBlameRange, GitBranch, GitCommitInfo, GitDiff, GitDiffFile, GitDiffOptions, GitFileCommit, GitLogOptions, GitShown, GitShowOptions } from "@mini/types";

export const refusal = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, detail });
const ZERO = /^0+$/;

export function historyGit() {
  const dir = mkdtempSync(join(tmpdir(), "ed-history-"));
  let clock = Date.UTC(2026, 8, 1, 9) / 1000;
  const env = (who = "Priya Narayanan") => ({ ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_LITERAL_PATHSPECS: "1", GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: "p@example.com", GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: "p@example.com", GIT_AUTHOR_DATE: `${clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` });
  const place = (repo?: string) => (repo ? join(dir, repo.replace(/^\$\{workspace\}\/?/, "")) : dir);
  const run = (args: string[], o: { repo?: string; input?: string; who?: string } = {}): string => execFileSync("git", ["-C", place(o.repo), "-c", "core.quotepath=off", ...args], { env: env(o.who), encoding: "utf8", input: o.input ?? "", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 26 });
  const refused: { error?: Error } = {}, asked: string[] = [], held: { until?: Promise<void> } = {};
  const op = <O, T>(name: string, fn: (o: O) => T) => async (o: O): Promise<T> => {
    asked.push(name);
    if (held.until) await held.until;
    if (refused.error) throw refused.error;
    if (!existsSync(join(dir, ".git")) && !(o as { repo?: string })?.repo) throw refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" });
    return fn(o);
  };
  const idOf = (rev: string, repo?: string): string => { const r = spawnSync("git", ["-C", place(repo), "rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { encoding: "utf8" }); if (r.status) throw refusal("not_found", "there is no such commit", { reason: "no_such_revision" }); return r.stdout.trim(); };
  const paths = (p?: readonly string[]) => ["--", ...(p ?? []).map((x) => x.replace(/^\.\//, ""))];

  const log = op("log", (o: GitLogOptions = {}): GitFileCommit[] => logOf(o));
  const logOf = (o: GitLogOptions): GitFileCommit[] => {
    // As the host does it: git itself never sees a rename in a commit it skips or that does not match.
    if (o.follow && (o.skip || o.search || o.author)) {
      const { search, author, skip = 0, limit = 50, ...rest } = o;
      let all = logOf({ ...rest, limit: 10_000 });
      if (search || author) {
        const fits = new Set(run(["log", "--no-walk=unsorted", "--stdin", "--format=%H", "--fixed-strings", "--regexp-ignore-case", ...(search ? [`--grep=${search}`] : []), ...(author ? [`--author=${author}`] : [])], { ...o, input: all.map((c) => c.sha).join("\n") }).split("\n"));
        all = all.filter((c) => fits.has(c.sha));
      }
      return all.slice(skip, skip + limit);
    }
    const args = ["log", `-n${o.limit ?? 50}`, ...(o.skip ? [`--skip=${o.skip}`] : []), ...(o.search || o.author ? ["--fixed-strings", "--regexp-ignore-case"] : []), ...(o.search ? [`--grep=${o.search}`] : []), ...(o.author ? [`--author=${o.author}`] : []), ...(o.follow ? ["--follow", "-M", "--name-status"] : []), "--format=%x1e%H%x00%an%x00%ae%x00%at%x00%P%x00%s%x00", ...(o.ref ? [o.ref] : []), ...paths(o.paths)];
    let out = "";
    try { out = run(args, o); } catch (e) { if (/does not have any commits/.test(String((e as { stderr?: unknown }).stderr))) return []; throw e; }
    let name = o.paths?.[0]?.replace(/^\.\//, "") ?? "";
    return out.split("\x1e").slice(1).map((r) => {
      const [sha = "", author = "", email = "", at = "0", parents = "", subject = "", files = ""] = r.split("\0"), f = files.trim().split("\t");
      const c: GitFileCommit = { sha, short: sha.slice(0, 7), author, email, at: Number(at) * 1000, parents: parents.split(" ").filter(Boolean), subject };
      if (!o.follow) return c;
      if (f[0]?.startsWith("R")) { name = f[1] ?? name; return { ...c, path: f[2] ?? name, oldPath: f[1] ?? name }; }
      return { ...c, path: f[1] ?? name };
    });
  };
  const show = op("show", (o: GitShowOptions): GitShown => {
    const sha = o.rev === "HEAD" && !run(["rev-list", "-n1", "--all"], o).trim() ? null : idOf(o.rev ?? "HEAD", o.repo), path = o.path.replace(/^\.\//, "");
    const r = sha ? spawnSync("git", ["-C", place(o.repo), "cat-file", "blob", `${sha}:${path}`], { encoding: "buffer" }) : { status: 1, stdout: Buffer.from("") };
    const base = { path, rev: o.rev ?? null, sha, index: false };
    if (r.status) return { ...base, kind: "missing", text: null, size: null };
    if (r.stdout.length > 2 * 1024 * 1024) return { ...base, kind: "too_large", text: null, size: r.stdout.length };
    return r.stdout.includes(0) ? { ...base, kind: "binary", text: null, size: r.stdout.length } : { ...base, kind: "text", text: r.stdout.toString("utf8"), size: r.stdout.length };
  });
  const blame = op("blame", (o: GitBlameOptions): GitBlame => {
    const path = o.path.replace(/^\.\//, ""), got: GitBlame = { path, rev: o.rev ?? null, sha: null, state: "ok", ranges: [], commits: [], truncated: false };
    if (!o.rev && !existsSync(join(place(o.repo), path))) return { ...got, state: "missing" };
    let out: string;
    try { out = run(["blame", "--porcelain", ...(o.startLine ? [`-L${o.startLine},${o.endLine ?? ""}`] : []), ...(o.text !== undefined ? ["--contents", "-"] : []), ...(o.rev ? [idOf(o.rev, o.repo)] : []), "--", path], { ...o, input: o.text ?? "" }); } catch (e) {
      if (/no such path|no such ref|bad revision/.test(String((e as { stderr?: unknown }).stderr))) return { ...got, state: "untracked" };
      throw e;
    }
    const commits = new Map<string, GitBlameCommit>();
    let cur: { sha: string; orig: number; line: number } | null = null, name = path;
    const names = new Map<string, string>();
    for (const l of out.split("\n")) {
      const h = /^([0-9a-f]{40}) (\d+) (\d+)/.exec(l);
      if (!cur && h) { cur = { sha: h[1] ?? "", orig: Number(h[2]), line: Number(h[3]) }; name = names.get(cur.sha) ?? path; if (!ZERO.test(cur.sha) && !commits.has(cur.sha)) commits.set(cur.sha, { sha: cur.sha, author: "", at: 0, subject: "" }); continue; }
      if (!cur) continue;
      const c = commits.get(cur.sha), v = l.slice(l.indexOf(" ") + 1);
      if (l.startsWith("\t")) {
        const zero = ZERO.test(cur.sha), last = got.ranges[got.ranges.length - 1], where = name === path ? undefined : name;
        if (last && last.start + last.count === cur.line && last.sha === (zero ? null : cur.sha) && last.path === where && (zero || (last.origStart ?? 0) + last.count === cur.orig)) last.count++;
        else got.ranges.push({ start: cur.line, count: 1, ...(zero ? { sha: null } : { sha: cur.sha, origStart: cur.orig, ...(where ? { path: where } : {}) }) } as GitBlameRange);
        cur = null;
      } else if (l.startsWith("author ") && c) c.author = v;
      else if (l.startsWith("author-time ") && c) c.at = Number(v) * 1000;
      else if (l.startsWith("summary ") && c) c.subject = v;
      else if (l.startsWith("previous ") && c) c.previous = { sha: v.slice(0, 40), path: v.slice(41) };
      else if (l.startsWith("filename ")) { name = v; names.set(cur.sha, v); }
    }
    return { ...got, commits: [...commits.values()] };
  });
  const filesOf = (args: string[], repo?: string) => {
    const out = run(["diff", "-M", "--raw", "--numstat", "-z", ...args], repo ? { repo } : {}).split("\0"), files: GitCommitInfo["files"] = [], words = new Map<string, GitCommitInfo["files"][number]["status"]>();
    for (let i = 0; i < out.length; i++) {
      const r = out[i] ?? "";
      if (r.startsWith(":")) { const letter = r.split(" ").pop()?.[0] ?? "M"; if (letter === "R") i++; words.set(out[++i] ?? "", { A: "added", D: "deleted", R: "renamed", T: "type" }[letter] as "added" ?? "modified"); continue; }
      const [a = "", d = "", path = ""] = r.split("\t");
      if (!a) continue;
      const oldPath = path ? undefined : out[++i], now = path || (out[++i] ?? "");
      files.push({ path: now, ...(oldPath ? { oldPath } : {}), additions: Number(a) || 0, deletions: Number(d) || 0, binary: a === "-", status: words.get(now) ?? "modified" });
    }
    return files;
  };
  const sidesOf = (rev: string, repo?: string): [string, string] => { const sha = idOf(rev, repo); let before: string; try { before = idOf(`${sha}^1`, repo); } catch { before = run(["hash-object", "-t", "tree", "--stdin"], repo ? { repo } : {}).trim(); } return [before, sha]; };
  const commitInfo = op("commitInfo", (o: { repo?: string; rev: string }): GitCommitInfo => {
    const [before, sha] = sidesOf(o.rev, o.repo), f = run(["log", "-1", "--format=%H%x00%h%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%P%x00%s%x00%b", sha], o).split("\0"), files = filesOf([before, sha], o.repo);
    return { sha, short: f[1] ?? "", author: f[2] ?? "", email: f[3] ?? "", at: Number(f[4]) * 1000, committer: f[5] ?? "", committerEmail: f[6] ?? "", committedAt: Number(f[7]) * 1000, parents: (f[8] ?? "").split(" ").filter(Boolean), subject: f[9] ?? "", body: (f[10] ?? "").trim(), refs: [], files, fileCount: files.length, additions: files.reduce((n, x) => n + x.additions, 0), deletions: files.reduce((n, x) => n + x.deletions, 0), truncated: false };
  });
  const diff = op("diff", (o: GitDiffOptions = {}): GitDiff => {
    let base = o.base ?? null;
    if (o.mergeBase) try { base = run(["merge-base", idOf(o.base ?? "", o.repo), idOf(o.to ?? "HEAD", o.repo)], o).trim(); } catch (e) { throw (e as { status?: number }).status === 1 ? refusal("conflict", "these two have no commit in common", { reason: "no_common_commit" }) : e; }
    const sides = o.commit ? sidesOf(o.commit, o.repo) : [idOf(base ?? "HEAD", o.repo), ...(o.to ? [idOf(o.to, o.repo)] : [])], tail = paths(o.paths), files: GitDiffFile[] = filesOf([...sides, ...tail], o.repo);
    let patch = run(["diff", "--no-color", "-M", `-U${o.context ?? 3}`, ...sides, ...tail], o);
    if (o.includeUntracked) for (const p of run(["ls-files", "--others", "--exclude-standard", "-z", ...tail], o).split("\0").filter(Boolean)) {
      const lines = readFileSync(join(place(o.repo), p), "utf8").replace(/\n$/, "").split("\n");
      files.push({ path: p, additions: lines.length, deletions: 0, binary: false, untracked: true, status: "added" });
      patch += `diff --git a/${p} b/${p}\nnew file mode 100644\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join("")}`;
    }
    const sum = (k: "additions" | "deletions") => files.reduce((n, f) => n + f[k], 0);
    return { files, patch: o.stat ? null : patch, truncated: false, additions: sum("additions"), deletions: sum("deletions"), staged: false, base };
  });
  const branches = op("branches", (o: { repo?: string; remote?: boolean } = {}): { branches: GitBranch[]; current: string | null } => {
    const list = run(["for-each-ref", "--sort=-committerdate", "--format=%(refname)%00%(objectname:short)%00%(upstream:short)%00%(HEAD)%00%(committerdate:unix)%00%(subject)", "refs/heads", ...(o.remote ? ["refs/remotes"] : [])], o).split("\n").filter(Boolean).map((l): GitBranch => {
      const [ref = "", head = "", upstream = "", cur = "", at = "0", subject = ""] = l.split("\0");
      return { name: ref.replace(/^refs\/(heads|remotes)\//, ""), head, upstream: upstream || null, current: cur === "*", remote: ref.startsWith("refs/remotes/"), at: Number(at) * 1000, subject };
    });
    return { branches: list, current: list.find((b) => b.current)?.name ?? null };
  });
  const put = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  return {
    dir, run, put, asked, refused, held,
    init: (repo?: string) => { mkdirSync(place(repo), { recursive: true }); run(["init", "-qb", "main"], repo ? { repo } : {}); },
    /** Commit everything, a day after the last time. */
    commit: (message: string, o: { who?: string; repo?: string; hours?: number } = {}): string => { clock += (o.hours ?? 24) * 3600; run(["add", "-A"], o); run(["commit", "-qm", message, "--allow-empty"], o); return run(["rev-parse", "HEAD"], o).trim(); },
    text: (path: string) => readFileSync(join(dir, path), "utf8"),
    fs: { has: async (p: string) => existsSync(join(dir, p)), read: async (p: string) => readFileSync(join(dir, p), "utf8") },
    git: { log, show, blame, commitInfo, diff, branches },
    now: () => clock * 1000,
    end: () => rmSync(dir, { recursive: true, force: true }),
  };
}
