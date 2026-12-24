// See how a file got here (Labs, `labsHistory`): one line, or a few, followed back through time. The host has no `git log -L`,
// so it is worked out from what there is: who last changed the lines, what that commit did to them, where they were before it,
// and from there again. Each step asks about these lines only, and as many steps are taken as are looked at.
import type { GitBlame, GitBlameCommit } from "@mini/types";
import type { FileChange } from "./asks";
import { blameCommit, lineBefore, linesBefore, merged, type Part, partsOf, type Span } from "./model";

export interface TraceAsk {
  blame(rev: string, path: string, from: number, to: number): Promise<GitBlame>;
  /** What turned the file at `from` into the one at `to`. */
  change(to: { sha: string; path: string }, from: { sha: string; path: string }): Promise<Pick<FileChange, "rows">>;
}

/** What a commit did to these lines. */
export interface Passage {
  commit: GitBlameCommit;
  /** What the file was called in it. */
  path: string;
  /** The lines, in that commit's text. */
  lines: Span[];
  /** The parts of its change that touched them, and what was there before. */
  parts: Part[];
  /** Where they were before it; none when they begin here. */
  earlier: Span[];
}

/** Lines apart from each other are asked about one by one up to this many times, and in one stretch beyond that. */
const APART = 6;
const AHEAD = 4;

async function blamed(ask: TraceAsk, at: { sha: string; path: string }, lines: readonly Span[]): Promise<{ commit: GitBlameCommit; path: string; lines: Span[] }[]> {
  const all = merged(lines), first = all[0], last = all[all.length - 1];
  if (!first || !last) return [];
  const spans = all.length > APART ? [{ from: first.from, to: last.to }] : all, out = new Map<string, { commit: GitBlameCommit; path: string; lines: Span[] }>();
  for (const b of await Promise.all(spans.map((s) => ask.blame(at.sha, at.path, s.from, s.to)))) for (const r of b.ranges) {
    const commit = r.sha === null ? undefined : blameCommit(b, r.sha);
    if (!commit || r.origStart === undefined) continue;
    // Only what is asked about, where a stretch holds other lines too.
    for (const s of all) {
      const from = Math.max(s.from, r.start), to = Math.min(s.to, r.start + r.count - 1);
      if (from > to) continue;
      const path = r.path ?? at.path, key = `${commit.sha}\0${path}`, had = out.get(key) ?? { commit, path, lines: [] };
      had.lines.push({ from: r.origStart + from - r.start, to: r.origStart + to - r.start });
      out.set(key, had);
    }
  }
  return [...out.values()];
}

/** The commits that made these lines what they are, the newest first. `at`: the version the lines are counted in. */
export async function* traceLines(ask: TraceAsk, at: { sha: string; path: string }, lines: readonly Span[]): AsyncGenerator<Passage, void> {
  const waiting = new Map<string, { commit: GitBlameCommit; path: string; lines: Span[] }>(), done = new Set<string>();
  const add = (found: Awaited<ReturnType<typeof blamed>>) => {
    for (const f of found) {
      const key = `${f.commit.sha}\0${f.path}`, had = waiting.get(key);
      if (done.has(key)) continue; // reached a second way
      if (had) had.lines = merged([...had.lines, ...f.lines]); else waiting.set(key, { ...f, lines: merged(f.lines) });
    }
  };
  add(await blamed(ask, at, lines));
  while (waiting.size) {
    const order = [...waiting].sort((a, b) => b[1].commit.at - a[1].commit.at), next = order[0];
    if (!next) return;
    // What the next few did is asked at once: the answers are kept, so nobody waits for them one after the other.
    for (const [, w] of order.slice(1, AHEAD)) if (w.commit.previous) ask.change({ sha: w.commit.sha, path: w.path }, w.commit.previous).catch(() => {});
    const [key, { commit, path, lines: here }] = next, before = commit.previous;
    waiting.delete(key); done.add(key);
    if (!before) { yield { commit, path, lines: here, parts: [], earlier: [] }; continue; }
    const { rows } = await ask.change({ sha: commit.sha, path }, before), { spans, touched } = linesBefore(partsOf(rows), here);
    yield { commit, path, lines: here, parts: touched, earlier: spans };
    if (spans.length) add(await blamed(ask, before, spans));
  }
}

/** One line at one time, for the card. */
export interface Step {
  /** Null: not committed yet. */
  commit: GitBlameCommit | null;
  path: string;
  line: number;
  /** What these lines were before this commit; undefined until it is known. */
  was?: string[];
  /** The line this one came from, to go on from. Undefined with `was` known: this is where it begins. */
  before?: { sha: string; path: string; line: number };
}
/** What a commit did at `line` of its own text, and where to go on from. */
export async function stepAt(ask: TraceAsk, commit: GitBlameCommit, path: string, line: number): Promise<Step> {
  const from = commit.previous;
  if (!from) return { commit, path, line, was: [] };
  const { rows } = await ask.change({ sha: commit.sha, path }, from), at = lineBefore(partsOf(rows), line);
  return { commit, path, line, was: at.part?.was ?? [], ...(at.line === undefined ? {} : { before: { ...from, line: at.line } }) };
}
/** Who made line `line` of a version what it is. */
export async function lineAt(ask: TraceAsk, at: { sha: string; path: string; line: number }): Promise<{ commit: GitBlameCommit; path: string; line: number } | null> {
  const [f] = await blamed(ask, at, [{ from: at.line, to: at.line }]);
  return f ? { commit: f.commit, path: f.path, line: f.lines[0]?.from ?? at.line } : null;
}
