// Which repository the Editor's git is of. Almost always it is the workspace folder itself, and then every call goes to the host as
// it always did. When that folder is not in git but holds projects that are (a folder with several of them, or one further down), it
// is the repository of the file in front, or the one the person chose over the list of changes.
//
// The rest of the Editor names files from the workspace folder, and git from its repository. `gitHere` stands between the two, so
// that nothing else has to know: paths lose the project's folder on the way out and have it again in the answer. A write names the
// repository it was shown (`repo`), so it goes there even when another project came to the front meanwhile.
import { gitFolders, holderOf } from "@mini/kit/src/gitFolders";
import { patchUnder } from "@mini/kit/src/gitPatchUnder";
import { mini } from "@mini/sdk";
import type { Git } from "@mini/sdk";
import type { GitBlame, GitBlameOptions, GitBranch, GitCommitInfo, GitDiff, GitDiffOptions, GitFileCommit, GitLogOptions, GitStatus } from "@mini/types";
import { fsx } from "../files";
import { basename, dirname, IGNORE_DIRS, join, toHostPath } from "../paths";

/** Projects that are asked for their changes at most. */
export const MOST_REPOS = 40;

export interface RepoSeen { dir: string; branch: string | null; changed: number }

/** What a person calls the project in `dir`: its folder's name, or all of the way to it when another one has the same. */
export const repoName = (dir: string, all: readonly string[]): string => (all.some((d) => d !== dir && basename(d) === basename(dir)) ? dir : basename(dir));

const noRepo = (e: unknown): boolean => {
  const x = e as { message?: unknown; detail?: { reason?: unknown } } | null;
  return x?.detail?.reason === "not_a_repository" || /not (?:inside )?a git repository/i.test(String(x?.message ?? ""));
};

const reposBelow = () => gitFolders((dir) => fsx.list(dir), (name) => IGNORE_DIRS.has(name));

class RepoHere {
  /** The repository's folder inside the workspace folder; "" is that folder itself. */
  dir = "";
  /** The projects found; empty while the workspace folder is a repository, or none was looked for. */
  all: readonly string[] = [];
  private front: string | null = null;
  private turn = 0;
  private finding: Promise<string | null> | null = null;
  private readonly fns = new Set<() => void>();
  /** A repository's full path, as the host names it, and its folder here. */
  readonly tops = new Map<string, string>();

