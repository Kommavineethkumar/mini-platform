// See how a file got here (Labs, `labsHistory`): everything asked of git, in one place, and only read. Answers about a commit never
// change, so they are kept for as long as the workspace is open; answers about the branch are asked again when it moves. Whatever
// was asked for a workspace that was left, or before the switch was turned off, never lands.
import type { Git } from "@mini/sdk";
import type { GitBlame, GitBranch, GitCommitInfo, GitDiff, GitDiffFile, GitFileCommit, GitShown } from "@mini/types";
import type { DiffRow } from "../diff";
import { splitLines } from "../diff";
import { specOf } from "../gitchanges/model";
import { readPatch, rowsOf } from "../gitchanges/patch";
import { dirname, join, toHostPath } from "../paths";
import type { Ends } from "./compare";
import { appended, joined } from "./model";

export type AskGit = Pick<Git, "log" | "show" | "blame" | "commitInfo" | "diff" | "branches">;
export interface AskFs { /** Whether there is anything at this place of the workspace folder. */ has(path: string): Promise<boolean>; read(path: string): Promise<string> }

/** What one commit did to one file. `none`: in words why there are no rows. */
export interface FileChange { rows: DiffRow[]; none?: "binary" | "same" | "renamed" | "mode" | "empty"; cut?: boolean; added: number; removed: number; oldPath?: string }
/** A file as it was. `lines` only where it is text. */
export interface OldFile { kind: GitShown["kind"]; lines: string[]; text: string }
/** Two points side by side. `base`: the commit they were compared from. */
export interface Compared {
  files: GitDiffFile[]; additions: number; deletions: number;
  /** The commits at either end; no `to` for the files as they are now. */
  from: GitFileCommit; to?: GitFileCommit;
  base: string;
  /** `from` has commits the other side does not, so there are two ways to compare. */
  apart: boolean;
  /** Everything in `to` is in `from` already. */
  behind: boolean;
}
/** Commits so far. `more`: there are older ones. */
export interface Page { list: GitFileCommit[]; more: boolean }
/** The repository a file is in, by its folder in the workspace ("" for the workspace folder itself), and the file's name inside it. */
export interface Where { repo: string; path: string }

/** An answer for a workspace, or a time, that is over. */
export class Late extends Error {}
/** What is kept of each kind at most. */
const KEEP = 80;
/** How many commits the first look and each after it take. */
export const STEPS = [60, 200] as const;
/** The most the host gives at once. */
const MOST = 500;
/** A search looks at this many commits of a file by their first lines and people. */
export const MOST_SEARCHED = 5_000;

class Kept<T> {
  readonly map = new Map<string, Promise<T>>();
  get(key: string, make: () => Promise<T>): Promise<T> {
    const had = this.map.get(key);
    if (had) { this.map.delete(key); this.map.set(key, had); return had; }
    const made = make();
    this.map.set(key, made);
    made.catch(() => { if (this.map.get(key) === made) this.map.delete(key); }); // a look that failed is not remembered
    while (this.map.size > KEEP) this.map.delete(this.map.keys().next().value ?? "");
    return made;
  }
}

