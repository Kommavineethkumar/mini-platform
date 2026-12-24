// Review and commit (Labs, `labsCommit`): a commit that takes only parts of a file. git then commits what is staged and nothing
// else, so for that moment exactly the chosen files and parts are staged. What somebody staged outside Mini is noted before, and
// staged again after, whether the commit was made or not. Anything that could not be put back as it was is refused before git is
// touched, and what is staged is read back and compared before it may be committed.
import type { Git } from "@mini/sdk";
import { basename } from "../paths";
import type { Change } from "./model";
import { type Part, type PartMark, type Picks, partsOf, picked, sameParts, withParts } from "./parts";

export type PartsGit = Pick<Git, "diff" | "stage" | "unstage" | "stageHunk" | "unstageHunk" | "show">;
/** Why it can't be done, for the person. Nothing was changed, or it was put back. */
export class PartsRefused extends Error { constructor(message: string, /** The file whose parts are to be looked at again. */ readonly path?: string) { super(message); } }

export interface PartsWanted {
  repo: string;
  /** Every change there is, also the ones that are not listed. */
  all: readonly Change[];
  /** Files that go in whole. */
  whole: readonly Change[];
  /** Files that go in in part. */
  some: readonly { change: Change; picks: Picks }[];
  /** Whether a file is on disk. */
  there(path: string): Promise<boolean>;
}

export const moved = (path: string) => new PartsRefused(`${basename(path)} changed since you picked its parts, so nothing was committed. Look at it again.`, path);
export const outside = (path: string) => new PartsRefused(`${basename(path)} was staged outside Mini in a way that would be lost when only parts of a file go in. Commit it in Terminal first, or tick whole files only.`);

/** The parts of a file on disk, against the last commit or against what is staged. */
export const read = async (git: Pick<PartsGit, "diff">, repo: string, path: string, from: { base: string } | { staged: true } | object): Promise<{ parts: Part[] | null; hash: string }> => {
  const d = await git.diff({ repo, paths: [path], ...from });
  return { parts: partsOf(d.patch ?? "", path, d.truncated), hash: d.patchHash ?? "" };
};
export const partsOnDisk = (git: PartsGit, repo: string, path: string) => read(git, repo, path, { base: "HEAD" }).then((r) => r.parts);
export const partsStaged = (git: PartsGit, repo: string, path: string) => read(git, repo, path, { staged: true }).then((r) => r.parts);

/** What a part says, wherever it is by now. */
const says = (p: Part): string => p.id.slice(p.id.indexOf(":"));

/** Stage the parts of `path` that `wanted` names. Its place in the file on disk stays while others are staged, so each is found by that. */
async function stageSome(git: PartsGit, repo: string, path: string, wanted: readonly Part[]): Promise<void> {
  for (const w of wanted) {
    const { parts, hash } = await read(git, repo, path, {}), p = parts?.find((x) => x.b === w.b && x.bn === w.bn && says(x) === says(w));
    if (!p) throw moved(path);
    await git.stageHunk({ repo, path, hunkHeader: p.head, patchHash: hash });
  }
}
/** The other way round, for when most of them go in: all of the file is staged, and these are taken out again. */
async function unstageSome(git: PartsGit, repo: string, path: string, out: readonly Part[]): Promise<void> {
  for (const w of out) {
    const { parts, hash } = await read(git, repo, path, { staged: true }), p = parts?.find((x) => x.a === w.a && x.an === w.an && says(x) === says(w));
    if (!p) throw moved(path);
    await git.unstageHunk({ repo, path, hunkHeader: p.head, patchHash: hash });
  }
}

const both = (c: Change): string[] => c.paths;
const chunks = async (paths: readonly string[], fn: (paths: string[]) => Promise<unknown>) => { for (let i = 0; i < paths.length; i += 1000) await fn(paths.slice(i, i + 1000)); };

/**
 * Stage exactly the wanted files and parts. The function that comes back stages again what was staged before, less what `committed`
 * says went in; it answers with the files for which that did not work.
 */