  subscribe(fn: () => void): () => void { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  private move(dir: string): void { if (dir === this.dir) return; this.dir = dir; for (const fn of [...this.fns]) fn(); }
  /** Another workspace: nothing that was found is of it. Whoever asked git follows the workspace by itself. */
  reset(): void { this.turn++; this.dir = ""; this.all = []; this.front = null; this.finding = null; this.tops.clear(); }

  /** A place in the repository's own folder of git's: `.git/config`. */
  git(name = ""): string { return join(this.dir, name ? `.git/${name}` : ".git"); }

  /** The file in front, once the workspace folder is known not to be a repository itself. */
  follow(path: string | null): void {
    this.front = path;
    if (!this.dir || !path) return;
    const turn = this.turn;
    void this.holder(path).then((dir) => { if (dir && turn === this.turn && this.front === path) this.move(dir); });
  }
  /** The person's choice; it holds until a file of another project comes to the front. */
  pick(dir: string): void { if (this.all.includes(dir)) this.move(dir); }

  /** The project a file is in, or null. */
  async holder(path: string): Promise<string | null> {
    // A repository inside another one is found from the file, and so is one further down than was looked.
    for (let d = dirname(path); d; d = dirname(d)) {
      if (this.all.includes(d)) return d;
      if ((await fsx.stat(join(d, ".git")).catch(() => null))?.exists !== true) continue;
      if (!this.all.includes(d)) this.all = [...this.all, d].sort((a, b) => a.localeCompare(b));
      return d;
    }
    return null;
  }

  /** The workspace folder is not in git: the project to look at instead, or null when there is none. */
  find(): Promise<string | null> {
    const turn = this.turn;
    this.finding ??= (async () => {
      const all = await reposBelow();
      if (turn !== this.turn) return null;
      this.all = all;
      const own = this.front ? await this.holder(this.front) : null;
      if (own || this.all.length < 2) return own ?? this.all[0] ?? null;
      // No file says which: the first one with something to look at.
      return (await this.look()).find((r) => r.changed)?.dir ?? this.all[0] ?? null;
    })().finally(() => { if (turn === this.turn) this.finding = null; });
    return this.finding.then((dir) => {
      if (dir && turn === this.turn) { this.move(dir); this.follow(this.front); } // another file may have come to the front meanwhile
      return dir;
    });
  }
  /** The project is gone, or no longer in git: the next question looks again. */
  lost(): void { this.dir = ""; this.all = []; }

  /** Every project with its branch and how many files changed in it; one that can't be asked is left out. */
  async look(again = false): Promise<RepoSeen[]> {
    const turn = this.turn;
    if (again) { const all = await reposBelow(); if (turn !== this.turn) return []; this.all = [...new Set([...all, ...(this.dir ? [this.dir] : [])])].sort((a, b) => a.localeCompare(b)); }
    const out: RepoSeen[] = [], dirs = this.all.slice(0, MOST_REPOS);
    for (let i = 0; i < dirs.length; i += 4) {
      out.push(...(await Promise.all(dirs.slice(i, i + 4).map(async (dir): Promise<RepoSeen[]> => {
        const s = await mini.git.status({ repo: toHostPath(dir) }).catch(() => null);
        return s ? [{ dir, branch: s.branch ?? null, changed: s.files.length }] : [];
      }))).flat());
    }
    return turn === this.turn ? out : [];
  }
}
export const repoHere = new RepoHere();

const from = (dir: string, path: string): string => {
  const p = path.replace(/^\.\//, ""), rel = dir && p.startsWith(`${dir}/`) ? p.slice(dir.length + 1) : p;
  return /^[-:]/.test(rel) ? `./${rel}` : rel; // as `specOf` has it
};
const statusUnder = (dir: string, s: GitStatus): GitStatus => ({ ...s, files: s.files.map((f) => ({ ...f, path: join(dir, f.path), ...(f.origPath ? { origPath: join(dir, f.origPath) } : {}) })) });
const diffUnder = (dir: string, d: GitDiff): GitDiff => ({ ...d, files: d.files.map((f) => ({ ...f, path: join(dir, f.path), ...(f.oldPath ? { oldPath: join(dir, f.oldPath) } : {}) })), ...(d.patch ? { patch: patchUnder(d.patch, dir) } : {}) });

type Named = { repo?: string; paths?: string[] };
/** The call as the host takes it, and the folder its files are under: the repository that is named, else the one of the files, else the one here. */
function to<T extends Named>(o: T): { dir: string; o: T } {
  const dir = o.repo !== undefined ? repoHere.tops.get(o.repo) ?? "" : repoHere.dir && ((o.paths?.[0] && holderOf(o.paths[0], repoHere.all)) || repoHere.dir);
  return dir ? { dir, o: { ...o, repo: o.repo ?? toHostPath(dir), ...(o.paths ? { paths: o.paths.map((p) => from(dir, p)) } : {}) } } : { dir, o };
}

async function status(again = true): Promise<GitStatus> {
  if (!repoHere.dir) {
    try { return await mini.git.status(); } catch (e) {
      if (!noRepo(e) || !(await repoHere.find())) throw e;
    }
  }
  const dir = repoHere.dir;
  if (!dir) return mini.git.status();
  let s: GitStatus;
  try { s = await mini.git.status({ repo: toHostPath(dir) }); } catch (e) {
    if (!again || !(noRepo(e) || (e as { code?: unknown } | null)?.code === "not_found")) throw e;
    repoHere.lost();
    return status(false);
  }
  repoHere.tops.set(s.repo, dir);
  return statusUnder(dir, s);
}

/** The branches of the repository here, and which one that was: another project may come to the front before the answer is here. */
async function branches(again = true): Promise<{ dir: string; branches: GitBranch[]; current: string | null }> {
  const dir = repoHere.dir;
  try { return { dir, ...(await mini.git.branches(dir ? { repo: toHostPath(dir) } : undefined)) }; } catch (e) {
    if (!again || !(noRepo(e) || (dir && (e as { code?: unknown } | null)?.code === "not_found"))) throw e;
    if (dir) repoHere.lost(); else if ((await repoHere.find()) === null) throw e;
    return branches(!!dir);
  }
}

/** Asked in the repository of the file at `path`, or in the one here when there is none. The workspace folder itself is tried first; only when that is not in git is a project looked for. */
async function inRepoOf<T>(path: string | undefined, ask: (dir: string) => Promise<T>): Promise<T> {
  const at = async () => (repoHere.dir ? (path && await repoHere.holder(path)) || repoHere.dir : ""), dir = await at();
  try { return await ask(dir); } catch (e) {
    if (dir || !noRepo(e) || (await repoHere.find()) === null) throw e;
    return ask(await at());
  }
}
const blameUnder = (dir: string, b: GitBlame): GitBlame => ({
  ...b, path: join(dir, b.path), ranges: b.ranges.map((r) => (r.path ? { ...r, path: join(dir, r.path) } : r)),
  commits: b.commits.map((c) => (c.previous ? { ...c, previous: { ...c.previous, path: join(dir, c.previous.path) } } : c)),
});

/** `mini.git` with every path from the workspace folder, for the repository here. */
export const gitHere: Pick<Git, "status" | "diff" | "log" | "stage" | "unstage" | "discard" | "commit" | "push"> & { branches(): ReturnType<typeof branches>; show(path: string, at: string | null, top: string): ReturnType<Git["show"]>; blame(o: GitBlameOptions): Promise<GitBlame>;
  /** `path`: a file of the repository the commit is in; without it, the one here. */
  commitInfo(o: { rev: string }, path?: string): Promise<GitCommitInfo> } = {
  status: () => status(),
  branches: () => branches(),
  async diff(o: GitDiffOptions = {}) { const t = to(o), d = await mini.git.diff(t.o); return t.dir ? diffUnder(t.dir, d) : d; },
  log: (o: GitLogOptions = {}): Promise<GitFileCommit[]> => inRepoOf(o.paths?.[0], async () => mini.git.log(to(o).o)),
  blame: (o) => inRepoOf(o.path, async (dir) => { const b = await mini.git.blame(dir ? { ...o, repo: toHostPath(dir), path: from(dir, o.path) } : o); return dir ? blameUnder(dir, b) : b; }),
  commitInfo: (o, path) => inRepoOf(path, async (dir) => mini.git.commitInfo(dir ? { ...o, repo: toHostPath(dir) } : o)),
  stage: (o) => mini.git.stage(to(o).o),
  unstage: (o) => mini.git.unstage(to(o).o),
  discard: (o) => mini.git.discard(to(o).o),
  commit: (o) => mini.git.commit(to(o).o),
  push: (o) => mini.git.push(o),
  /** A file as it was in commit `at`, or as it is staged (null), in the repository whose folder is `top`, whichever is in front. */
  show: (path, at, top) => mini.git.show({ ...(top ? { repo: toHostPath(top) } : {}), path: from(top, path), ...(at === null ? { index: true as const } : { rev: at }) }),
};