export type Asks = ReturnType<typeof makeAsks>;
export function makeAsks(git: AskGit, fs: AskFs) {
  let turn = 0;
  let infos = new Kept<GitCommitInfo>(), changes = new Kept<FileChange>(), olds = new Kept<OldFile>(), blames = new Kept<GitBlame>();
  const repos = new Map<string, string>();
  const own = async <T,>(job: () => Promise<T>): Promise<T> => {
    const mine = turn;
    try { const got = await job(); if (mine !== turn) throw new Late(); return got; } catch (e) { throw mine === turn ? e : new Late(); }
  };
  const at = (repo: string) => (repo ? { repo: toHostPath(repo) } : {});

  /** The repository a folder is in: the nearest one with a .git, so one inside a bigger folder is found too. */
  const repoOf = async (dir: string): Promise<string> => {
    const seen: string[] = [];
    for (let d = dir; ; d = dirname(d)) {
      const had = repos.get(d);
      if (had !== undefined || !d || (await own(() => fs.has(join(d, ".git"))).catch((e: unknown) => { if (e instanceof Late) throw e; return false; }))) {
        const repo = had ?? d;
        for (const s of [...seen, d]) repos.set(s, repo);
        return repo;
      }
      seen.push(d);
    }
  };
  const where = async (path: string): Promise<Where> => { const repo = await repoOf(dirname(path)); return { repo, path: repo ? path.slice(repo.length + 1) : path }; };

  const info = (repo: string, rev: string): Promise<GitCommitInfo> => own(() => infos.get(`${repo}\0${rev}`, () => git.commitInfo({ ...at(repo), rev })));
  const old = (repo: string, rev: string, path: string): Promise<OldFile> => own(() => olds.get(`${repo}\0${rev}\0${path}`, async () => {
    const got = await git.show({ ...at(repo), rev, path: specOf(path) });
    return { kind: got.kind, text: got.text ?? "", lines: got.text === null ? [] : splitLines(got.text) };
  }));
  /** What `to` did to the file, against `from` (its first parent when left out). `paths`: the file's name there, and its name before where that was another. */
  const change = (repo: string, to: string, paths: readonly string[], from?: string): Promise<FileChange> => own(() => changes.get([repo, to, from ?? "", ...paths].join("\0"), async () => {
    return changeIn(await git.diff({ ...at(repo), ...(from ? { base: from, to } : { commit: to }), paths: [...new Set(paths)].map(specOf) }), paths);
  }));
  const changeIn = (d: GitDiff, paths: readonly string[]): FileChange => {
    const parts = readPatch(d.patch ?? "", d.truncated), stat = d.files.find((f) => f.path === paths[0]) ?? d.files[0];
    const bare = (n: string | undefined) => n?.replace(/^[a-z]\//, "");
    const part = parts.find((p) => bare(p.now) === paths[0] || p.now === paths[0]) ?? parts.find((p) => bare(p.old) === paths[0] || p.old === paths[0]) ?? parts[0];
    const sum = { added: stat?.additions ?? 0, removed: stat?.deletions ?? 0, ...(part?.renamed && part.old ? { oldPath: part.old } : {}) };
    if (!part) return { rows: [], none: "same", ...sum };
    if (part.binary || stat?.binary) return { rows: [], none: "binary", ...sum };
    const rows = rowsOf(part);
    return { rows, ...(rows.length ? {} : { none: part.renamed ? "renamed" : part.mode ? "mode" : "empty" }), ...(part.cut ? { cut: true } : {}), ...sum };
  };
  /** Who last changed each line. Of a commit's version it is kept; of the file as it is now the Editor keeps it with the text. */
  const blame = (repo: string, path: string, o: { rev?: string; text?: string; from?: number; to?: number } = {}): Promise<GitBlame> => {
    const ask = () => git.blame({ ...at(repo), path: specOf(path), ...(o.rev ? { rev: o.rev } : {}), ...(o.text !== undefined ? { text: o.text } : {}), ...(o.from ? { startLine: o.from } : {}), ...(o.to ? { endLine: o.to } : {}) });
    return own(() => (o.rev && /^[0-9a-f]{40,}$/.test(o.rev) ? blames.get([repo, o.rev, path, o.from ?? "", o.to ?? ""].join("\0"), ask) : ask()));
  };

  /** The commit the folder is at, or null before the first one. */
  const head = async (repo: string): Promise<GitFileCommit | null> => (await own(() => git.log({ ...at(repo), limit: 1 })))[0] ?? null;
  /** Every commit of the repository, a page at a time. */
  const commits = async (repo: string, had: Page | null): Promise<Page> => {
    const n = had ? STEPS[1] : STEPS[0], got = await own(() => git.log({ ...at(repo), limit: n, ...(had ? { skip: had.list.length } : {}) }));
    return { list: had ? appended(had.list, got) : got, more: got.length === n };
  };
  /** The commits of one file, through its renames, a page at a time. */
  const ofFile = async (repo: string, path: string, had: Page | null): Promise<Page> => {
    const n = had ? STEPS[1] : STEPS[0], got = await own(() => git.log({ ...at(repo), paths: [specOf(path)], follow: true, limit: n, ...(had ? { skip: had.list.length } : {}) }));
    return { list: had ? appended(had.list, got) : got, more: got.length === n };
  };
  /** Commits of the repository whose message, or whose person, holds these words. */
  const found = async (repo: string, q: string): Promise<Page> => {
    const [said, by] = await Promise.all([own(() => git.log({ ...at(repo), search: q, limit: STEPS[1] })), own(() => git.log({ ...at(repo), author: q, limit: STEPS[1] }))]);
    return { list: joined(said, by), more: said.length >= STEPS[1] || by.length >= STEPS[1] };
  };
  /** Which of a file's commits hold these words anywhere in their message. */
  const saying = async (repo: string, path: string, q: string): Promise<Set<string>> => new Set((await own(() => git.log({ ...at(repo), paths: [specOf(path)], follow: true, search: q, limit: MOST }))).map((c) => c.sha));

  const branches = (repo: string): Promise<{ branches: GitBranch[]; current: string | null }> => own(() => git.branches({ ...at(repo), remote: true }));
  /** The commit a branch, or whatever else names one, is at now. */
  const tip = async (repo: string, rev: string): Promise<GitFileCommit> => {
    const got = await own(() => git.log({ ...at(repo), ref: rev, limit: 1 })).catch((e: unknown) => { if (e instanceof Late) throw e; return []; });
    return got[0] ?? own(() => git.commitInfo({ ...at(repo), rev })); // which says why there is none
  };
  /** What differs from one point to another, or (`to` null) to the files as they are. `parted`: from where the two parted, so without what only `from` has got since. */
  const compared = async (repo: string, { from, to }: Ends, parted: boolean): Promise<Compared> => {
    const [a, b] = await Promise.all([tip(repo, from), tip(repo, to ?? "HEAD")]);
    const ask = (mergeBase: boolean) => own(() => git.diff({ ...at(repo), base: a.sha, ...(to === null ? { includeUntracked: true } : { to: b.sha }), stat: true, ...(mergeBase ? { mergeBase } : {}) }));
    const d = await (parted ? ask(true).catch((e: unknown) => { if ((e as { detail?: { reason?: string } })?.detail?.reason === "no_common_commit") return ask(false); throw e; }) : ask(false));
    const base = d.base ?? a.sha, apart = base !== a.sha;
    return { files: d.files, additions: d.additions, deletions: d.deletions, from: a, ...(to === null ? {} : { to: b }), base, apart, behind: apart && base === b.sha && !d.files.length };
  };
  /** The same for one file. `to`: the commit's whole id, or null for the file as it is on disk, which is not kept. */
  const changeBetween = async (repo: string, base: string, to: string | null, f: GitDiffFile): Promise<FileChange> => {
    const paths = [f.path, ...(f.oldPath ? [f.oldPath] : [])];
    return to !== null ? change(repo, to, paths, base) : changeIn(await own(() => git.diff({ ...at(repo), base, includeUntracked: true, paths: paths.map(specOf) })), paths);
  };

  /** The commits this computer's copy of the repository begins with, where it was not downloaded whole. */
  const cutOff = async (repo: string): Promise<ReadonlySet<string>> => {
    try {
      const file = join(join(repo, ".git"), "shallow");
      if (!(await own(() => fs.has(file)))) return new Set();
      return new Set((await own(() => fs.read(file))).split("\n").map((l) => l.trim()).filter(Boolean));
    } catch (e) { if (e instanceof Late) throw e; return new Set(); }
  };

  return {
    where, repoOf, info, old, change, blame, head, commits, ofFile, found, saying, cutOff, branches, compared, changeBetween,
    /** Whether answers asked for in turn `t` still count. */
    turn: () => turn,
    clear: () => { turn++; repos.clear(); infos = new Kept(); changes = new Kept(); olds = new Kept(); blames = new Kept(); },
  };
}
