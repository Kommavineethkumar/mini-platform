// Replace in every file (Labs, `labsReplaceFiles`), the pure half: which matches a search result holds, a file's text with
// the ticked ones replaced, and the words that say what will happen and what did. Matches are found by the search's own rule.
import { goesIn, type PatternFile, type Place } from "../pattern/model";
import { type FileGroup, matchesInLine, needleOf, type SearchOptions } from "../search";

/** One place to replace: a 1-based line and [from, to) in it, so it fits the text whatever its line endings are. */
export interface Edit { line: number; from: number; to: number; /** What goes in here, when it is not the same everywhere (a rename across files, names/). */ next?: string }
export interface Match extends Edit { id: string; old: string; /** The line around it, shortened. */ pre: string; post: string; /** Found by a pattern: what its groups caught. */ caught?: Pick<Place, "groups" | "names"> }
export interface PlanFile { path: string; /** The text that was searched. */ text: string; matches: Match[] }

export const MAX_MATCHES = 1000;
const LEAD = 28, TAIL = 160;
const BREAK = /\r\n?|\n/g;

/** A match as its row shows it: `line` is the text of line `at.line`. */
export function matchAt(path: string, line: string, at: Edit): Match {
  const { from, to } = at, indent = line.length - line.trimStart().length, start = Math.max(Math.min(indent, from), from - LEAD);
  return { ...at, id: `${path}\n${at.line}:${from}`, old: line.slice(from, to), pre: (start > indent ? "…" : "") + line.slice(start, from), post: line.slice(to, to + TAIL).trimEnd() + (line.length > to + TAIL ? "…" : "") };
}

export function planFiles(groups: FileGroup[], texts: ReadonlyMap<string, string>, query: string, opts: SearchOptions = {}, places?: ReadonlyMap<string, PatternFile>): { files: PlanFile[]; total: number; cut: boolean } {
  const files: PlanFile[] = [], q = query.trim(), needle = needleOf(q, opts);
  let total = 0, cut = false;
  for (const g of groups) {
    const text = texts.get(g.path);
    if (g.nameOnly || text === undefined || !q) continue;
    if (g.more) cut = true;
    const lines = text.split(/\r\n?|\n/), matches: Match[] = [], known = new Map(places?.get(g.path)?.lines.map((l) => [l.line, l.places]));
    for (const hit of g.hits) {
      const line = lines[hit.line - 1] ?? "";
      let end = 0;
      const found: Place[] = places ? known.get(hit.line) ?? [] : matchesInLine(line, needle, opts).map(([from, to]) => ({ from, to }));
      for (const { from, to, groups, names } of found) {
        if (from < end) continue; // two matches inside one expanding character: the first one counts
        if (total >= MAX_MATCHES) { cut = true; break; }
        end = to; total++;
        matches.push({ ...matchAt(g.path, line, { line: hit.line, from, to }), ...(groups ? { caught: { groups, names } } : {}) });
      }
    }
    if (matches.length) files.push({ path: g.path, text, matches });
  }
  return { files, total, cut };
}

/** The matches `replacement` would change: one that already reads so is no work. Found by a pattern, each has its own words, with what its groups caught. */
export const changing = (files: PlanFile[], replacement: string): PlanFile[] =>
  files.map((f) => ({ ...f, matches: f.matches.map((m) => (m.caught ? { ...m, next: goesIn(replacement, m.caught) } : m)).filter((m) => m.old !== (m.next ?? replacement)) })).filter((f) => f.matches.length);

/** `text` with each edit's characters replaced, by its own words or by `replacement`. Every line keeps its own ending. `edits` are in order and do not overlap. */
export function applyEdits(text: string, edits: readonly Edit[], replacement: string): string {
  const starts = [0];
  for (const m of text.matchAll(BREAK)) starts.push(m.index + m[0].length);
  let out = "", at = 0;
  for (const e of edits) {
    const base = starts[e.line - 1];
    if (base === undefined) continue;
    out += text.slice(at, base + e.from) + (e.next ?? replacement);
    at = base + e.to;
  }
  return out + text.slice(at);
}

export const plainBreaks = (text: string): string => text.replace(BREAK, "\n");

/** The smallest stretch that differs, so a cursor elsewhere in the document stays where it is. */
export function swapOf(old: string, next: string): { from: number; to: number; insert: string } | null {
  if (old === next) return null;
  const max = Math.min(old.length, next.length);
  let head = 0, tail = 0;
  while (head < max && old.charCodeAt(head) === next.charCodeAt(head)) head++;
  while (tail < max - head && old.charCodeAt(old.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)) tail++;
  return { from: head, to: old.length - tail, insert: next.slice(head, next.length - tail) };
}

/** What became of one file. `unsaved`: changed in its tab only, because the tab had edits the person has not saved. */
export interface Outcome { path: string; name: string; n: number; state: "done" | "unsaved" | "changed" | "gone" | "failed" | "untouched"; why?: string }

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const filesWord = (n: number): string => count(n, "file", "files");
/** What the one button will do. */
export const doLabel = (n: number, files: number, replacement: string): string => n ? `${replacement ? "Replace" : "Remove"} ${n.toLocaleString("en-US")} in ${filesWord(files)}` : replacement ? "Replace" : "Remove";
const names = (list: Outcome[]): string => list.length <= 2 ? list.map((o) => o.name).join(" and ") : `${list[0]?.name}, ${list[1]?.name} and ${list.length - 2} more`;

/** One line that says what happened, the files that were left out by name. */
export function endLine(outcomes: readonly Outcome[], did: { undo?: boolean; removed?: boolean; renamed?: boolean; stopped?: boolean } = {}): string {
  const by = (s: Outcome["state"]) => outcomes.filter((o) => o.state === s);
  const good = outcomes.filter((o) => o.state === "done" || o.state === "unsaved"), n = good.reduce((sum, o) => sum + o.n, 0);
  const said = [did.stopped ? "Stopped." : "", good.length === 0 ? (did.undo ? "Nothing was put back." : "Nothing was changed.")
    : did.undo ? `Put back ${filesWord(good.length)}.` : `${did.renamed ? "Renamed" : did.removed ? "Removed" : "Replaced"} ${n.toLocaleString("en-US")} in ${filesWord(good.length)}.`];
  const each = (list: Outcome[], one: string, many: string) => { if (list.length) said.push(`${names(list)} ${list.length === 1 ? one : many}.`); };
  each(by("unsaved"), "had unsaved edits, so it is changed in its tab and not saved", "had unsaved edits, so they are changed in their tabs and not saved");
  each(by("changed"), "changed in the meantime, so it was left as it is", "changed in the meantime, so they were left as they are");
  each(by("gone"), "is no longer there", "are no longer there");
  each(by("failed"), "could not be saved", "could not be saved");
  const rest = by("untouched").length;
  if (rest) said.push(`${filesWord(rest)} ${rest === 1 ? "was" : "were"} not touched.`);
  return said.filter(Boolean).join(" ");
}

/** What a file's row says once the job is over. */
export function outcomeWords(o: Outcome, undo = false): string {
  switch (o.state) {
    case "done": return undo ? "put back" : `${o.n.toLocaleString("en-US")} changed`;
    case "unsaved": return undo ? "put back, not saved" : `${o.n.toLocaleString("en-US")} changed, not saved`;
    case "changed": return "changed in the meantime, left as it is";
    case "gone": return "no longer there";
    case "failed": return "could not be saved";
    case "untouched": return "not touched";
  }
}
