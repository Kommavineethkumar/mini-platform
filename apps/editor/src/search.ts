// Find in Files (pure: the host calls are passed in). `files.search.v1` (the Files app) names the files that contain the
// text but not the lines, so each candidate is then read here to find them. Without the Files app the workspace is
// walked through host.fs instead, within the same kind of bounds. Open tabs are searched as they are in the editor,
// unsaved edits included.

export interface LineHit { /** 1-based. */ line: number; /** 1-based column of the first match. */ col: number; /** The line, trimmed and shortened around the match. */ text: string; /** Matches inside `text`, as [start, end). */ ranges: [number, number][] }
export interface FileGroup { path: string; hits: LineHit[]; /** The file's name matches but no line does. */ nameOnly: boolean; /** The file has more matches than are listed. */ more: boolean }
export interface SearchOptions { caseSensitive?: boolean; /** Only where it stands as a word of its own: "cat" and not "category". */ wholeWord?: boolean; /** Hand back the text of each file listed too (Replace in every file, Labs). */ keepTexts?: boolean; /** Look in this folder only (a project's, ./desk/finding.ts): the walk itself keeps to it, so a large folder elsewhere takes none of the limits. */ within?: string }
export interface SearchResult { groups: FileGroup[]; /** Matching lines listed. */ total: number; truncated: boolean; source: "files" | "scan"; /** With `keepTexts`: each listed file as it was searched. */ texts?: Map<string, string> }

export const MIN_QUERY = 2;
export const MAX_HITS_PER_FILE = 50;
export const MAX_HITS = 500;
export const MAX_SCAN_FILE_BYTES = 512 * 1024;
export const MAX_SCAN_FILES = 1500;
export const MAX_SCAN_BYTES = 6 * 1024 * 1024;
const SNIPPET = 180, LEAD = 40;
const SIGMA = /[Σσς]/;
const foldCase = (text: string): string => text.toLowerCase().replace(/ς/g, "σ");

/** The line shortened to fit a result row, with the match positions moved to fit. */
export function snippet(lineText: string, matches: [number, number][]): { text: string; ranges: [number, number][] } {
  const indent = lineText.length - lineText.trimStart().length;
  let from = indent, lead = "";
  const first = matches[0]?.[0] ?? indent;
  if (first - indent > LEAD && lineText.length - indent > SNIPPET) { from = first - LEAD; lead = "…"; }
  const to = Math.min(lineText.length, from + SNIPPET);
  const text = lead + lineText.slice(from, to).trimEnd() + (to < lineText.length ? "…" : "");
  const ranges: [number, number][] = [];
  for (const [s, e] of matches) if (s >= from && e <= to) ranges.push([s - from + lead.length, e - from + lead.length]);
  return { text, ranges };
}

