// A language program's answers to what is asked at a name (Code help, ../code), in the shapes of this folder: where it is
// defined, every use, and a new name across files. Nothing here reads the screen; what a file says is asked of `read`.
import type { Exact } from "../code/engine";
import { lineStarts, offsetAt } from "../code/text";
import type { Hover, Place as CodePlace, Pos } from "../code/types";
import { type Place, distance, familyOf, isTestPath, placeAt } from "./model";
import type { Uses } from "./engine";
import { type UseFile, linesOf } from "./uses";

/** So long the program's answer is waited for before the one found by name is given. */
export const EXACT_MS = 1_500;
/** Places read out and listed at once; "Show more" brings as many again. */
export const PAGE = 200;
const AT_ONCE = 8;

/** The answer, or null when it takes too long or fails. `late` hears one that comes after that. */
export function within<T>(work: Promise<T>, ms = EXACT_MS, late?: (v: T) => void): Promise<T | null> {
  return new Promise((ok) => {
    let over = false;
    const timer = setTimeout(() => { over = true; ok(null); }, ms);
    work.then((v) => { if (over) late?.(v); else { clearTimeout(timer); ok(v); } }, () => { clearTimeout(timer); ok(null); });
  });
}

type Read = (path: string) => Promise<string | null>;
/** TypeScript also counts a name in a list or an object (`{ total }`) as written to; what a person means by it is an assignment. */
const assigned = (path: string, text: string, from: number, to: number): boolean => familyOf(path) !== "js" || /^\s*(?:(?:\*\*|<<|>>>?|&&|\|\||\?\?|[-+*/%&|^])?=(?![=>])|\+\+|--)/.test(text.slice(to, to + 40)) || /(?:\+\+|--)\s*$/.test(text.slice(Math.max(0, from - 10), from));
const inOrder = (a: CodePlace, b: CodePlace): number => a.range.from.line - b.range.from.line || a.range.from.col - b.range.from.col;

/** Places of the workspace as this folder has them, one for each line. */
async function placesIn(read: Read, places: readonly CodePlace[]): Promise<Place[]> {
  const out: Place[] = [], seen = new Set<string>();
  for (const p of places) {
    const key = `${p.path}:${p.range.from.line}`, text = p.path === null || seen.has(key) ? null : await read(p.path);
    if (p.path === null || text === null) continue;
    seen.add(key);
    out.push(placeAt(p.path, text, offsetAt(text, lineStarts(text), p.range.from)));
  }
  return out;
}

export interface Outside { abs: string; line: number; hover: Hover | null }
export type ExactDefinition = { kind: "none" } | { kind: "here"; place: Place } | { kind: "at"; place: Place } | { kind: "many"; places: Place[] } | { kind: "outside"; at: Outside };
/** `pos`: where the caret is. A name that is asked about at its own definition says so (`here`). */
export async function definitionBy(x: Exact, pos: Pos, read: Read): Promise<ExactDefinition> {
  const got = await x.client.definition(x.path, pos), inside = await placesIn(read, got.filter((p) => p.path !== null));
  const own = got.find((p) => p.path === x.path && p.range.from.line === pos.line && p.range.from.col <= pos.col && pos.col <= p.range.to.col);
  const [first] = inside;
  if (own) { const place = inside.find((p) => p.path === x.path && p.line === own.range.from.line + 1); if (place) return { kind: "here", place }; }
  if (first) return inside.length > 1 ? { kind: "many", places: inside } : { kind: "at", place: first };
  const away = got.find((p) => p.path === null);
  if (away) return { kind: "outside", at: { abs: away.abs, line: away.range.from.line + 1, hover: await x.client.hover(x.path, pos).catch(() => null) } };
  return { kind: "none" };
}

/** What is known of one name's uses, read out a page at a time. */
export interface ExactUses { total: number; paths: ReadonlySet<string>; def: Place | undefined; first(): Promise<Uses>; more(): Promise<Uses> }
export async function usesBy(x: Exact, pos: Pos, name: string, read: Read): Promise<ExactUses | null> {
  const [got, defs] = await Promise.all([x.client.references(x.path, pos), x.client.definition(x.path, pos).catch(() => [])]);
  if (!got.length) return null;
  const inside = got.filter((p) => p.path !== null), outside = new Set(got.filter((p) => p.path === null).map((p) => p.abs)).size;
  const byPath = new Map<string, CodePlace[]>();
  for (const p of inside) if (p.path !== null) byPath.set(p.path, [...(byPath.get(p.path) ?? []), p]);
  // The file in front, then what is near it, and tests after the rest.
  const far = (p: string) => (p === x.path ? -1 : distance(x.path, p) + (isTestPath(p) ? 1_000 : 0));
  const paths = [...byPath.keys()].sort((a, b) => far(a) - far(b) || a.localeCompare(b));
  const written = new Set((await within(x.client.writes(x.path, pos, inside), 600) ?? []).map((w) => `${w.path}:${w.range.from.line}`));
  const at = await placesIn(read, defs), files: UseFile[] = [];
  for (const d of defs) written.delete(`${d.path}:${d.range.from.line}`); // where it is made says so already
  let next = 0, shown = 0;
  const page = async (): Promise<Uses> => {
    const until = shown + PAGE;
    while (next < paths.length && shown < until) {
      const todo = paths.slice(next, next + AT_ONCE);
      for (const [path, text] of await Promise.all(todo.map(async (p) => [p, await read(p)] as const))) {
        if (shown >= until) break;
        next++;
        if (text === null) continue;
        const starts = lineStarts(text), places = (byPath.get(path) ?? []).sort(inOrder).map((p) => ({ line: p.range.from.line, from: offsetAt(text, starts, p.range.from), to: offsetAt(text, starts, p.range.to) }));
        const set = new Set(places.filter((p) => written.has(`${path}:${p.line}`) && assigned(path, text, p.from, p.to)).map((p) => p.line + 1));
        shown += places.length;
        const { lines, more } = linesOf(text, places, name.length);
        files.push({ path, ...(more ? { more } : {}), lines: lines.map((l) => (set.has(l.line) ? { ...l, set: true } : l)) });
      }
    }
    return {
      name, defs: at, files: [...files], progress: null, scope: "folder", by: { program: x.program },
      ...(next < paths.length ? { left: inside.length - shown } : {}),
      note: outside ? `Also used in ${outside === 1 ? "1 file" : `${outside.toLocaleString()} files`} outside this folder.` : null,
    };
  };
  return { total: inside.length, paths: new Set(paths), def: at[0], first: page, more: page };
}
