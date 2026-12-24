// A new name across files, before anything is changed: every place as it is and as it will be (../replace's own rows), from what a
// language program answers, or from the words found in other files. No screen and no disk: a file's text is asked of `read`.
import type { Exact } from "../code/engine";
import { lineStarts, offsetAt, posAt } from "../code/text";
import type { Pos } from "../code/types";
import { type Match, matchAt, type PlanFile, plainBreaks } from "../replace/model";
import type { SheetGroup } from "../replace/Sheet";
import { type Scopes, usesOf } from "./jsScope";
import { distance, familyOf, isTestPath } from "./model";
import type { Change } from "./rename";

type Read = (path: string) => Promise<string | null>;

/** Changes in a text as rows. Null when one goes over a line's end: that is no name. */
export function rowsOf(path: string, text: string, changes: readonly Change[]): PlanFile | null {
  const starts = lineStarts(text), matches: Match[] = [];
  let line = 0;
  for (const c of [...changes].sort((a, b) => a.from - b.from || a.to - b.to)) {
    while ((starts[line + 1] ?? Infinity) <= c.from) line++;
    const from = starts[line] ?? 0, end = starts[line + 1], words = text.slice(from, end === undefined ? undefined : end - 1);
    if (c.to - from > words.length || c.insert.includes("\n")) return null;
    matches.push(matchAt(path, words, { line: line + 1, from: c.from - from, to: c.to - from, next: c.insert }));
  }
  return { path, text, matches };
}

/**
 * `{ total }` in JavaScript is a key and a value in one, and TypeScript, asked for one new name everywhere, would change both:
 * the half that keeps its name is written out. `{ total }` made of a renamed function becomes `{ total: sum }`; made for a
 * renamed property it becomes `{ sum: total }`.
 */
async function keepOther(x: Exact, path: string, text: string, changes: Change[], scopes: Scopes, name: string, changed: ReadonlySet<string>): Promise<Change[]> {
  const at = new Set(changes.map((c) => c.from)), short = new Set(scopes.refs.filter((r) => r.short && r.name === name).map((r) => r.from));
  const out: Change[] = [];
  for (const c of changes) {
    const own = text.slice(c.from, c.to) === name ? usesOf(scopes, name, c.from) : null, taken = own?.uses.find((u) => u.from === c.from)?.short === "key";
    if (!short.has(c.from) && !taken) { out.push(c); continue; }
    const others = own?.uses.filter((u) => u.from !== c.from) ?? [], valueToo = others.some((u) => u.short !== "both" && at.has(u.from)); // another shorthand of the same value proves nothing
    if (taken) { out.push(!others.length || valueToo ? c : { ...c, insert: `${c.insert}: ${name}` }); continue; }
    if (!valueToo) { out.push({ ...c, insert: `${c.insert}: ${name}` }); continue; }
    // The value has the new name. The key too only when it is a key of something that is renamed with it.
    const defs = await definitionIn(x, path, text, c.from), keyToo = defs.length > 1 && defs.every((d) => changed.has(d));
    out.push(keyToo ? c : { ...c, insert: `${name}: ${c.insert}` });
  }
  return out;
}
async function definitionIn(x: Exact, path: string, text: string, at: number): Promise<string[]> {
  const lang = x.lang(path), opened = lang !== null && !x.client.isOpen(path);
  if (opened) x.client.open(path, lang, text);
  try {
    return (await x.client.definition(path, posAt(lineStarts(text), at)).catch(() => [])).map((d) => `${d.path}:${d.range.from.line}:${d.range.from.col}`);
  } finally { if (opened && !x.owns(path)) x.client.close(path); }
}

export interface Across { files: PlanFile[]; /** Files that would have to change too and are not: outside the folder, not readable, or to be moved. */ left: string[] }
/** Every place the program would change, nearest files first and tests last. Throws a sentence when it can't. */
export async function acrossBy(x: Exact, pos: Pos, name: string, next: string, read: Read, scopesIn: (path: string, text: string) => Promise<Scopes | null>): Promise<Across> {
  const got = await x.client.rename(x.path, pos, next), left = [...got.left], files: PlanFile[] = [];
  const changed = new Set(got.files.flatMap((f) => f.changes.map((c) => `${f.path}:${c.range.from.line}:${c.range.from.col}`)));
  for (const f of got.files) {
    const said = await read(f.path);
    if (said === null) { left.push(f.path); continue; }
    // Lines end with \n in here, as they do for the program and in an open document; the disk's own endings stay (../replace).
    const text = plainBreaks(said);
    const starts = lineStarts(text), seen = new Set<string>();
    let changes = f.changes.map((c) => ({ from: offsetAt(text, starts, c.range.from), to: offsetAt(text, starts, c.range.to), insert: c.text })).filter((c) => { const k = `${c.from}:${c.to}`; if (seen.has(k)) return false; seen.add(k); return true; });
    const scopes = familyOf(f.path) === "js" ? await scopesIn(f.path, text) : null;
    if (scopes) changes = await keepOther(x, f.path, text, changes, scopes, name, changed);
    const rows = rowsOf(f.path, text, changes);
    if (rows) files.push(rows); else left.push(f.path);
  }
  const far = (p: string) => (p === x.path ? -1 : distance(x.path, p) + (isTestPath(p) ? 1_000 : 0));
  files.sort((a, b) => far(a.path) - far(b.path) || a.path.localeCompare(b.path));
  return { files, left: [...new Set(left)] };
}

export interface Mention { path: string; text: string; places: { from: number; said: boolean }[] }
const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/**
 * The same word elsewhere, as groups nobody has ticked. `known`: the files whose code is already understood, so another `name`
 * in one of them is another thing.
 */
export function elsewhere(found: readonly Mention[], name: string, next: string, known: ReadonlySet<string>, exact: boolean, beside: readonly PlanFile[] = [], program = ""): SheetGroup[] {
  const pick = (said: boolean): PlanFile[] => found.flatMap((f) => {
    const places = f.places.filter((p) => p.said === said && (said || !known.has(f.path)));
    return places.length ? rowsOf(f.path, f.text, places.map((p) => ({ from: p.from, to: p.from + name.length, insert: next }))) ?? [] : [];
  });
  const words = pick(true), code = pick(false).filter((f) => !beside.some((b) => b.path === f.path)), n = words.reduce((sum, f) => sum + f.matches.length, 0);
  // These bring the name in by an import that was followed, so they are as sure as can be without the program, and ticked.
  const out: SheetGroup[] = beside.length ? [{ id: "beside", files: [...beside], title: `Also used in ${count(beside.length, "file", "files")} that ${program} does not read` }] : [];
  const texts: SheetGroup = { id: "words", off: true, files: words, title: `Also written in ${n === 1 ? "1 comment or text" : `${n.toLocaleString("en-US")} comments and texts`}` };
  const others: SheetGroup = { id: "code", off: true, files: code, title: exact ? `The same word in ${count(code.length, "other file", "other files")}. It may mean something else there` : `In ${count(code.length, "other file", "other files")}, found by name` };
  // Found by name alone, the other files are what was asked for; beside an exact answer they are the odd ones out.
  for (const g of exact ? [texts, others] : [others, texts]) if (g.files.length) out.push(g);
  return out;
}
export const placesIn = (files: readonly PlanFile[]): number => files.reduce((sum, f) => sum + f.matches.length, 0);