/** A row's text cut again at its start when its first match would sit past the `room` characters that fit: the match is what the row is for. */
export function matchInSight(text: string, ranges: [number, number][], room: number): { text: string; ranges: [number, number][] } {
  const first = ranges[0];
  if (!first || first[1] <= room) return { text, ranges };
  // The match with as much of what comes before it as leaves it in sight, a third of the row at most.
  const from = Math.max(1, Math.min(first[0], Math.max(first[0] - Math.floor(room / 3), first[1] - room + 1)));
  return { text: `…${text.slice(from)}`, ranges: ranges.map(([s, e]) => [s - from + 1, e - from + 1]) };
}
/** Where `needle` (from `needleOf`) stands in one line, as [start, end) in the line's own characters. */
export function matchesInLine(line: string, needle: string, opts: SearchOptions = {}): [number, number][] {
  const found = placesInLine(line, needle, opts);
  return opts.wholeWord ? found.filter(([from, to]) => !(joined(line, from) || joined(line, to))) : found;
}
const LETTER_BEFORE = /[\p{L}\p{N}\p{M}_]$/u, LETTER_AFTER = /^[\p{L}\p{N}\p{M}_]/u;
/** Whether a word goes on across this place. What was typed may begin or end with a sign ("$cost", "f("): that end is always a whole one. */
const joined = (line: string, at: number): boolean => LETTER_BEFORE.test(line.slice(Math.max(0, at - 2), at)) && LETTER_AFTER.test(line.slice(at, at + 2));
function placesInLine(line: string, needle: string, opts: SearchOptions): [number, number][] {
  const hay = opts.caseSensitive ? line : foldCase(line);
  const starts: number[] = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) starts.push(at);
  const matches: [number, number][] = starts.map(at => [at, at + needle.length]);
  if (starts.length && hay.length !== line.length) {
    // Search offsets refer to the lowercased string; an expanding character (İ → i + dot) still occupies one original span.
    const offsets: number[] = [], ends: number[] = [];
    let at = 0;
    for (const char of line) {
      const end = at + char.length;
      for (let i = 0; i < char.toLowerCase().length; i++) { offsets.push(at); ends.push(end); }
      at = end;
    }
    for (const match of matches) { match[0] = offsets[match[0]] ?? match[0]; match[1] = ends[match[1] - 1] ?? match[1]; }
  }
  return matches;
}
export const needleOf = (query: string, opts: SearchOptions = {}): string => opts.caseSensitive ? query : foldCase(query);

/** The lines of `text` that contain `query` (a plain substring, not a pattern). */
export function findInText(text: string, query: string, opts: SearchOptions = {}, max = MAX_HITS_PER_FILE): { hits: LineHit[]; more: boolean } {
  const hits: LineHit[] = [];
  if (!query) return { hits, more: false };
  const needle = needleOf(query, opts);
  const lines = text.split(/\r\n?|\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] ?? "", matches = matchesInLine(line, needle, opts);
    if (!matches.length) continue;
    if (hits.length >= max) return { hits, more: true };
    hits.push({ line: n + 1, col: (matches[0]?.[0] ?? 0) + 1, ...snippet(line, matches) });
  }
  return { hits, more: false };
}

const nameMatches = (path: string, query: string, opts: SearchOptions): boolean => matchesInLine(path.slice(path.lastIndexOf("/") + 1), needleOf(query, opts), opts).length > 0;

/** Matches grouped by file, files in path order, lines in file order. A file whose name matches is listed even without a matching line. */
export function groupResults(files: { path: string; text: string | null }[], query: string, opts: SearchOptions = {}): { groups: FileGroup[]; total: number; truncated: boolean } {
  const groups: FileGroup[] = [];
  let total = 0, truncated = false;
  const seen = new Set<string>();
  for (const f of [...files].sort((x, y) => x.path.localeCompare(y.path))) {
    if (seen.has(f.path)) continue;
    seen.add(f.path);
    const room = MAX_HITS - total;
    const r = f.text === null || f.text.includes("\0") ? { hits: [], more: false } : findInText(f.text, query, opts, Math.min(MAX_HITS_PER_FILE, Math.max(0, room)));
    if (r.more && room <= MAX_HITS_PER_FILE) truncated = true;
    if (r.hits.length) { groups.push({ path: f.path, hits: r.hits, nameOnly: false, more: r.more }); total += r.hits.length; }
    else if (!r.more && nameMatches(f.path, query, opts)) groups.push({ path: f.path, hits: [], nameOnly: true, more: false });
  }
  return { groups, total, truncated };
}

export interface ResultTarget { path: string; line: number; column: number }
const NONE_CLOSED: ReadonlySet<string> = new Set();
/** One entry per row a person can move to with the arrow keys: each matching line, or the file itself for a name-only match. A file whose lines are put away (`closed`) is one row, which goes to its first line. */
export function flatten(groups: FileGroup[], closed: ReadonlySet<string> = NONE_CLOSED): ResultTarget[] {
  return groups.flatMap((g) => (g.nameOnly ? [{ path: g.path, line: 1, column: 1 }] : (closed.has(g.path) ? g.hits.slice(0, 1) : g.hits).map((h) => ({ path: g.path, line: h.line, column: h.col }))));
}
/** The first row of the next file (`by` 1) or of the one before; from the middle of a file the way back is first to its own top. */
export function fileStep(targets: readonly ResultTarget[], at: number, by: 1 | -1): number {
  const top = (i: number) => { while (i > 0 && targets[i - 1]?.path === targets[i]?.path) i--; return i; };
  if (by > 0) { const next = targets.findIndex((t, i) => i > at && t.path !== targets[at]?.path); return next < 0 ? at : next; }
  const mine = top(at);
  return mine < at || mine === 0 ? mine : top(mine - 1);
}