export async function stageExactly(git: PartsGit, w: PartsWanted): Promise<(committed: boolean) => Promise<string[]>> {
  const { repo } = w;
  // 1. Nothing is touched before everything is known to come back.
  const before: { change: Change; parts?: Part[] }[] = [];
  for (const c of w.all) {
    if (c.kind === "conflict" || c.staged === "no") continue;
    if (c.untracks || (c.kind === "deleted" && await w.there(c.path))) throw outside(c.path);
    if (c.staged === "all") { before.push({ change: c }); continue; }
    const [disk, staged] = [await partsOnDisk(git, repo, c.path), await partsStaged(git, repo, c.path)];
    const known = new Map(disk?.map((p) => [p.id, p]));
    const parts = staged?.flatMap((p) => known.get(p.id) ?? []);
    if (!parts || parts.length !== staged?.length) throw outside(c.path);
    before.push({ change: c, parts });
  }
  const some: { path: string; parts: Part[]; ids: Set<string> }[] = [];
  for (const { change, picks } of w.some) {
    const parts = await partsOnDisk(git, repo, change.path);
    if (!parts || !sameParts(parts, picks.parts)) throw moved(change.path);
    some.push({ path: change.path, parts, ids: new Set(picked(picks)) });
  }

  const back = async (committed: boolean): Promise<string[]> => {
    const lost: string[] = [], went = new Set(committed ? w.whole.map((c) => c.path) : []), in_ = new Map(committed ? some.map((s) => [s.path, s.ids]) : []);
    const again = before.filter((b) => !went.has(b.change.path));
    const whole = again.filter((b) => !b.parts).flatMap((b) => both(b.change));
    try { await chunks(whole, (paths) => git.stage({ repo, paths })); } catch {
      // One that can't be staged must not keep the others from it.
      for (const b of again) if (!b.parts) await git.stage({ repo, paths: both(b.change) }).catch(() => { lost.push(b.change.path); });
    }
    for (const b of again) {
      if (!b.parts) continue;
      const left = b.parts.filter((p) => !in_.get(b.change.path)?.has(p.id));
      await stageSome(git, repo, b.change.path, left).catch(() => { lost.push(b.change.path); });
    }
    return lost;
  };

  // 2. An index that reads as the last commit, and then only what was asked for.
  const touched = [...new Set([...before.map((b) => b.change), ...w.whole].flatMap(both).concat(some.map((s) => s.path)))];
  try {
    await chunks(before.flatMap((b) => both(b.change)), (paths) => git.unstage({ repo, paths }));
    await chunks(w.whole.flatMap(both), (paths) => git.stage({ repo, paths }));
    for (const s of some) {
      const yes = s.parts.filter((p) => s.ids.has(p.id)), no = s.parts.filter((p) => !s.ids.has(p.id));
      if (yes.length <= no.length) await stageSome(git, repo, s.path, yes);
      else { await git.stage({ repo, paths: [s.path] }); await unstageSome(git, repo, s.path, no.reverse()); }
      // 3. Read back: the last commit's text with those parts in it, and not a line more.
      const [old, now] = await Promise.all([git.show({ repo, path: s.path, rev: "HEAD" }), git.show({ repo, path: s.path, index: true })]);
      if (old.text === null || now.text === null || withParts(old.text, s.parts, s.ids) !== now.text) throw moved(s.path);
    }
  } catch (e) {
    await chunks(touched, (paths) => git.unstage({ repo, paths })).catch(() => {});
    await back(false);
    throw e;
  }
  return async (committed) => {
    if (!committed) await chunks(touched, (paths) => git.unstage({ repo, paths })).catch(() => {});
    return back(committed);
  };
}

/** The parts of a partly staged file that are staged, as a choice; null when what is staged is not made of whole parts. */
export async function stagedPicks(git: PartsGit, repo: string, path: string): Promise<Picks | null> {
  const [disk, staged] = [await partsOnDisk(git, repo, path), await partsStaged(git, repo, path)];
  if (!disk || !staged?.length) return null;
  const ids = new Set(staged.map((p) => p.id)), marks: PartMark[] = disk.map(({ id, a, an }) => ({ id, a, an }));
  if (staged.some((p) => !marks.some((m) => m.id === p.id))) return null;
  return { parts: marks, off: marks.filter((p) => !ids.has(p.id)).map((p) => p.id) };
}