export interface SearchDeps {
  /** Paths from `files.search.v1`, or null when the Files app is missing, not allowed, or failed. `within`: of this folder only. */
  remote(query: string, within?: string): Promise<{ paths: string[]; truncated: boolean } | null>;
  /** Every workspace file, or every one below `within`, with its size (the fallback). */
  walk(within?: string): Promise<{ files: { path: string; size: number }[]; truncated: boolean }>;
  read(path: string): Promise<string>;
  /** Open tabs: path → current editor text. */
  buffers: Map<string, string>;
  /** With `within`: files outside that folder that are searched with it all the same. One that is not there is passed over. */
  also?: readonly string[];
}

export async function searchWorkspace(query: string, opts: SearchOptions, deps: SearchDeps, cancelled: () => boolean = () => false): Promise<SearchResult | null> {
  const q = query.trim();
  if (q.length < MIN_QUERY) return { groups: [], total: 0, truncated: false, source: "scan" };
  if (cancelled()) return null;
  const { within } = opts, also = new Set(within === undefined ? [] : deps.also);
  /** Asked again of every path: an open file can be from anywhere, and what is listed is what Replace works on. */
  const covered = (path: string): boolean => within === undefined || path.startsWith(`${within}/`) || also.has(path);
  let truncated = false, source: SearchResult["source"] = "files";
  let paths: string[];
  // Older Files workers lowercase sigma contextually and can drop a valid candidate before we read it.
  const remote = SIGMA.test(q) ? null : await (within === undefined ? deps.remote(q) : deps.remote(q, within)).catch(() => null);
  if (cancelled()) return null;
  if (remote) { paths = remote.paths; truncated = remote.truncated; }
  else {
    source = "scan";
    const w = await deps.walk(within);
    truncated = w.truncated;
    const ok = w.files.filter((f) => f.size <= MAX_SCAN_FILE_BYTES);
    if (ok.length > MAX_SCAN_FILES || w.files.some(f => f.size > MAX_SCAN_FILE_BYTES && !deps.buffers.has(f.path))) truncated = true;
    let bytes = 0;
    paths = [];
    for (const f of ok.slice(0, MAX_SCAN_FILES)) { if (bytes + f.size > MAX_SCAN_BYTES) { truncated = true; break; } bytes += f.size; paths.push(f.path); }
  }
  if (cancelled()) return null;
  const todo = [...new Set([...paths, ...also, ...deps.buffers.keys()])].filter(covered);
  const files: { path: string; text: string | null }[] = [];
  for (let i = 0; i < todo.length; i += 8) {
    const batch = await Promise.all(todo.slice(i, i + 8).map(async (path) => ({ path, text: deps.buffers.get(path) ?? await deps.read(path).catch(() => null) })));
    if (cancelled()) return null;
    if (batch.some(f => f.text === null && !also.has(f.path))) truncated = true;
    files.push(...batch);
  }
  const g = groupResults(files, q, opts);
  const result: SearchResult = { groups: g.groups, total: g.total, truncated: truncated || g.truncated, source };
  if (!opts.keepTexts) return result;
  const listed = new Set(g.groups.filter((x) => !x.nameOnly).map((x) => x.path));
  return { ...result, texts: new Map(files.flatMap((f) => (f.text !== null && listed.has(f.path) ? [[f.path, f.text] as [string, string]] : []))) };
}
